# Moldloft

**English** · [简体中文](README.zh-CN.md) · [Quick start](#install-and-run) · [User guide](docs/v2-guide.md)

Moldloft is a local workbench for people and agents. It connects what a team
knows, why it made a decision and which work depends on it.

**Today**, v2 (`0.3.0a1`) stores notes, tickets, Git anchors and proposals in
one SQLite database. The workbench has a Chinese interface and accepts content
in English and Chinese.

Each note link and ticket dependency starts at **默认认可** (accepted by
default), with no saved judgment. Click a single link to accept, dispute
or reject it and add an optional reason. These judgments leave evidence
checks and ticket readiness unchanged.

When either endpoint changes version, the saved judgment is marked
**需复核**. Click the **关系待核对** count in the graph footer to review
disputed, rejected or stale links in this view.

## Proposal for the next major version

### One graph, three perspectives

We propose adding Product alongside Knowledge and Engineering. The question
you want to answer determines what comes first.

| Perspective | Focus | Question |
| --- | --- | --- |
| Knowledge | Claim | What do we believe, and what could change our minds? |
| Product | Design | What should someone experience, and at what cost? |
| Engineering | Ticket | What can we do next, and what stands in the way? |

Explore a need in Codex. An agent would bring the goal, alternatives and
tradeoffs into Moldloft as a design. You decide what to try before the agent
breaks it into tickets. Switching perspectives would keep your place and
leave critical objections visible.

### When does reasoning need its own item?

An `inference` already lets you review an argument whose premises must hold
together. We propose keeping a reason on the link it explains unless the
argument needs independent review or reuse. Related details can stay together
in one readable note.

### English-first notes, bilingual conversations

We propose keeping the clarified English note in SQLite as the shared source
for engineering and agent collaboration. Speak, write and suggest corrections
in English, Chinese or both. Agents should treat transcripts as drafts, fix
obvious grammar and recognition errors, ask when different readings would
change the work and challenge claims that go beyond the evidence.

Interface labels would use reviewed translations. A client could ask a small
model to draft Chinese titles and summaries on demand. Each translation would
belong to the same note and English revision. Editing could continue during
translation without a late result overwriting newer text or human corrections.

## Install and run

From a source checkout, use Python 3.10+ with SQLite FTS5. The current
research demo runs in a temporary workspace with synthetic data.

**macOS or Linux**

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -e .
moldloft demo --research
```

**Windows PowerShell**

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e .
moldloft demo --research
```

Open <http://127.0.0.1:8791>. In **图谱** (Graph), switch between **全量**
(All), **知识** (Knowledge) and **工程** (Engineering).
[Follow the demo](docs/v2-guide.md#try-the-three-views). Press Ctrl+C to discard it.

For a persistent workspace, [back up any older database](#export-and-restore)
first. Run `moldloft serve` and open <http://127.0.0.1:8787>.
[Workspace settings](docs/v2-guide.md#locate-the-workspace-and-repositories) · [Connect an MCP client](docs/v2-guide.md#connect-an-mcp-client)

### Verify a claim against Git

`moldloft verify` checks saved references against a configured checkout.
[Git anchors and verification](docs/v2-guide.md#verify-a-claim-against-git)

### Export and restore

Before upgrading, stop all writers and back up the database and its mirror.
Opening schema 1 or 2 upgrades it to schema 3. Saving or importing the first
relationship judgment upgrades the database to schema 4. Older builds cannot
open it. Exports containing judgments use format 3. Other exports use format 2.
[Markdown and YAML archives](docs/v2-guide.md#export-and-restore)

### Development checks

Install with `python -m pip install -e ".[dev]"` and run the
[Python and Node tests](docs/v2-guide.md#development-checks).

[Architecture](ARCHITECTURE.md) · [Workbench design](DESIGN.md) · [UI 设计指北](docs/UI-GUIDE.md) · [MCP](MCP.md) · [Changelog](CHANGELOG.md) · [Development contract](AGENTS.md)
