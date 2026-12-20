"""One-way, SQLite-authoritative automatic archive mirror."""

from pathlib import Path
import sqlite3
import sys
from threading import Event, Lock, Thread

from .errors import DomainError
from .markdown_io import (
    MirrorDivergenceError,
    check_mirror_divergence,
    export_workspace,
    matching_mirror_revisions,
    protect_mirror,
    read_archive_revisions,
)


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
        self._last_revisions: dict[str, int] | None = None
        self._error = ""
        self._dirty = False
        self._wake = Event()
        self._stop = Event()
        self._thread: Thread | None = None

    def _live_revisions(self) -> dict[str, int]:
        return {g["id"]: g["revision"] for g in self.store.list_graphs()}

    def _diverged(self, exc):
        self._state = "diverged"
        self._revisions = dict(exc.details.get("archive_revisions") or {})
        if self._last_revisions is None:
            self._last_revisions = exc.details.get("live_revisions")
        self._error = exc.message

    def observe_publication(self) -> None:
        """Follow another process using the same database and mirror, without publishing."""
        with self._state_lock:
            previous = self._last_revisions
            state = self._state
            if state not in ("idle", "synced", "syncing"):
                return
        try:
            revisions = matching_mirror_revisions(self.store, self.directory, previous)
        except MirrorDivergenceError as exc:
            with self._state_lock:
                if self._last_revisions is previous and self._state == state and state != "syncing":
                    self._diverged(exc)
            return
        except (DomainError, OSError, sqlite3.Error, UnicodeError):
            # An unavailable mirror must not prevent a SQLite commit. Sync reports errors.
            return
        with self._state_lock:
            if revisions is not None and self._last_revisions is previous and self._state == state:
                self._revisions = self._last_revisions = revisions

    def status(self) -> dict:
        self.observe_publication()
        with self._state_lock:
            return dict(
                enabled=True,
                state=self._state,
                directory=str(self.directory),
                revisions=dict(self._revisions),
                error=self._error,
            )

    def start(self) -> dict:
        """Inspect initial archive state, sync if empty/behind, and start async worker if enabled."""
        try:
            live = self._live_revisions()
            archive = check_mirror_divergence(self.directory, live)
            if archive == live:
                protect_mirror(self.directory, live)
                with self._state_lock:
                    self._state = "synced"
                    self._revisions = dict(live)
                    self._last_revisions = dict(live)
                    self._error = ""
            else:
                self.sync(force=False)
        except MirrorDivergenceError as exc:
            with self._state_lock:
                self._diverged(exc)
        except (OSError, DomainError) as exc:
            with self._state_lock:
                self._state = "error"
                self._error = str(exc)
        if self.mode == "async" and self._thread is None:
            self._stop.clear()
            self._thread = Thread(target=self._run, name="moldloft-mirror", daemon=True)
            self._thread.start()
        return self.status()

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

    def sync(self, *, force: bool = False, replay: bool = False) -> dict:
        """Synchronize the archive directory with live SQLite; never rolls back SQLite."""
        with self._sync_lock:
            with self._state_lock:
                expected = None if force else (
                    dict(self._last_revisions) if self._last_revisions is not None else None
                )
            try:
                export_workspace(
                    self.store,
                    self.directory,
                    check_divergence=not force,
                    expected_revisions=expected,
                    replay=replay,
                )
                revisions = read_archive_revisions(self.directory) or self._live_revisions()
                with self._state_lock:
                    self._state = "synced"
                    self._revisions = dict(revisions)
                    self._last_revisions = dict(revisions)
                    self._error = ""
            except MirrorDivergenceError as exc:
                with self._state_lock:
                    self._diverged(exc)
            except (OSError, DomainError) as exc:
                with self._state_lock:
                    self._state = "error"
                    self._error = str(exc)
        self.store.notify_listeners()
        return self.status()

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
