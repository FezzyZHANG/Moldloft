import asyncio
import json
import os
import sqlite3
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from moldloft import __version__
from moldloft.app import _events, create_app
from moldloft.errors import DomainError
from moldloft.mcp_server import MAX_BYTES
from tests import StoreCase


class ApiTests(StoreCase):
    def setUp(self):
        super().setUp()
        env = patch.dict(os.environ, {k: v for k, v in os.environ.items() if not k.startswith("MOLDLOFT_")}, clear=True)
        env.start()
        self.addCleanup(env.stop)
        self.checkout()
        self.app = create_app(self.store.db_path, repos={"fixture": self.repo})
        self.client = TestClient(self.app, base_url="http://localhost:8787")
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        self.graph = "/api/graphs/default"

    def api(self, method, path, body=None, expected=200, **kwargs):
        res = self.client.request(method, path, json=body, **kwargs)
        self.assertEqual(res.status_code, expected, res.text)
        return res.json()

    def rpc(self, method, params):
        res = self.api("POST", "/mcp", dict(jsonrpc="2.0", id=1, method=method, params=params),
                       headers={"Accept": "application/json, text/event-stream"})
        self.assertNotIn("error", res)
        return res["result"]

    def tool(self, name, **arguments):
        out = self.rpc("tools/call", dict(name=name, arguments=arguments))
        self.assertFalse(out.get("isError"), out)
        self.assertLessEqual(len(json.dumps(out, ensure_ascii=False).encode("utf-8")), MAX_BYTES)
        return json.loads(out["content"][0]["text"])

    def test_openapi_reports_package_version(self):
        self.assertEqual(self.api("GET", "/openapi.json")["info"]["version"], __version__)

    def test_ui_settings_report_the_input_mode(self):
        self.assertEqual(self.api("GET", "/api/ui"), {"input": "auto"})
        with patch.dict(os.environ, {"MOLDLOFT_INPUT": "touch"}):
            self.assertEqual(TestClient(create_app(self.store.db_path), base_url="http://localhost:8787")
                             .get("/api/ui").json(), {"input": "touch"})
        app = create_app(self.store.db_path, input_mode="mouse")
        self.assertEqual(TestClient(app, base_url="http://localhost:8787").get("/api/ui").json(), {"input": "mouse"})
        with self.assertRaises(DomainError):
            create_app(self.store.db_path, input_mode="stylus")

    def test_graph_and_item_routes(self):
        other = "/api/graphs/other"
        self.api("POST", "/api/graphs", {"id": "other", "name": "Other"})
        self.api("PATCH", other, {"name": "Renamed"})
        self.assertEqual(len(self.api("GET", "/api/graphs")["graphs"]), 2)
        ticket = self.api("POST", self.graph + "/tickets", dict(fields=dict(title="Build"), revision=0))
        tid = ticket["created"]["new:ticket"]
        path = self.graph + f"/tickets/{tid}"
        self.api("PATCH", path, dict(fields=dict(group_name="Core"), version=1), 409)
        self.api("PATCH", path, dict(fields=dict(group_name="Core"), version=1, revision=1))
        stale = self.api("PATCH", path, dict(fields=dict(title="Stale"), version=1), 409)
        self.assertEqual(stale["current"]["group_name"], "Core")
        self.api("POST", self.graph + "/notes", dict(id="n-spec", fields=dict(title="Design")))
        self.api("PATCH", self.graph + "/notes/n-spec", dict(version=1, fields=dict(body="约束条件")))
        self.api("POST", self.graph + "/mutate", dict(operations=[
            dict(op="note_update", note_id="n-spec", fields=dict(links=[
                dict(relation="relates", target_type="ticket", target_id=tid)]))]))
        self.assertEqual(self.api("GET", self.graph + "/search?q=条件&kind=note")["results"][0]["item_id"], "n-spec")
        snap = self.api("GET", self.graph)
        self.assertTrue(snap["tickets"][0]["ready"])
        self.assertEqual(snap["pending_proposals"], 0)
        self.assertEqual(snap["repos"], ["fixture"])
        self.api("POST", f"/api/tickets/{tid}/move", dict(target_graph_id="other"))
        self.api("DELETE", self.graph + "/notes/n-spec")
        self.assertFalse(self.api("GET", self.graph)["note_links"])
        revision = self.api("GET", other)["revision"]
        self.api("DELETE", other + f"/tickets/{tid}?revision=0", expected=409)
        self.api("DELETE", other + f"/tickets/{tid}", dict(revision=revision))
        self.api("DELETE", other)
        self.api("GET", other, expected=404)

    def test_headers_models_origin_and_lifespan(self):
        for method, path, payload, headers, status in (
            ("POST", self.graph + "/tickets", {"fields": {"title": "A"}}, {"Origin": "https://elsewhere.invalid"}, 403),
            ("POST", "/api/graphs", {"name": "A"}, {"Content-Length": "1000001"}, 413),
            ("POST", "/api/graphs", {"name": "A", "unexpected": 1}, {}, 422),
            ("POST", self.graph + "/tickets", {"fields": {"title": "A"}, "revision": "0"}, {}, 422),
            ("GET", self.graph, None, {}, 200),
        ):
            with self.subTest(status=status):
                r = self.client.request(method, path, json=payload, headers=headers)
                self.assertEqual(r.status_code, status)
                self.assertEqual(r.headers["cache-control"], "no-store")
                self.assertEqual(r.headers["referrer-policy"], "same-origin")
                self.assertEqual(r.headers["x-content-type-options"], "nosniff")
        for path in ("/", "/static/main.js", "/static/app.css"):
            with self.subTest(path=path):
                r = self.client.get(path)
                self.assertEqual(r.headers["cache-control"], "no-cache")
                if path.startswith("/static/"):
                    revalidated = self.client.get(path, headers={"If-None-Match": r.headers["etag"]})
                    self.assertEqual(revalidated.status_code, 304)
        self.api("POST", "/api/graphs", {"name": "Same origin"}, headers={"Origin": "http://localhost:8787"})
        with patch.object(self.app.state.store, "snapshot", side_effect=sqlite3.OperationalError("busy")):
            self.api("GET", self.graph, expected=503)
        path = self.root / "lazy.db"
        app = create_app(path)
        self.assertFalse(path.exists())
        with TestClient(app, base_url="http://localhost:8787"):
            first = app.state.mcp
        with TestClient(app, base_url="http://localhost:8787") as c:
            self.assertIsNot(app.state.mcp, first)
            self.assertEqual(c.get(self.graph).status_code, 200)

    def test_anchor_suggestions_are_scoped_reads(self):
        tid = self.ticket("Review", tech_notes=f"`{self.file.name}:2-3`")
        url = self.graph + "/anchor-suggestions"
        expected = dict(suggestions=[dict(target_type="ticket", target_id=tid, repo="fixture",
                                          path=self.file.name, start_line=2, end_line=3)])
        before = self.store.snapshot()
        self.assertEqual(self.api("GET", url), expected)
        self.assertEqual(self.api("GET", url, params={"target": f"#{tid}"}), expected)
        self.api("GET", url, params={"target": "n-missing"}, expected=404)
        self.assertEqual(self.store.snapshot(), before)
        self.api("POST", self.graph + "/mutate", dict(operations=[dict(op="anchor_add", target_type="ticket",
                 target_id=tid, anchor=dict(kind="file", repo="fixture", path=self.file.name))]))
        self.assertEqual(self.api("GET", url), {"suggestions": []})

    def test_git_reads_and_explicit_reanchor(self):
        tid = self.ticket("Review")
        anchor = dict(kind="file", repo="fixture", path=self.file.name, start_line=2, end_line=3)
        result = self.api("POST", self.graph + "/mutate", dict(operations=[
            dict(op="anchor_add", target_type="ticket", target_id=tid, anchor=anchor)]))
        aid = result["anchors_created"][0]
        self.assertEqual(self.api("GET", "/api/git/repos")["repos"], ["fixture"])
        self.assertIn("main", self.api("GET", "/api/git/fixture/refs")["branches"])
        self.file.write_bytes(b"header\n" + self.file.read_bytes())
        self.commit("Move")
        drift = self.api("GET", self.graph + f"/verify?target={tid}")["results"][0]
        self.assertEqual(drift["status"], "moved")
        self.assertEqual(self.tool("get_item", target=str(tid), include_drift=True)["drift"][0], drift)
        self.assertEqual(self.tool("verify_ground_truth")["summary"], {"moved": 1})
        self.api("POST", f"/api/anchors/{aid}/reanchor", dict(drift["suggested_pin"], claim="Checked"))
        self.assertEqual(self.tool("verify_ground_truth")["summary"], {"fresh": 1})
        self.assertEqual(self.tool("get_ready_work")["tickets"][0]["anchor_count"], 1)

    def test_agent_can_read_a_drifted_anchor_diff_without_rebinding(self):
        tid = self.ticket("Review")
        self.api("POST", self.graph + "/mutate", dict(operations=[
            dict(op="anchor_add", target_type="ticket", target_id=tid,
                 anchor=dict(kind="file", repo="fixture", path=self.file.name, start_line=2, end_line=2))]))
        before = self.store.snapshot()
        self.file.write_bytes(self.file.read_bytes().replace(b"bravo", b"revised"))
        self.commit("Revise pinned line")
        drift = self.tool("verify_ground_truth", target=str(tid))["results"][0]
        self.assertEqual(drift["status"], "drifted")
        self.assertIn("-bravo", drift["diff"])
        self.assertIn("+revised", drift["diff"])
        self.assertEqual(self.tool("get_item", target=str(tid), include_drift=True)["drift"], [drift])
        self.assertEqual(self.store.snapshot(), before)

    def test_streamable_http_tools_and_human_review(self):
        init = self.rpc("initialize", dict(protocolVersion="2025-03-26", capabilities={},
                                           clientInfo=dict(name="workbench-test", version="1")))
        self.assertEqual(init["serverInfo"]["name"], "Moldloft")
        tools = self.rpc("tools/list", {})["tools"]
        self.assertCountEqual([t["name"] for t in tools], [
            "list_graphs", "get_ready_work", "get_item", "search", "verify_ground_truth", "propose_changes", "get_proposal"])
        prompt = next(t["description"] for t in tools if t["name"] == "propose_changes")
        for term in ("diff brief", "summary", "rationale"):
            self.assertIn(term, prompt)
        graph = self.tool("list_graphs")["graphs"][0]
        args = dict(operations=[dict(op="ticket_create", temp_id="new:t", fields=dict(title="设计验证"))],
                    base_revision=graph["revision"], summary="Plan", rationale="Review the design", request_id="same")
        queued = self.tool("propose_changes", **args)
        self.assertEqual(queued, self.tool("propose_changes", **args))
        pid = queued["proposal_id"]
        self.assertEqual(self.tool("get_ready_work")["tickets"], [])
        self.assertEqual(self.api("GET", self.graph)["pending_proposals"], 1)
        self.assertEqual(self.api("GET", self.graph + "/proposals")["proposals"][0]["id"], pid)
        self.assertTrue(self.api("GET", "/api/proposals/" + pid)["applicable"])
        self.api("POST", f"/api/proposals/{pid}/apply", dict(note="Reviewed"))
        decision = self.tool("get_proposal", proposal_id=pid)
        self.assertEqual(decision["status"], "applied")
        self.assertEqual(decision["decision_note"], "Reviewed")
        self.assertIn("new:t", decision["result"]["created"])
        self.assertTrue(decision["decided_at"])
        self.assertEqual(self.tool("search", query="计验")["results"][0]["title"], "设计验证")
        second = self.tool("propose_changes", **dict(args, request_id="another", base_revision=1))["proposal_id"]
        self.api("POST", f"/api/proposals/{second}/reject", dict(reason="Duplicate"))
        self.assertEqual(self.tool("get_proposal", proposal_id=second)["decision_note"], "Duplicate")
        self.assertEqual(self.api("POST", self.graph + "/proposals/clear", {"statuses": ["rejected"]}), {"cleared": 1})

    def proposal_rows(self, pid, section, **options):
        rows, parts, cursors = [], [], set()
        cursor = None
        while True:
            page = self.tool("get_proposal", proposal_id=pid, section=section, cursor=cursor, **options)
            self.assertFalse(page["truncated"])
            pretty = json.dumps(page, ensure_ascii=False, indent=2)
            copies = sum(len(json.dumps(value, ensure_ascii=False).encode()) for value in (page, pretty))
            self.assertLessEqual(copies + 256, MAX_BYTES)
            self.assertEqual((page["proposal_id"], page["section"], page["offset"]), (pid, section, len(rows)))
            if page["fragment"] is not None:
                part = page["fragment"]
                self.assertEqual(page["items"], [])
                self.assertTrue(part["text"])
                self.assertEqual(part["offset"], sum(map(len, parts)))
                parts.append(part["text"])
                if part["last"]:
                    rows.append(json.loads("".join(parts)))
                    parts.clear()
            else:
                self.assertFalse(parts)
                self.assertLessEqual(len(page["items"]), options.get("limit", page["total"]))
                rows.extend(page["items"])
            cursor = page["next_cursor"]
            if cursor is None:
                self.assertFalse(parts)
                self.assertEqual(len(rows), page["total"])
                return rows, len(cursors) + 1
            self.assertNotIn(cursor, cursors)
            cursors.add(cursor)

    def test_proposal_summary_and_pages_follow_the_reviewed_result(self):
        submission = self.tool("propose_changes", operations=[
            dict(op="ticket_create", temp_id="new:t", fields=dict(title="Draft")),
            dict(op="ticket_create", temp_id="new:u", fields=dict(title="Second")),
            dict(op="edge_add", blocker_id="new:t", blocked_id="new:u"),
        ], base_revision=0, summary="Plan", rationale="Check blockers")
        pid = submission["proposal_id"]
        pending = self.tool("get_proposal", proposal_id=pid, section="summary")
        self.assertEqual(pending["status"], "pending")
        self.assertIsNone(pending["result"])
        self.assertEqual(pending["counts"], {"operations": None, "changes": None})
        self.assertTrue(self.rpc("tools/call", dict(name="get_proposal", arguments=dict(
            proposal_id=pid, section="operations")))["isError"])
        self.api("POST", f"/api/proposals/{pid}/apply",
                 dict(note="Reviewed", edits=[dict(op_index=0, fields=dict(title="Final"))]))
        stored = self.store.get_proposal(pid)["result"]
        legacy = self.tool("get_proposal", proposal_id=pid)
        self.assertEqual(legacy["result"], stored)
        brief = self.tool("get_proposal", proposal_id=pid, section="summary")
        self.assertFalse(brief["truncated"])
        self.assertEqual(brief["decision_note"], "Reviewed")
        self.assertEqual(brief["counts"], {"operations": 3, "changes": 3})
        self.assertEqual(brief["result"], {k: v for k, v in stored.items() if k not in brief["counts"]})
        self.assertEqual(stored["operations"][0]["fields"]["title"], "Final")
        for section in ("operations", "changes"):
            rows, pages = self.proposal_rows(pid, section, limit=1)
            self.assertEqual((rows, pages), (stored[section], 3))

    def test_large_cli_receipt_is_recoverable_in_independent_byte_bounded_pages(self):
        ops = [dict(op="ticket_create", temp_id=f"new:t{i}", fields=dict(
            title=f"Ticket {i}", description='图文 "字段"\\\n' * 90)) for i in range(53)]
        pid = self.store.apply_batch(ops, base_revision=0, request_id="wide", summary="Batch")["proposal_id"]
        before = self.store.snapshot()
        stored = self.store.get_proposal(pid)["result"]
        self.assertTrue(self.tool("get_proposal", proposal_id=pid)["truncated"])
        brief = self.tool("get_proposal", proposal_id=pid, section="summary")
        self.assertFalse(brief["truncated"])
        self.assertEqual(brief["counts"], {"operations": 53, "changes": 53})
        for section in ("operations", "changes"):
            rows, pages = self.proposal_rows(pid, section, limit=1000)
            self.assertGreater(pages, 1)
            self.assertEqual(rows, stored[section])
        self.assertEqual(self.store.snapshot(), before)

    def test_proposal_pages_split_one_oversized_row_without_losing_unicode_or_neighbors(self):
        body = '图🧭"\\\n' * 4000
        ops = [dict(op="ticket_create", temp_id=f"new:t{i}", fields=dict(title=str(i), description=value))
               for i, value in enumerate(("before", body, "after"))]
        pid = self.store.apply_batch(ops, base_revision=0, request_id="long", summary="Long")["proposal_id"]
        stored = self.store.get_proposal(pid)["result"]
        for section in ("operations", "changes"):
            rows, pages = self.proposal_rows(pid, section)
            self.assertGreater(pages, len(ops))
            self.assertEqual(rows, stored[section])

    def test_proposal_pages_validate_continuations_and_handle_empty_diffs(self):
        tid = self.ticket("Same")
        op = dict(op="ticket_update", ticket_id=tid, fields=dict(title="Same"))
        first, second = [self.store.apply_batch([op, op], base_revision=self.store.revision(),
                         request_id=name, summary="Unchanged")["proposal_id"] for name in ("one", "two")]
        self.assertEqual(self.proposal_rows(first, "changes"), ([], 1))
        first_page = self.tool("get_proposal", proposal_id=first, section="operations", limit=1)
        cursor = first_page["next_cursor"]
        self.assertTrue(cursor)
        for opts in (dict(cursor=cursor, section="changes"), dict(cursor=cursor, proposal_id=second),
                     dict(cursor="bad"), dict(cursor=""), dict(section="unknown"), dict(limit=0),
                     dict(limit=1001), dict(limit=True), dict(section="summary", cursor=cursor),
                     dict(section=None, limit=1)):
            args = dict(proposal_id=first, section="operations") | opts
            with self.subTest(options=opts):
                self.assertTrue(self.rpc("tools/call", dict(name="get_proposal", arguments=args))["isError"])

    def test_receipt_cursor_survives_later_graph_edits_and_retries(self):
        tid = self.ticket("First")
        ops = [dict(op="ticket_update", ticket_id=tid, fields=dict(title="At application")),
               dict(op="ticket_create", temp_id="new:t", fields=dict(title="Second"))]
        pid = self.store.apply_batch(ops, base_revision=1, request_id="saved", summary="Create")["proposal_id"]
        first = self.tool("get_proposal", proposal_id=pid, section="changes", limit=1)
        args = dict(proposal_id=pid, section="changes", cursor=first["next_cursor"])
        self.assertTrue(args["cursor"])
        original = self.tool("get_proposal", **args)
        self.store.mutate([dict(op="ticket_update", ticket_id=tid, fields=dict(title="Now"))])
        self.assertEqual(self.tool("get_proposal", **args), original)
        self.assertEqual(original["revision"], first["revision"])
        self.assertLess(original["revision"], self.store.revision())
        self.assertEqual(first["items"] + original["items"], self.store.get_proposal(pid)["result"]["changes"])

    def test_long_summary_keeps_counts_and_status_without_truncating_detail_pages(self):
        ops = [dict(op="ticket_create", temp_id="new:t", fields=dict(title="Created"))]
        pid = self.store.apply_batch(ops, base_revision=0, request_id="brief", summary="图" * 30000)["proposal_id"]
        brief = self.tool("get_proposal", proposal_id=pid, section="summary")
        self.assertTrue(brief["truncated"])
        self.assertEqual((brief["status"], brief["proposal_id"]), ("applied", pid))
        self.assertEqual(brief["counts"], {"operations": 1, "changes": 1})
        self.assertEqual(self.proposal_rows(pid, "operations"), (ops, 1))

    def test_claim_and_inference_proposal_preserves_distinct_verification(self):
        ops = [
            dict(op="ticket_create", temp_id="new:test", fields=dict(title="Test")),
            dict(op="note_create", id="n-path", fields=dict(kind="inference", title="论证",
                 links=[dict(relation="supports", target_type="note", target_id="n-out")])),
            dict(op="note_create", id="n-out", fields=dict(kind="claim", title="跨站结论",
                 links=[dict(relation="tested_by", target_type="ticket", target_id="new:test")])),
        ]
        pid = self.tool("propose_changes", operations=ops, base_revision=0, summary="Research",
                        rationale="Review")["proposal_id"]
        self.assertEqual(self.api("GET", self.graph)["notes"], [])
        self.api("POST", f"/api/proposals/{pid}/apply", {})
        result = self.tool("get_item", target="n-out")["item"]
        self.assertEqual(result["review_notes"], ["n-path"])
        self.assertEqual(self.tool("get_ready_work")["tickets"][0]["review_notes"], [])
        self.api("PATCH", self.graph + "/notes/n-path",
                 dict(version=1, revision=self.store.revision(), fields=dict(state="accepted")))
        self.assertEqual(self.tool("get_item", target="n-out")["item"]["review_notes"], [])
        self.assertEqual(self.tool("search", query="跨站结论")["results"][0]["item_id"], "n-out")

    def test_stale_note_patch_and_batch_cannot_confirm_an_unseen_challenge(self):
        self.note("n-c", kind="claim")
        seen = self.api("GET", self.graph)
        version = seen["notes"][0]["version"]
        self.note("n-x", kind="evidence", links=[dict(relation="challenges", target_type="note", target_id="n-c")])
        current = self.api("GET", self.graph)
        self.assertEqual(current["notes"][0]["version"], version)
        path = self.graph + "/notes/n-c"
        for state in ("supported", "contested"):
            fields = dict(state=state)
            for guard in ({}, dict(revision=seen["revision"])):
                with self.subTest(state=state, guard=guard):
                    err = self.api("PATCH", path, dict(version=version, fields=fields, **guard), 409)
                    self.assertEqual(err["current"], current["revision"])
                    self.api("POST", self.graph + "/mutate", dict(operations=[
                        dict(op="note_update", note_id="n-c", fields=fields)], **guard), 409)
        self.assertEqual(self.api("GET", self.graph), current)
        self.assertEqual(self.store.get_item("n-c")["item"]["open_challenges"], ["n-x"])
        self.api("PATCH", path, dict(version=version, fields=dict(summary="Independent edit")))
        self.api("PATCH", path, dict(version=version + 1, revision=self.store.revision(), fields=dict(state="supported")))
        self.assertEqual(self.store.get_item("n-c")["item"]["open_challenges"], [])

    def test_a_direct_source_review_compares_only_its_two_notes(self):
        tid = self.ticket("Use")
        self.note("n-c", kind="claim", state="supported")
        self.note("n-x", kind="evidence", links=[dict(relation="challenges", target_type="note", target_id="n-c")])
        versions = {f"note:{n['id']}": n["version"] for n in self.api("GET", self.graph)["notes"]}
        body = dict(operations=[dict(op="challenge_ack", note_id="n-c", source_note_id="n-x")])
        self.api("PATCH", f"{self.graph}/tickets/{tid}", dict(version=1, fields=dict(description="Progress")))
        self.api("POST", self.graph + "/mutate", body, 409)
        self.api("POST", self.graph + "/mutate", dict(body, versions=dict(versions, **{"note:n-x": 9})), 409)
        result = self.api("POST", self.graph + "/mutate", dict(body, versions=versions))
        self.assertEqual(result["versions"], {"note:n-c": versions["note:n-c"]})
        self.assertEqual(self.store.get_item("n-c")["item"]["open_challenges"], [])

    def test_proposed_source_reviews_record_the_time_only_on_approval(self):
        self.note("n-c", kind="claim", state="supported")
        for key, relation in (("n-e", "supports"), ("n-x", "challenges")):
            self.note(key, kind="evidence", links=[dict(relation=relation, target_type="note", target_id="n-c")])
        def get():
            return self.tool("get_item", target="n-c")["item"]
        before = get()
        self.assertEqual((before["pending_supports"], before["open_challenges"]), (["n-e"], ["n-x"]))
        ops = [dict(op="basis_accept", note_id="n-c", source_note_id="n-e"),
               dict(op="challenge_ack", note_id="n-c", source_note_id="n-x")]
        pid = self.tool("propose_changes", operations=ops, base_revision=self.store.revision(),
                        summary="Review two sources", rationale="Compare with data")["proposal_id"]
        preview = self.api("GET", f"/api/proposals/{pid}")["preview"]
        proposed = next(row for row in preview["notes"] if row["id"] == "n-c")
        self.assertEqual(proposed["challenge_reviews"], {"n-x": ""})
        self.assertEqual(get(), before)
        when = "2026-12-17T10:00:01Z"
        with patch("moldloft.store.utc_now", return_value=when):
            self.api("POST", f"/api/proposals/{pid}/apply", {})
        after = get()
        self.assertEqual((after["pending_supports"], after["open_challenges"]), ([], []))
        self.assertEqual(after["challenge_reviews"], {"n-x": when})
        self.assertEqual(after["state"], before["state"])

    def test_agents_see_and_acknowledge_a_rewritten_premise(self):
        tid = self.ticket("Use")
        self.note("n-premise", kind="assumption", state="adopted", links=[
            dict(relation="assumes", target_type="ticket", target_id=tid)])
        self.api("PATCH", self.graph + "/notes/n-premise", dict(version=1, fields=dict(body="Rewritten")))
        self.assertEqual(self.tool("get_ready_work")["tickets"][0]["upstream_changes"], ["n-premise"])
        pid = self.tool("propose_changes", operations=[dict(op="upstream_ack", target_type="ticket", target_id=tid)],
                        base_revision=self.store.revision(), summary="No change needed",
                        rationale="Still holds")["proposal_id"]
        change, = self.api("GET", f"/api/proposals/{pid}")["changes"]
        self.assertEqual((change["entity"], change["action"], change["fields"]["seen_text"]["after"]),
                         ("note_links", "update", None))
        self.api("POST", f"/api/proposals/{pid}/apply", {})
        self.assertEqual(self.tool("get_item", target=str(tid))["item"]["upstream_changes"], [])

    def test_payload_budget_and_mcp_hosts(self):
        title, body = "Budget", "数" * 20000
        tid = self.ticket(title, description=body, tech_notes=body)
        out = self.tool("get_item", target=str(tid))
        self.assertTrue(out["truncated"])
        self.assertLessEqual(len(json.dumps(out, ensure_ascii=False).encode()), MAX_BYTES)
        self.ticket(title + " two", description="X" * 200)
        results = self.tool("search", query="budget")
        self.assertTrue(results["truncated"])
        self.assertTrue(all(r["summary"] in (body, "X" * 200) for r in results["results"]))
        headers = {"Host": "remote.example:8000", "Accept": "application/json, text/event-stream"}
        msg = dict(jsonrpc="2.0", id=1, method="tools/list", params={})
        self.assertEqual(self.client.post("/mcp", json=msg, headers=headers).status_code, 421)
        with patch.dict(os.environ, {"MOLDLOFT_MCP_ALLOWED_HOSTS": headers["Host"]}):
            with TestClient(create_app(self.store.db_path), base_url="http://localhost:8787") as c:
                self.assertEqual(c.post("/mcp", json=msg, headers=headers).status_code, 200)

    def test_m02_http_authority_validated_across_rest_html_and_mcp(self):
        # DNS-rebinding simulation: unapproved Host WITH matching Origin must be rejected on REST, HTML, and MCP
        evil_headers = {"Host": "attacker.example:8787", "Origin": "http://attacker.example:8787"}
        self.assertEqual(self.client.get("/", headers={"Host": "attacker.example:8787"}).status_code, 421)
        self.assertEqual(self.client.get(self.graph, headers={"Host": "attacker.example:8787"}).status_code, 421)
        self.assertEqual(
            self.client.post(self.graph + "/tickets", json={"fields": {"title": "Rebind"}}, headers=evil_headers).status_code,
            421,
        )
        p = self.store.submit_proposal(
            [dict(op="ticket_create", temp_id="new:x", fields=dict(title="P"))],
            base_revision=self.store.revision(), summary="S", rationale="R",
        )
        self.assertEqual(
            self.client.post(f"/api/proposals/{p['id']}/apply", json={}, headers=evil_headers).status_code,
            421,
        )
        mcp_msg = dict(jsonrpc="2.0", id=1, method="tools/list", params={})
        self.assertEqual(
            self.client.post("/mcp", json=mcp_msg, headers={**evil_headers, "Accept": "application/json, text/event-stream"}).status_code,
            421,
        )

        # Loopback variants work across REST and HTML
        for host in ("localhost:8787", "127.0.0.1:8787", "[::1]:8787"):
            with self.subTest(loopback=host):
                self.assertEqual(self.client.get(self.graph, headers={"Host": host}).status_code, 200)

        # Configured LAN host (MOLDLOFT_ALLOWED_HOSTS) works across REST, HTML, and MCP while keeping CSRF checks
        lan_host = "192.168.1.4:8787"
        with patch.dict(os.environ, {"MOLDLOFT_ALLOWED_HOSTS": lan_host}):
            with TestClient(create_app(self.store.db_path), base_url=f"http://{lan_host}") as lan_client:
                self.assertEqual(lan_client.get("/").status_code, 200)
                self.assertEqual(lan_client.get(self.graph).status_code, 200)
                self.assertEqual(
                    lan_client.post(
                        self.graph + "/tickets",
                        json={"fields": {"title": "LAN allowed"}},
                        headers={"Origin": f"http://{lan_host}"},
                    ).status_code,
                    200,
                )
                # Cross-origin write on allowed LAN host is still rejected with 403
                self.assertEqual(
                    lan_client.post(
                        self.graph + "/tickets",
                        json={"fields": {"title": "CSRF"}},
                        headers={"Origin": "http://evil.example:8787"},
                    ).status_code,
                    403,
                )
                self.assertEqual(
                    lan_client.post(
                        self.graph + "/tickets",
                        json={"fields": {"title": "CrossSite"}},
                        headers={"Origin": f"http://{lan_host}", "Sec-Fetch-Site": "cross-site"},
                    ).status_code,
                    403,
                )
                # Unconfigured sibling LAN host is rejected with 421
                self.assertEqual(
                    lan_client.get(self.graph, headers={"Host": "192.168.1.99:8787"}).status_code,
                    421,
                )
                # MCP on configured LAN host succeeds
                self.assertEqual(
                    lan_client.post(
                        "/mcp",
                        json=mcp_msg,
                        headers={"Host": lan_host, "Accept": "application/json, text/event-stream"},
                    ).status_code,
                    200,
                )

    def test_event_stream_proposal_changes_polling_and_cleanup(self):
        store = self.app.state.store
        request = AsyncMock()
        request.is_disconnected.return_value = False

        async def listen():
            events = _events(store, "default", request)
            first = await anext(events)
            # A separate Store instance cannot notify this subscriber.
            p = self.store.submit_proposal([dict(op="note_create", id="n-q", fields=dict(title="Q"))],
                                           summary="Q", rationale="ask", base_revision=0)
            second = await asyncio.wait_for(anext(events), 4)
            self.assertNotEqual(first, second)
            store.reject_proposal(p["id"], reason="Later")
            self.assertEqual(await asyncio.wait_for(anext(events), 2), first)
            with patch("moldloft.app.monotonic", return_value=10**12):
                self.assertEqual(await asyncio.wait_for(anext(events), 4), ": heartbeat\n\n")
            request.is_disconnected.return_value = True
            with self.assertRaises(StopAsyncIteration):
                await anext(events)
            self.assertFalse(store._listeners)

        asyncio.run(listen())
