"""One-way, SQLite-authoritative automatic archive mirror."""

from pathlib import Path
import sqlite3
import sys
from threading import Event, Lock, Thread

from .errors import DomainError
from .markdown_io import MirrorDivergenceError, initial_checkpoint, matching_mirror_revisions, publish_mirror


class MirrorManager:
    """Keep a tracked Markdown/YAML archive directory synchronized with live SQLite."""

    def __init__(self, store, directory: Path | str, *, mode: str = "sync", debounce_s: float = 0.3):
        if mode not in ("sync", "async"):
            raise DomainError(f"Unsupported mirror mode: {mode}")
        self.store = store
        self.directory = Path(directory).expanduser().resolve()
        self.mode = mode
        self.debounce_s = debounce_s
        self._state_lock = Lock()
        self._sync_lock = Lock()
        self._state = "idle"
        self._revisions: dict[str, int] = {}
        self._error = ""
        self._dirty = False
        self._wake = Event()
        self._stop = Event()
        self._thread: Thread | None = None

    def before_write(self):
        # The workbench normally has a checkpoint from start(). A fresh CLI
        # process can be the first writer attached to an existing archive.
        with self._state_lock:
            if self._state == "synced":
                return None
        return initial_checkpoint(self.store, self.directory)

    def _diverged(self, exc):
        self._state = "diverged"
        self._revisions = dict(exc.details.get("archive_revisions") or {})
        self._error = exc.message

    def observe_publication(self, *, verify) -> None:
        """Follow another process without trusting its revision numbers alone."""
        with self._state_lock:
            if self._state != "synced":
                return
            previous = self._revisions
        try:
            revisions = matching_mirror_revisions(self.store, self.directory, previous, verify=verify)
        except MirrorDivergenceError as exc:
            with self._state_lock:
                if self._revisions is previous and self._state == "synced":
                    self._diverged(exc)
            return
        except TimeoutError:
            return  # A peer is publishing. Keep the last complete snapshot.
        except (DomainError, OSError, sqlite3.Error, UnicodeError) as exc:
            with self._state_lock:
                if self._revisions is previous and self._state == "synced":
                    self._state, self._error = "error", str(exc)
            return
        with self._state_lock:
            if revisions is not None and self._revisions is previous and self._state == "synced":
                self._revisions = revisions

    def status(self, *, verify=True) -> dict:
        self.observe_publication(verify=verify)
        return self._status()

    def _status(self) -> dict:
        with self._state_lock:
            return dict(
                enabled=True,
                state=self._state,
                directory=str(self.directory),
                revisions=dict(self._revisions),
                error=self._error,
            )

    def start(self) -> dict:
        """Verify or initialize the archive before starting the background writer."""
        result = self.sync()
        if self.mode == "async" and self._thread is None:
            self._stop.clear()
            self._thread = Thread(target=self._run, name="moldloft-mirror", daemon=True)
            self._thread.start()
        return result

    def close(self) -> None:
        """Stop the background worker and flush any pending mirror write before exit."""
        if self._thread is not None:
            self._stop.set()
            self._wake.set()
            self._thread.join(timeout=5)
            self._thread = None
        with self._state_lock:
            pending = self._dirty
            self._dirty = False
        if pending:
            self.sync(force=False)

    def on_commit(self) -> None:
        """Called by Store immediately after a committed SQLite write transaction."""
        if self.mode == "sync":
            st = self.sync(force=False)
            if st["state"] in ("diverged", "error"):
                print(
                    f"[moldloft mirror] {st['state'].upper()}: {st['error']} ({st['directory']})",
                    file=sys.stderr,
                )
            return
        with self._state_lock:
            self._dirty = True
            self._state = "syncing"
            self._error = ""
        self._wake.set()
        self.store.notify_listeners()

    def sync(self, *, force: bool = False) -> dict:
        """Synchronize the archive directory with live SQLite. Never roll back SQLite."""
        with self._sync_lock:
            try:
                revisions = publish_mirror(self.store, self.directory, force=force)
                with self._state_lock:
                    self._state = "synced"
                    self._revisions = revisions
                    self._error = ""
            except MirrorDivergenceError as exc:
                with self._state_lock:
                    self._diverged(exc)
            except (OSError, DomainError, sqlite3.Error, UnicodeError) as exc:
                with self._state_lock:
                    self._state = "error"
                    self._error = str(exc)
        self.store.notify_listeners()
        return self._status()

    def _run(self) -> None:
        while not self._stop.is_set():
            if not self._wake.wait(timeout=1.0):
                continue
            self._wake.clear()
            if self._stop.is_set():
                break
            if self.debounce_s > 0:
                self._stop.wait(timeout=self.debounce_s)
            if self._stop.is_set():
                break
            with self._state_lock:
                if not self._dirty:
                    continue
                self._dirty = False
            self.sync(force=False)
