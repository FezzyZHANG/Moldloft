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

## One graph, three perspectives

Start with **全量** (All) or choose a perspective for the question at hand.
The graph and table share your selection as you switch.

| Perspective | Question | What to look for |
| --- | --- | --- |
| **知识** (Knowledge) | What do we believe, and what could change our minds? | Choose **命题** (Claims) to trace a claim to its evidence. Open a folded argument to read the reasoning and review its conclusion link. |
| **产品** (Product) | What should someone experience, and at what cost? | Designs, decisions and open questions stand out. Smaller cards show their sources. |
| **工程** (Engineering) | What can we do next, and what stands in the way? | **仅工单** (Tickets only) shows tickets and dependencies by default. Choose **执行相关** to see related notes. |

To show a design in Product, start a general note's title with `Design · ` or
`设计 · ` followed by the design name. The note keeps its original type.
Likewise, folding an argument keeps the original `inference` and its links intact.

## Proposal for the next major version

### From a need to a design

In the proposed workflow, you explore a need in Codex. An agent brings the
goal, alternatives and tradeoffs into Moldloft as a design. You decide what
to try before the agent breaks it into tickets. Objections that could change
that decision should stay visible across perspectives.

### When does reasoning need its own item?

We propose keeping a reason on the link it explains. Give an argument its
own note when its premises need to be reviewed together or when the argument
will be reused.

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

Open <http://127.0.0.1:8791> and select **图谱** (Graph).
[Try the four views](docs/v2-guide.md#try-the-four-views). Press Ctrl+C to
discard the demo.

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
