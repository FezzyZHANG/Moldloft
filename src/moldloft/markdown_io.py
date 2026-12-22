"""Markdown editors and deterministic, offline SQLite workspace exchange."""

from collections import defaultdict
from contextlib import ExitStack, closing
from datetime import datetime
from hashlib import sha256
import json
import os
from pathlib import Path, PureWindowsPath
import re
import shlex
import sqlite3
import subprocess
import tempfile

import yaml

from .archive_lock import publication_lock
from .db import connect, enable_relationship_reviews, init_db, rebuild_fts, write_tx
from .errors import DomainError
from .git_truth import anchor_spec
from .reducer import (ANCHOR_FIELDS, EDGE_KEY, LINK_KEY, NOTE_AUDIT, NOTE_ID_RE, NOTE_KINDS, NOTE_RELATIONS,
                      TICKET_PRIORITIES, TICKET_STATUSES, _Graph, _OP_KEYS, _validate_text, relationship_endpoints)
from .relationships import encode_review
from .store import Store, _insert, _rows, _snapshot

# Keep v2 bytes for workspaces without relationship reviews. Version 1 still imports.
BASE_FORMAT = 2
FORMAT_VERSION = 3
_IDENTITY = ("id", "graph_id", "version")
_DATES = ("created_at", "updated_at")
_TICKET = (*_IDENTITY, "title", "status", "priority", "group_name", "parent_id")
_NOTE = (*_IDENTITY, "title", "kind", "state", "in_graph", "summary")
_GRAPH = ("id", "name", "revision", *_DATES)
_ANCHOR = ("id", "graph_id", "target_type", "target_id", *ANCHOR_FIELDS, "pinned_sha",
           "content_hash", "excerpt", "created_at", "verified_at")
_PROPOSAL = ("id", "graph_id", "request_id", "source", "base_revision", "operations_json",
             "summary", "rationale", "status", "decision_note", "result_json", "created_at", "decided_at")
_SENTINEL = "\n<!-- moldloft:tech_notes -->\n"


def _select(row, keys):
    return {k: row[k] for k in keys}


def _yaml(data):
    text = yaml.safe_dump(data, sort_keys=False, allow_unicode=True)
    if "\x85" in text:
        # YAML folds a literal Unicode NEL to a space. Double quotes preserve it as \N.
        return yaml.safe_dump(data, sort_keys=False, allow_unicode=True, default_style='"')
    return text


def _load(text):
    try:
        return yaml.safe_load(text)
    except yaml.YAMLError as exc:
        raise DomainError(f"Invalid YAML: {exc}") from exc


def _keys(value, required, optional=()):
    if not isinstance(value, dict) or set(required) - value.keys() or value.keys() - set((*required, *optional)):
        raise DomainError(f"Expected fields {', '.join(required)}")


def _text_fields(row, keys):
    for key in keys:
        if not isinstance(row[key], str):
            raise DomainError(f"Expected text for {key}")


def _escape(body):
    # Quote our reserved comment namespace, including literal separators. Keep files LF-only.
    return body.replace("<!-- moldloft:", "<!-- moldloft:literal:").replace("\r", "<!-- moldloft:cr -->")


def _unescape(body):
    return body.replace("<!-- moldloft:cr -->", "\r").replace("<!-- moldloft:literal:", "<!-- moldloft:")


def _manifest(raw: bytes):
    try:
        manifest = _load(raw.decode("utf-8"))
    except (ValueError, OverflowError) as exc:
        # Decoding and YAML scalar conversion can fail outside yaml.YAMLError.
        raise DomainError(f"Invalid manifest.yaml: {exc}") from exc
    _keys(manifest, ("format_version", "graphs"), ("sequences", "min_writer_version"))
    version = manifest["format_version"]
    if type(version) is not int or not 1 <= version <= FORMAT_VERSION:
        raise DomainError(f"Unsupported workspace format {version}")
    minimum = manifest.get("min_writer_version", 1)
    if (type(minimum) is not int or not 1 <= minimum <= FORMAT_VERSION or
            (version > BASE_FORMAT) != (minimum > BASE_FORMAT)):
        raise DomainError(f"Unsupported minimum writer version {minimum}")
    return manifest


def _document(meta, body):
    return "---\n" + _yaml(meta) + "---\n" + body


def _split(text):
    text = text.replace("\r\n", "\n")
    header, delimiter, body = text[4:].partition("\n---\n")
    if not text.startswith("---\n") or not delimiter:
        raise DomainError("Expected YAML frontmatter between --- lines")
    return _load(header), body


def _ticket_document(ticket, audit=()):
    body = _escape(ticket["description"]) + _SENTINEL + _escape(ticket["tech_notes"])
    return _document(_select(ticket, (*_TICKET, *audit)), body)


def render_ticket_md(ticket: dict) -> str:
    return _ticket_document(ticket)


def parse_ticket_md(text: str) -> tuple[dict, dict]:
    meta, body = _split(text)
    _keys(meta, _TICKET, _DATES)
    description, _, tech = body.partition(_SENTINEL)
    fields = dict(_select(meta, _TICKET[3:]), description=_unescape(description), tech_notes=_unescape(tech))
    _validate_text(fields)
    if fields["status"] not in TICKET_STATUSES or fields["priority"] not in TICKET_PRIORITIES:
        raise DomainError("Invalid ticket status or priority")
    if fields["parent_id"] is not None:
        _integer(fields["parent_id"], 1)
    return meta, fields


def _links(links, *, reviews=False):
    if not isinstance(links, list):
        raise DomainError("Expected links list")
    result = []
    for link in links:
        _keys(link, LINK_KEY[1:], ("seen_text", "review") if reviews else ("seen_text",))
        kind, key = link["target_type"], link["target_id"]
        if kind == "ticket":
            if isinstance(key, str) and re.fullmatch(r"[0-9]{1,19}", key):
                key = int(key)
            _integer(key, 1)
        elif kind != "note" or not isinstance(key, str) or not NOTE_ID_RE.fullmatch(key):
            raise DomainError("Invalid note link target")
        if link["relation"] not in NOTE_RELATIONS:
            raise DomainError("Invalid note link relation")
        _text_fields(link, link.keys() & {"seen_text"})
        result.append(dict(link, target_id=key))
    return result


def _note_document(note, links, audit=()):
    meta = _select(note, (*_NOTE, *audit))
    keys = (*LINK_KEY[1:], "seen_text")
    if audit:
        keys += ("review",)
    meta["links"] = [_select(link, [k for k in keys if k in link]) for link in links]
    return _document(meta, _escape(note["body"]))


def render_note_md(note: dict, links: list[dict]) -> str:
    return _note_document(note, links)


def parse_note_md(text: str, *, reviews=False) -> tuple[dict, dict]:
    meta, body = _split(text)
    _keys(meta, (*_NOTE, "links"), (*_DATES, *NOTE_AUDIT))
    fields = dict(_select(meta, _NOTE[3:]), links=_links(meta["links"], reviews=reviews), body=_unescape(body))
    _validate_text(fields)
    if not isinstance(fields["kind"], str) or fields["state"] not in NOTE_KINDS.get(fields["kind"], ()):
        raise DomainError("Invalid note kind or state")
    if type(fields["in_graph"]) is not bool:
        raise DomainError("in_graph must be a boolean")
    return meta, fields


def edit_in_editor(store: Store, target: str, *, editor=None, graph_id=None) -> dict:
    loaded = store.get_item(target, graph_id)
    item = loaded["item"]
    is_ticket = "status" in item
    kind = "ticket" if is_ticket else "note"
    links = [_select(n, LINK_KEY[1:]) for n in loaded["neighbors"] if n["direction"] == "out"]
    original = (render_ticket_md(item) if is_ticket else render_note_md(item, links)).encode("utf-8")
    with tempfile.NamedTemporaryFile(prefix=f"moldloft-{kind}-{item['id']}-", suffix=".md", delete=False) as f:
        path = Path(f.name)
        f.write(original)
    try:
        if callable(editor):
            editor(path)
        else:
            command = editor or os.getenv("VISUAL") or os.getenv("EDITOR") or ("notepad" if os.name == "nt" else "vi")
            # On Windows let CreateProcess and the editor's native argv parser handle quoting.
            if os.name == "nt":
                args = command + " " + subprocess.list2cmdline([str(path)])
            else:
                args = [*shlex.split(command), str(path)]
            subprocess.run(args, check=True)
        edited = path.read_bytes()
        response = dict(changed=False, target=target)
        if edited != original:
            parse = parse_ticket_md if is_ticket else parse_note_md
            meta, fields = parse(edited.decode("utf-8-sig"))
            _keys(meta, _TICKET if is_ticket else (*_NOTE, "links"))
            if any(type(meta[k]) is not type(item[k]) or meta[k] != item[k] for k in _IDENTITY):
                raise DomainError("Item identity and version are read-only")
            previous = dict(item, links=links)
            delta = {k: v for k, v in fields.items() if previous[k] != v}
            base = dict(version=item["version"], graph_id=item["graph_id"])
            if is_ticket:
                revision = loaded["revision"] if delta.keys() & {"group_name", "parent_id"} else None
                result = store.patch_ticket(item["id"], delta, revision=revision, **base)
            else:
                revision = loaded["revision"] if delta.keys() & {"state", "links"} else None
                result = store.patch_note(item["id"], delta, revision=revision, **base)
            response = dict(changed=True, result=result)
    except DomainError as exc:
        raise DomainError(exc.message, exc.status, **(exc.details | {"draft_path": str(path)})) from exc
    except Exception as exc:
        raise DomainError(f"Could not edit {target}: {exc}", draft_path=str(path)) from exc
    path.unlink()
    return response


def _integer(value, minimum):
    if type(value) is not int or not minimum <= value <= 2**63 - 1:
        raise DomainError(f"Expected an integer of at least {minimum}")


def _revisions(graphs):
    """Validate the same IDs and counters for mirror checks and archive imports."""
    if not isinstance(graphs, list):
        raise DomainError("Expected workspace graphs")
    revisions = {}
    for graph in graphs:
        _keys(graph, _GRAPH)
        key = graph["id"]
        if not isinstance(key, str) or not key.strip() or key in revisions:
            raise DomainError("Invalid or duplicate graph ID")
        _integer(graph["revision"], 0)
        revisions[key] = graph["revision"]
    return revisions


def _graph_dirs(root, graphs):
    # Keep portable IDs readable, including when the archive moves to a case-insensitive filesystem.
    folders, used = {}, set()
    for key in _revisions(graphs):
        name = key
        if (re.search(r'[<>:"/\\|?*\x00-\x1f]', key) or key.endswith((".", " ")) or key.startswith("~")
                or PureWindowsPath(key).is_reserved() or len(key.encode()) > 180 or key.casefold() in used):
            name = "~" + sha256(key.encode()).hexdigest()
        used.add(name.casefold())
        folders[key] = root / "graphs" / name
    return folders


def _safe(root, path):
    if not path.resolve().is_relative_to(root):
        raise DomainError(f"Path escapes workspace: {path}")
    return path


class MirrorDivergenceError(DomainError):
    """Raised when an archive mirror is ahead of or diverged from the live SQLite database."""

    def __init__(self, message: str, **details):
        super().__init__(message, 409, code="mirror_diverged", **details)


def read_archive_revisions(root: Path | str) -> dict[str, int] | None:
    """Return {graph_id: revision} from manifest.yaml if present, or None when absent."""
    root = Path(root).resolve()
    manifest = _safe(root, root / "manifest.yaml")
    if not manifest.is_file():
        return None
    return _revisions(_manifest(manifest.read_bytes())["graphs"])


def _only_writer_marker(manifest, changes, removed):
    """An otherwise identical early v2 archive can acquire the writer guard."""
    if removed or changes.keys() != {manifest} or not manifest.is_file():
        return False
    old = _manifest(manifest.read_bytes())
    return ("min_writer_version" not in old and
            dict(old, min_writer_version=BASE_FORMAT) == _manifest(changes[manifest]))


def _record_digest(result, root, path, content):
    """Hash a fixed-size pair for each relative path and its exact bytes."""
    result.update(sha256(path.relative_to(root).as_posix().encode("utf-8")).digest())
    result.update(sha256(content).digest())


def _snapshot_digest(root, files):
    result = sha256()
    for path in sorted(files):
        _record_digest(result, root, path, files[path].encode("utf-8"))
    return result.hexdigest()


def _archive_changes(root, files):
    """Compare the current on-disk records against the planned publication."""
    manifest = _safe(root, root / "manifest.yaml")
    previous, owned = [], set()
    if manifest.exists():
        old = _manifest(manifest.read_bytes())
        previous = list(_graph_dirs(root, old["graphs"]).values())
    for folder in previous:
        for table, pattern in (("tickets", re.compile(r"[0-9]+")), ("notes", NOTE_ID_RE)):
            directory = _safe(root, folder / table)
            owned.update(p for p in directory.glob("*.md") if pattern.fullmatch(p.stem))
        owned.update(folder / name for name in ("edges.yaml", "anchors.yaml", "proposals.yaml"))
    encoded, to_remove = {}, []
    disk = None
    for path in sorted(owned | files.keys()):
        _safe(root, path)
        existing = path.read_bytes() if path.is_file() else None
        if existing is not None:
            if disk is None:
                disk = sha256()
            _record_digest(disk, root, path, existing)
        if path in files:
            raw = files[path].encode("utf-8")
            if existing != raw:
                encoded[path] = raw
        elif existing is not None:
            to_remove.append(path)
    return previous, to_remove, encoded, disk.hexdigest() if disk is not None else None


def _publish(root, folders, files, *, live=None, checkpoint=None):
    """Replace only changed archive-owned files, restoring previous bytes if publishing fails."""
    manifest = root / "manifest.yaml"
    previous, to_remove, encoded, disk = _archive_changes(root, files)
    if (live is not None and disk is not None and disk != checkpoint and (to_remove or encoded)
            and not _only_writer_marker(manifest, encoded, to_remove)):
        raise MirrorDivergenceError(
            "Archive differs from the database and its last verified publication. "
            "Inspect the archive before importing or explicitly forcing a sync.",
            archive_revisions=read_archive_revisions(root), live_revisions=live,
        )
    # Import requires both directories, but Git drops empty ones. Publish
    # zero-byte markers with the documents and leave user content alone.
    folders = set(folders)
    populated = {path.parent for path in files if path.suffix == ".md"}
    for folder in sorted(folders.union(previous)):
        for table in ("tickets", "notes"):
            directory = _safe(root, folder / table)
            if folder in folders:
                directory.mkdir(parents=True, exist_ok=True)
            marker = directory / ".gitkeep"
            if marker.is_symlink():
                continue
            if folder in folders and directory not in populated:
                if not marker.exists():
                    encoded[marker] = b""
            elif marker.is_file() and marker.stat().st_size == 0:
                to_remove.append(marker)
    if to_remove or encoded:
        with tempfile.TemporaryDirectory(dir=root) as temp, ExitStack() as rollback:
            # Publish the manifest last in one rename. Moving it aside for a
            # backup would let concurrent readers mistake a live mirror for an empty one.
            for index, path in enumerate([*to_remove, *encoded]):
                if path == manifest:
                    continue
                _safe(root, path)
                backup = Path(temp) / str(index)
                if path in encoded:
                    staged = backup.with_suffix(".new")
                    staged.write_bytes(encoded[path])
                if path.is_file():
                    path.replace(backup)
                    rollback.callback(backup.replace, path)
                if path in encoded:
                    staged.replace(path)
                    rollback.callback(path.unlink)
            if manifest in encoded:
                staged = Path(temp) / "manifest.yaml"
                staged.write_bytes(encoded[manifest])
                staged.replace(_safe(root, manifest))
            rollback.pop_all()
    for folder in set(previous) - folders:
        for directory in (folder / "tickets", folder / "notes", folder):
            if directory.is_dir() and not any(directory.iterdir()):
                directory.rmdir()
    return len(encoded), len(to_remove)


def _workspace_files(conn, root, graphs):
    files = {}
    version = BASE_FORMAT
    sequences = dict(conn.execute("SELECT name, seq FROM sqlite_sequence ORDER BY name"))
    folders = _graph_dirs(root, graphs)
    for key, folder in folders.items():
        snap = _snapshot(conn, key)
        if any("review" in row for table in ("note_links", "edges") for row in snap[table]):
            version = FORMAT_VERSION
        links = defaultdict(list)
        for link in snap["note_links"]:
            links[link["source_note_id"]].append(link)
        for ticket in snap["tickets"]:
            files[folder / "tickets" / f"{ticket['id']:04d}.md"] = _ticket_document(ticket, _DATES)
        for note in snap["notes"]:
            files[folder / "notes" / (note["id"] + ".md")] = _note_document(
                note, links[note["id"]], (*_DATES, *NOTE_AUDIT))
        # Keep the positional v2 form for unreviewed edges, including an optional rewrite digest.
        edges = [e if "review" in e else [e[k] for k in (*EDGE_KEY, "seen_text") if k in e]
                 for e in snap["edges"]]
        files[folder / "edges.yaml"] = _yaml(edges)
        files[folder / "anchors.yaml"] = _yaml(snap["anchors"])
        files[folder / "proposals.yaml"] = _yaml(_rows(
            conn, "SELECT rowid, * FROM proposals WHERE graph_id=? ORDER BY id", key))
    # v1 mirror writers check the set of keys but ignore format_version.
    # This field makes them fail before replacing or pruning any files.
    files[root / "manifest.yaml"] = _yaml(dict(format_version=version,
                                               min_writer_version=version,
                                               graphs=graphs, sequences=sequences))
    return folders, files


def _checkpoint(conn, root):
    row = conn.execute("SELECT digest FROM mirror_checkpoints WHERE directory=?", (os.path.normcase(root),)).fetchone()
    return row["digest"] if row else None


def initial_checkpoint(store, root):
    """Remember what this database looked like before its first mirrored edit.

    Never take the baseline from an unverified manifest. The digest is saved
    with the edit so a fresh CLI can retry even after a publication failure.
    """
    with closing(connect(store.db_path)) as conn:
        conn.execute("BEGIN")
        if _checkpoint(conn, root) is not None:
            return None
        graphs = _rows(conn, "SELECT * FROM graphs ORDER BY id")
        _, files = _workspace_files(conn, root, graphs)
        return os.path.normcase(root), _snapshot_digest(root, files)


def matching_mirror_revisions(store, root, previous, *, verify):
    """Observe a peer's completed publication without waiting on a busy writer."""
    if not verify and previous == {g["id"]: g["revision"] for g in store.list_graphs()}:
        return None
    if not root.is_dir():
        raise MirrorDivergenceError("Archive directory is missing.")
    with publication_lock(root, timeout=0), closing(connect(store.db_path)) as conn:
        conn.execute("BEGIN")
        graphs = _rows(conn, "SELECT * FROM graphs ORDER BY id")
        live = {g["id"]: g["revision"] for g in graphs}
        _, files = _workspace_files(conn, root, graphs)
        _, removed, changed, disk = _archive_changes(root, files)
        if not removed and not changed:
            return live
        if disk != _checkpoint(conn, root):
            raise MirrorDivergenceError("Archive changed externally.",
                                        archive_revisions=read_archive_revisions(root), live_revisions=live)
        return None  # Local edits, such as a new proposal, can leave graph revisions unchanged.


def _export(store, root, *, graph_id=None, verify=False, mirror=False):
    root.mkdir(parents=True, exist_ok=True)
    # A queued writer must take its SQLite snapshot only once it owns the destination.
    with publication_lock(root):
        with closing(connect(store.db_path)) as conn:
            conn.execute("BEGIN")
            graphs = _rows(conn, "SELECT * FROM graphs WHERE ? IS NULL OR id=? ORDER BY id", graph_id, graph_id)
            if not graphs and graph_id is not None:
                raise DomainError("Graph not found", 404)
            folders, files = _workspace_files(conn, root, graphs)
            checkpoint = _checkpoint(conn, root) if graph_id is None else None
        live = {g["id"]: g["revision"] for g in graphs}
        _publish(root, folders.values(), files, live=live if verify else None, checkpoint=checkpoint)
        # A full manual export to an already tracked directory is also a new
        # publication. Ordinary exports to unrelated paths stay read-only in SQLite.
        if mirror or checkpoint is not None:
            digest = _snapshot_digest(root, files)
            if digest != checkpoint:
                with closing(connect(store.db_path)) as conn, write_tx(conn):
                    conn.execute("""INSERT INTO mirror_checkpoints(directory, digest) VALUES (?, ?)
                        ON CONFLICT(directory) DO UPDATE SET digest=excluded.digest""", (os.path.normcase(root), digest))
        return live


def publish_mirror(store, root, *, force=False):
    return _export(store, root, verify=not force, mirror=True)


def export_workspace(store: Store, out_dir: Path | str, *, graph_id: str | None = None,
                     check_divergence: bool = False) -> dict:
    root = Path(out_dir).resolve()
    revisions = _export(store, root, graph_id=graph_id, verify=check_divergence)
    return dict(graphs=len(revisions), directory=str(root))


def _archived_document(path, graph_id, table, version):
    text = path.read_bytes().decode("utf-8")
    links, audit = [], _DATES
    if table == "tickets":
        meta, fields = parse_ticket_md(text)
        _integer(meta["id"], 1)
        filename = f"{meta['id']:04d}.md"
    else:
        meta, fields = parse_note_md(text, reviews=version > BASE_FORMAT)
        if not isinstance(meta["id"], str) or not NOTE_ID_RE.fullmatch(meta["id"]):
            raise DomainError("Invalid note ID")
        filename = meta["id"] + ".md"
        audit = (*_DATES, *NOTE_AUDIT)
        if version == 1:
            meta.setdefault("confirmed_basis", None)
        _text_fields(meta, [k for k in NOTE_AUDIT if meta.get(k) is not None])
        if meta.get("confirmed_basis") is not None:
            basis = json.loads(meta["confirmed_basis"])
            if not isinstance(basis, dict):
                raise DomainError("Invalid confirmed basis")
            _text_fields(basis, basis)
            for name, value in basis.items():
                if name.startswith("weighed_at:"):
                    source = name.partition(":")[2]
                    if not NOTE_ID_RE.fullmatch(source) or f"challenges:{source}" not in basis:
                        raise DomainError("Missing challenge for assessment date")
                    try:
                        datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ")
                    except ValueError as exc:
                        raise DomainError("Invalid challenge assessment date") from exc
        for link in fields.pop("links"):
            if link["target_type"] == "note" and link["target_id"] == meta["id"]:
                raise DomainError("Self note link")
            links.append(dict(source_note_id=meta["id"], **link))
    if meta["graph_id"] != graph_id or path.name != filename or set(audit) - meta.keys():
        raise DomainError(f"Invalid archive metadata in {path}")
    _integer(meta["version"], 1)
    _text_fields(meta, _DATES)
    return _select(meta, (*_IDENTITY, *audit)) | fields, links


def _archived_edge(edge, version):
    if version > BASE_FORMAT and isinstance(edge, dict):
        _keys(edge, (*EDGE_KEY, "review"), ("seen_text",))
        row = edge.copy()
    elif isinstance(edge, list) and len(edge) in (2, 3):
        row = dict(zip((*EDGE_KEY, "seen_text"), edge))
    else:
        raise DomainError("Invalid ticket dependency record")
    for key in EDGE_KEY:
        _integer(row[key], 1)
    _text_fields(row, row.keys() & {"seen_text"})
    return row


def _prepare_reviews(snap, graph):
    for row in snap["edges"] + snap["note_links"]:
        if "review" not in row:
            continue
        review = row.pop("review")
        row["review_json"] = encode_review(review)
        source, target = relationship_endpoints(row)
        if (review["source_version"] > graph.target(*source)["version"] or
                review["target_version"] > graph.target(*target)["version"]):
            raise DomainError("Relationship review refers to a future version")


def _validate_anchor(row, graph_id):
    _keys(row, _ANCHOR)
    _integer(row["id"], 1)
    if row["graph_id"] != graph_id or row["target_type"] not in ("ticket", "note"):
        raise DomainError("Invalid anchor target")
    if row["target_type"] == "ticket":
        _integer(row["target_id"], 1)
    _text_fields(row, ("pinned_sha", "content_hash", "excerpt", "created_at", "verified_at"))
    anchor_spec(row)
    if not re.fullmatch(r"[0-9a-f]{40}([0-9a-f]{24})?", row["pinned_sha"]):
        raise DomainError("Invalid pinned commit")
    if row["kind"] == "file":
        if None in (row["start_line"], row["end_line"]) or not re.fullmatch(r"[0-9a-f]{64}", row["content_hash"]):
            raise DomainError("Invalid pinned file range or content hash")
    elif row["content_hash"] != row["pinned_sha"]:
        raise DomainError("Invalid commit content hash")


def _validate_proposal(row, graph_id):
    _keys(row, _PROPOSAL, ("rowid",))
    if "rowid" in row:
        _integer(row["rowid"], 1)
    _text_fields(row, ("id", "source", "operations_json", "summary", "rationale", "decision_note", "created_at"))
    _text_fields(row, [k for k in ("request_id", "result_json", "decided_at") if row[k] is not None])
    if row["graph_id"] != graph_id or row["status"] not in ("pending", "applied", "rejected", "expired"):
        raise DomainError("Invalid proposal metadata")
    _integer(row["base_revision"], 0)
    batch = json.loads(row["operations_json"])
    _keys(batch, ("operations", "versions"), ("deleted_target", "proposed_changes"))
    if batch.get("proposed_changes") is not None and not isinstance(batch["proposed_changes"], list):
        raise DomainError("Invalid proposed changes")
    if not isinstance(batch["operations"], list) or not 1 <= len(batch["operations"]) <= 100:
        raise DomainError("Invalid proposal operations")
    for op in batch["operations"]:
        if not isinstance(op, dict) or op.get("op") not in _OP_KEYS:
            raise DomainError("Invalid proposal operation")
        _keys(op, ("op", *_OP_KEYS[op["op"]]))
    if batch["versions"] is not None:
        if not isinstance(batch["versions"], dict):
            raise DomainError("Invalid proposal versions")
        for version in batch["versions"].values():
            _integer(version, 1)
    if row["result_json"] is not None and not isinstance(json.loads(row["result_json"]), dict):
        raise DomainError("Invalid proposal result")


def _read_workspace(root):
    def read(path):
        return _safe(root, path).read_bytes().decode("utf-8")

    def records(folder, name):
        data = _load(read(folder / (name + ".yaml")))
        if not isinstance(data, list):
            raise DomainError(f"Expected a list in {name}.yaml")
        return data

    manifest = _manifest(_safe(root, root / "manifest.yaml").read_bytes())
    sequences = manifest.get("sequences", {})
    _keys(sequences, (), ("tickets", "anchors"))
    tables = defaultdict(list)
    folders = _graph_dirs(root, manifest["graphs"])
    for graph in manifest["graphs"]:
        key = graph["id"]
        folder = folders[key]
        _text_fields(graph, ("name", *_DATES))
        if not graph["name"].strip():
            raise DomainError("Graph name is required")
        tables["graphs"].append(graph)
        snap = dict(tickets=[], notes=[], note_links=[], anchors=records(folder, "anchors"))
        for table in ("tickets", "notes"):
            directory = _safe(root, folder / table)
            if not directory.is_dir():
                raise DomainError(f"Missing workspace directory: {directory}")
            for path in sorted(directory.glob("*.md")):
                row, links = _archived_document(_safe(root, path), key, table, manifest["format_version"])
                snap[table].append(row)
                snap["note_links"].extend(links)
        snap["edges"] = [_archived_edge(edge, manifest["format_version"]) for edge in records(folder, "edges")]
        for row in snap["anchors"]:
            _validate_anchor(row, key)
        # The reducer checks both DAGs, same-graph targets, relation kinds and inherited groups.
        model = _Graph(snap)
        checked = model.finish()
        if checked["tickets"] != snap["tickets"]:
            raise DomainError("Invalid inherited ticket group")
        _prepare_reviews(snap, model)
        for table, rows in snap.items():
            tables["ticket_edges" if table == "edges" else table].extend(rows)
        for row in records(folder, "proposals"):
            _validate_proposal(row, key)
            tables["proposals"].append(row)
    for name, seq in sequences.items():
        _integer(seq, 0)
        if seq < max((r["id"] for r in tables[name]), default=0):
            raise DomainError("Invalid workspace sequence")
    for table, keys in (("tickets", ("id",)), ("notes", ("id",)), ("anchors", ("id",)),
                        ("proposals", ("id",)), ("ticket_edges", EDGE_KEY), ("note_links", LINK_KEY)):
        if len({tuple(r[k] for k in keys) for r in tables[table]}) != len(tables[table]):
            raise DomainError(f"Duplicate {table} record")
    return tables, sequences


def import_workspace(db_path: Path | str, in_dir: Path | str, *, replace: bool = False) -> dict:
    try:
        tables, sequences = _read_workspace(Path(in_dir).resolve())
        with closing(connect(init_db(Path(db_path)))) as conn, write_tx(conn):
            occupied = conn.execute("""SELECT EXISTS(SELECT 1 FROM graphs WHERE id!='default') OR
                EXISTS(SELECT 1 FROM tickets) OR EXISTS(SELECT 1 FROM notes) OR EXISTS(SELECT 1 FROM proposals)""").fetchone()[0]
            if occupied and not replace:
                raise DomainError("Target database is not empty; pass replace=True to overwrite", 409)
            if any("review_json" in row for table in ("ticket_edges", "note_links") for row in tables[table]):
                enable_relationship_reviews(conn)
            conn.execute("PRAGMA defer_foreign_keys=ON")
            # Local checkpoints and retired IDs belong to the replaced workspace.
            conn.execute("DELETE FROM mirror_checkpoints")
            conn.execute("DELETE FROM retired_notes")
            conn.execute("DELETE FROM graphs")
            conn.execute("DELETE FROM sqlite_sequence WHERE name IN ('tickets','anchors')")
            for table in ("graphs", "tickets", "notes", "ticket_edges", "note_links", "anchors", "proposals"):
                for row in tables[table]:
                    _insert(conn, table, row)
            for name, seq in sequences.items():
                conn.execute("DELETE FROM sqlite_sequence WHERE name=?", (name,))
                conn.execute("INSERT INTO sqlite_sequence VALUES (?, ?)", (name, seq))
            rebuild_fts(conn)
    except (OSError, ValueError, KeyError, TypeError, sqlite3.IntegrityError) as exc:
        raise DomainError(f"Invalid workspace: {exc}") from exc
    return {table: len(rows) for table, rows in tables.items()}
