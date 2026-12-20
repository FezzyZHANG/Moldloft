# Moldloft Development Contract

Moldloft combines a local execution graph, exploration notebook, and Git workbench.

## Project Invariants

- One SQLite database owns workspace state (stdlib `sqlite3`, WAL, foreign keys, FTS5).
  No dual-store 2PC, embedded LLMs, or background translation daemons.
- Containment and dependency are independent DAGs. `A -> B` means B depends on A.
  Only `done` satisfies a blocker. Notes and links never block work or change ticket status.
- Unconfirmed or changed inputs raise downstream review hints. Challenges notify only their target.
  Agent-only rewrite notices reach direct dependents and go further only when those are revised.
- Git anchors pin ticket or note evidence with a hash and bounded excerpt.
  Drift checks are read-only. Only humans re-anchor after review.
- MCP exposes only bounded reads, Git verification, and `propose_changes`.
  Preview proposals on the graph. Apply in one SQLite transaction after explicit human approval.

See [ARCHITECTURE.md](ARCHITECTURE.md) for review propagation and Git verification details.

## Engineering Principles

- Favor correctness, readability, and low maintenance.
- Minimize cognitive complexity. Justify each new concept, dependency, state, setting, or abstraction.
- Prefer deletion and simplification. Avoid speculative features and compatibility shims.
- Define each business rule once, independent of transport and UI.
- Make state ownership, side effects, and failures explicit. Never hide errors or data loss.
- Fix root causes without unrelated changes.
- Preserve user data and documented contracts. Provide migration guidance for breaking changes.
- Test behavior and invariants. Add regression tests for fixes and update affected docs.

## Runtime

- Python 3.10+ with only `pyproject.toml` runtime dependencies. Node is for JS tests only.
- Use `Path(__file__)` for assets. Require explicit external DB and repo paths.
  Never auto-discover parent checkouts or `.env`. Use explicit UTF-8 and LF per `.gitattributes`.
- Use vanilla ES modules without a build step. Preserve vendored ELK bytes and notices.
- Attention-based saves must wait for IME composition and keep failed or conflicting drafts visible.

## Verification

Run from the repository root with temporary databases and Git fixtures. Never touch user data.

```text
.\.venv\Scripts\python.exe -B -m unittest discover -s tests -v
node --test tests/*.test.mjs
git diff --check
```
