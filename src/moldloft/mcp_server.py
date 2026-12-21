"""Bounded agent reads and human-reviewed proposals over HTTP or stdio."""

from collections import Counter
import json
import os
from typing import Literal

from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from pydantic import StrictInt

from .config import resolve_allowed_hosts
from .errors import DomainError
from .store import Store, _limit

MAX_BYTES = 60_000
_PAYLOAD_BYTES = MAX_BYTES - 256  # Reserve the JSON-RPC envelope.
_RECEIPT_LISTS = ("operations", "changes")


def _size(value):
    return len(json.dumps(value, ensure_ascii=False).encode("utf-8"))


def _encoded_size(result):
    # Budget for both structuredContent and FastMCP's escaped, indented text copy.
    return _size(result) + _size(json.dumps(result, ensure_ascii=False, indent=2))


def _fit(value, budget):
    """Keep whole list entries and fit a single oversized document field by field."""
    if _size(value) <= budget:
        return value
    if isinstance(value, dict):
        # Reserve each field's empty value so a long body cannot hide IDs or list keys.
        result = {k: type(v)() if isinstance(v, (dict, list, str)) else v for k, v in value.items()}
        room = budget - _size(result)
        if room < 0:
            return {}
        for key, child in value.items():
            previous = _size(result[key])
            result[key] = _fit(child, room + previous)
            room -= _size(result[key]) - previous
        return result
    if isinstance(value, list):
        result = []
        used = 2
        for entry in value:
            used += _size(entry) + (2 if result else 0)
            if used > budget:
                break
            result.append(entry)
        return result
    if isinstance(value, str):
        if budget < _size("…"):
            return ""
        low, high = 0, len(value)
        while low < high:
            mid = (low + high + 1) // 2
            if _size(value[:mid] + "…") <= budget:
                low = mid
            else:
                high = mid - 1
        return value[:low] + "…"
    return None


def _bounded(**fields):
    budget = _PAYLOAD_BYTES
    size = _size(fields)
    while True:
        truncated = size > budget
        result = dict(_fit(fields, budget) if truncated else fields, truncated=truncated)
        encoded = _encoded_size(result)
        if encoded <= _PAYLOAD_BYTES:
            return result
        budget = min(budget - 1, int(min(size, budget) * _PAYLOAD_BYTES / encoded))


def _page_prefix(count, build):
    """Fit a prefix without clipping a row or the continuation needed to read the rest."""
    best = None
    low, high = 0, count
    while low < high:
        # Grow from one row to avoid serializing a large batch on every page.
        size = min(max(1, 2 * low), (low + high + 1) // 2)
        page = build(size)
        if _encoded_size(page) <= _PAYLOAD_BYTES:
            best, low = page, size
        else:
            high = size - 1
    return best


def _page_position(cursor, prefix, total):
    if cursor is None:
        return 0, 0
    try:
        index, offset = map(int, cursor.removeprefix(prefix).split(":", 2))
    except ValueError:
        raise DomainError("Invalid proposal cursor") from None
    if cursor != f"{prefix}{index}:{offset}" or not 0 <= index < total or offset < 0:
        raise DomainError("Invalid proposal cursor")
    return index, offset


def _proposal_page(proposal, section, cursor, limit):
    result = proposal["result"]
    rows = result.get(section) if result is not None else None
    if not isinstance(rows, list):
        raise DomainError(f"No applied {section} recorded for this proposal")
    count = len(rows) if limit is None else _limit(limit)
    prefix = f"{proposal['id']}:{section}:"
    index, offset = _page_position(cursor, prefix, len(rows))

    def page(items, end, position=0, fragment=None):
        return dict(proposal_id=proposal["id"], graph_id=proposal["graph_id"], status=proposal["status"],
                    revision=result.get("revision"), section=section, total=len(rows), offset=index,
                    items=items, fragment=fragment, truncated=False,
                    next_cursor=f"{prefix}{end}:{position}" if end < len(rows) else None)

    if not rows:
        empty = page([], 0)
        if _encoded_size(empty) > _PAYLOAD_BYTES:
            raise DomainError("Proposal page metadata exceeds the MCP response budget")
        return empty
    if not offset:
        whole = _page_prefix(min(count, len(rows) - index),
                             lambda n: page(rows[index:index + n], index + n))
        if whole is not None:
            return whole

    # One operation or diff can exceed a complete reply. Split its JSON by
    # Unicode character, and finish that row before returning any later ones.
    text = json.dumps(rows[index], ensure_ascii=False, separators=(",", ":"))
    if offset >= len(text):
        raise DomainError("Invalid proposal cursor")

    def part(n):
        end = offset + n
        last = end == len(text)
        fragment = dict(offset=offset, text=text[offset:end], last=last)
        return page([], index + 1 if last else index, 0 if last else end, fragment)

    chunk = _page_prefix(len(text) - offset, part)
    if chunk is None:
        raise DomainError("Proposal page metadata exceeds the MCP response budget")
    return chunk


def create_mcp(store: Store, *, allowed_hosts: list[str] | None = None) -> FastMCP:
    hosts = resolve_allowed_hosts(allowed_hosts)
    security = TransportSecuritySettings(allowed_hosts=hosts, allowed_origins=[
        f"{scheme}://{host}" for host in hosts for scheme in ("http", "https")])
    mcp = FastMCP("Moldloft", json_response=True, stateless_http=True, streamable_http_path="/mcp",
                  transport_security=security, instructions=(
                      "One SQLite workspace holds independent graphs. A -> B means B depends on A. "
                      "Only done satisfies a blocker. Notes include claim and inference. An inference supports "
                      "or challenges a claim. A claim uses assumes for dependent work and tested_by for tests. "
                      "Use relates for quick associations. Route a claim's premises through an inference. "
                      "Propose basis_accept for pending_supports or challenge_ack for open_challenges, "
                      "specifying note_id and source_note_id. Each reviews just one source and "
                      "expires only if the target or source changes. "
                      "Review hints never block execution. upstream_changes lists direct premises, arguments or "
                      "blockers rewritten since an item last took them into account. Check the item, revise it only "
                      "if the rewrite forces a change, and add upstream_ack for it to the same batch. "
                      "Verify pinned Git anchors for live drift. Submit proposals against a graph revision. "
                      "Read get_proposal with section='summary' first, then page applied operations or changes. "
                      "Only a human can approve and apply them in the workbench."))

    @mcp.tool()
    def list_graphs() -> dict:
        """List graph IDs, revisions, item counts and pending review counts."""
        return _bounded(graphs=store.graph_summaries())

    @mcp.tool()
    def get_ready_work(graph_id: str = "default", limit: int = 50) -> dict:
        """List open tickets whose blockers are done, with assumptions, review hints and upstream rewrites."""
        limit = _limit(limit)
        snap = store.snapshot(graph_id)
        counts = Counter(a["target_id"] for a in snap["anchors"] if a["target_type"] == "ticket")
        keys = ("id", "title", "status", "ready", "priority", "version", "parent_id", "group_name",
                "blockers", "review_notes", "upstream_changes", "assumptions")
        tickets = [dict({k: t[k] for k in keys}, anchor_count=counts[t["id"]])
                   for t in snap["tickets"] if t["ready"]][:limit]
        return _bounded(graph_id=graph_id, revision=snap["revision"], tickets=tickets)

    @mcp.tool()
    def get_item(target: str, graph_id: str | None = None, include_drift: bool = False) -> dict:
        """Read a ticket or note with its neighbors and saved anchors. Optionally verify live Git drift."""
        result = store.get_item(target, graph_id)
        if include_drift:
            result["drift"] = store.verify_ground_truth(result["graph_id"], target)
        return _bounded(**result)

    @mcp.tool()
    def search(query: str, graph_id: str = "default", kind: str | None = None, limit: int = 30) -> dict:
        """Search tickets and notes by full text, substring or ID."""
        return _bounded(results=store.search(query, graph_id, kind, limit))

    @mcp.tool()
    def verify_ground_truth(graph_id: str = "default", target: str | None = None) -> dict:
        """Compare pinned Git evidence to the checkout without changing any pins."""
        results = store.verify_ground_truth(graph_id, target)
        return _bounded(summary=dict(Counter(r["status"] for r in results)), results=results)

    @mcp.tool()
    def propose_changes(operations: list[dict], base_revision: int, summary: str, rationale: str,
                        graph_id: str = "default", request_id: str | None = None) -> dict:
        """Queue an atomic batch for human review. Write a short diff brief for the reviewer.

        In summary, name the affected items and what would change. In rationale, explain why,
        the impact, and any risks or unverified assumptions. Distinguish proposed changes from
        verified facts. Leave raw patches in Git or your harness. Reuse request_id to retry the
        same submission.
        """
        p = store.submit_proposal(operations, base_revision=base_revision, summary=summary, rationale=rationale,
                                  graph_id=graph_id, request_id=request_id)
        return dict(proposal_id=p["id"], graph_id=p["graph_id"], status=p["status"])

    @mcp.tool()
    def get_proposal(proposal_id: str, section: Literal["summary", "operations", "changes"] | None = None,
                     cursor: str | None = None, limit: StrictInt | None = None) -> dict:
        """Use section="summary" for the decision, receipt metadata and applied row counts.

        Read applied "operations" and "changes" separately. Pass next_cursor back as cursor
        with the same ID and section until null. Optional limit caps rows per page (1–1000).
        If fragment is present, join successive fragment.text values through fragment.last
        and parse the joined JSON as one row. Omitting section keeps the original bounded
        result, which can be truncated.
        """
        p = store.get_proposal(proposal_id)
        if section in _RECEIPT_LISTS:
            return _proposal_page(p, section, cursor, limit)
        if cursor is not None or limit is not None:
            raise DomainError("Specify operations or changes to use cursor or limit")
        fields = {k: p[k] for k in (
            "graph_id", "status", "created_at", "decided_at", "summary", "rationale", "decision_note", "result")}
        if section is None:
            return _bounded(proposal_id=p["id"], **fields)
        result = p["result"]
        counts = {}
        for key in _RECEIPT_LISTS:
            rows = result.get(key) if result is not None else None
            counts[key] = len(rows) if isinstance(rows, list) else None
        if result is not None:
            fields["result"] = {key: value for key, value in result.items() if key not in counts}
        return _bounded(proposal_id=p["id"], section=section, counts=counts, **fields)

    return mcp


def run_stdio(store: Store) -> None:
    create_mcp(store).run(transport="stdio")
