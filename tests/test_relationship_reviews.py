"""Human relationship judgments are independent of the graph reducer's rules."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import json
from threading import Barrier
from unittest.mock import patch

from fastapi.testclient import TestClient

from moldloft.app import create_app
from moldloft.db import connect
from moldloft.errors import DomainError
from moldloft.git_truth import GitTruth
from moldloft.reducer import SUMMARY_LIMIT
from moldloft.store import Store
from tests import StoreCase


class RelationshipTests(StoreCase):
    def setUp(self):
        super().setUp()
        self.a = self.ticket("Prepare")
        self.b = self.ticket("Build", parent_id=self.a)
        self.edge = dict(blocker_id=self.a, blocked_id=self.b)
        self.store.mutate([dict(op="edge_add", **self.edge)])
        self.note("n-claim", kind="claim", state="supported")
        self.link = dict(relation="supports", target_type="note", target_id="n-claim")
        self.note("n-obs", kind="evidence", links=[self.link, dict(self.link, relation="challenges")])
        self.support = dict(source_note_id="n-obs", **self.link)

    def review(self, key, state="disputed", rationale=""):
        return self.store.review_relationship(key, revision=self.store.revision(), state=state, rationale=rationale)

    def schema(self):
        with closing(connect(self.store.db_path)) as conn:
            return conn.execute("PRAGMA user_version").fetchone()[0]

    def test_only_selected_use_changes_and_survives_reopen(self):
        before = self.store.snapshot()
        self.assertEqual(self.schema(), 3)
        with self.store.subscribe() as changed:
            response = self.review(self.support, "accepted", "旧站点有效\nNew sites unknown")
            self.assertTrue(changed.is_set())
        self.assertEqual(response, dict(graph_id="default", revision=before["revision"] + 1))
        self.assertEqual(self.store.event_state("default")["revision"], response["revision"])
        self.assertEqual(self.schema(), 4)
        other = Store(self.store.db_path)
        self.assertEqual(self.schema(), 4)
        after = other.snapshot()
        self.assertEqual(after["notes"], before["notes"])
        self.assertEqual(after["tickets"], before["tickets"])
        challenge, support = after["note_links"]
        self.assertNotIn("review", challenge)
        review = support["review"]
        self.assertRegex(review["reviewed_at"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
        self.assertEqual(review, dict(state="accepted", rationale="旧站点有效\nNew sites unknown",
                                      source_version=1, target_version=1, stale=False, reviewed_at=review["reviewed_at"]))
        for endpoint in ("n-obs", "n-claim"):
            rows = {r["relation"]: r for r in other.get_item(endpoint)["neighbors"]}
            self.assertEqual(rows["supports"]["review"], review)
            self.assertNotIn("review", rows["challenges"])
        self.review(self.support, None)
        self.assertEqual(self.store.snapshot()["note_links"], before["note_links"])
        self.assertEqual(self.schema(), 4)

    def test_both_endpoint_versions_and_held_drafts(self):
        self.review(self.support)
        self.store.patch_note("n-claim", {"summary": "Scope"}, version=1)
        self.assertTrue(self.store.snapshot()["note_links"][1]["review"]["stale"])
        self.review(self.support, "rejected")
        self.assertFalse(self.store.snapshot()["note_links"][1]["review"]["stale"])
        self.store.patch_note("n-obs", {"title": "Updated"}, version=1)
        self.assertTrue(self.store.snapshot()["note_links"][1]["review"]["stale"])
        self.review(self.edge, "rejected")
        self.assertEqual([row["id"] for row in self.store.get_ready_work()], [self.a])
        self.store.patch_ticket(self.a, {"status": "done"}, version=2)
        self.assertTrue(self.store.snapshot()["edges"][0]["review"]["stale"])
        self.assertEqual([row["id"] for row in self.store.get_ready_work()], [self.b])
        self.review(self.edge)
        self.store.patch_ticket(self.b, {"title": "Deploy"}, version=2)
        self.assertTrue(self.store.snapshot()["edges"][0]["review"]["stale"])

    def test_same_key_after_removal_is_a_new_relationship(self):
        self.review(self.edge)
        self.review(self.support)
        replace_edge = [dict(op="edge_remove", **self.edge), dict(op="edge_add", **self.edge)]
        replace_link = [dict(op="note_update", note_id="n-obs", fields={"links": []}),
                        dict(op="note_update", note_id="n-obs", fields={"links": [self.link]})]
        for batch in (replace_edge, replace_link):
            with self.assertRaisesRegex(DomainError, "reviewed relationship"):
                self.store.mutate(batch)
        self.store.mutate(replace_edge + replace_link, revision=self.store.revision())
        self.assertNotIn("review", self.store.snapshot()["edges"][0])
        self.assertNotIn("review", self.store.snapshot()["note_links"][0])
        self.review(self.support)
        self.store.mutate([dict(op="note_delete", note_id="n-claim"),
                           dict(op="note_create", id="n-claim", fields={"title": "Replacement", "kind": "claim"}),
                           dict(op="note_update", note_id="n-obs", fields={"links": [self.link]})],
                          revision=self.store.revision())
        self.assertNotIn("review", self.store.snapshot()["note_links"][0])

    def test_item_version_alone_cannot_drop_a_new_judgment(self):
        old = self.store.revision()
        self.review(self.support)
        before = self.store.snapshot()
        for revision in (None, old):
            with self.assertRaises(DomainError) as error:
                self.store.patch_note("n-obs", {"links": []}, version=1, revision=revision)
            self.assertEqual(error.exception.status, 409)
            self.assertEqual(error.exception.details["current"], before["revision"])
        self.assertEqual(self.store.snapshot(), before)
        self.store.patch_note("n-obs", {"links": [self.link]}, version=1)  # Removes only the unreviewed link.
        self.assertTrue(self.store.snapshot()["note_links"][0]["review"]["stale"])
        self.store.patch_note("n-obs", {"links": []}, version=2, revision=self.store.revision())
        self.assertEqual(self.store.snapshot()["note_links"], [])

    def test_delete_reviewed_endpoint_requires_revision_in_body_or_query(self):
        self.review(self.support)
        self.review(self.edge)
        with patch.dict("os.environ", {}, clear=True), TestClient(
                create_app(self.store.db_path, repos={}), base_url="http://localhost:8787") as client:
            url = "/api/graphs/default/notes/n-claim"
            rev = self.store.revision()
            for path in (url, f"{url}?revision={rev - 1}", f"/api/graphs/default/tickets/{self.b}"):
                response = client.delete(path)
                self.assertEqual(response.status_code, 409)
                self.assertEqual(response.json()["current"], rev)
            response = client.request("DELETE", f"{url}?revision={rev}", json={"revision": rev - 1})
            self.assertEqual(response.status_code, 422)
            client.request("DELETE", url, json={"revision": rev}).raise_for_status()
            self.assertEqual(self.store.snapshot()["note_links"], [])
            client.delete(f"/api/graphs/default/tickets/{self.b}?revision={rev + 1}").raise_for_status()
            self.assertEqual(self.store.snapshot()["edges"], [])

    def test_move_requires_source_revision_when_descendant_loses_a_review(self):
        self.store.create_graph("Other", "other")
        original_links = self.store.snapshot()["note_links"]
        link = dict(relation="tested_by", target_type="ticket", target_id=self.b)
        self.store.patch_note("n-claim", {"links": [link]}, version=1)
        self.review(self.edge)
        old = self.store.revision()
        self.review(dict(source_note_id="n-claim", **link))
        before = self.store.snapshot()
        destination = self.store.snapshot("other")
        with patch.dict("os.environ", {}, clear=True), TestClient(
                create_app(self.store.db_path, repos={}), base_url="http://localhost:8787") as client:
            url = f"/api/tickets/{self.a}/move"
            for fields in ({}, {"revision": old}):
                response = client.post(url, json=dict(target_graph_id="other", **fields))
                self.assertEqual(response.status_code, 409)
                self.assertEqual(response.json()["current"], before["revision"])
                self.assertEqual(self.store.snapshot(), before)
                self.assertEqual(self.store.snapshot("other"), destination)
            client.post(url, json=dict(target_graph_id="other", revision=before["revision"])).raise_for_status()
        self.assertEqual(self.store.snapshot()["note_links"], original_links)
        moved_edge = self.store.snapshot("other")["edges"][0]
        self.assertEqual(moved_edge["review"], dict(before["edges"][0]["review"], stale=True))

    def test_only_one_writer_can_judge_the_same_snapshot(self):
        revision = self.store.revision()
        start = Barrier(2)

        def writer(state):
            start.wait()
            try:
                self.store.review_relationship(self.edge, revision=revision, state=state, rationale=state)
                return state
            except DomainError as e:
                return e.status

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(writer, ("accepted", "disputed")))
        review = self.store.snapshot()["edges"][0]["review"]
        self.assertCountEqual(results, [409, review["state"]])
        self.assertEqual(review["state"], review["rationale"])
        self.assertEqual(self.store.revision(), revision + 1)

    def test_failed_first_write_rolls_back_both_columns_and_version(self):
        before = self.store.snapshot()
        with patch("moldloft.store._bump", side_effect=DomainError("failed")):
            with self.store.subscribe() as changed, self.assertRaisesRegex(DomainError, "failed"):
                self.review(self.edge)
        self.assertFalse(changed.is_set())
        self.assertEqual(self.schema(), 3)
        self.assertEqual(self.store.snapshot(), before)
        self.review(self.edge)  # Both ALTERs must still be possible.
        self.assertEqual(self.schema(), 4)

    def test_invalid_and_out_of_scope_requests_do_not_upgrade_or_write(self):
        self.store.create_graph("Other", "other")
        before = self.store.snapshot()
        self.review(self.edge, None)
        with patch.dict("os.environ", {}, clear=True), TestClient(
                create_app(self.store.db_path, repos={}), base_url="http://localhost:8787") as client:
            url = "/api/graphs/default/relationship-review"
            payload = dict(link=self.edge, revision=before["revision"], state="accepted", rationale="")
            for changes in ({"link": {}}, {"link": dict(self.edge, extra=True)}, {"link": dict(self.edge, blocker_id=True)},
                            {"link": dict(self.support, relation="via")}, {"state": "supported"}, {"state": 1},
                            {"revision": None}, {"revision": True}, {"rationale": "a" * (SUMMARY_LIMIT + 1)}, {"rationale": []},
                            {"state": None, "rationale": "lost"}, {"reviewed_at": "today"}):
                with self.subTest(changes=changes):
                    self.assertEqual(client.post(url, json=payload | changes).status_code, 422)
            for field in payload:
                self.assertEqual(client.post(url, json={k: v for k, v in payload.items() if k != field}).status_code, 422)
            self.assertEqual(client.post(url, json=payload, headers={"Origin": "https://elsewhere.invalid"}).status_code, 403)
            self.assertEqual(client.post(url, json=payload | {"revision": 0}).status_code, 409)
            self.assertEqual(client.post(url.replace("default", "other"), json=payload | {"revision": 0}).status_code, 404)
            self.assertEqual(client.post(url, json=payload | {"link": dict(self.support, relation="relates")}).status_code, 404)
        self.assertEqual(self.schema(), 3)
        self.assertEqual(self.store.snapshot(), before)

    def test_http_and_mcp_neighbors_keep_containment_separate(self):
        key = dict(source_note_id="n-claim", relation="tested_by", target_type="ticket", target_id=self.b)
        self.store.patch_note("n-claim", {"links": [dict(relation="tested_by", target_type="ticket", target_id=self.b)]},
                              version=1)
        with patch.dict("os.environ", {}, clear=True), TestClient(
                create_app(self.store.db_path, repos={}), base_url="http://localhost:8787") as client:
            url = "/api/graphs/default"
            self.assertEqual(client.get(url).json()["schema_version"], 3)
            for link in (key, self.edge):
                payload = dict(link=link, revision=self.store.revision(), state="accepted", rationale="a" * SUMMARY_LIMIT)
                client.post(url + "/relationship-review", json=payload).raise_for_status()
                snapshot = client.get(url).json()
                self.assertEqual(snapshot["schema_version"], 4)
            self.assertNotIn("schema_version", self.store.snapshot())
            self.assertFalse(snapshot["edges"][0]["review"]["stale"])
            for target in (str(self.a), str(self.b), "n-claim"):
                res = client.post("/mcp", headers={"Accept": "application/json, text/event-stream"},
                                  json=dict(jsonrpc="2.0", id=1, method="tools/call",
                                            params=dict(name="get_item", arguments=dict(target=target, graph_id="default"))))
                rows = json.loads(res.json()["result"]["content"][0]["text"])["neighbors"]
                self.assertEqual(rows, self.store.get_item(target)["neighbors"])
                for row in rows:
                    self.assertEqual("review" in row, row["relation"] in ("blocks", "tested_by"))
        with self.assertRaises(DomainError):
            self.store.mutate([dict(op="relationship_review", **payload)])
        with self.assertRaises(DomainError):
            self.store.patch_note("n-obs", {"links": [dict(self.link, review={"state": "accepted"})]}, version=1)

    def test_pinned_proposal_preserves_judgment_without_phantom_diffs(self):
        self.checkout()
        self.store.git_truth = GitTruth({"local": self.repo})
        self.review(self.support)
        self.review(self.edge)
        ops = [dict(op="anchor_add", target_type="note", target_id="n-claim",
                    anchor=dict(repo="local", kind="file", path=self.file.name))]
        pid = self.store.submit_proposal(ops, base_revision=self.store.revision(),
                                         summary="Pin claim", rationale="Check file")["id"]
        preview = self.store.inspect_proposal(pid)
        self.assertEqual(preview["preview"]["note_links"], self.store.snapshot()["note_links"])
        self.assertEqual([c["entity"] for c in preview["changes"]], ["anchors"])
        applied = self.store.apply_proposal(pid)
        self.assertEqual([c["entity"] for c in applied["result"]["changes"]], ["anchors"])
        self.assertTrue(self.store.snapshot()["note_links"][1]["review"]["stale"])
        self.assertFalse(self.store.snapshot()["edges"][0]["review"]["stale"])
