# Workbench design

For design principles, camera annotations and performance acceptance
criteria, see [UI 设计指北](docs/UI-GUIDE.md).

The canvas shows ticket dependencies and note links. Card accents identify
the item, line patterns identify the relationship, and the inspector holds the
editable text. For the graph rules, see [Architecture](ARCHITECTURE.md#graph-reduction).

## Overview, graph and table

The bare root opens **全景** (`mode=overview`). **图谱** is the default for
existing links with a graph, perspective, item or local neighborhood. **表格**
uses `mode=list`. Opening a reading entry or bookmark shows a detail drawer.

The overview uses the current SQLite snapshot. Its map presents ticket
groups, or note kinds for a notebook without tickets. A unit represents one
item in small groups. Above 32 items in a group, the map packs like states
together and indicates the maximum per column. Labels show exact counts.
Tall accent-colored units are in progress, pale units are done, low gray
units are open and hollow outlines are closed. These are categorical
states. Only done work appears in the completed section.

Select a group to read its tickets and directly linked notes. Select it
again or choose **清除分组** to restore the whole project. Entries within
each section are ordered by most recent update. **固定到全景** stores one
target identifier per graph in this browser, under
`moldloft.bookmark.v1:<graph-id>`. The current snapshot supplies its title.
An unavailable target leaves no bookmark on screen.

**整理交接** opens an editable text excerpt with the revision, scope,
identifiers and titles. A bookmark is included only within its scope.
Note bodies, code excerpts and pending proposals stay out of the excerpt.
Only **复制摘录** requests a clipboard write. Closing discards the text.

## Motion and sound

**实时动效** in settings controls the optional [pointer response](src/moldloft/static/parallax.js)
on the overview and graph, perspective changes and inspector reveals.
By default the switch follows the system reduced-motion
preference. Switching it on or off saves an independent choice for this browser
(`moldloft.motion.v1`). **恢复跟随系统** removes the override and immediately
uses the current system preference. Dragging and zooming remain available
with motion disabled.

The graph uses a [finite-distance camera](src/moldloft/static/camera.js)
with a frame parallel to the grid. Each card floats above the grid as a
single face. Its title, controls and hit region move and scale with it.
The point light follows the latest mouse position on the next frame, including
during pan and zoom. The viewpoint eases toward the pointer independently.
Turning motion off leaves a static view of the same materials and preserves
direct manipulation.

### Reading graph height

The [card heights](src/moldloft/static/relief.js) express what deserves a
closer look. The highest applicable tier wins. A mark changes neither the
underlying item nor its layout. Only `done` satisfies a dependency.

| Height at 100% | Meaning |
| --- | --- |
| 20 px | Selected item |
| 16 px | Local center, connection source, proposal change, review hint, stale or missing evidence, open question, contested material, active work or a high-priority unfinished ticket |
| 11 px | Ready ticket or proposed material |
| 6 px | Other unfinished work, reference material and collapsed groups |
| 2 px | Done or closed work, resolved and retired material |

Each plane has a magnification of `1 / (1 − z/D)` where z is the height
in screen pixels and D is the camera distance. As D tends to infinity
the magnification tends to one, leaving a parallel projection along the
same viewing direction. Selection interpolates height for 160 ms on the
pointer clock. Reversing a selection starts from the current height.
On a fitted map the floating labels sit 6 px above the grid, rising to
10 px for the selected item. Each leader follows the projected card center.

[Connectors](src/moldloft/static/connectors.js) interpolate height along
the route length. An endpoint on the far side of a compound work item
continues through the margin to its visible card. The stroke, arrow,
secondary line and click path share the resulting geometry. The stored
ELK layout remains unchanged.

During pan, zoom and pointer easing, each height can reuse its projected geometry while
the remaining perspective correction stays below half a CSS pixel
on both axes across the viewport. A change at either end updates the
whole route. The final frame settles on the exact projection. The viewport
clips all arrows together.

### Glass, shadows and light

The SVG draws a translucent face with a stable tint. A
[lighting pass](src/moldloft/static/glass.js) projects the mirror image
of the light onto the face, lights the nearest rim and reflects a smaller
highlight in the opposite bevel. Light falls off separately for each
card. The status strip and selection corners emit their own color even
when the pointer is far away. They have no idle animation.

Ambient occlusion stays under each card. The cast shadow moves away
from the pointer along the light ray to the grid. Both soften with
height. Shadow textures and glows are reused. Unchanged card planes can
reuse their lighting only while the projected light stays within half a
CSS pixel of the same pointer position on both axes. A 32 px
margin keeps the viewport covered until the next paint. The light and
shadow layers cannot take focus or pointer input.

### Grid and emblem

The [grid](src/moldloft/static/graph-grid.js) shares the graph origin and
uses the same camera sample as the moving surface and zoom readout. Each doubling of zoom
introduces new lines halfway between existing ones. Line opacity and
registration marks cross-fade at each change of scale. The canvas covers
the visible area and a 20 px margin. Pointer movement translates this raster.

The three prisms in the [Moldloft emblem](src/moldloft/static/emblem.js)
turn with the mouse on a separate 332 × 300 pixel canvas. Their pivot stays
in the upper left of the viewport.
Only the graph and its grid track pan and zoom. The emblem casts its shadow
onto the grid and never intercepts a click.

### Interaction sounds

**交互音效** has a separate local switch. Audio starts on a gesture. The
browser remembers the switch and level under `moldloft.sound.v1`. The
initial level is −12 dB. The slider advances in 1 dB steps from −48 to
0 dB and applies `10 ** (dB / 20)` to the master gain. Muting stops the
active voices and preserves the level. **试听** plays the completion cue.

The tuning values below record the current mix for listening comparisons.
Use the [listening guide](docs/UI-GUIDE.md#交互音效) to judge changes by ear.

The [11 base cues](src/moldloft/static/cues.js) combine the gesture
with [surface sounds](src/moldloft/static/cue-materials.js). Glass gives
controls a light tap, notes have paper friction and tickets have a mechanical
latch with a short electronic accent. The mixer uses each original cue's
K-weighted energy as its reference before bass compression.

Tickets and notes share an [accent pitch map](docs/UI-GUIDE.md#工单和笔记的色条与音高)
centered on the blue 622 Hz click. Endfield starts from stacked fourths and
Loft and Monokai from B6. Notes use these intervals directly. Tickets widen
them by 40%. Hover is eight semitones above the corresponding click. Only
the note's pitched gesture and overtones move, leaving paper friction intact.
Only tickets add a noise burst, lasting 33 ms on hover and 98 ms on click.
Closed or unclassified tickets retain the base cue. Switching themes takes
effect on the next interaction without replaying any sound.

Activating a graph edge uses the two visible endpoints' state colors.
Matching colors, a missing endpoint or an unmapped tone retain the original
`open` cue. Each of the ten unequal pairs of red, blue, green, yellow and gray
has a [three-note voicing](docs/UI-GUIDE.md#连线点击) per theme. When one
endpoint is gray, the other supplies the main pitch and the theme supplies
two softer supporting notes.
Reversing the endpoints leaves the sound unchanged. Review stripes, edge
highlights and judgments do not retune it. Edge hover stays silent.

The output stage runs on each summed cue after loudness matching, before
caching and panning. A phase-aligned 305 Hz crossover isolates the bass.
Compression starts around −24 dB with a 6 dB knee, 5.5:1 ratio and 4 dB
maximum reduction. The detector reads 1.5 ms ahead with a 4.2 ms attack
and 48 ms release. Delay is off. The upper bands bypass the compressor.
After compression the blue note gains 3 dB. Match all note variants to
the full-buffer RMS of the corresponding blue action before master volume.
The targets are −22.05 dBFS for clicks and −29.22 dBFS for hovers.
Gray notes use fingertip contact without the pitched voice or glass.
The 126 ms click keeps a soft impact. The 44 ms hover is friction alone.
Edge chords replace only the pitched gesture and ring of `open`. They share
one impact, contact and glass layer. After the same bass compression,
each 156 ms chord matches the full-buffer RMS of `open` (−24.70 dBFS).
Overlapping cues retain their own envelopes.

One shared 220 Hz low shelf follows the volume slider. The default −12 dB
setting is flat. Each 4 dB increase in volume reduces the bass by 1 dB.
The boost stops at +6 dB for settings at or below −36 dB and the cut reaches
−3 dB at full volume. The filter and master gain change smoothly without
regenerating buffers.

Mouse position affects stereo placement. A rapid sweep
can start at most one hover sound every 88 ms. The [mixer](src/moldloft/static/sound.js)
reuses each waveform and limits simultaneous voices to four. A successful
transition to `done` or an applied proposal has its own confirmation.
Typing, background updates and draft autosaves have no notification sound.

## Perspectives

The four buttons above the canvas change the projection of the current graph
and its table. A URL without a `view` parameter starts at **全量**. The browser
keeps the graph ID and item ID when switching, even if the destination omits the
item. In that case the inspector remains open and the canvas offers a return
link. Explicitly following a link to an item outside the current perspective
opens a perspective that contains it. In a local graph, inspection stays
independent of the pinned center, even when that center is hidden in a
different perspective.

| View | URL | Visible items |
| --- | --- | --- |
| 全量 | default | Tickets, containment, dependencies, notes and note links, with the existing filters. |
| 知识 | `?view=knowledge` | All note kinds (**全部知识**) or claims and their arguments (**命题**, `scope=arguments`). |
| 产品 | `?view=product` | Designs, decisions, open questions and their immediate note neighbors in either direction. |
| 工程 | `?view=engineering` | Tickets and dependencies by default (**仅工单**), with optional notes. |

The range selector applies to both canvas and table. **知识** and **产品**
set aside tickets, status and group filters, and the show-notes toggle.
Older knowledge URLs with `scope=decisions` or `scope=open` open **产品**.

In **产品**, give a general note a title beginning with `Design · ` or `设计 · `
followed by the design name. These exact [title prefixes](src/moldloft/static/layout.js)
control presentation only. The original title and note kind stay intact.
Designs get the largest cards. Decisions and open questions follow, with
smaller cards for sources. The index and table put these three primary roles
first. The layout places designs and open questions before decisions and
sources on undirected associations. Directed links keep their original direction.

In **知识**, a complete argument can appear as paths from its inputs to
its conclusions. Paths sharing an inference count as one argument. Open a
path to read the reasoning and inspect the stored conclusion link. Follow
the inference title for its source note and Git anchors. The index and
table omit folded notes until searched. Searching for an inference shows
its paths and their endpoints. Other inferences sharing those endpoints
must match the search to appear. Direct links still open the original
notes, and **全量** keeps their cards.

In **知识** and **工程**, each input would need a path to every conclusion.
If that would draw more paths than the original links, the view keeps the
inference card and its links. In **工程**, this also makes the inference
available in the index and table when both sides have ticket links in scope.

In **工程**, **执行相关** (`scope=work`) shows ticket links other than
`relates`, plus linked accepted decisions, open questions and both endpoints
of folded arguments. Verification links use a distinct line style.
**全部关联** (`scope=linked`) includes all directly attached graph notes.
**仅工单** (`scope=tickets`) restores the default. The full
graph's show-notes preference is independent. If the selected graph note is
outside the engineering range, choose **查看关联工单** to see its direct
neighbors. The jump temporarily clears search, status, group and edge filters
and expands folded tickets. **还原视角** restores those settings and the
previous range, including any pinned center. In **仅工单**, a pinned note
can still reach its directly linked tickets in one step. Further steps
follow ticket dependencies. The note and its links stay hidden.

Select a ticket or on-graph note and press **局部图谱**. The **中心** label
stays with that item as the inspector visits neighbors. **还原视角** keeps the
last selection and restores the previous camera when the layout still matches.
If the layout changed or the page opened on a local link, it fits the current
graph. A deleted or off-graph center ends local mode.

While a pending proposal has a preview, the canvas shows the expanded full
graph with all edge types, regardless of filters or a pinned center. This
keeps changes such as a disconnected ticket deletion visible. **退出预览**
returns to the previous selection and camera when the layout still matches.
Reviewing a proposal inside a local graph leaves the earlier full-graph
camera available for **还原视角**.

Local graph URLs carry the selection in `item` and the center in `center`
when they differ. Older `local=1` links use `item` as their center. The URL
can include `depth=2` or `depth=3` and `direction=upstream` or `direction=downstream`. Canvas counts
reflect the visible cards and edges after filtering and collapsing.

Reference notes stay off the canvas. In the engineering view, two directly
attached notes may share a path through a hidden inference. A dashed
**经论证** edge represents a premise or supporting input followed by a support
link. **经论证反驳** ends in a challenge, so a counter-argument stays visible in
this view. Click either or press Enter to inspect the underlying inference.
Rejected and superseded inferences are not folded into a path. The projection
never writes these shortcuts back into the graph.

Switching between knowledge, product and engineering passes through the full layout. The
intermediate scene never changes the URL, selection or filters. Cards travel
by stable item ID between fitted cameras. The old routes disappear and
the incoming paths follow the moving faces as they fade in. The canvas
caches up to eight layouts in memory and reads fresh item metadata on every
paint. A direct transition lasts 200 ms. A transition through the full layout
uses two 150 ms legs, with the target layout requested alongside the full
layout. With workbench motion off, the canvas skips the intermediate scene
and animations.

The ELK worker starts on the first layout cache miss. After the first graph
paint, the canvas prepares other primary views during idle
time. Browser storage under `moldloft.geometry.v1` holds at most eight
numeric layouts, keyed by a digest of structural inputs. Filtered searches,
local neighborhoods and previews skip persistent caching. Geometry contains
no item IDs, titles, group names or text. Cache misses, unreadable entries
and disabled storage fall back to the layout worker.

## Color and themes

| Role | CSS properties | Where it appears |
| --- | --- | --- |
| Ground and ink | `--ground`, `--panel`, `--panel2`, `--ink`, `--ink2`, `--rule`, `--rule2` | Workspace, panes, text and dividers. Cards use `--node-bg` and `--node-border` on `--canvas-bg`. |
| Muted | `--muted` | Closed tickets, historical notes, background sources and `relates` edges. |
| Danger | `--danger` | Blocked tickets, contested claims, `challenges` edges, drifted or missing pins, save conflicts and deletion previews. |
| Attention | `--attn`, `--attn-soft` | Ticket selection, active work, stale note stripes, unsaved drafts and map landmarks. |
| Information | `--info`, `--info-soft` | Ready tickets, default note states and `supports` edges. |
| Structure | `--struct` | Group headings, done tickets, confirmed or resolved notes and added cards. Group frames use `--group-bg` and `--group-border`. |

`theme.js` sets `data-theme` on the document root and saves the choice under
`moldloft.theme.v1` in local storage. An absent or invalid preference selects
`endfield`. Endfield and Monokai are dark. Loft follows the OS color scheme.
See the [theme registry](src/moldloft/static/theme.js) and [CSS definitions](src/moldloft/static/app.css).

| Theme ID and label | Ground | Muted | Danger | Attention | Information | Structure |
| --- | --- | --- | --- | --- | --- | --- |
| `endfield` · 终末地 · Endfield | `#101315` | `#899599` | `#FF827D` | `#EDFD44` | `#8ECCE8` | `#7BC8AC` |
| `monokai` · Monokai | `#22231E` | `#A59F88` | `#FF6598` | `#E6DB74` | `#66D9EF` | `#A6E22E` |
| `loft` · 放样间 · Loft (light) | `#DDD9CC` | `#51564E` | `#972C1C` | `#754900` | `#1D5A8A` | `#175F46` |
| `loft` · 放样间 · Loft (dark) | `#0A1012` | `#90A39C` | `#DC6A50` | `#E0AE46` | `#7CC2F5` | `#46C48A` |

## Cards and accents

Standard ticket and note faces are 114 SVG units tall and at most 244 wide. The title
wraps to two lines. A ticket's solid left bar is 4 units wide. Ready uses
`--info`, in-progress uses `--attn`, and unfinished blockers
override the fill with `--danger` on active tickets. Terminal tickets use
`--struct` for `done` and `--muted` for `closed`. Terminal cards have opacity
0.74, rising to 1 when selected.

A ready ticket is open with no unfinished direct blockers. Its face has a
1.6-unit information stroke. The SVG avoids per-card blur and glow filters.

Below 0.55×, cards switch to identifiers or note kinds. A short title is
included from about 0.44×. Below 0.22× the map emphasizes outlines and
group names. Small hysteresis bands prevent flicker when zooming back in.
Hover or focus for the full title. Up to three callouts identify the
selection, pinned center and ongoing tickets where there is room. Select
one to inspect its target. Dragging the map still pans.

The [note state](docs/note-attention.md) colors the top, right and bottom
edges. An open SVG path fills the entire hit area. The glass highlights also
leave the left edge open. `noteAccentDashes(height)` draws six-unit stripes
in the same color except when `adoption_stale` turns just the stripes yellow.
The selection rises with four ink-colored corners at every zoom level.
Product sources are muted unless a claim is explicitly contested.
Inferences retain a dashed outline. Graphs containing claims or inferences use a compact top-down
layout for all four views. Their item faces measure 202 × 66 units plus
21 units per visible badge row. Local diagrams and the argument range use
248 × 83 faces with a third title line. Support arrowheads use a fixed
15-unit marker so the double stroke remains visible between adjacent cards.
See the [SVG drawing code](src/moldloft/static/canvas.js).

Badges rank by urgency. Information (`--info`) marks ready work and pending
evidence (**待纳入依据**). A notice
(`--attn-soft`, **反证待评估**) asks for a look when convenient. Attention
(`--attn`, **依据待复核**) asks for review before relying on the item. Danger
(`--danger`) marks blocked work and drifted or missing pins. The status line under
the canvas counts individual open challenges and pending supports. The
inspector lets readers expand each source and act on it individually.
An open review panel stays open through unrelated edits and closes when its
target or source changes.

## Edges and navigation

| Canvas edge | Fallback token | Width and dash array (SVG units) | End marker (SVG path) |
| --- | --- | --- | --- |
| `requires` (blocker → blocked ticket) | `--edge-requires` | 2.5, solid | Filled triangle `M0 1 L10 5 L0 9 z` |
| `assumes` | `--attn-soft` | 2, `10 5` | Open chevron `M1 1 L9 5 L1 9` |
| `supports` while awaiting admission | `--info` | 2.5, `5 4` | Same as admitted support |
| `supports` | `--info` | 5, solid, with a 1.8-unit `--canvas-bg` line drawn over its center to form two rails | Same filled triangle as `requires` |
| `challenges` | `--danger` | 2.6, `9 3 2 3` | Terminal bar and stem `M8 1 L8 9 M0 5 L8 5` |
| `tested_by` | `--struct` | 2.5, `12 4 3 4` | Diamond |
| `via` (display only) | `--attn-soft` | 2.5, `5 6` | Open chevron |
| `via_challenges` (display only) | `--danger` | 2.5, `5 6` | Terminal bar and stem, as for `challenges` |
| `relates` | `--muted` | 1.6, `2 5`, round caps | None |

Each rendered edge receives a `userSpaceOnUse` SVG linear gradient from its
source node's state color (independent of the review stripe) to its target node's
accent tone. Filled arrowheads and open markers share the line's gradient through
SVG `context-stroke`. Browsers without context paint use the target accent for the
marker. Rest a mouse or pen on one edge for 65 ms to emphasize its line,
marker, argument label and judgment icon. The line and marker use `--attn`.
Removed edges keep `--danger`. Crossing an edge leaves its appearance unchanged.
Clicks, taps and keyboard activation take effect immediately.
Markers use a 10 × 10 viewBox and reference point (9, 5). Most markers
measure 7 × 7 stroke widths. Support arrows use 15 × 15 graph units
so the two rails can change width independently of the arrowhead.
They appear on terminal route sections. Open markers use a 1.85-unit stroke
with round caps and joins. A transparent 12-unit stroke (24 with touch
targets) gives every edge a continuous click target. Click a single note link or
ticket dependency, or press Enter or Space when it has focus, to open **关系判断**.
Either endpoint's inspector offers the same action in reading mode. The dialog
shows the link's stored direction, endpoint versions and text. For an inference
it also shows the current state and any **依据待复核** warning. Each input
shows its own state. Off-graph sources are labeled **图谱外参考** and excluded
from the joint basis. Click an endpoint title to open it. A stale judgment
keeps the reviewed versions visible for comparison.

**图层 → 关系判断** explains the marks on individual links. A plain line
means **默认认可** (accepted by default). A circle with a check marks explicit
acceptance, a diamond with a question mark indicates doubt, and a clipped
square with a cross indicates rejection. A broken ring around any mark means
an endpoint has changed and the judgment needs review (**需复核**).

Click **关系待核对** in the graph footer to search disputed, rejected and
stale relationships in the current view. Each real link counts once, even
in a bundle or across several knowledge paths. Select a result to open
its judgment. The shortcut stays hidden during connection and proposal preview.

Saving records a timestamp, judgment and optional reason for that relationship alone.
It leaves evidence admission, challenge assessment and ticket readiness intact.
The first save upgrades the database to schema 4. Stop older writers and back up
first. A conflicting save keeps the draft open. **核对新版本** displays the
latest endpoints and saved judgment alongside the draft for a separate save.
**恢复默认认可** asks for confirmation, clears the record and leaves the link in place.

During proposal preview or ticket connection, dependency clicks select the
blocked ticket and note-link clicks select the source note. A bundled edge
navigates to its first underlying relation. A folded engineering path opens the inference.
Hovering a connected card highlights adjacent edges and dims other edges to
opacity 0.23. The outline responds immediately. Only at map scale do the
caption and route emphasis wait 65 ms to avoid flashing across tiny cards.
Isolated cards leave the rest of the graph at full contrast. In the full
graph, selection keeps neighbors and edges highlighted in `auto` and `touch`
mode. In a local graph the center and selection keep their own markers.
Only hovering or focusing a card with the keyboard highlights its neighbors
and edges, and the highlight clears on leave or blur.

Drag empty canvas to pan, scroll to zoom about the pointer, or double-click
empty canvas to fit. Revealing a card in map or index detail centers it at
0.85×. At full text detail, reveal recenters only when the card center
falls outside the inset viewport. Fit and keyboard zoom allow space for
the floating controls.

During a pan or pinch the camera accumulates all pointer deltas. One
animation-frame callback transforms the shared surface relative to the last
committed camera. The fixed frame handles input, clipping and keyboard
focus so its outline stays put during the first drag after a reload. Release or
cancellation commits the final SVG transform, including any movement since
the last frame. Hover updates use the incident edges of the old and new
cards, indexed once per paint.

## Touch input

`moldloft serve --input MODE` (or `MOLDLOFT_INPUT`) sets `html[data-input]`
from `GET /api/ui`.

| Mode | Canvas gestures | Wheel without Ctrl | Touch targets | Pin neighbors in full graph |
| --- | --- | --- | --- | --- |
| `auto` (default) | touch and pen | zoom | when `(any-pointer: coarse)` | yes |
| `touch` | touch and pen | pan | always | yes |
| `mouse` | none | zoom | never | no |

[`PointerGestures`](src/moldloft/static/gestures.js) turns a one-finger drag
into a pan once it moves more than `tapSlop`, even when it starts on a card or
edge, and the click that would follow is dropped. Two fingers pinch about their
midpoint and pan with it; lifting one continues the pan. Two background taps
within `doubleTapMs` and `doubleTapSlop` fit the canvas, and two taps on a
splitter reset it. `TOUCH_DEFAULTS` holds 8 px, 300 ms and 24 px.
In `touch` mode a line-mode wheel delta counts as 16 px and a page delta as one
canvas height.

Touch targets come from CSS variables: `--touch-target` 44 px minimum height
for buttons, fields, summaries, toggles, list items and palette options;
`--touch-edge-hit` 24 px; `--touch-toggle-hit` a 40 px circle behind the
collapse control; `--touch-splitter-hit` 10 px on each side of a splitter.
After a finger press, `html.touch-active` suppresses `:hover` styles so they do
not stick; a mouse or pen press clears it.

## Panes and sidebar

The navigator starts at 250 px (range 180–520) and the inspector at 360 px
(range 260–680). The desktop grid uses 5 px splitters and a 260 px center
minimum when either pane is open. Drag a splitter to resize. Pane widths and
collapse flags are saved under `moldloft.panes.v1`. At 960 px viewport width
or less the panes become temporary drawers. They use the same editor DOM
across resizes. The right pane appears when an item is selected.

- **Index.** Use the section counts to jump to matching tickets, on-graph
  notes or references. Ticket counts exclude parents shown solely for
  context. Each sticky group header shows done tickets over all tickets in
  that group, independent of filters and folds. Closed tickets stay in the
  denominator.
- **Ticket row.** The ID and status sit to the left of a three-line title.
  They move above the title when the pane narrows to 220 px or less.
- **Note row.** The first line contains the ID, state and kind. The title
  takes up to two lines. Selected ticket and note titles expand in full.
- **List view.** The table puts ID and title in the first column, followed by
  status/state, priority/kind and group/location.

## Keyboard controls

| Context | Keys | Action |
| --- | --- | --- |
| Workbench | Ctrl/Cmd+K | Toggle the command palette. Opening requires that there is no other dialog open and IME composition is inactive. |
| Palette search | ↑ / ↓, Enter, Esc | Cycle through results, choose a result, or close the palette with one Esc. |
| Inspector draft | Ctrl/Cmd+S | Save after any active IME composition finishes. |
| Panes | `Alt+[` / `Alt+]` | Toggle the left / right pane. |
| Focused splitter | ← / →, Shift+← / → | Move the divider 16 px or 48 px with Shift. |
| Focused splitter | Home or double-click | Restore that pane's default width and expand it. |
| Focused canvas | Arrows, Shift+arrows | Pan 32 px or 96 px with Shift. |
| Focused canvas | `+` or `=`, `-`, `0` | Zoom in or out by a factor of 1.2, or fit the graph. |
| Focused card or collapse control | Enter or Space | Activate the card or toggle its children. |
| Connecting tickets | Esc | Cancel the connection when no dialog is open. |

## Markdown preview and saving

An item opens for reading. The title panel shows the item kind and version.
Shortcuts above the text jump directly to relevant sections such as
subtasks, dependencies, incoming links and code anchors. Long note summaries
follow these shortcuts. **编辑** creates the form on demand, including
relation pickers and management actions. **保存并阅读** waits for a successful
save before restoring the reading position. Input reviews remain available
while reading. The proposal inspector presents the brief and rationale
before the individual operations.

The inspector previews ticket descriptions, technical notes and note bodies.
`markdown.js` builds DOM nodes and assigns text directly. Its block syntax
covers paragraphs, headings of levels 1–6, blockquotes, unordered lists
(`-`, `*`, `+`), numbered lists (`1.`), task items (`[ ]`, `[x]` or `[X]` after a
bullet), horizontal rules (three or more hyphens or asterisks), and
triple-backtick fences with an optional language label. Task markers are
display-only. Inline syntax covers backtick code, asterisk emphasis and strong
text, double-tilde strikethrough, and navigable item references such as `#12`
and `n-window`. HTML and Markdown URL syntax display as text.

The inspector saves when focus leaves it, on an outside pointer press, window
blur, a hidden tab, Ctrl/Cmd+S or before a guarded action such as switching
graphs. A save waits for composition to end and the final input event to land.
Background refreshes preserve unsaved fields. A failed save offers retry. On a
version conflict, the inspector shows the server and draft values and lets the
user load the server version or reapply the local edits. If the item was
deleted, the draft stays available to copy or discard.
