# Moldloft MCP reference

An MCP client can read a graph, verify Git anchors and queue changes. A human
reviews the preview and applies or rejects the batch in the workbench.

## Connect

| Transport | Client configuration |
| --- | --- |
| Streamable HTTP | Run `moldloft serve` and connect to `http://127.0.0.1:8787/mcp`. |
| stdio | Launch `moldloft mcp` with the same database path and repository mappings as the workbench. |

For LAN access, `--listen` binds the server to `0.0.0.0`. Set
`MOLDLOFT_ALLOWED_HOSTS` (or `MOLDLOFT_MCP_ALLOWED_HOSTS`) to the comma-separated
`Host` values REST, workbench and MCP clients will send. In this PowerShell
example the client connects to `http://192.168.1.4:8788/mcp`.

```powershell
$env:MOLDLOFT_ALLOWED_HOSTS = "192.168.1.4:8788"
moldloft serve --listen --port 8788
```

The parent HTTP middleware and MCP transport share one unified Host allowlist
that always includes `localhost:*`, `127.0.0.1:*` and `[::1]:*` (plus an explicit
non-wildcard `--host` bind). Unapproved hosts receive HTTP `421` across REST,
workbench and MCP routes, and non-safe HTTP writes also enforce same-origin and
`Sec-Fetch-Site` checks. See the user guide for
[workspace settings](docs/v2-guide.md#locate-the-workspace-and-repositories)
and a [stdio client example](docs/v2-guide.md#connect-an-mcp-client).

## Tools

The keys below belong to the JSON object in `content[0].text`. The six read
tools include a boolean `truncated`. Their 60,000-byte budget counts the
serialized object and an escaped, indented text copy, with 256 bytes reserved
for the envelope. Lists keep whole entries. Oversized text fields in a document
can be shortened. A requested row `limit` applies before this byte check. The
proposal receipt has just the three keys listed below.

| Tool and parameters | Result keys (plus `truncated` on reads) |
| --- | --- |
| `list_graphs()` | `graphs` |
| `get_ready_work(graph_id="default", limit=50)` | `graph_id`, `revision`, `tickets` |
| `get_item(target, graph_id=null, include_drift=false)` | `graph_id`, `revision`, `item`, `neighbors`, `anchors`. Adds `drift` when requested. |
| `search(query, graph_id="default", kind=null, limit=30)` | `results` |
| `verify_ground_truth(graph_id="default", target=null)` | `summary` (counts by observed status), `results` |
| `propose_changes(operations, base_revision, summary, rationale, graph_id="default", request_id=null)` | `proposal_id`, `graph_id`, `status` |
| `get_proposal(proposal_id, section=null, cursor=null, limit=null)` | By default, `proposal_id`, `graph_id`, `status`, `created_at`, `decided_at`, `summary`, `rationale`, `decision_note`, `result`. See [Reading large receipts](#reading-large-receipts) for sections. |

- **Graphs and ready work.** Graph rows contain `id`, `name`, `revision`,
  `ticket_count`, `note_count` and `pending_proposals`. Ready rows contain
  `id`, `title`, `status`, `ready`, `priority`, `version`, `parent_id`,
  `group_name`, `blockers`, `review_notes`, `upstream_changes`, `assumptions`
  and `anchor_count`.
  Only open tickets with zero unfinished direct blockers qualify.
- **Items.** A target is a string such as `"12"`, `"#12"`, `"ticket:12"`,
  `"n-window"` or `"note:n-window"`. Omitting `graph_id` in `get_item` looks up
  the owning graph. Neighbors contain `target_type`, `target_id`, `title`,
  `relation` and `direction` (`in` or `out`). Ticket relationships here are
  `contains` and `blocks`. Notes use the relations below. The `item` contains
  the stored row, plus `blockers`, `ready`, `assumptions`, `review_notes` and
  `upstream_changes` for a ticket. A note has `adoption_stale`, `review_notes`,
  `pending_supports`, `open_challenges`, `challenge_reviews` and `upstream_changes`.
  Outgoing note links appear in `neighbors`. A reviewed note link or ticket
  dependency in either direction includes a read-only
  `review` with `state` (`accepted`, `disputed`, `rejected`), `rationale`,
  `source_version`, `target_version`, `reviewed_at` and `stale`. Versions follow
  link direction (blocker to blocked for dependencies) even on incoming rows.
  An absent `review` means accepted by default. Only an explicit save records
  a timestamp. Clearing the judgment restores the default and omits `review`.
  A judgment applies only to that relationship. It does not change a claim,
  acknowledge evidence or unblock a ticket. MCP cannot write these judgments.
  Saved `anchors` carry the authored and computed fields described
  below, plus `id`, `graph_id`, `target_type`, `target_id` and `created_at`.
- **Search.** Use `kind` of `"ticket"`, `"note"` or `null`. ID, full-text prefix
  and literal substring matches return `item_type`, `item_id` (text), `title`
  and `summary` (the description for tickets). All tools with a `limit` accept
  integers from 1 through 1,000.
- **Git verification.** Omit `target` to check the whole graph. Each result
  has `anchor_id`, `target_type`, `target_id`, `repo`, `kind`, `status`,
  `head_sha`, `pinned_sha`, `current_range`, `diff`, `working_dirty`, `message`
  and `suggested_pin`. The optional `drift` in `get_item` is the same list for
  one item. For the five statuses, see the [Git workflow](docs/v2-guide.md#verify-a-claim-against-git).

## Reading large receipts

Start with `get_proposal(proposal_id=pid, section="summary")` to read a decision
or check a CLI batch. This keeps the receipt metadata, including the created ID
map and revision, and replaces the two lists in `result` with top-level
`counts.operations` and `counts.changes`. The response also echoes `section`.
An unusually long brief or ID map can still set `truncated`.

Until application, `result` and both counts are null. A null count also
identifies a list missing from an older receipt. Requesting a missing list
returns a tool error. A recorded empty list has count zero and an empty page.

For details, call the same tool with `section="operations"` or
`section="changes"`. The two sections have independent cursors. Pages contain
the stored **applied** operations, including reviewer edits, or the resulting
field changes with allocated IDs. Reading them never recomputes a preview.

1. Omit `cursor` for the first page. An optional `limit` caps the number of
   rows from 1 through 1,000. The byte budget can end a page sooner.
2. Each page identifies `proposal_id`, `graph_id`, `status`, `revision`,
   `section`, the full row count `total` and the zero-based row `offset`.
   Append `items` in order. Normally `fragment` is null.
3. For a single row larger than a page, `items` is empty. Concatenate
   `fragment.text` at the same row offset until `fragment.last` is true,
   then parse the joined JSON once. `fragment.offset` counts Unicode code
   points in that row's JSON text.
4. Pass the opaque `next_cursor` back as `cursor` with the same proposal ID
   and section. Stop only at null. Complete pages have `truncated=false`
   even when more pages follow. Replaying a cursor reads the same stored data
   while the receipt exists.

For example, this Python helper uses an initialized MCP `ClientSession` to
read either list without assuming a page size.

```python
import json

async def receipt_rows(session, pid, section):
    cursor, parts = None, []
    while True:
        result = await session.call_tool("get_proposal", arguments={
            "proposal_id": pid, "section": section, "cursor": cursor,
        })
        if result.isError:
            raise RuntimeError(result.content[0].text)
        page = json.loads(result.content[0].text)
        for item in page["items"]:
            yield item
        if part := page["fragment"]:
            parts.append(part["text"])
            if part["last"]:
                yield json.loads("".join(parts))
                parts.clear()
        cursor = page["next_cursor"]
        if cursor is None:
            break
```

Omitting `section` preserves the original bounded response. If that response
is truncated, start each detail section from the beginning. Only the two
detail sections accept `cursor` and `limit`. After upgrading a running server,
restart the HTTP or stdio process and refresh the client's tool list.

## Proposal operations

Supply 1–100 objects in `operations`. Each requires `op` and exactly the other
keys in its row. Ticket and anchor IDs are positive signed 64-bit integers
(decimal strings of up to 19 digits are also accepted). A new ticket needs a
unique batch-local `temp_id` matching `new:[A-Za-z0-9_-]{1,40}`. Use it wherever
the batch references that ticket, including parents, dependencies, note links
and anchor targets. A new note needs a workspace-unique ID matching
`n-[a-z0-9][a-z0-9-]{0,62}`. Both patterns match the whole ID.

| `op` | Other required keys | Effect |
| --- | --- | --- |
| `ticket_create` | `temp_id`, `fields` | Create a ticket and allocate its numeric ID on apply. |
| `ticket_update` | `ticket_id`, `fields` | Patch the supplied ticket fields. |
| `ticket_delete` | `ticket_id` | Reparent children to the deleted ticket's parent. Remove incident dependencies, incoming note links and attached anchors. |
| `edge_add` | `blocker_id`, `blocked_id` | The blocked ticket depends on the blocker. |
| `edge_remove` | `blocker_id`, `blocked_id` | Remove that directed dependency. |
| `note_create` | `id`, `fields` | Create the named note. |
| `note_update` | `note_id`, `fields` | Patch the note and optionally replace its outgoing links. |
| `note_delete` | `note_id` | Remove the note, its incoming and outgoing links, and its anchors. |
| `anchor_add` | `target_type`, `target_id`, `anchor` | Pin evidence on a `ticket` or `note`. |
| `anchor_update` | `anchor_id`, `anchor` | Merge the supplied coordinates or text with the existing anchor and resolve the pin again. |
| `anchor_remove` | `anchor_id` | Remove the saved anchor. |
| `upstream_ack` | `target_type`, `target_id` | Record that a `ticket` or `note` has taken its `upstream_changes` into account. |
| `basis_accept` | `note_id`, `source_note_id` | Include one recorded evidence note listed in the target's `pending_supports`. |
| `challenge_ack` | `note_id`, `source_note_id` | Mark one current `open_challenges` entry as assessed, leaving the verdict unchanged. |

### Ticket and note fields

| Object | Allowed keys and defaults |
| --- | --- |
| Ticket `fields` | `title` (required on create), `description`, `tech_notes`, `group_name` (default empty), `parent_id` (default `null`), `status` (default `open`), `priority` (default `medium`) |
| Note `fields` | `title` (required on create), `summary`, `body` (default empty), `kind` (default `note`), `state` (default by kind), `in_graph` (boolean, default `true`), `links` (initially empty) |

Titles must contain non-whitespace text. Limits in characters are 200 for
`title`, 80 for `group_name`, 1,000 for note `summary` and 20,000 each for
`description`, `tech_notes` and `body`. Ticket statuses are `open`, `in_progress`,
`done` and `closed`. Priorities are `low`, `medium` and `high`.

| Note kind | States (default first on create or change of kind) | Outgoing relations |
| --- | --- | --- |
| `assumption` | `proposed`, `adopted`, `refuted`, `retired` | `assumes`, `relates` |
| `claim` | `proposed`, `supported`, `contested`, `refuted`, `superseded` | `assumes`, `tested_by`, `relates` |
| `inference` | `proposed`, `accepted`, `rejected`, `superseded` | `supports`, `challenges`, `relates` |
| `question` | `open`, `resolved` | `relates` |
| `evidence` | `recorded`, `superseded` | `supports`, `challenges`, `relates` |
| `decision` | `proposed`, `accepted`, `superseded` | `relates` |
| `note` | `active`, `archived` | `relates` |

Each entry in `fields.links` requires `relation`, `target_type` (`ticket` or
`note`) and `target_id`. Targets must exist in the resulting graph. Duplicate
and self links are invalid. On update, omitting `links` preserves the list.
Supplying `[]` clears it. Removing a link discards its judgment, even if the
same batch recreates the link. Leave `review` out of `fields.links`.

A claim's `assumes` link points to a ticket or inference using it as a
premise. Use `relates` for a quick association. To make a claim depend on
premises, link each assumption or claim to an inference with `assumes`, then
link that inference to the conclusion with `supports`. Existing direct
premise links to claims can be kept or removed. A `tested_by` link points to a
verification ticket. An inference's `supports` and `challenges` links must
point to claims. Evidence can support or challenge either an inference or
the claim itself. To attach inputs to an inference, update the originating
evidence, assumption or claim, preserving its other outgoing links.

| Computed field | Level | Meaning |
| --- | --- | --- |
| `review_notes` | Warning | Notes whose condition undermines this item. Review before relying on it. |
| `adoption_stale` | Warning | The text or an input changed after the note was confirmed. |
| `pending_supports` | Information | Late direct evidence waiting for admission to a supported claim or adopted assumption. |
| `open_challenges` | Notice | Counter-evidence or counter-arguments not yet weighed. Handle it when convenient. Between information and a warning, and never passed on to other items. |
| `challenge_reviews` | Record | Current assessed challenges keyed by source ID. The value is a UTC timestamp, null for an undated older assessment or an empty string for a proposed assessment. |
| `upstream_changes` | Agent | Direct premises, arguments or blockers rewritten since this item last took them into account. The workbench does not show it. |

Review hints follow `assumes`, `supports` and downstream ticket dependencies.
Sources are unconfirmed or changed assumptions, claims and inferences, and
superseded evidence. An inference relies on all of its inputs. A claim relies
on any one valid support, so a rejected, superseded or proposed inference raises
a hint only when no admitted evidence or accepted inference remains. A test of a
claim, a challenge and a general association do not pass hints along.
`assumptions` contains only actual assumption IDs.

For a single assessment, propose a `basis_accept` or `challenge_ack` operation.
For example, `{"op":"challenge_ack","note_id":"n-transfer","source_note_id":"n-audit"}`
leaves the same audit on other targets untouched. Both notes must be on the graph.
Such a proposal expires only if its target or source changes, or if someone
reviews that source first. Other edits to the graph do not affect it.
Only human approval applies the proposal. A `note_update` that sets the same
confirmed state again (`adopted`, `supported` or `accepted`) without changing
the title or body confirms the entire current basis and all active challenges.
Entering `contested` weighs the current challenges. Later changes raise fresh notices.
[Full rules](ARCHITECTURE.md#graph-reduction)

`upstream_changes` moves one step at a time. When it is not empty, compare the
item with the rewritten text, revise the item only if the rewrite forces a
change, and put `upstream_ack` for it in the same batch. An item that stays as
it is ends the trace. A revised item raises `upstream_changes` on its own direct
dependents. Confirming a note again also acknowledges them.

Knowledge and engineering views can display paths through an inference as
`via` or `via_challenges`. These paths have no API identity. Read the original
inference with `get_item` to see its anchors and the judgment on each link.
Use the stored links and their original directions in proposals.

These `propose_changes` arguments queue a ticket and its premise for review on
a new default graph. For an existing graph, read its current `revision` first.

```json
{
  "base_revision": 0,
  "summary": "Check the release window",
  "rationale": "The date depends on staffing.",
  "operations": [
    {"op": "ticket_create", "temp_id": "new:check", "fields": {"title": "Confirm staffing"}},
    {"op": "note_create", "id": "n-window", "fields": {
      "title": "The release window is staffed", "kind": "assumption",
      "links": [{"relation": "assumes", "target_type": "ticket", "target_id": "new:check"}]
    }}
  ]
}
```

### Anchor fields

The `anchor` object accepts `repo`, `kind`, `ref`, `path`, `start_line`,
`end_line`, `symbol` and `claim`. On add, supply a configured repository name
and a kind. Configured repo names match `[A-Za-z0-9][A-Za-z0-9._-]{0,39}`.
Optional `symbol` and `claim` default to empty strings and have limits of
160 and 500 characters. A ref can be up to 255 characters.

| Kind | Coordinates and stored evidence |
| --- | --- |
| `file` | Supply a permitted checkout-relative `path` using forward slashes (up to 1,000 characters). The ref defaults to `HEAD`. The file must be a tracked, regular UTF-8 blob of at most 500,000 bytes with no NUL. Lines are 1-based and inclusive. The start defaults to 1. An omitted end takes up to 200 lines from the start. An explicit span can cover up to 500 lines. |
| `commit` | The ref defaults to `HEAD`. Moldloft saves the resolved commit SHA. |
| `branch` | Supply a local branch name or `refs/heads/NAME`. Moldloft saves the short name and the SHA of its tip. |

Only file anchors take a path and line range. The server computes `pinned_sha`,
`content_hash`, `excerpt` (up to 4,000 characters) and `verified_at`. An
`anchor_update` that omits `ref` reuses the stored ref, which is a SHA for a
file or commit. Supply `"ref": "HEAD"` to advance one of those pins. The human
`moldloft anchor reanchor` command and `POST /api/anchors/{anchor_id}/reanchor`
default to `HEAD` for files and commits and to the saved branch for branch
anchors. They perform an `anchor_update` directly.

## Submission, review and conflicts

Give the reviewer a short diff brief in the existing proposal fields. Use
`summary` for the affected items and proposed change. Use `rationale` for
the reason, impact and any uncertainty. For example, “Add a retry case to #24”
and “A lost response could create a duplicate. We still need to test a retry
after a restart.” Leave raw patches in Git or the agent harness.

For anchor maintenance, `verify_ground_truth` and `get_item(include_drift=true)`
still return a bounded diff for a drifted file span. Use it to assess the
pinned claim. Verification leaves the binding unchanged.

1. **Submit against the graph revision.** A new submission requires the current
   integer `base_revision`, even for a single text edit. Proposal `summary` and
   `rationale` must be nonblank. The server checks the graph and Git pins, then
   queues the batch as `pending`. The graph revision advances on application.
2. **Retry with the same request ID.** An optional nonblank `request_id` is
   unique across the workspace's stored proposals. Reusing it with the same
   operations (including order), base revision, graph, summary, rationale and
   source (`mcp` for this tool) returns the existing receipt with its current
   status, even after a decision. Reuse with a different payload conflicts.
   The local CLI `apply` command shares this namespace. Its batches are
   committed without review and stored as `applied` rows with source `cli`;
   `get_proposal` can read them. MCP itself still cannot write directly.
   The store trims proposal summary, rationale and request ID and imposes no
   per-field character cap on those strings. The HTTP server rejects a declared
   `Content-Length` above 1,000,000 bytes.
3. **Review the preview.** The reviewer can amend `title`, `description`,
   `tech_notes`, `group_name`, `summary`, `body`, `symbol` or `claim` when the
   submitted operation includes the field. Rejection requires a nonblank reason.
4. **Recheck on apply.** Some batches consist entirely of `basis_accept`,
   `challenge_ack`, `ticket_update` and `note_update` operations, where the
   updates omit `parent_id`, `group_name` and `links` and neither confirm a note
   nor mark it contested. For these the server captures the `version` of each
   updated item and of both notes in each review at submission. Such a batch can
   survive an unrelated graph revision if every captured version still matches
   and each reviewed source is still open. Deleting and recreating a note
   invalidates the original edit or assessment. Read the new item's version
   before submitting again. Every other batch requires its original graph
   revision.
5. **Read the decision.** Inspecting a stale proposal leaves it pending. An apply
   attempt with a revision, version or deleted-target conflict records `expired`
   and returns a conflict. Apply also validates the amended batch and resolves
   Git refs again. A validation failure rolls back the attempt. Success commits
   the graph edits and the `applied` decision in one SQLite transaction.
   `get_proposal.result` is null until applied. Its keys on success are
   `graph_id`, `revision`, `created`, `versions`, `anchors_created`, `operations`
   (including reviewer amendments) and `changes`. Read the two lists separately
   for [large receipts](#reading-large-receipts).

For direct workbench item PATCH requests, `version` is a required top-level
item precondition. Editing a ticket's `parent_id` or `group_name` also requires
its graph's `revision`. Direct edits that remove a reviewed relationship
require the source graph's `revision`, including endpoint deletion and moves.
The CLI editor sends the revision it opened when outgoing links change and
keeps the draft on conflict.

A direct `mutate` request with `basis_accept` or
`challenge_ack` takes either the graph `revision` or a `versions` map covering
both notes, such as `{"note:n-transfer": 3, "note:n-audit": 1}`. MCP proposal clients supply only `base_revision` as a
precondition. A `version` key inside an operation or its `fields` fails validation.
