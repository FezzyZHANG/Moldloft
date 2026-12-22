# Moldloft

**English** · [简体中文](README.zh-CN.md) · [Quick start](#install-and-run) · [User guide](docs/v2-guide.md)

Moldloft is a local workbench for people and agents. It connects what a team
knows, why it made a decision and which work depends on it.

**Today**, v2 (`0.3.0a1`) stores notes, tickets, Git anchors and proposals in
one SQLite database. The workbench has a Chinese interface and accepts content
in English and Chinese.

## Proposal for the next major version

### One graph, three perspectives

What deserves attention depends on the question you are trying to answer.

| Perspective | Focus | Question |
| --- | --- | --- |
| Knowledge | Claim | What do we believe, and what could change our minds? |
| Product | Design | What should someone experience, and at what cost? |
| Engineering | Ticket | What can we do next, and what stands in the way? |

Explore a need in Codex. An agent brings the goal, alternatives and tradeoffs
into Moldloft as a design. You choose what to try. The agent can then break
that choice into tickets. Switching perspectives keeps your place and leaves
critical objections visible.

### What belongs on the graph?

Give an idea its own node when it deserves independent review or reuse.
Keep the details together in a readable document.

Relationships can have their own state. A team might accept a study as
evidence about the stations it tested and dispute its use for unseen stations.
Each judgment belongs to the link, along with its reasoning and the versions
reviewed. Keep a joint argument intact when it depends on several premises.

### English-first notes, bilingual conversations

Speak or write in English, Chinese or both. Treat speech transcripts as drafts.
Agents should fix obvious grammar and recognition errors, ask when different
readings would change the work, and challenge claims that go beyond the evidence.

The clarified English note in SQLite is the shared source for engineering
and agent collaboration. Readers can propose corrections in either language.

Use reviewed translations for interface labels. A client could use a small
model to draft Chinese titles and summaries on demand. Each translation
belongs to the same note and source revision. Editing can continue during
translation. A late result must never overwrite newer text or human corrections.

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

Stop all writers and back up older databases before opening them. The first
open upgrades schema 1 or 2 to schema 3 in place.
[Markdown and YAML archives](docs/v2-guide.md#export-and-restore)

### Development checks

Install with `python -m pip install -e ".[dev]"` and run the
[Python and Node tests](docs/v2-guide.md#development-checks).

[Architecture](ARCHITECTURE.md) · [Workbench design](DESIGN.md) · [UI 设计指北](docs/UI-GUIDE.md) · [MCP](MCP.md) · [Changelog](CHANGELOG.md) · [Development contract](AGENTS.md)
