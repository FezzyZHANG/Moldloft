"""A local assessment records what a person saw, never a verdict for them."""

from contextlib import closing
import json
from unittest.mock import patch

from moldloft.db import connect
from moldloft.errors import DomainError
from moldloft.markdown_io import export_workspace, import_workspace
from moldloft.store import Store
from tests import StoreCase
from tests.test_research import link


class BasisTests(StoreCase):
    def item(self, key="n-c"):
        return self.store.get_item(key)["item"]

    def change(self, key, **fields):
        self.store.patch_note(key, fields, version=self.item(key)["version"], revision=self.store.revision())

    def review(self, action, source, key="n-c"):
        op = dict(op=action, note_id=key, source_note_id=source)
        self.store.mutate([op], revision=self.store.revision())

    def result(self):
        use = self.ticket("Use")
        self.note("n-c", kind="claim", state="supported", links=[link("assumes", use)])
        return use

    def test_pending_support_does_not_replace_lost_support_or_raise_downstream_hints(self):
        use = self.result()
        for source in ("n-a", "n-b"):
            self.note(source, kind="evidence", links=[link("supports", "n-c")])
        self.assertEqual(self.item()["pending_supports"], ["n-a", "n-b"])
        self.change("n-b", body="Still being collected")
        self.assertEqual(self.item(use)["review_notes"], [])
        self.review("basis_accept", "n-a")
        self.assertEqual(self.item()["pending_supports"], ["n-b"])
        self.change("n-a", state="superseded")
        self.assertEqual(self.item(use)["review_notes"], ["n-a"])
        self.change("n-a", links=[])
        self.assertTrue(self.item()["adoption_stale"])
        self.assertEqual(self.item(use)["review_notes"], ["n-c"])
        self.review("basis_accept", "n-b")
        self.assertFalse(self.item()["adoption_stale"])
        self.assertEqual(self.item(use)["review_notes"], [])
        self.change("n-b", body="Correction")
        self.assertEqual(self.item()["review_notes"], ["n-b"])
        self.assertEqual(self.item(use)["review_notes"], ["n-c"])
        self.assertTrue(self.item(use)["ready"])

    def test_late_evidence_is_optional_for_a_claim_but_required_for_an_argument(self):
        self.result()
        self.note("n-i", kind="inference", state="accepted", links=[link("supports", "n-c")])
        self.note("n-e", kind="evidence", links=[link("supports", "n-i"), link("supports", "n-c")])
        self.assertEqual(self.item()["pending_supports"], ["n-e"])
        self.assertEqual(self.item("n-i")["pending_supports"], [])
        self.assertTrue(self.item("n-i")["adoption_stale"])
        self.assertEqual(self.item()["review_notes"], ["n-i"])
        self.change("n-e", links=[])
        self.assertEqual(self.item()["pending_supports"], [])
        self.assertFalse(self.item()["adoption_stale"])
        self.assertFalse(self.item("n-i")["adoption_stale"])

    def test_migrated_evidence_is_not_silently_confirmed(self):
        self.note("n-p", kind="assumption", state="adopted")
        self.note("n-e", kind="evidence", links=[link("supports", "n-p")])
        # A migrated v1 adoption has a body digest but no record of its inputs.
        with closing(connect(self.store.db_path)) as conn, conn:
            conn.execute("UPDATE notes SET confirmed_basis=NULL WHERE id='n-p'")
        self.assertEqual(self.item("n-p")["pending_supports"], ["n-e"])
        self.change("n-e", in_graph=False)
        self.assertEqual(self.item("n-p")["pending_supports"], [])
        self.change("n-e", in_graph=True)
        self.review("basis_accept", "n-e", "n-p")
        self.change("n-e", body="Revised")
        self.assertTrue(self.item("n-p")["adoption_stale"])

    def test_dispute_does_not_hide_new_or_same_second_changes(self):
        when = "2026-12-17T10:00:00Z"
        with patch("moldloft.store.utc_now", return_value=when):
            use = self.result()
            self.note("n-x", kind="evidence", links=[link("challenges", "n-c")])
            self.change("n-c", state="contested")
            self.assertEqual(self.item()["challenge_reviews"], {"n-x": when})
            self.assertIsNone(self.item()["adopted_body_hash"])
            self.change("n-x", summary="Formatting")
            self.assertFalse(self.item()["open_challenges"])
            self.change("n-x", body="New observation")
            self.assertEqual(self.item("n-x")["updated_at"], when)
            self.note("n-y", kind="inference", links=[link("challenges", "n-c")])
            self.change("n-c", body="Explaining the dispute", state="contested")
            self.assertEqual(self.item()["open_challenges"], ["n-x", "n-y"])
            self.review("challenge_ack", "n-y")
            self.assertEqual(self.item()["challenge_reviews"], {"n-y": when})
            self.assertEqual(self.item()["open_challenges"], ["n-x"])
            self.review("challenge_ack", "n-x")
            self.assertEqual(self.item()["state"], "contested")
            self.assertEqual(self.item()["open_challenges"], [])
            self.change("n-y", state="accepted")
            self.assertEqual(self.item()["open_challenges"], ["n-y"])
            self.assertEqual(self.item(use)["review_notes"], ["n-c"])
            self.assertTrue(self.item(use)["ready"])
        export_workspace(self.store, self.root / "archive")
        import_workspace(self.root / "copy.db", self.root / "archive")
        self.assertEqual(Store(self.root / "copy.db").snapshot(), self.store.snapshot())

    def test_one_review_does_not_clear_other_kinds_of_work(self):
        self.result()
        self.note("n-i", kind="inference", state="accepted", links=[link("supports", "n-c")])
        self.change("n-i", body="Updated argument")
        self.change("n-c", title="Broader claim")
        self.note("n-e", kind="evidence", links=[link("supports", "n-c")])
        self.note("n-x", kind="evidence", links=[link("challenges", "n-c")])
        self.review("challenge_ack", "n-x")
        self.assertEqual(self.item()["pending_supports"], ["n-e"])
        self.change("n-x", title="Correction")
        self.review("basis_accept", "n-e")
        row = self.item()
        self.assertEqual(row["open_challenges"], ["n-x"])
        self.assertTrue(row["adoption_stale"])
        self.assertEqual(row["upstream_changes"], ["n-i"])
        self.assertEqual(row["review_notes"], ["n-i"])
        self.assertEqual(row["state"], "supported")

    def test_an_older_undated_review_is_readable_but_invalid_dates_are_rejected(self):
        self.result()
        self.note("n-x", kind="evidence", links=[link("challenges", "n-c")])
        self.review("challenge_ack", "n-x")
        basis = json.loads(self.item()["confirmed_basis"])
        basis.pop("weighed_at:n-x")
        with closing(connect(self.store.db_path)) as conn, conn:
            conn.execute("UPDATE notes SET confirmed_basis=? WHERE id='n-c'", (json.dumps(basis),))
        self.assertEqual(self.item()["challenge_reviews"], {"n-x": None})
        self.assertEqual(self.item()["open_challenges"], [])
        self.change("n-x", body="Next version")
        self.assertEqual(self.item()["open_challenges"], ["n-x"])
        self.review("challenge_ack", "n-x")
        when = self.item()["challenge_reviews"]["n-x"]
        archive = self.root / "archive"
        export_workspace(self.store, archive)
        path = archive / "graphs/default/notes/n-c.md"
        raw = path.read_bytes()
        for invalid in (raw.replace(when.encode(), b"invalid"), raw.replace(b"weighed_at:n-x", b"weighed_at:n-y")):
            path.write_bytes(invalid)
            with self.assertRaisesRegex(DomainError, "assessment date"):
                import_workspace(self.root / "bad.db", archive)

    def test_single_reviews_are_guarded_atomic_and_previewable(self):
        self.result()
        self.note("n-x", kind="evidence", links=[link("challenges", "n-c")])
        self.note("n-e", kind="evidence", links=[link("supports", "n-c")])
        assess = dict(op="challenge_ack", note_id="n-c", source_note_id="n-x")
        admit = dict(op="basis_accept", note_id="n-c", source_note_id="n-e")
        before = self.store.snapshot()
        for operation in (assess, admit):
            for guard in ({}, dict(revision=before["revision"] - 1)):
                with self.assertRaises(DomainError) as error:
                    self.store.mutate([operation], **guard)
                self.assertEqual(error.exception.status, 409)
        for invalid in (dict(assess, source_note_id="n-e"), dict(admit, source_note_id="n-x"),
                        dict(admit, source_note_id="n-missing"), dict(assess, note_id="n-missing")):
            with self.assertRaises(DomainError):
                self.store.mutate([admit, invalid], revision=before["revision"])
        proposal = self.store.submit_proposal([assess, admit], base_revision=before["revision"],
                                              summary="Assess", rationale="Studied inputs")
        preview = self.store.inspect_proposal(proposal["id"])
        self.assertEqual(preview["changes"], self.store.inspect_proposal(proposal["id"])["changes"])
        self.assertEqual(self.store.snapshot(), before)
        self.change("n-e", body="Correction")
        with self.assertRaisesRegex(DomainError, "Version conflict for note:n-e"):
            self.store.apply_proposal(proposal["id"])
        self.assertEqual(self.item()["open_challenges"], ["n-x"])
        self.assertEqual(self.item()["pending_supports"], ["n-e"])
        self.change("n-x", state="superseded")
        self.change("n-e", in_graph=False)
        for op in (admit, assess):
            with self.assertRaises(DomainError):
                self.store.mutate([op], revision=self.store.revision())

    def test_single_reviews_expire_only_with_their_own_notes(self):
        use = self.result()
        for source in ("n-x", "n-y", "n-z"):
            self.note(source, kind="evidence", links=[link("challenges", "n-c")])
        self.note("n-e", kind="evidence", links=[link("supports", "n-c")])
        version, stamp = (self.item()[k] for k in ("version", "updated_at"))

        def submit(*operations):
            return self.store.submit_proposal(list(operations), base_revision=self.store.revision(),
                                              summary="Assess", rationale="Read")["id"]
        assess = lambda source: dict(op="challenge_ack", note_id="n-c", source_note_id=source)
        admit = dict(op="basis_accept", note_id="n-c", source_note_id="n-e")
        first, second, again, third, late, confirm = [submit(op) for op in (
            assess("n-x"), assess("n-y"), assess("n-y"), assess("n-z"), admit,
            dict(op="note_update", note_id="n-c", fields=dict(state="supported")))]
        self.store.patch_ticket(use, dict(description="Progress"), version=1)
        self.note("n-other", kind="evidence", links=[link("challenges", "n-c")])
        self.store.apply_proposal(first)
        self.store.apply_proposal(second)
        self.assertEqual((self.item()["version"], self.item()["updated_at"]), (version, stamp))
        self.assertEqual(self.item()["open_challenges"], ["n-other", "n-z"])
        # Someone already weighed this source, and a full confirmation still needs the whole graph.
        applicable = {p["id"]: p["applicable"] for p in self.store.list_proposals(status="pending")}
        self.assertEqual(applicable, {again: False, third: True, late: True, confirm: False})
        for key, reason in ((again, "unreviewed challenge"), (confirm, "original graph revision")):
            with self.assertRaisesRegex(DomainError, reason):
                self.store.apply_proposal(key)
            self.assertEqual(self.store.get_proposal(key)["status"], "expired")
        self.change("n-z", body="Revised")
        with self.assertRaisesRegex(DomainError, "note:n-z"):
            self.store.apply_proposal(third)
        self.change("n-c", state="contested")
        with self.assertRaisesRegex(DomainError, "note:n-c"):
            self.store.apply_proposal(late)

    def test_direct_reviews_need_the_versions_of_both_notes(self):
        use = self.result()
        self.note("n-x", kind="evidence", links=[link("challenges", "n-c")])
        assess = dict(op="challenge_ack", note_id="n-c", source_note_id="n-x")
        seen = {f"note:{key}": self.item(key)["version"] for key in ("n-c", "n-x")}
        self.store.patch_ticket(use, dict(description="Progress"), version=1)
        stale = dict(seen, **{"note:n-x": seen["note:n-x"] + 1})
        for versions in ({"note:n-c": seen["note:n-c"]}, {"note:n-x": seen["note:n-x"]}, stale):
            with self.assertRaises(DomainError) as error:
                self.store.mutate([assess], versions=versions)
            self.assertEqual(error.exception.status, 409)
        confirm = dict(op="note_update", note_id="n-c", fields=dict(state="supported"))
        for operations in ([confirm], [assess, dict(op="upstream_ack", target_type="note", target_id="n-c")]):
            with self.assertRaisesRegex(DomainError, "requires the graph revision"):
                self.store.mutate(operations, versions=seen)
        self.store.mutate([assess], versions=seen)
        self.assertEqual(self.item()["open_challenges"], [])
        with self.assertRaises(DomainError) as error:
            self.store.mutate([assess], versions=seen)
        self.assertEqual(error.exception.status, 409)

    def test_recreated_sources_cannot_receive_an_old_review_even_after_restart(self):
        self.result()
        for op, relation, pending in (("challenge_ack", "challenges", "open_challenges"),
                                      ("basis_accept", "supports", "pending_supports")):
            with self.subTest(op=op):
                key = "n-" + relation
                fields = dict(kind="evidence", links=[link(relation, "n-c")])
                self.note(key, **fields)
                self.change(key, body="Original")
                decision = dict(op=op, note_id="n-c", source_note_id=key)
                old = {f"note:{k}": self.item(k)["version"] for k in ("n-c", key)}
                self.store.mutate([dict(op="note_delete", note_id=key)])
                self.store = Store(self.store.db_path)
                result = self.store.mutate([dict(op="note_create", id=key,
                                                 fields=dict(fields, title=key, body="Replacement"))])
                version = self.item(key)["version"]
                self.assertGreater(version, old[f"note:{key}"])
                self.assertEqual(result["versions"][f"note:{key}"], version)
                with self.assertRaisesRegex(DomainError, "Version conflict") as caught:
                    self.store.mutate([decision], versions=old)
                self.assertEqual(caught.exception.status, 409)
                self.assertEqual(self.item()[pending], [key])
                self.store.mutate([decision], versions={**old, f"note:{key}": version})
                self.assertEqual(self.item()[pending], [])

    def test_recreated_target_rejects_old_drafts_and_reviews(self):
        self.result()
        self.note("n-x", kind="evidence", links=[link("challenges", "n-c")])
        old = self.item()["version"]
        self.store.mutate([dict(op="note_delete", note_id="n-c")])
        self.note("n-c", kind="claim", state="supported")
        self.change("n-x", links=[link("challenges", "n-c")])
        with self.assertRaisesRegex(DomainError, "Version conflict"):
            self.store.patch_note("n-c", dict(body="Previous draft"), version=old)
        with self.assertRaisesRegex(DomainError, "Version conflict for note:n-c"):
            self.store.mutate([dict(op="challenge_ack", note_id="n-c", source_note_id="n-x")],
                              versions={"note:n-c": old, "note:n-x": self.item("n-x")["version"]})
        self.assertEqual(self.item()["open_challenges"], ["n-x"])
        self.assertFalse(self.item()["body"])

    def test_graph_deletion_retires_all_its_global_note_ids(self):
        self.store.create_graph("Temporary", "tmp")
        operations = [dict(op="note_create", id=k, fields=dict(title=k)) for k in ("n-one", "n-two")]
        self.store.mutate(operations, graph_id="tmp")
        self.store.delete_graph("tmp")
        self.store.mutate(operations)
        self.assertEqual([self.item(k)["version"] for k in ("n-one", "n-two")], [2, 2])

    def test_new_premises_need_an_inference_and_old_ones_remain_reviewable(self):
        use = self.result()
        self.note("n-p", kind="assumption", state="adopted")
        self.note("n-q", kind="claim")
        for source in ("n-p", "n-q"):
            with self.assertRaisesRegex(DomainError, "inference"):
                self.change(source, links=[link("assumes", "n-c")])
            self.change(source, links=[link("relates", "n-c")])
        self.assertFalse(self.item(use)["review_notes"])
        # Simulate a pre-existing edge in an early format-2 archive.
        with closing(connect(self.store.db_path)) as conn, conn:
            conn.execute("UPDATE note_links SET relation='assumes' WHERE source_note_id='n-p'")
            conn.execute("UPDATE notes SET confirmed_basis=? WHERE id='n-c'", (json.dumps({"assumes:n-p": ""}),))
        export_workspace(self.store, self.root / "archive")
        import_workspace(self.root / "copy.db", self.root / "archive")
        self.store = Store(self.root / "copy.db")
        self.change("n-p", summary="Still editable")
        self.assertFalse(self.item()["adoption_stale"])
        self.change("n-p", links=[])
        self.assertTrue(self.item()["adoption_stale"])
        self.assertEqual(self.item(use)["review_notes"], ["n-c"])
        with self.assertRaisesRegex(DomainError, "inference"):
            self.change("n-p", links=[link("assumes", "n-c")])
