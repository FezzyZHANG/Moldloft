"""Review records for knowledge notes. Reading a graph never acknowledges inputs."""

from collections import defaultdict
from hashlib import sha256
import json

from .errors import DomainError

# A person stands behind these kinds by choosing this state. Confirming records
# the text and inputs in view, so that a later change asks for another look.
CONFIRMED = {"assumption": "adopted", "claim": "supported", "inference": "accepted"}
# A note in one of these states has had its final verdict and needs no review itself.
CONCLUDED = ("refuted", "retired", "rejected", "superseded")


def digest(text):
    return sha256(json.dumps(text, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


def body_hash(title: str, body: str) -> str:
    return digest([title, body])


def inputs_for(links, notes):
    """Map each note to what bears on it, as {"relation:source": fingerprint}."""
    inputs = defaultdict(dict)
    for source, relation, target, key in links:
        note = notes[source]
        if target != "note" or relation not in ("assumes", "supports", "challenges") or not note["in_graph"]:
            continue
        # A premise or argument has a confirmation of its own, which flags its edits.
        # Evidence has none, and a challenge must be weighed again when it changes.
        own = note["kind"] in CONFIRMED and relation != "challenges"
        inputs[key][f"{relation}:{source}"] = "" if own else f"{note['state']}:{body_hash(note['title'], note['body'])}"
    return inputs


def _basis(row):
    return json.loads(row.get("confirmed_basis") or "{}")


def _encode(basis):
    return json.dumps(basis, sort_keys=True, separators=(",", ":"))


def keep_challenge_reviews(row):
    """Withdrawing support for a statement need not forget the evidence already read."""
    reviews = {k: v for k, v in _basis(row).items() if k.startswith(("challenges:", "weighed_at:"))}
    return _encode(reviews) if reviews else None


def _challenges(row, current):
    if row["kind"] in CONFIRMED and row["state"] not in CONCLUDED:
        for key, mark in current.items():
            if key.startswith("challenges:") and mark.partition(":")[0] not in CONCLUDED:
                yield key, mark


def confirm_inputs(row, current, reviewed_at):
    """A full confirmation covers the final batch. Recording a dispute only weighs challenges."""
    seen = _basis(row)
    basis = {} if row["state"] == "contested" else current.copy()
    for key, mark in _challenges(row, current):
        basis[key] = mark
        when = "weighed_at:" + key.partition(":")[2]
        if seen.get(key) != mark:
            basis[when] = reviewed_at
        elif when in seen:  # Older snapshots can lack an assessment date.
            basis[when] = seen[when]
    row["confirmed_basis"] = _encode(basis)


def _unadmitted(row, seen, current):
    """Only direct evidence can await admission. An inference requires all its inputs."""
    if row["kind"] in ("claim", "assumption") and row["state"] == CONFIRMED[row["kind"]]:
        return {k for k, v in current.items() if k.startswith("supports:") and v and k not in seen}
    return set()


def review_input(row, current, action, source, reviewed_at):
    """Change exactly one receipt, without confirming the text, other inputs or rewrites."""
    if not row["in_graph"]:
        raise DomainError("The review target is off the graph")
    seen = _basis(row)
    if action == "basis_accept":
        key = "supports:" + source
        if key not in _unadmitted(row, seen, current) or not current[key].startswith("recorded:"):
            raise DomainError("Expected pending direct evidence", 409)
    else:
        key = "challenges:" + source
        if key not in dict(_challenges(row, current)) or current[key] == seen.get(key):
            raise DomainError("Expected an unreviewed challenge", 409)
        seen["weighed_at:" + source] = reviewed_at
    seen[key] = current[key]
    row["confirmed_basis"] = _encode(seen)


def _changed_inputs(kind, seen, current):
    # All inputs to an argument are required. For older direct premise links,
    # make withdrawal visible without changing the semantics of assumption chains.
    required = ("assumes:", "supports:") if kind == "inference" else ("assumes:",)
    keys = seen.keys() | current.keys() if kind == "inference" else seen.keys()
    changed = {k for k in keys if k.startswith(required) and seen.get(k) != current.get(k)}
    if kind != "inference":
        old = {k for k in seen if k.startswith("supports:")}
        new = {k for k in current if k.startswith("supports:")}
        # Losing one of several alternatives is fine. Edits to a retained source still deserve a look.
        changed.update(k for k in old & new if seen[k] != current[k] and not current[k].startswith("superseded:"))
        if not new:
            changed.update(old)
    return {k.partition(":")[2] for k in changed}


def annotate_inputs(row, current):
    """Attach local cues and return changed inputs and links excluded from reliance."""
    seen = _basis(row)
    pending = _unadmitted(row, seen, current)
    row["pending_supports"] = sorted(k.partition(":")[2] for k in pending if current[k].startswith("recorded:"))
    challenges = dict(_challenges(row, current))
    row["open_challenges"] = sorted(
        k.partition(":")[2] for k, mark in challenges.items() if seen.get(k) != mark)
    row["challenge_reviews"] = {
        k.partition(":")[2]: seen.get(k.replace("challenges:", "weighed_at:"))
        for k, mark in challenges.items() if seen.get(k) == mark}
    confirmed = row["state"] == CONFIRMED.get(row["kind"])
    active = {k: v for k, v in current.items() if k not in pending}
    changed = _changed_inputs(row["kind"], seen, active) if confirmed else set()
    row["adoption_stale"] = confirmed and (
        bool(changed) or row.get("adopted_body_hash") != body_hash(row["title"], row["body"]))
    return changed, pending


def standing_support(target, sources):
    """Choose the supporting notes whose condition still matters to the target."""
    kind, state = target.get("kind"), target.get("state")
    if kind == "inference":  # Once accepted, its recorded basis tracks withdrawn evidence.
        return [s for s in sources if state != "accepted" or s["state"] == "recorded"]
    valid = [s for s in sources if s["state"] in ("accepted", "recorded")]
    if valid or kind != "claim" or state == "supported":
        return valid or sources
    return [s for s in sources if s["state"] not in CONCLUDED]
