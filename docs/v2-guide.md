# Moldloft v2 user guide

[English overview](../README.md) · [简体中文概览](../README.zh-CN.md)

Moldloft `0.3.0a1` is a local workbench for ticket dependencies, exploration
notes and Git evidence. Each graph has its own tickets, notes, anchors and
proposal queue. One SQLite database holds the workspace. Run the commands
in this guide from the repository root. The workbench uses Chinese labels.

[Installation](#install-and-run) · [Workspace settings](#locate-the-workspace-and-repositories) · [Research demo](#try-the-four-views) · [CLI](#create-and-edit-items-from-the-cli) · [Git](#verify-a-claim-against-git) · [Archives](#export-and-restore) · [MCP](#connect-an-mcp-client) · [Migration](#migrate-a-legacy-tickets-workspace)

## Install and run

From a source checkout, use Python 3.10+ with SQLite FTS5. Git is needed to
pin and verify anchors and to run the demo. The following commands use PowerShell.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e ".[dev]"
moldloft demo
```

On macOS or Linux, activate with `source .venv/bin/activate`. Use
`python -m pip install -e .` for the runtime dependencies alone.

Open `http://127.0.0.1:8791` for the demo, or use `moldloft demo --port PORT`. It creates
a temporary database and Git checkout with fresh, moved and drifted anchors.
Ctrl+C ends the demo and removes its workspace. For persistent work, run

```shell
moldloft serve
```

Opening `http://127.0.0.1:8787` loads the interface and layout worker from the
installed package. Running `moldloft` alone also starts `serve`.

| Serve option | Behavior |
| --- | --- |
| `--host HOST` | Bind to this address. Default is `127.0.0.1`. |
| `--listen` | Bind to `0.0.0.0`, overriding `--host`. LAN clients use the server's LAN address. |
| `--port PORT` | Listen on this port. Default is 8787. |
| `--reload` | Enable Uvicorn's development reloader. Default is off. |
| `--input MODE` | Choose `auto`, `mouse` or `touch`. Default is `MOLDLOFT_INPUT`, else `auto`. See [touch input](../DESIGN.md#touch-input). |

For LAN access (REST, workbench and MCP), set `MOLDLOFT_ALLOWED_HOSTS` (or
`MOLDLOFT_MCP_ALLOWED_HOSTS`) to the comma-separated host and port values
clients use. Loopback hosts (`localhost:*`, `127.0.0.1:*`, `[::1]:*`) and an
explicit non-wildcard `--host` bind are always allowed. See the [LAN example](../MCP.md#connect).

## Locate the workspace and repositories

| Setting | Value |
| --- | --- |
| `--db PATH` or `MOLDLOFT_DB` | Path to the workspace database |
| `--repos FILE` or `MOLDLOFT_REPOS` | Path to a UTF-8 JSON object mapping repository names to absolute checkout paths or objects with `path` and optional `exclude` |
| `--repo NAME=PATH` | Repeatable checkout mapping. An explicit path overrides the configured checkout path and retains its exclusions |
| `--mirror DIR` or `MOLDLOFT_MIRROR` | Optional one-way Markdown/YAML archive mirror kept synchronized automatically after committed SQLite writes |
| `--graph ID` | Select a graph for item and anchor commands. Default is `default`. Export scope is described below. |
| `MOLDLOFT_ENV_FILE` | Path to an optional file of `KEY=VALUE` assignments. Existing environment variables take precedence |

Shared options may go before or after the command. Database and repository-file
flags take precedence over their environment variables. The database defaults
to `%LOCALAPPDATA%\Moldloft\moldloft.db` on Windows (falling back to
`~/AppData/Local/Moldloft/moldloft.db`) and `~/.local/share/moldloft/moldloft.db`
elsewhere. When a command falls back to this default, it prints an `info:` line
to standard error naming the database, so a missing workspace binding is not silent. For example, save this mapping as `repos.json`, substituting your
checkout paths.

```json
{
  "app": "C:/work/app",
  "docs": {"path": "C:/work/docs", "exclude": ["generated/", "internal/draft.md"]}
}
```

Run `moldloft serve --repos repos.json` to use it once, or set
`$env:MOLDLOFT_REPOS = (Resolve-Path ./repos.json).Path` in PowerShell to use
the mapping across CLI commands. Exclusions are case-insensitive,
repository-relative paths. A trailing slash matches files under that directory.
Other entries match the exact path and its descendants. Pinning, verification
and suggestions respect the same rules.

## Start with the project overview

The root URL opens the overview (**全景**). Pick a group on the map to focus
on its work and directly linked notes. Open an item to read it. Pin it to the
overview (**固定到全景**) to keep one bookmark per graph in this browser.
The handoff action (**整理交接**) prepares a short,
editable excerpt from the current scope. Copy it when you are ready.
Nothing is sent automatically.

**图谱** opens the dependency graph, and **表格** opens the item table.
The selected card floats highest. Active work, open questions and items
awaiting review stand above ordinary references. Move the mouse to see
the glass catch the light and the connectors follow their cards. Zoom in
to see the grid subdivide around the pointer.

Existing graph and item links still open the workbench directly. Use the
sliders menu for graph management, themes, **实时动效**, **交互音效** and
anchor checks. After the first click or key press, move the pointer over a
ticket and a note to hear the difference. Choose **试听** to check the volume.
Sound and motion have independent switches in this browser. The sound
slider starts at −12 dB. Quieter settings add a little bass, and louder
settings soften it. Hover and click pitches follow ticket and note states.
Gray notes use a short paper contact. Yellow stripes on a note flag a stale
confirmation without changing its pitch. Four corners mark selection.
Endfield draws on stacked fourths and Loft and Monokai on B6.
The [mix](UI-GUIDE.md#工单和笔记的色条与音高) widens the intervals for tickets.
The inbox holds pending proposals. **新建** creates a ticket, note, claim
or inference.

## Try the four views

Run `moldloft demo --research` and open <http://127.0.0.1:8791>. The station
study uses synthetic results and a temporary database. It needs no checkout
mapping. Stopping the demo discards edits. The original `moldloft demo`
still demonstrates Git verification.

The graph and table share the same data. The inspector keeps your selection
as you switch views.

1. Open **图谱** and select **校正也能改善新站的预测** in **全量** (All).
   Find the inference card **将实验 A 的表现外推到新站** behind this claim.
2. In **产品** (Product), find **校正能迁移到新站吗？** beside the claim.
   Designs, decisions and open questions stand out above their directly
   linked sources. To show a design, start a general note's title with
   `Design · ` or `设计 · `. The prefix affects only the Product view.
3. **工程** (Engineering) starts with **仅工单** (tickets only). Choose
   **执行相关** and click the dashed **经论证** connection to open the
   inference. **全部关联** shows all notes linked directly to tickets.
4. In **知识** (Knowledge), choose **命题**. The two **共同支持** paths
   show how the measurement and the station-split assumption work together.
   Click either path to read the same argument and inspect its link to the
   claim. Close the dialog. **全部知识** restores all note kinds.

Now review the evidence in **知识**.

1. Select **已有站点的预测得到改善**. Expand **待纳入依据** to read the later
   station-by-station calculation. Choose **纳入依据** to include it in future
   checks. Its dashed link becomes a double line.
2. Select **校正也能改善新站的预测**. Expand **反证待评估** and choose
   **标为已评估**. The claim stays supported. The same audit still awaits
   review on **训练站与测试站互不重合**. Open the pending proposal there
   and review its effect before applying it.
   Rejecting the station-split premise raises review hints for the inference,
   claim, figure and abstract. The original measurement remains available.
3. In the claim inspector, **新建验证工单** creates a test that can run even if
   the claim is in doubt. **添加支持论证** opens a new supporting argument.

The URL keeps the view, range and local neighborhood. Older Knowledge links
with `scope=decisions` or `scope=open` now open **产品**.

## Plan and explore

Switch graphs in the top bar. Select a ticket or note to read it. Choose
**编辑** for fields and relation management, or **局部图谱** to pin that
item as the center. In this local view, hover over a card or focus it with
the keyboard to highlight its neighbors temporarily. Select any neighbor
to inspect it while keeping the same center. Change direction
or depth to explore from the original center. **还原视角** returns to the
previous view and keeps the last item selected. Switch to **工程 → 仅工单**
with a note pinned to see its linked tickets without showing the note.
In **全量** and **工程**, filter tickets by group and status, including
active or ready work.

- An edge `A → B` means B depends on A. An `open` ticket is ready when every
  direct blocker is `done`. A `closed` blocker still blocks.
- A parent groups its descendants. Children inherit their root's group name.
  Add a dependency explicitly when one ticket must wait for another.
- Write a `claim` (命题) for a testable statement and an `inference` (论证)
  for the reasoning behind it. Use **添加依据** on an inference to link
  existing evidence or premises. Use **关联** for a quick association.
  For a logical dependency, route the premises through an inference that
  supports or challenges the claim.
  The other note kinds are `assumption`, `question`, `evidence`, `decision` and
  general `note`. Reference notes can stay off the canvas.
- A claim can supply a premise to a ticket (`assumes`) or link to a ticket
  testing that claim (`tested_by`). Only the former carries review hints.
  [Link rules and states](../MCP.md#ticket-and-note-fields) also apply to CLI
  batches and imports.
- Adopting an assumption, marking a claim `supported` or accepting an inference
  records its text and inputs. On-graph notes that are unconfirmed, edited or
  resting on changed or withdrawn evidence flag the work that relies on them
  (**依据待复核**). An inference needs all of its inputs. A claim needs one valid
  support, so a rejected argument stays on record without a lasting warning.
- Direct evidence added to an already supported claim or adopted assumption
  waits for **纳入依据**. It cannot replace a lost support while pending.
- Counter-evidence and counter-arguments leave a local **反证待评估** notice.
  **标为已评估** records which version you considered and when. A new or
  revised challenge reopens the notice even on a **有争议** claim.
  A full confirmation covers all current inputs and challenges. If the graph
  changed during review, check the latest inputs before confirming again.
  [Propagation rules](../ARCHITECTURE.md#graph-reduction)

### Review a relationship

Each note link or ticket dependency starts at **默认认可** (accepted by
default), with no saved judgment or timestamp. Before the first save, follow
the [upgrade steps](#export-and-restore).

With motion enabled, the light follows the mouse as it moves. Rest the
pointer on a link for 65 ms to highlight it silently. Clicks take effect
immediately. With sound enabled, matching endpoint colors play the opening
cue. Different colors play a short [chord](UI-GUIDE.md#连线点击) in either
direction. The sound carries no judgment about the relationship.

Click a single link or its judgment in either endpoint's inspector. Choose
**认可** (accept), **存疑** (dispute) or **不认可** (reject), add an optional
reason and save. The judgment applies only to that link. It leaves evidence
admission, challenge assessment and ticket readiness unchanged.

When **知识** folds an inference into paths, a judgment on a path applies
to the stored link from the inference to the claim. Every path sharing
that link shows the same judgment. Check the state of each premise and
look for **依据待复核** before deciding. Sources marked **图谱外参考** are
outside the current basis. Click the inference title to open the original
note and its Git anchors. Search by title or ID to isolate an argument
that shares endpoints with another one, or switch to **全量** to see its card.
Both **知识** and **工程** keep the card when folding would add more lines.

Open **图层** for the icon key. A check, question mark or cross shows the
saved judgment. A broken ring means an endpoint changed (**需复核**).
Click **关系待核对** in the graph footer to find disputed, rejected or stale
links in the current view, including individual links in bundles.
**恢复默认认可** clears the judgment and reason while keeping the link.

### Create and edit items from the CLI

On a fresh workspace, the first ticket gets ID 1. In an existing workspace,
use the ID returned by `new`.

```shell
moldloft new "Check the release window" --group Release --priority high
moldloft new "Publish the release" --after 1
moldloft new "Window is available" --note n-window --kind assumption
moldloft new "The fix reduces latency" --note n-latency --kind claim
moldloft new "Compare matched workloads" --note n-comparison --kind inference
moldloft ready --json
moldloft done 1
moldloft ls --status open
moldloft ls --notes --status proposed
moldloft edit n-window
```

- `new TITLE` creates an open ticket with medium priority. `--group NAME`,
  `--priority LEVEL` (`low`, `medium` or `high`) and `--parent ID` set ticket fields.
  `--after ID ...` makes the new ticket depend on the listed IDs.
  `--blocks ID ...` makes the listed tickets depend on the new one. For a note,
  use `--note NOTE_ID` and optionally `--kind KIND` (default `note`).
- `ls` lists tickets. With `--notes`, `--status` filters by note state.
  Both `ls` and `ready` accept `--json`. `done TICKET_ID` marks one ticket done.
- `edit TARGET` opens a temporary Markdown file with `--editor CMD`, then
  `VISUAL` or `EDITOR` in order of precedence. The fallback is `notepad` on
  Windows or `vi` elsewhere. A failed edit prints the retained draft's path.

### Manage graphs and apply batches from the CLI

```shell
moldloft graph ls --json
moldloft graph new "Study A" --id study-a --json
moldloft --graph study-a apply batch.json --revision 0 --request-id batch-1 --summary "Plan the baseline" --json
```

- `graph ls` and `graph new NAME [--id ID]` act on the whole workspace and
  reject `--graph`. Graph names are unique regardless of ASCII case. A new ID
  uses 1–64 ASCII letters, digits, `.`, `_` or `-` and starts with a letter or
  digit. Without `--id` the store generates one. A duplicate ID or name fails
  without changing the existing graph.
- `apply FILE` reads a JSON array of [proposal operations](../MCP.md#proposal-operations)
  (`-` reads standard input) and commits it in one transaction when
  `--revision` matches the graph's current revision. `new:*` IDs link items
  created in the same batch. The receipt maps them to real IDs and reports the
  mirror state.
- `--request-id` is unique across the workspace, shared with MCP proposals.
  Repeating the same request with the same input returns the original receipt
  with `"replayed": true`, even after the graph has moved on. Any other reuse
  fails. A failed batch writes nothing and leaves the request ID unused.
- Each batch is stored as an `applied` proposal row with source `cli`.
  It records a direct write without human review. The workbench labels it **CLI 直接写入** at
  `/?graph=ID&item=proposal:PROPOSAL_ID`, and MCP `get_proposal` can read it.
  Clearing decided proposals keeps these rows, because they hold the audit
  trail and the retry receipts. Deleting the graph removes them.
- Exit status is `0` on success, `1` when nothing was committed and `3` when
  the batch committed but the mirror failed. After fixing the mirror, repeat
  the same command to republish it without writing the graph again.

In the browser, **Ctrl/Cmd+K** finds items and commands. Leaving the inspector
or pressing **Ctrl/Cmd+S** saves the draft after IME composition finishes. A
failed save or version conflict keeps the draft visible.

## Verify a claim against Git

In the inspector, add a file, commit or branch anchor to a ticket or note.
Choose a configured repository and ref. A file anchor can name a line range,
symbol and claim. Verify Ground Truth compares the saved pin with the checkout.

| Status | Meaning |
| --- | --- |
| `fresh` | The file span matches at HEAD, the named branch still points to the pin, or the commit is an ancestor of HEAD, with a clean tracked scope |
| `moved` | The exact file span exists at different line numbers in the same path |
| `drifted` | The span changed, the branch points to a different commit, or the commit left HEAD's ancestry |
| `dirty` | The committed comparison passes and Git reports tracked working-tree or index changes in scope |
| `missing` | The checkout, ref, pin or required file is unavailable for verification |

The inspector suggests tracked files mentioned in item text. Plain paths use
HEAD. To cite a specific commit, write `SHA:path:4-6` with the commit ID and
repository-relative path. A list on one line can share a commit, as in
`SHA: src/a.rs:4-6, src/b.rs:2`. When an item cites the same file at HEAD
and at an earlier commit, you can pin each version separately. Historical
suggestions show the short SHA and prefill the full commit in the Git ref
field. Review the ref, path and lines, then choose **固定锚点**. In the CLI,
pass the suggested `ref` to `anchor add --ref`.

Verification compares a pinned file span with HEAD. A historical span can
already be moved, drifted or missing at the time you pin it. Its saved commit
and excerpt still identify the cited version. For a moved span, the inspector's
re-anchor action uses the suggested range.

For example, map `app` to a Moldloft checkout to pin its database configuration.
Use your ticket ID and the anchor ID returned by `anchor add`.

```shell
moldloft anchor suggest --target "#1" --json
moldloft anchor add "#1" --repo app --path src/moldloft/config.py --lines 32-36 --claim "Default database location"
moldloft anchor ls --target "#1" --json
moldloft anchor reanchor 1 --ref HEAD --lines 32-41
moldloft anchor rm 1
```

Choose one of `--path PATH`, `--commit REF` or `--branch NAME` for `anchor add`.
Here `--repo NAME` selects a configured checkout. Both `add` and `reanchor`
accept `--ref REF`, `--symbol TEXT`, `--claim TEXT` and, for files,
`--lines START-END`. For a commit or branch on add, a supplied `--ref` must
match the selected commit or branch argument. Re-anchoring defaults to HEAD
for files and commits, or the saved branch for a branch anchor.

`anchor ls` and `anchor suggest` accept `--target TARGET` and `--json`.
Without a target, `anchor ls` lists all pins in the graph and
`anchor suggest` checks the first 100 open or in-progress tickets by ID.
It returns up to 20 unpinned file suggestions per item in total, counting
current and historical versions across all configured repositories. Quote
`"#1"` in shells that treat `#` as a comment.

`moldloft verify --target "#1" --json` checks one ticket. A note ID checks one
note. Omit `--target` for the whole graph. A completed check exits with code 2
if any result is `drifted` or `missing`, or 0 otherwise.

## Export and restore

```shell
moldloft export ./archive
moldloft --db ./restored.db import ./archive
```

Export includes every graph by default. Use `moldloft --graph ID export DIR`
for one graph. Adding `--all-graphs` overrides that selection. The archive
contains UTF-8 Markdown, YAML relationships and a manifest. Export places
an empty `.gitkeep` in each empty `tickets/` or `notes/` directory so a Git
checkout retains the directories required for import. Publishing skips
unchanged files and replaces `manifest.yaml` last. Pass `--mirror DIR` (or set
`MOLDLOFT_MIRROR`) on `serve`, `mcp`, `new`, `done`, `edit`, `anchor`, `apply`
or `graph new` to update the archive after committed writes. Local writers
publish one at a time. The database remembers the last verified contents of
each mirror. Even if revision numbers agree, an unfamiliar archive is
preserved and reported as `diverged`. Compare both copies before recovery.
To keep the archive, import it into a separate database first. To publish
the database over the archive, back up the directory and explicitly force
sync in the workbench. Avoid switching Git branches during a publication.

Import validates the archive and restores it in one transaction. On an occupied workspace,
`import DIR --replace` replaces the entire target's graph data.

**Before upgrading**, stop all processes sharing the database or mirror,
back up both and update all writers together. First open upgrades schema 1
or 2 to schema 3 in place. Reading schema 3 leaves it unchanged. Saving or
importing the first [relationship judgment](#review-a-relationship) upgrades
the database to schema 4. Older builds cannot open that database.

Exports containing saved judgments use format 3. All other exports use
format 2. Clearing the last judgment returns the next full export to format 2
while the database stays at schema 4. Each manifest sets `min_writer_version`
to its format version to keep older writers out. Format 1 archives still
import. Imported adoptions without a saved basis show direct evidence as pending.

## Connect an MCP client

For **Streamable HTTP**, run `moldloft serve` and set the client's server URL to
`http://127.0.0.1:8787/mcp`. For **stdio**, configure the client to launch
`moldloft mcp` with the same DB and repository settings as the workbench.

```json
{
  "mcpServers": {
    "moldloft": {
      "command": "C:/work/Moldloft/.venv/Scripts/moldloft.exe",
      "args": ["mcp", "--db", "C:/work/data/moldloft.db", "--repos", "C:/work/repos.json"]
    }
  }
}
```

Clients can find ready work, read items, search, verify anchors and submit a
proposal against a graph revision. Open **待审提案** in the workbench, then
select a proposal to inspect its preview, amend proposed text, apply the batch
or reject it. See the [tool and proposal reference](../MCP.md).

For a proposal or CLI batch, use `get_proposal` with `section="summary"`
to check the decision and counts. Read applied `operations` and `changes`
in [separate pages](../MCP.md#reading-large-receipts) when you need the details.

## Migrate a legacy tickets workspace

Stop legacy writers so the catalog, per-Drydock databases and Markdown files
describe the same point in time. Run from the v2 checkout.

```shell
python scripts/migrate_legacy.py --source-db ./old/tickets.db --repos repos.json --json
python scripts/migrate_legacy.py --source-db ./old/tickets.db --repos repos.json --target-db ./v2/moldloft.db --apply
moldloft --db ./v2/moldloft.db --repos repos.json serve
```

The first command previews in memory. Notes default to the adjacent `notes/`
directory. Use `--source-notes PATH` for a separate primary notebook directory.
Secondary databases live under `drydocks/<id>/tickets.db` beside the source DB.
Secondary notebooks live under `drydocks/<id>/notes/` beside the primary
notebook directory. Each cataloged Drydock becomes a graph. Default-graph ticket
IDs survive. Secondary tickets get new IDs, and colliding note IDs get a suffix.
The JSON report maps each original ticket and note ID to its destination in
`ticket_id_map` and `note_id_map`. Legacy proposals stay in the old workspace.
Pending ones produce warnings.
Unfinished note recovery, unreadable notes or missing Drydocks block apply.
`--apply` requires `--target-db`. Add `--replace` to overwrite a non-empty
target. For checkout paths, the script accepts `--repos FILE` or repeatable
`--repo NAME=PATH` mappings.

Configured repositories backfill anchors at the stored ref. Legacy branch links
record a name, so their baseline is that branch's tip at migration. An unavailable
pin keeps its ref with an empty pinned SHA, hash, excerpt and verification
time. Archive import requires a valid pin. Before exporting for restore, review
these anchors and explicitly re-anchor or remove them in the migrated workspace.

Migration joins the Chinese and English abstracts into the note summary. If
they exceed 1,000 characters, it prepends both to the body and keeps a shortened
summary. The report flags bodies over 20,000 characters. Shorten flagged bodies
before an archive round trip.

## Development checks

Run from the repository root with the development dependencies installed.
The suites use temporary SQLite databases and Git checkouts.

```powershell
.\.venv\Scripts\python.exe -B -m unittest discover -s tests -v
node --test tests/*.test.mjs
git diff --check
```

## Documentation

- [Architecture](../ARCHITECTURE.md) — schema, graph rules, Git verification and module boundaries
- [Workbench design](../DESIGN.md) — themes, canvas geometry, keyboard controls and saving
- [UI 设计指北](UI-GUIDE.md) — redesign principles, real-time rendering and an offline motion study
- [MCP reference](../MCP.md) — transports, tools, proposal payloads and review rules
- [Changelog](../CHANGELOG.md) — changes in `0.3.0a1`
- [Development contract](../AGENTS.md) — repository rules and verification commands
