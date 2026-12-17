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
        self.store.patch_note(ref, fields, version=self.item(ref)["version"], revision=self.store.revision())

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
        self.assertEqual(self.item("n-split")["open_challenges"], ["n-audit"])
        self.assertEqual(self.item("n-transfer")["open_challenges"], ["n-audit"])
        self.assertEqual(self.item("n-local")["pending_supports"], ["n-followup"])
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
        # Taking the only argument off the graph leaves the claim without support.
        self.change("n-reason", in_graph=False)
        self.assertEqual(self.item(3)["review_notes"], ["n-transfer"])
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
        self.assertEqual(self.item("n-c")["review_notes"], [])
        self.assertEqual(self.item(2)["review_notes"], ["n-c"])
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
        self.assertTrue(self.item("n-a")["adoption_stale"])
        self.change("n-a", state="accepted")
        self.assertFalse(self.item("n-a")["adoption_stale"])
        self.assertEqual(self.item("n-a")["review_notes"], ["n-bad"])
        self.assertEqual(self.item("n-b")["review_notes"], [])
        self.assertEqual(self.item(goal)["review_notes"], ["n-bad"])
        self.assertEqual(self.item(goal)["state"], "supported")
        self.change("n-a", links=[link("challenges", goal)])
        self.assertEqual(self.item(goal)["review_notes"], [])
        self.assertEqual(self.item(goal)["open_challenges"], ["n-a"])
        self.assertEqual(self.item(use)["review_notes"], [])

    def chain(self):
        """Evidence -> accepted inference -> supported claim -> ticket, confirmed together."""
        self.store.mutate([
            dict(op="ticket_create", temp_id="new:use", fields=dict(title="Use")),
            dict(op="note_create", id="n-e", fields=dict(kind="evidence", title="Data", body="1.5",
                 links=[link("supports", "n-i")])),
            dict(op="note_create", id="n-i", fields=dict(kind="inference", title="Why", state="accepted",
                 links=[link("supports", "n-c")])),
            dict(op="note_create", id="n-c", fields=dict(kind="claim", title="Result", state="supported",
                 links=[link("assumes", "new:use")])),
        ])
        self.assertEqual(self.hints(), {})

    def hints(self):
        snapshot = self.store.snapshot()
        return {row["id"]: row["review_notes"] for row in snapshot["notes"] + snapshot["tickets"] if row["review_notes"]}

    def test_changed_evidence_reaches_the_work_until_the_argument_is_accepted_again(self):
        self.chain()
        for fields in (dict(body="1.7"), dict(state="superseded"), dict(state="recorded"), dict(links=[])):
            with self.subTest(fields=fields):
                self.change("n-e", **fields)
                self.assertEqual(self.hints(), {"n-i": ["n-e"], "n-c": ["n-i"], 1: ["n-i"]})
                self.assertEqual((self.item("n-i")["state"], self.item(1)["ready"]), ("accepted", True))
                self.change("n-i", state="accepted")
                self.assertEqual(self.hints(), {})
        self.store.mutate([dict(op="note_update", note_id="n-e", fields=dict(links=[link("supports", "n-i")]))])
        self.change("n-i", state="accepted")
        self.store.mutate([dict(op="note_delete", note_id="n-e")])
        self.assertTrue(self.item("n-i")["adoption_stale"])
        self.assertEqual(self.hints(), {"n-c": ["n-i"], 1: ["n-i"]})

    def test_edited_claims_and_arguments_need_confirming_again(self):
        self.chain()
        self.change("n-i", body="Another method")
        self.assertEqual(self.hints(), {"n-c": ["n-i"], 1: ["n-i"]})
        self.change("n-i", state="accepted")
        self.change("n-c", title="A broader result")
        self.assertEqual(self.hints(), {1: ["n-c"]})
        self.change("n-c", state="supported")
        self.assertEqual(self.hints(), {})

    def test_concluded_support_matters_only_without_a_valid_alternative(self):
        self.chain()
        for state in ("rejected", "superseded"):
            self.change("n-i", state=state)
            self.assertEqual(self.hints(), {"n-c": ["n-i"], 1: ["n-i"]})
        self.note("n-other", kind="inference", state="accepted", links=[link("supports", "n-c")])
        self.assertEqual(self.hints(), {})
        self.change("n-other", state="proposed")
        self.assertEqual(self.hints(), {"n-c": ["n-i", "n-other"], 1: ["n-i", "n-other"]})
        self.change("n-c", state="refuted")
        self.assertEqual(self.hints(), {1: ["n-c"]})

    def test_direct_evidence_supports_alternatives(self):
        use = self.ticket("Use")
        for key in ("n-one", "n-two"):
            self.note(key, kind="evidence")
        self.note("n-p", kind="assumption", state="adopted", links=[link("assumes", use)])
        for key in ("n-one", "n-two"):
            self.change(key, links=[link("supports", "n-p")])
        self.change("n-p", state="adopted")
        self.change("n-one", state="superseded")
        self.assertEqual(self.hints(), {})
        self.change("n-two", state="superseded")
        self.assertEqual(self.hints(), {"n-p": ["n-one", "n-two"], use: ["n-one", "n-two"]})
        self.change("n-two", state="recorded")
        self.assertEqual(self.hints(), {})
        self.change("n-two", body="Corrected")
        self.assertEqual(self.hints(), {"n-p": ["n-two"], use: ["n-p"]})

    def test_challenge_is_a_local_notice_until_weighed(self):
        self.chain()
        self.note("n-x", kind="evidence", links=[link("challenges", "n-c")])
        self.note("n-con", kind="inference", links=[link("challenges", "n-c")])
        self.assertEqual(self.item("n-c")["open_challenges"], ["n-con", "n-x"])
        self.assertEqual((self.hints(), self.item("n-c")["state"]), ({}, "supported"))
        self.change("n-c", state="supported")
        self.assertEqual(self.item("n-c")["open_challenges"], [])
        # A stronger or edited challenge asks for another look, a withdrawn one does not.
        self.change("n-con", state="accepted")
        self.change("n-x", body="More data")
        self.assertEqual(self.item("n-c")["open_challenges"], ["n-con", "n-x"])
        self.change("n-con", state="rejected")
        self.change("n-x", state="superseded")
        self.assertEqual(self.item("n-c")["open_challenges"], [])
        self.change("n-x", state="recorded")
        self.assertEqual(self.item("n-c")["open_challenges"], ["n-x"])
        self.change("n-c", state="contested")
        self.assertEqual(self.item("n-c")["open_challenges"], [])
        self.assertEqual(self.item(1)["review_notes"], ["n-c"])

    def upstream(self):
        snapshot = self.store.snapshot()
        return {r["id"]: r["upstream_changes"] for r in snapshot["notes"] + snapshot["tickets"] if r["upstream_changes"]}

    def premise_chain(self):
        """Assumption -> inference -> claim -> ticket 1 -> ticket 2 -> ticket 3."""
        self.store.mutate([
            *[dict(op="ticket_create", temp_id=f"new:{k}", fields=dict(title=k)) for k in "abc"],
            dict(op="edge_add", blocker_id="new:a", blocked_id="new:b"),
            dict(op="edge_add", blocker_id="new:b", blocked_id="new:c"),
            dict(op="note_create", id="n-p", fields=dict(kind="assumption", title="Premise", state="adopted",
                 links=[link("assumes", "n-i")])),
            dict(op="note_create", id="n-i", fields=dict(kind="inference", title="Why", state="accepted",
                 links=[link("supports", "n-c")])),
            dict(op="note_create", id="n-c", fields=dict(kind="claim", title="Result", state="supported",
                 links=[link("assumes", "new:a")])),
        ])
        self.assertEqual(self.upstream(), {})

    def ack(self, target, *operations):
        kind = "ticket" if isinstance(target, int) else "note"
        self.store.mutate([*operations, dict(op="upstream_ack", target_type=kind, target_id=target)],
                          revision=self.store.revision())

    def test_rewritten_premise_asks_one_dependent_at_a_time(self):
        self.premise_chain()
        self.change("n-p", body="Narrower scope")
        self.change("n-p", state="adopted")
        self.assertEqual((self.hints(), self.upstream()), ({}, {"n-i": ["n-p"]}))
        # An unaffected dependent ends the trace.
        self.ack("n-i")
        self.assertEqual(self.upstream(), {})
        self.assertFalse(self.item("n-i")["adoption_stale"])
        # A dependent that has to change passes it on, again by a single step.
        self.change("n-p", body="Another scope")
        self.change("n-p", state="adopted")
        self.change("n-i", body="Revised reasoning")
        self.assertEqual(self.upstream(), {"n-i": ["n-p"], "n-c": ["n-i"]})
        self.change("n-i", state="accepted")
        self.assertEqual((self.hints(), self.upstream()), ({}, {"n-c": ["n-i"]}))
        self.change("n-c", body="Revised result")
        self.change("n-c", state="supported")
        self.assertEqual(self.upstream(), {1: ["n-c"]})
        self.ack(1, dict(op="ticket_update", ticket_id=1, fields=dict(description="New scope")))
        self.assertEqual(self.upstream(), {2: [1]})
        self.ack(2)
        self.assertEqual(self.upstream(), {})

    def test_ordinary_ticket_edits_and_restored_text_ask_nothing(self):
        self.premise_chain()
        self.store.patch_ticket(1, dict(description="Progress"), version=self.item(1)["version"])
        self.assertEqual(self.upstream(), {})
        self.change("n-c", body="Draft")
        self.change("n-c", body="Draft two")
        self.store.patch_ticket(1, dict(status="in_progress"), version=self.item(1)["version"])
        self.assertEqual(self.upstream(), {1: ["n-c"]})
        self.change("n-c", body="")
        self.assertEqual(self.upstream(), {})
        # A dependent linked after the rewrite has already seen the current text.
        self.change("n-c", body="Final", links=[link("assumes", 1), link("assumes", 3)])
        self.assertEqual(self.upstream(), {1: ["n-c"]})

    def test_one_batch_can_rewrite_a_whole_line_of_work(self):
        self.premise_chain()
        rewrite = lambda kind, key, field: {"op": f"{kind}_update", f"{kind}_id": key, "fields": {field: "Revised"}}
        self.store.mutate([dict(op="upstream_ack", target_type="ticket", target_id=1),
                           rewrite("ticket", 2, "tech_notes"), rewrite("ticket", 1, "description"),
                           rewrite("note", "n-c", "body")], revision=self.store.revision())
        self.assertEqual(self.upstream(), {2: [1], 3: [2]})
        for target in (9, "n-gone"):
            with self.assertRaises(DomainError):
                self.ack(target)
        archive = self.root / "archive"
        export_workspace(self.store, archive)
        import_workspace(self.root / "restored.db", archive)
        self.assertEqual(Store(self.root / "restored.db").snapshot(), self.store.snapshot())

    def test_confirming_proposal_expires_when_an_input_changes_after_submission(self):
        self.premise_chain()
        confirm = self.store.submit_proposal(
            [dict(op="note_update", note_id="n-i", fields=dict(state="accepted"))],
            base_revision=self.store.revision(), summary="Accept", rationale="Checked")
        self.change("n-p", body="Changed later")
        with self.assertRaisesRegex(DomainError, "original graph revision"):
            self.store.apply_proposal(confirm["id"])
        self.assertEqual(self.upstream(), {"n-i": ["n-p"]})

    def test_archive_versions(self):
        self.chain()
        archive = self.root / "archive"
        export_workspace(self.store, archive)
        manifest = archive / "manifest.yaml"
        current = manifest.read_text(encoding="utf-8")
        self.assertIn("format_version: 2\n", current)
        manifest.write_text(current.replace("format_version: 2", "format_version: 3"), encoding="utf-8")
        for action in (lambda: import_workspace(self.root / "new.db", archive),
                       lambda: export_workspace(self.store, archive)):
            with self.assertRaisesRegex(DomainError, "Unsupported workspace format 3"):
                action()
        note = archive / "graphs" / "default" / "notes" / "n-e.md"
        text = note.read_text(encoding="utf-8")
        note.write_text(text.replace("confirmed_basis: null\n", ""), encoding="utf-8")
        manifest.write_text(current, encoding="utf-8")
        with self.assertRaisesRegex(DomainError, "Invalid archive metadata"):
            import_workspace(self.root / "new.db", archive)
        manifest.write_text(current.replace("format_version: 2", "format_version: 1"), encoding="utf-8")
        import_workspace(self.root / "old.db", archive)
        self.assertEqual(Store(self.root / "old.db").snapshot(), self.store.snapshot())
