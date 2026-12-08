"""Explicit process, database, and checkout configuration."""

from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
from urllib.parse import urlsplit

from .errors import DomainError

LOOPBACK_HOSTS = ("localhost:*", "127.0.0.1:*", "[::1]:*")


def load_env_file(path=None):
    path = path or os.environ.get("MOLDLOFT_ENV_FILE")
    if not path:
        return
    for number, line in enumerate(Path(path).read_text(encoding="utf-8").splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        key, sep, value = line.partition("=")
        key, value = key.strip(), value.strip()
        if not sep or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key):
            raise DomainError(f"Invalid environment assignment on line {number}")
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        os.environ.setdefault(key, value)


def default_db_path() -> Path:
    if os.name == "nt":
        root = os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local"
        return Path(root) / "Moldloft" / "moldloft.db"
    return Path.home() / ".local" / "share" / "moldloft" / "moldloft.db"


def resolve_db_path(explicit=None) -> Path:
    return Path(explicit or os.environ.get("MOLDLOFT_DB") or default_db_path()).expanduser().resolve()


def resolve_mirror_path(explicit=None) -> Path | None:
    value = explicit if explicit is not None else os.environ.get("MOLDLOFT_MIRROR")
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    return Path(text).expanduser().resolve()


INPUT_MODES = ("auto", "mouse", "touch")


def resolve_input_mode(explicit=None) -> str:
    value = explicit if explicit is not None else os.environ.get("MOLDLOFT_INPUT")
    mode = str(value).strip().lower() if value is not None else ""
    if not mode:
        return "auto"
    if mode not in INPUT_MODES:
        raise DomainError(f"Invalid input mode {value!r}; expected one of: {', '.join(INPUT_MODES)}")
    return mode


def _parse_authority(value: str) -> tuple[str, int | None] | None:
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not text or any(c in text for c in " \t\r\n/@?#"):
        return None
    try:
        parts = urlsplit(f"http://{text}")
        port = parts.port
    except ValueError:
        return None
    if (parts.username is not None or parts.password is not None or parts.path
            or parts.query or parts.fragment or not parts.hostname):
        return None
    return parts.hostname.lower(), port


def resolve_allowed_hosts(explicit=None, *, bind_host: str | None = None) -> list[str]:
    """Build the unified Host allowlist for REST, HTML, and MCP routes."""
    if explicit is not None:
        raw = [explicit] if isinstance(explicit, str) else list(explicit)
    else:
        raw = [
            *os.environ.get("MOLDLOFT_ALLOWED_HOSTS", "").split(","),
            *os.environ.get("MOLDLOFT_MCP_ALLOWED_HOSTS", "").split(","),
        ]
    bind = bind_host if bind_host is not None else os.environ.get("MOLDLOFT_BIND_HOST", "")
    if bind and bind.strip():
        raw.append(bind.strip())
    hosts = list(LOOPBACK_HOSTS)
    seen = {h.lower() for h in hosts}
    for item in raw:
        entry = str(item).strip()
        if not entry:
            continue
        key = entry.lower()
        if key not in seen:
            seen.add(key)
            hosts.append(entry)
    return hosts


def host_allowed(host_header: str | None, allowed_hosts) -> bool:
    """Validate an HTTP Host header against the configured authority allowlist."""
    parsed = _parse_authority(host_header or "")
    if parsed is None:
        return False
    hostname, port = parsed
    for pattern in allowed_hosts:
        entry = str(pattern).strip()
        if not entry:
            continue
        if entry.endswith(":*"):
            base = entry[:-2]
            pat = _parse_authority(base)
            if pat is not None and pat[1] is None and hostname == pat[0]:
                return True
            continue
        pat = _parse_authority(entry)
        if pat is None:
            continue
        pat_host, pat_port = pat
        if pat_port is not None:
            if hostname == pat_host and port == pat_port:
                return True
        elif hostname == pat_host and port in (None, 80, 443):
            return True
    return False


@dataclass(frozen=True)
class RepoConfig:
    path: Path
    exclude: tuple[str, ...] = ()

    @classmethod
    def parse(cls, name, entry, extra_excludes=()):
        if isinstance(entry, cls):
            root, rules = entry.path, entry.exclude
        elif isinstance(entry, dict):
            if entry.keys() - {"path", "exclude"}:
                raise DomainError(f"Unknown repository setting for {name}")
            root, rules = entry.get("path"), entry.get("exclude", ())
        else:
            root, rules = entry, ()
        if not isinstance(root, (str, Path)) or not Path(root).is_absolute():
            raise DomainError(f"Repository {name} requires an absolute path")
        if not all(isinstance(seq, (list, tuple)) for seq in (rules, extra_excludes)):
            raise DomainError(f"Repository {name} exclusions must be a list")
        rules = (*rules, *extra_excludes)
        for rule in rules:
            if (not isinstance(rule, str) or any(c in rule for c in ":\\\0\r\n")
                    or any(p in ("", ".", "..") for p in rule.removesuffix("/").split("/"))):
                raise DomainError(f"Invalid repository-relative exclusion for {name}")
        return cls(Path(root).resolve(), rules)


def resolve_repo_configs(explicit=None, repos_file=None) -> dict[str, RepoConfig]:
    path = repos_file or os.environ.get("MOLDLOFT_REPOS")
    repos = {}
    if path:
        try:
            repos = json.loads(Path(path).read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise DomainError(f"Cannot read repository configuration: {exc}") from exc
    if not isinstance(repos, dict) or (explicit is not None and not isinstance(explicit, dict)):
        raise DomainError("Repository configuration must be an object")
    configs = {}
    for name, entry in (repos | (explicit or {})).items():
        if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,39}", name):
            raise DomainError("Invalid repository ID")
        if isinstance(entry, (str, Path)) and isinstance(repos.get(name), dict):
            entry = dict(repos[name], path=entry)
        configs[name] = RepoConfig.parse(name, entry)
    return configs


def resolve_repos(explicit=None, repos_file=None) -> dict[str, Path]:
    return {name: config.path for name, config in resolve_repo_configs(explicit, repos_file).items()}
