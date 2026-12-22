"""Validation for judgments on individual, persisted relationships."""

from datetime import datetime
import json

from .errors import DomainError
from .reducer import EDGE_KEY, LINK_KEY, NOTE_ID_RE, NOTE_RELATIONS, SUMMARY_LIMIT


def _positive(value):
    return type(value) is int and 0 < value <= 2**63 - 1


def relationship_key(link):
    """Return server-owned columns. Containment and visual shortcuts have no review."""
    if isinstance(link, dict) and link.keys() == set(EDGE_KEY):
        if all(_positive(v) for v in link.values()):
            return EDGE_KEY
    if isinstance(link, dict) and link.keys() == set(LINK_KEY):
        source, relation, kind, key = (link[k] for k in LINK_KEY)
        if isinstance(source, str) and NOTE_ID_RE.fullmatch(source) and relation in NOTE_RELATIONS:
            if kind == "ticket" and _positive(key):
                return LINK_KEY
            if kind == "note" and isinstance(key, str) and NOTE_ID_RE.fullmatch(key):
                return LINK_KEY
    raise DomainError("Invalid relationship key")


def encode_review(review):
    """Use the same validation for a live review and a restored archive."""
    if not isinstance(review, dict) or review.keys() != {
            "state", "rationale", "source_version", "target_version", "reviewed_at"}:
        raise DomainError("Invalid relationship review")
    if review["state"] not in ("accepted", "disputed", "rejected"):
        raise DomainError("Invalid relationship review state")
    if not isinstance(review["rationale"], str) or len(review["rationale"]) > SUMMARY_LIMIT:
        raise DomainError(f"Invalid rationale (maximum {SUMMARY_LIMIT} characters)")
    if not _positive(review["source_version"]) or not _positive(review["target_version"]):
        raise DomainError("Invalid relationship review versions")
    stamp = review["reviewed_at"]
    try:
        if not isinstance(stamp, str) or len(stamp) != 20:
            raise ValueError()
        datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ")
    except ValueError as exc:
        raise DomainError("Invalid relationship review timestamp") from exc
    return json.dumps(review, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
