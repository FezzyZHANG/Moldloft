# Changelog

## Unreleased

- People can record a judgment and rationale on an individual note link or
  ticket dependency. Saving or importing the first review upgrades SQLite to
  schema 4. Stop old writers and back up the database and mirror first.
  Exports with relationship reviews require format 3 writers. Other exports
  retain format 2.
- MCP `get_proposal` now offers a compact summary and independent pages
  of applied operations and changes. Even a single oversized entry can be
  read in full. Existing calls without a section keep their response shape.
  [Reading large receipts](MCP.md#reading-large-receipts)
- **全景** opens a project overview with a group map, ongoing work, open
  questions, accepted decisions and outcomes. Pin an item locally or
  prepare a scoped handoff to review and copy. Existing deep links still
  open the graph.
- Graphs now adapt detail to zoom and label key items on large maps.
  Narrow screens use drawers. Items open for reading with editing one
  action away. Parallax and animated perspective changes follow the OS
  reduced-motion setting by default. The workbench switch can override it
  locally or return to following the system.
- Graph cards float at five heights under a perspective camera. Connectors
  follow both endpoints. A pointer light moves across glass faces and casts
  soft shadows, while the status strips and selection corners emit a steady
  glow. The grid subdivides as you zoom and the emblem turns with the pointer.
- The index shows group completion and filtered section counts. The
  inspector links straight to subtasks, dependencies and incoming links.
- **交互音效** adds 11 locally synthesized base cues for hover, selection, view
  changes and confirmed actions. Each cue retains its own loudness target.
  Pitch follows note and ticket states, based on stacked fourths in
  Endfield and B6 in Loft and Monokai. Paper friction distinguishes notes
  from mechanical tickets. Low-band compression softens bass impacts.
  Note colors, including gray paper contacts, match the RMS of the
  corresponding blue click or hover after compression.
  The volume slider starts at −12 dB, boosts bass at lower levels and
  reduces it at higher levels. Preview and mute are independent of motion.
- Graph edges keep the original opening sound between matching colors.
  Different endpoint colors play a three-note chord tuned to the active
  theme and matched to the same RMS level. Edge hover stays silent.
- Local graphs keep the center and selection marked. Neighbors and edges
  highlight only during hover or keyboard focus. Full graphs retain their
  existing selection behavior.
- Note borders show the current state on three sides. The striped left
  edge turns yellow only for a stale confirmation. Selected notes rise
  and keep their four corner marks even at map scale.
- The MCP proposal tool asks the agent for a short diff brief in the
  existing summary and rationale. Anchor checks still include bounded
  drift details.

- **局部图谱** now pins the selected item while you inspect neighboring cards.
  **还原视角** returns to the previous camera and keeps the inspected item selected.

- Panning and pinching now move a shared surface once per frame. The
  workbench reuses graph geometry across visits, prepares other views
  while idle and avoids redundant initial refreshes.

- Knowledge ranges isolate arguments, decisions with sources and open
  questions. Engineering focuses on work by default, with all attached notes
  and tickets alone available on demand. The URL retains the range and
  local graph settings.

- Empty, ticket-only and note-only graphs now survive a Git checkout.
  Exports keep the required empty directories with zero-byte `.gitkeep` files.
- Local publishers serialize by directory before reading a snapshot. Mirror
  checkpoints protect independent histories across CLI restarts, even at the
  same graph revision. Retries also repair missing empty directories.
- A running workbench now follows CLI exports to the same mirror. A later
  save no longer reports a false divergence. Independent archives that reach
  the same revision during a write or retry keep their contents. An invalid
  manifest reports a mirror error and preserves the CLI batch receipt.
- Opening a database already at the current schema no longer rewrites its
  version on every CLI query.
- **Research notes.** Claims and inferences share the note editor, anchors,
  search, proposals and archives. An inference can support or challenge a
  claim. Tickets using a claim as a premise receive review hints separately
  from tickets created to test it.
- **Review hints.** Confirming a claim or inference now records its text and
  inputs, as adopting an assumption does for its text. Edited, withdrawn or
  unlinked evidence reaches the arguments, claims and tickets that rely on it.
  An inference needs every input. A claim needs one valid support, so a rejected
  or superseded argument no longer leaves a permanent hint. All notes expose
  `review_notes`.
- **Challenge notices.** `open_challenges` marks a note that has unweighed
  counter-evidence, at a level between information and a review hint. It does
  not propagate. The engineering view also draws folded counter-arguments.
- Review individual challenges and pending direct evidence in the inspector.
  A disputed claim still receives notices when counter-evidence changes.
  A quick association uses `relates`. New logical premises for claims go
  through an inference. Existing direct premises remain readable and removable.
- **Upstream rewrites for agents.** `upstream_changes` tells an item that a
  direct premise, argument or blocker was rewritten. It reaches the next item only
  when this one is revised in turn. The new `upstream_ack` operation records that
  an item has been checked. The workbench does not show these hints.
- Confirmations require the reviewed graph revision. This includes old pending
  proposals and ordinary note PATCH requests. An individual assessment checks
  only its target and source, so unrelated edits and assessments of other
  sources leave it valid. Recording an assessment does not raise the note's version.
- Format 2 manifests reject older mirror writers. An atomic final rename
  keeps the previous manifest readable until the new one is published.
- **Schema 3 and archive format 2.** Stop writers and back up the database before
  opening a schema 1 or 2 workspace. It upgrades in place. Earlier releases
  refuse the upgraded database. Format 1 and 2 archives still import.
- Reusing a deleted note ID advances its version, protecting reviews and drafts
  left open on the deleted note.
- **Three perspectives.** Switch between the full graph, knowledge and
  engineering. The canvas carries the selection through the full layout.
  Try the synthetic station study with `moldloft demo --research`.
- **Touch input.** `serve --input auto|mouse|touch` (or `MOLDLOFT_INPUT`)
  selects pointer handling, reported to the page by `GET /api/ui`. In `auto`
  and `touch` the canvas pans with one finger (also from a card or edge),
  pinches to zoom and fits on a background double tap; splitters reset on a
  double tap; the selected card keeps its neighbor highlight; finger presses no
  longer leave hover styles stuck. `touch` also pans on two-finger scroll and
  always enlarges hit targets, which `auto` does only on coarse pointers.
  `mouse` keeps the previous behavior.
- The workbench page and `/static/` files are served with `Cache-Control:
  no-cache`, so browsers revalidate them (a 304 when unchanged) and never run
  stale modules after an upgrade.
- **CLI graphs.** `graph ls` lists workspace graphs and `graph new NAME [--id ID]`
  creates one. New graph IDs must be 1–64 URL- and path-safe ASCII characters.
  Duplicate IDs and names report a readable conflict.
- **CLI batches.** `apply FILE` commits a JSON batch of proposal operations in
  one transaction against an expected graph revision. A workspace-unique
  request ID makes retries return the original receipt. Each batch is recorded
  as an `applied` proposal row with source `cli`, which the review panel labels
  as an unreviewed direct write and that clearing decided proposals keeps.
  Exit status `3` means the batch committed but the mirror failed; repeating
  the command republishes the mirror.
- Recorded applied changes map temporary IDs only in identities and reference
  fields. A title or other text that equals a temporary ID stays literal.
- Test fixtures resolve temporary paths, so configuration tests pass on macOS.

## 0.3.0a1 — Moldloft v2 (`refactor/v2-clean`)

- The OpenAPI document and distribution metadata read the release version from
  `moldloft.__version__`.
- **Workspace.** One SQLite database (schema version 1, WAL, foreign keys and
  FTS5) holds multiple graphs. Ticket containment and dependencies are
  independent DAGs. Only `done` satisfies a blocker. A ticket subtree can move
  between graphs in one transaction when no dependency crosses the boundary.
  Typed note links carry assumptions and review hints without blocking tickets.
  [Architecture](ARCHITECTURE.md#graph-reduction)
- **Git evidence.** Tickets and notes can pin file spans, commits and local
  branches. Verification reports `fresh`, `moved`, `drifted`, `dirty` or
  `missing`. The CLI and inspector suggest tracked paths mentioned in item
  text, honor per-repository exclusions and support explicit re-anchoring.
  [Git workflow](README.md#verify-a-claim-against-git)
- **CLI and exchange.** The CLI lists ready work, edits items as Markdown in
  a local editor and retains failed drafts. Markdown/YAML export and
  transactional import handle single-graph and whole-workspace archives. The
  legacy migration script previews an import and reports ID mappings and
  unresolved pins before cutover. [User guide](README.md)
- **MCP and review.** Streamable HTTP and stdio expose six bounded reads and
  one proposal tool. Clients can retry submissions with a request ID. Humans
  review the graph preview and field diffs, amend proposed text, and apply or
  reject each batch. [MCP reference](MCP.md)
- **Workbench.** The zero-build browser uses vanilla ES modules and a vendored
  elkjs 0.12.0 layout worker. Three themes share six color roles. Ready tickets
  have an offset shadow and glow, notes have dashed parallelogram accents, and
  evidence links use distinct strokes and markers. Lines and arrowheads share
  a gradient between the two cards' accents. The navigator and inspector
  resize and collapse. The command palette reveals items, and the inspector
  renders Markdown and saves after IME composition. [Workbench design](DESIGN.md)
