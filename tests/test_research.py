from moldloft.errors import DomainError
from moldloft.markdown_io import export_workspace, import_workspace
from moldloft.research_demo import seed_research
from moldloft.store import Store
from tests import StoreCase


def link(relation, target):
    kind = "ticket" if isinstance(target, int) or target.startswith("new:") else "note"
    return dict(relation=relation, target_type=kind, target_id=target)


class ResearchTests(StoreCase):
    def item(self, ref):
        return self.store.get_item(ref)["item"]

    def change(self, ref, **fields):
        self.store.patch_note(ref, fields, version=self.item(ref)["version"])

    def test_typed_inputs_outputs_and_cleanup(self):
        claim = self.note("n-claim", kind="claim")
        inference = self.note("n-why", kind="inference", links=[link("supports", claim)])
        observation = self.note("n-observation", kind="evidence", links=[link("supports", inference)])
        self.assertEqual(self.item(claim)["state"], "proposed")
        self.assertEqual(self.item(inference)["state"], "proposed")
        self.assertEqual(self.item(claim)["review_notes"], [inference])
        self.change(inference, state="accepted")
        self.assertEqual(self.item(claim)["review_notes"], [])
        self.assertEqual(self.item(claim)["state"], "proposed")
        self.change(inference, links=[link("challenges", claim)])
        self.change(claim, state="contested")
        self.assertEqual(len(self.store.get_item(inference)["neighbors"]), 2)
        self.store.mutate([dict(op="note_delete", note_id=inference)])
        self.assertEqual(self.store.snapshot()["note_links"], [])
        self.assertEqual(self.item(observation)["version"], 2)

    def test_invalid_endpoints_and_states_are_atomic(self):
        ticket = self.ticket("Test")
        claim = self.note("n-claim", kind="claim")
        reasoning = self.note("n-why", kind="inference", links=[link("supports", claim)])
        other = self.note("n-other")
        before = self.store.snapshot()
        for key, rel, dest in [
            (claim, "tested_by", other), (other, "tested_by", ticket),
            (claim, "assumes", other), (reasoning, "assumes", ticket),
            (reasoning, "supports", ticket), (reasoning, "challenges", other),
            (claim, "supports", reasoning), (claim, "assumes", claim),
        ]:
            with self.subTest(key=key, rel=rel, dest=dest), self.assertRaises(DomainError):
                self.change(key, links=[link(rel, dest)])
        for key, state in [(claim, "accepted"), (reasoning, "supported")]:
            with self.assertRaises(DomainError):
                self.change(key, state=state)
        with self.assertRaises(DomainError):
            self.change(claim, kind="question")
        self.assertEqual(self.store.snapshot(), before)

    def test_demo_preview_and_assumption_invalidation(self):
        seed_research(self.store)
        proposal, = self.store.list_proposals()
        preview = self.store.inspect_proposal(proposal["id"])["preview"]
        self.assertEqual([n["id"] for n in preview["notes"] if n.get("review_notes")],
                         ["n-reason", "n-transfer"])
        self.assertFalse(any(t["review_notes"] for t in self.store.snapshot()["tickets"]))
        before = [(t["id"], t["status"], t["ready"]) for t in self.store.snapshot()["tickets"]]
        self.store.apply_proposal(proposal["id"])
        snapshot = self.store.snapshot()
        self.assertEqual(before, [(t["id"], t["status"], t["ready"]) for t in snapshot["tickets"]])
        self.assertEqual([t["id"] for t in snapshot["tickets"] if t["review_notes"]], [3, 4])
        self.assertEqual(self.item(3)["assumptions"], ["n-split"])
        self.assertEqual(self.item("n-transfer")["state"], "supported")
        self.assertFalse(self.item("n-local")["review_notes"])
        self.change("n-split", state="adopted")
        self.assertFalse(self.item(3)["review_notes"])
        self.change("n-split", body="Edited after adoption")
        self.assertEqual(self.item(3)["review_notes"], ["n-split"])
        self.change("n-reason", in_graph=False)
        self.assertEqual(self.item(3)["review_notes"], [])
        self.assertFalse(self.item(3)["assumptions"])

    def test_verification_is_not_reliance_and_archive_round_trip(self):
        self.store.mutate([
            dict(op="note_create", id="n-c", fields=dict(kind="claim", title="Result", state="refuted",
                 links=[link("tested_by", "new:verify"), link("assumes", "new:use")])),
            dict(op="note_create", id="n-i", fields=dict(kind="inference", title="Check",
                 state="accepted", links=[link("supports", "n-c")])),
            dict(op="ticket_create", temp_id="new:verify", fields=dict(title="Verify")),
            dict(op="ticket_create", temp_id="new:use", fields=dict(title="Use")),
        ])
        self.assertTrue(self.item(1)["ready"] and self.item(2)["ready"])
        self.assertEqual(self.item(1)["review_notes"], [])
        self.assertEqual(self.item(2)["review_notes"], ["n-c"])
        self.change("n-i", state="rejected")
        self.assertEqual(self.item(2)["review_notes"], ["n-c", "n-i"])
        self.assertEqual(self.item(1)["review_notes"], [])
        archive = self.root / "archive"
        export_workspace(self.store, archive)
        restored = self.root / "restored.db"
        import_workspace(restored, archive)
        self.assertEqual(Store(restored).snapshot(), self.store.snapshot())

    def test_independent_reasoning_is_preserved(self):
        use = self.ticket("Apply")
        goal = self.note("n-out", kind="claim", state="supported", links=[link("assumes", use)])
        for name in ("n-a", "n-b"):
            self.note(name, kind="inference", state="accepted", links=[link("supports", goal)])
        self.note("n-bad", kind="assumption", state="refuted", links=[link("assumes", "n-a")])
        self.assertEqual(self.item("n-a")["review_notes"], ["n-bad"])
        self.assertEqual(self.item("n-b")["review_notes"], [])
        self.assertEqual(self.item(goal)["review_notes"], ["n-bad"])
        self.assertEqual(self.item(goal)["state"], "supported")
        self.change("n-a", links=[link("challenges", goal)])
        self.assertEqual(self.item(goal)["review_notes"], [])
        self.assertEqual(self.item(use)["review_notes"], [])
