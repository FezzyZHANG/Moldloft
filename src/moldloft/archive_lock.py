"""Coordinate cooperating publishers of a single local archive directory."""

from contextlib import contextmanager
import os
import time


def _try_lock(root):
    if os.name == "nt":
        # Exclusive creation is atomic. Windows removes this file on the last
        # close, including process termination. Never unlink an existing lock.
        path = root / ".moldloft-publish.lock"
        try:
            return os.open(path, os.O_CREAT | os.O_EXCL | os.O_RDWR | os.O_TEMPORARY)
        except FileExistsError:
            return None
        except PermissionError:
            if path.exists():
                return None
            raise

    import fcntl

    fd = os.open(root, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        os.close(fd)
        return None
    except BaseException:
        os.close(fd)
        raise
    return fd


@contextmanager
def publication_lock(root, *, timeout=5.0):
    """Lock the destination before selecting a snapshot, through publication or rollback."""
    deadline = time.monotonic() + timeout
    while (fd := _try_lock(root)) is None:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError(f"Archive publisher busy: {root}")
        time.sleep(min(remaining, 0.025))
    try:
        yield
    finally:
        os.close(fd)
