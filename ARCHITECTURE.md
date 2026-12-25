# Moldloft v2 architecture

The browser API, CLI and MCP server share one SQLite workspace. Under
`src/moldloft/`, `__main__.py` selects the CLI entry point and `config.py`
resolves the database and named Git checkouts. FastAPI's `app.py` serves the
workbench at `/` and packaged assets under `/static`. Setup and command examples
are in the [v2 user guide](docs/v2-guide.md).

## Persistence and identity

`db.py` creates schema **3** (`PRAGMA user_version`). Opening a version 1
or 2 database upgrades it to 3 in place and prints an upgrade notice. A new workspace starts
with a graph named Default whose ID is `default`. Connections enable foreign keys,
and initialization enables WAL. Each graph snapshot reads from one transaction.

**Before the first relationship review or an import containing reviews**, stop
older writers sharing the database or mirror and back up both. That first write
adds a nullable `review_json` column to `note_links` and `ticket_edges` and
sets schema **4** in the same transaction. Older builds refuse to open schema 4.
Reading a schema 3 database leaves it at 3. Clearing reviews leaves schema 4 in place.

| Table | Authority |
| --- | --- |
| `graphs` | Stable ID, display name, revision and timestamps |
| `tickets` | Global integer ID, graph, authored fields, status, priority, parent and version |
| `ticket_edges` | Unique directed pair of blocker and blocked ticket IDs |
| `notes` | Global `n-…` ID, graph, title, kind, state, summary, body, visibility, confirmed text hash and basis, and version |
| `note_links` | Source note, relation and typed ticket or note target |
| `anchors` | Target, authored Git coordinates and evidence captured at pin time |
| `proposals` | Submitted batch, base revision, review decision and application result |
| `retired_notes` | Last version of each deleted note ID, including graph deletions |
| `mirror_checkpoints` | Last trusted snapshot digest per local mirror directory |
| `search_fts` | FTS5 index of ticket and note text with graph, type and item ID |

Recreating a note ID starts above its last deleted version. A stale review or
draft cannot match a replacement that happens to carry the same ID. Only the
ID and counter survive deletion. Both local coordination tables stay out of
portable archives. Import creates a fresh local history, so close existing
clients before replacing a workspace.

`store.py` persists item changes and updates the search index in the same
`BEGIN IMMEDIATE` transaction. FTS columns `title`, `summary` and `body` index
ticket titles, descriptions and technical notes, or the corresponding note
fields. Search combines prefix, literal substring and exact ID matches.
Import and migration rebuild the index from the base rows.

## Graph reduction

`reducer.py` implements `reduce_graph(before, operations)` for batches of 1–100
operations. It returns normalized operations, an enriched preview and field-level
changes. Symbolic ticket IDs such as `new:review` let later operations in the
batch reference a new ticket. The store resolves new or updated Git pins in
the preview. On apply, persistence allocates real IDs and translates their
references in parents, edges, links and anchors.

| Relationship | Invariant and effect |
| --- | --- |
| Ticket containment | Each ticket has at most one parent in its graph. The reducer rejects cycles and propagates the root's group to descendants. |
| Ticket dependency | `A → B` means B depends on A. The reducer checks this DAG independently. An open ticket is ready when all direct blockers are done. |
| Note link | The reducer validates both endpoints against the completed batch, including links to new items. The [note types and link rules](MCP.md#ticket-and-note-fields) apply within one graph. |

Snapshot enrichment derives blockers, readiness, review hints and challenge
notices. They never change an authored state, a blocker or readiness. Traversal
stops at off-graph notes and tracks visited items. Claims and inferences use the
existing note IDs, version checks, search index and Git anchors.

**Relationship reviews.** Note links and ticket dependencies are accepted by
default (`review_json` is absent or NULL). A human can save an explicit
judgment at the graph revision they inspected. Each reviewed link stores its
latest judgment, rationale, timestamp and both endpoint versions.
The graph revision advances while item versions stay unchanged. Reads mark a
review stale if either version has changed. Clearing the judgment or removing
the link removes that record. The judgment has no effect on the underlying
relation, confirmation records, review propagation or ticket readiness.

**Confirmation.** Choosing `adopted` for an assumption, `supported` for a claim
or `accepted` for an inference confirms it. `adopted_body_hash` stores the
SHA-256 of its title and body encoded as a compact UTF-8 JSON array.
`confirmed_basis` is a JSON object that maps each incoming `relation:note-id`
to a fingerprint once the whole batch is applied. Evidence and challenges are
fingerprinted by state and text. Assumptions, claims and supporting inferences
have their own confirmation and get an empty fingerprint. `adoption_stale` is
true once the text or a relevant input differs. Setting the same state again
without editing the text records the current view. `basis.py` calculates these
records and derives review cues without reading the clock.

An incoming link can change without increasing the target's version.
Note PATCH requests that confirm or mark a dispute therefore require both
`version` and the reviewed graph `revision`, and so does `upstream_ack` in a
batch. The store checks it inside the write transaction
and returns 409 on a conflict. A pending proposal is checked for these operations
even if an older release saved a per-item version map. Reading a note takes no
long-lived write lock.

`basis_accept` and `challenge_ack` read one source against one target, so the
versions of those two notes are enough and unrelated edits do not interfere.
A change to `confirmed_basis` alone leaves the note's `version` and `updated_at`
as they were. Reviews of other sources and open text drafts therefore stay valid.
A second review of the same source conflicts.

**Support.** Use `relates` for an association. New premises of a claim must
pass through an inference. An older direct `assumes` link can remain in place.
Removing a previously confirmed premise raises a review hint.
An inference needs all of its inputs, so adding, editing,
withdrawing or unlinking one makes an accepted inference stale. Any other
target stands while one support remains valid, which means recorded evidence
or an accepted inference. Rejected, superseded and proposed support then has no
effect. Without a valid support, a `supported` claim lists every remaining
route for review. Direct evidence first linked after a claim or assumption
was confirmed appears in `pending_supports`. It cannot replace a lost route.
`basis_accept` records one current fingerprint. A full confirmation records all
inputs. Imported adoptions with no saved basis treat direct evidence as pending.

**Review hints.** Sources are unconfirmed or stale assumptions, claims and
inferences, and superseded evidence. Hints follow `assumes`, standing `supports`
links and ticket dependencies. They skip notes that are already `refuted`,
`retired`, `rejected` or `superseded`. A problem with an accepted inference, such
as a refuted premise, calls for review of its claim even if another route still
supports it.

**Challenge notices.** `open_challenges` ranks between information and a review
hint. It lists recorded evidence and open inferences that challenge a note, stays
on that note and reaches nothing downstream. Confirming the note again or
entering `contested` weighs current challenges. `challenge_ack` weighs one
source without changing the verdict. New or changed challenges reopen a notice
even while a claim remains disputed. Concluded sources and targets are quiet.
In `confirmed_basis`, `challenges:ID` identifies the reviewed state and
title/body digest. `weighed_at:ID` records UTC time at application. The
fingerprint determines freshness even within one second. `challenge_reviews`
shows only matches for active sources. Receipts are shared per target and
source in the local workspace.

**Upstream rewrites.** Editing the title or body of an assumption, claim or
inference asks each direct dependent to look, through `assumes` or
`inference → supports → claim`. `seen_text` on that link or dependency keeps a
digest of the text the dependent last saw and is null otherwise, so restoring
the text withdraws the request. `upstream_ack` or confirming the dependent clears
it. Nothing goes further on its own. A rewritten note asks its own dependents. A
ticket does so through its dependencies only if its title, description or
technical notes change while it is being asked, which leaves ordinary ticket
edits silent. `upstream_changes` lists the open requests for agents.

Direct ticket and note PATCH requests require the item's `version`. Changing a
ticket's parent or group also requires the graph's `revision`. Any direct edit,
item deletion or move that removes a reviewed relationship requires the
inspected source graph revision, even when the item version still matches.
Deleting a ticket reparents its children to its former parent.
A cross-graph move detaches the
moved root and takes its descendants and their anchors. A dependency crossing
the move boundary blocks the move. A successful move drops incoming note links
to moved tickets and increments both graph revisions in one transaction.

## Git evidence

`git_truth.py` reads objects from configured checkouts. `GitTruth.pin` records
`pinned_sha` for every kind. File and commit anchors also store the resolved
SHA in `ref`. Branch anchors keep the local branch name in `ref`. A file's
`content_hash` is SHA-256 over the entire selected span, including line
endings. For commits and branches it is the commit SHA. The excerpt holds
selected text or the commit date and subject, capped at 4,000 characters.

File verification compares the hash at the saved range against HEAD. If it
differs, the verifier reads the original lines from the pinned commit and
looks for their first exact match elsewhere in the same path. A match yields
`moved` with a suggested SHA and range. A changed span yields `drifted` with
a unified diff capped at 120 output lines of up to 500 characters each.
Branch verification compares the named local tip to the pin. Commit
verification checks whether the pin is an ancestor of HEAD.

Tracked index or working-tree changes yield `dirty` when the committed evidence
is fresh. File anchors scope that check to their path, and commit and branch
anchors check the whole checkout. `working_dirty` can accompany another status.
Verification leaves the saved row intact. The [user guide](docs/v2-guide.md#verify-a-claim-against-git)
lists all five results and shows how to re-anchor.

## Human review and MCP

`mcp_server.py` exposes the same reads and proposal submission over Streamable
HTTP at `/mcp` and stdio. The store validates a new submission against the
current graph revision and stores the original operations. Inspection computes
a fresh preview and field diffs. The browser's human review endpoints are
`POST /api/proposals/{proposal_id}/apply` and `POST /api/proposals/{proposal_id}/reject`.
Approval checks preconditions, validates amendments, resolves pins again and
commits the graph and decision together. For exact version checks, retries and
result keys, see the [MCP reference](MCP.md#submission-review-and-conflicts).

MCP receipt pages read the immutable application result. Each cursor belongs
to one proposal and one list, independent of changes to the live graph.
The response budget covers both serialized copies and the continuation.
Oversized rows use [lossless JSON fragments](MCP.md#reading-large-receipts).
Pagination needs no server session, schema migration or archive change.

The CLI `apply` command is a trusted local write path, not an MCP tool.
`Store.apply_batch` checks the request ID and graph revision, then commits the
batch and an `applied` proposal row with source `cli` in one transaction. The
row holds the receipt for retries, needs no schema or archive change, survives
clearing decided proposals, and the review panel labels it as an unreviewed
direct write.

## Portable Markdown and YAML

`markdown_io.py` powers `edit`, offline workspace exchange and incremental
mirror publishing (`_publish` skips files with unchanged UTF-8 bytes and
publishes `manifest.yaml` last). `mirror.py` provides an optional one-way,
SQLite-authoritative `MirrorManager` enabled explicitly via `--mirror DIR` or
`MOLDLOFT_MIRROR`: CLI and stdio MCP commands flush synchronously after each
committed write, while `serve` coalesces rapid edits on a background thread,
flushes on shutdown, streams mirror state over `/api/graphs/{graph_id}/events`
and exposes `GET /api/mirror` plus `POST /api/mirror/sync`.

`archive_lock.py` serializes local publishers by destination. It uses an
exclusive, temporary file on Windows and a directory lock on Unix. A writer
takes the lock before reading one SQLite snapshot and keeps it through the
last manifest rename and checkpoint update. A waiting writer takes a fresh
snapshot when it gets the lock. Graph commits finish before publication.

Automatic sync checks the paths and bytes of all managed records, including
proposals that can change without a new graph revision. New mirrors start
empty or with a copy of the database's initial snapshot. The first CLI edit
saves the pre-edit digest in the same transaction if needed. Later publishes
remember the last successful digest per directory. A different archive
requires explicit recovery even after restart or retry. A full manual export
also updates the checkpoint for an already tracked directory.

An explicit mirror status request checks the content, while event polling
checks for changed revisions before comparing files. A safe retry repairs
empty directories and their Git markers even when no document changed.
Exports without relationship reviews keep format 2 and its original bytes,
even from a schema 4 database. The root key `min_writer_version: 2` makes
version 1 writers fail their key check before pruning files. Startup adds the
key to an otherwise identical early format 2 mirror.

An export containing any relationship review uses `format_version: 3` and
`min_writer_version: 3`. A reviewed note link carries a `review` mapping in
the source note's frontmatter. A reviewed ticket edge becomes a mapping with
`blocker_id`, `blocked_id`, an optional `seen_text` and the same `review` shape.
Unreviewed edges keep the positional format. Import checks the review and both
endpoint versions before writing. Staleness is recomputed on read. Clearing
the last review returns the next export to format 2 without downgrading SQLite.

```text
manifest.yaml                      # format, minimum writer, graphs, ID sequences
graphs/default/tickets/0001.md     # identity and fields, description, technical notes
graphs/default/notes/n-window.md   # identity and fields, outgoing links, Markdown body
graphs/default/edges.yaml          # dependencies and optional review metadata
graphs/default/anchors.yaml        # saved pins, hashes and excerpts
graphs/default/proposals.yaml      # review records and decisions
```

Graph directory names normally use the graph ID. Unsafe or colliding names use
a tilde and a SHA-256 digest. UTF-8 Markdown files start with YAML frontmatter.
The line `<!-- moldloft:tech_notes -->` separates ticket description from
technical notes. Escaping preserves literal separators and carriage returns.
Import accepts format versions 1 through 3. Writers reject unsupported manifests
before replacing or pruning files.
Import checks identities, both DAGs, typed relations and stored pin metadata
offline, then restores rows, ID sequences and FTS in a transaction. `edit`
checks the original item identity and version and retains the temporary file
when saving fails.

## Zero-build browser

`static/index.html` loads vanilla ES modules and local styles. Vendored elkjs
0.12.0 supplies the layout worker and API. Its bytes and notices live together in
`static/vendor/elk/`.

| Modules under `static/` | Responsibility |
| --- | --- |
| `main.js`, `store.js` | Selection, URL navigation, API calls, graph snapshots and revision events |
| `overview-model.js`, `overview.js`, `handoff.js` | Grouped reading, a browser-local bookmark and an editable excerpt of the current scope |
| `atlas.js`, `motion.js`, `parallax.js` | Canvas group map, motion preference and optional pointer response |
| `sound.js`, `cues.js`, `cue-materials.js` | Local audio preferences, interaction events, cue synthesis, loudness matching and volume-dependent bass |
| `knowledge.js`, `view-transition.js` | Editing note links and animating projections through the full layout |
| `sidebar.js`, `palette.js` | Graph navigation, lists, search and keyboard commands |
| `shell.js`, `panes.js`, `theme.js` | Navigation and drawers, pane geometry and local theme preferences |
| `layout.js`, `compact-layered.js`, `text-layout.js` | Graph projection, ELK layout and label wrapping |
| `canvas.js`, `camera.js` | Shared perspective, pan and zoom, selection, reveal and map labels |
| `relief.js`, `connectors.js` | SVG card heights, projected routes and matching click targets |
| `glass.js`, `graph-grid.js`, `emblem.js` | Reflections, emission, shadows, the zoomable grid and emblem |
| `inspector.js`, `input-review.js`, `draft.js` | Versioned field edits, per-source review, IME-aware saves and visible conflict handling |
| `anchors.js`, `review.js` | Pin inspection, suggestions, verification, proposal preview and decisions |
| `markdown.js`, `ui.js` | DOM-only rich Markdown rendering and shared DOM helpers |

`GET /api/graphs/{graph_id}/events` emits a `revision` event with `revision`
and `pending_sig` (a digest of sorted pending proposal IDs). Either can trigger
a snapshot refresh. The browser tracks the latest event separately from the
displayed snapshot. If the pending set changes and returns to its original
state during a read, the intervening response cannot repopulate the queue.
The browser polls every five seconds while the event stream is disconnected.
Drafts survive snapshot refreshes. For controls, visual encodings and save
behavior, see [Workbench design](DESIGN.md).
