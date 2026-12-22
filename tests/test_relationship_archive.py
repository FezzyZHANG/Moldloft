"""Compatibility and round trips for human judgments on individual relationships."""

from contextlib import closing
from pathlib import Path
from sqlite3 import connect
from unittest.mock import patch

import yaml

from moldloft.errors import DomainError
from moldloft.markdown_io import edit_in_editor, export_workspace, import_workspace, parse_note_md, render_note_md
from moldloft.mirror import MirrorManager
from moldloft.store import Store
from tests import StoreCase
from tests.test_markdown_io import tree


def schema(store):
    with closing(connect(store.db_path)) as conn:
        return conn.execute("PRAGMA user_version").fetchone()[0]


class RelationshipArchiveTests(StoreCase):
    def setUp(self):
        super().setUp()
        self.folder = self.root / "mirror"
        self.manifest = self.folder / "manifest.yaml"
        self.files = self.folder / "graphs/default"
        a, b = self.ticket("First"), self.ticket("Next")
        self.edge = dict(blocker_id=a, blocked_id=b)
        self.store.mutate([dict(op="edge_add", **self.edge)])
        self.note("n-known", kind="claim")
        self.note("n-new", kind="claim")
        links = [dict(relation="supports", target_type="note", target_id=k) for k in ("n-known", "n-new")]
        self.note("n-result", kind="evidence", links=links)
        self.supports = [dict(source_note_id="n-result", **link) for link in links]

    def review(self, link, state, rationale=""):
        self.store.review_relationship(link, revision=self.store.revision(), state=state, rationale=rationale)

    def assert_format(self, version, folder=None):
        manifest = yaml.safe_load(((folder or self.folder) / "manifest.yaml").read_bytes())
        self.assertEqual((manifest["format_version"], manifest["min_writer_version"]), (version, version))

    def test_current_and_stale_judgments_survive_mirror_and_restore(self):
        mirror = self.store.attach_mirror(MirrorManager(self.store, self.folder))
        self.assertEqual(mirror.start()["state"], "synced")
        self.review(self.supports[0], "accepted", "测过的站点\n可用")
        self.review(self.supports[1], "disputed", "Missing data at unseen sites")
        self.review(self.edge, "rejected", "Scheduling only")
        self.store.patch_note("n-new", {"body": "Changed"}, version=1)
        self.assertEqual(mirror.status()["state"], "synced")
        self.assert_format(3)
        before = self.store.snapshot()
        self.assertEqual([l["review"]["stale"] for l in before["note_links"]], [False, True])
        self.assertNotIn(b"stale:", (self.files / "notes/n-result.md").read_bytes())
        self.assertNotIn(b"stale:", (self.files / "edges.yaml").read_bytes())
        target = self.root / "imported.db"
        import_workspace(target, self.folder)
        restored = Store(target)
        self.assertEqual(schema(restored), 4)
        self.assertEqual(restored.snapshot(), before)
        second = self.root / "second"
        export_workspace(restored, second)
        self.assertEqual(tree(second), tree(self.folder))

    def test_review_metadata_remains_outside_markdown_edits(self):
        self.review(self.supports[0], "accepted", "Human rationale")

        def edit(path):
            text = path.read_text(encoding="utf-8")
            self.assertNotIn("Human rationale", text)
            with self.assertRaises(DomainError):
                parse_note_md(text.replace("- relation:", "- review: {}\n  relation:", 1))
            path.write_text(text + "new text", encoding="utf-8")

        edit_in_editor(self.store, "n-result", editor=edit)
        review = self.store.snapshot()["note_links"][0]["review"]
        self.assertTrue(review["stale"])
        self.assertEqual(review["rationale"], "Human rationale")

    def test_editor_keeps_draft_and_concurrent_review_on_link_removal(self):
        def remove_link(path):
            meta, fields = parse_note_md(path.read_text(encoding="utf-8"))
            path.write_text(render_note_md(meta | fields, fields["links"][1:]), encoding="utf-8")

        def concurrent(path):
            remove_link(path)
            self.review(self.supports[0], "disputed", "New judgment")

        with self.assertRaises(DomainError) as conflict:
            edit_in_editor(self.store, "n-result", editor=concurrent)
        self.assertEqual(conflict.exception.status, 409)
        draft = Path(conflict.exception.details["draft_path"])
        self.addCleanup(draft.unlink, missing_ok=True)
        _, fields = parse_note_md(draft.read_text(encoding="utf-8"))
        self.assertEqual([link["target_id"] for link in fields["links"]], ["n-new"])
        links = self.store.snapshot()["note_links"]
        self.assertEqual(links[0]["review"]["rationale"], "New judgment")
        edit_in_editor(self.store, "n-result", editor=remove_link)
        self.assertEqual(self.store.snapshot()["note_links"], links[1:])

    def test_reviewed_edges_keep_rewrite_markers(self):
        link = dict(relation="assumes", target_type="ticket", target_id=1)
        self.note("n-input", kind="assumption", state="adopted", links=[link])
        self.review(self.edge, "accepted")
        self.review(dict(source_note_id="n-input", **link), "disputed")
        self.store.patch_note("n-input", {"body": "New premise"}, version=1)
        self.store.patch_ticket(1, {"title": "New task"}, version=self.store.get_item(1)["item"]["version"])
        before = self.store.snapshot()
        self.assertIn("seen_text", before["edges"][0])
        self.assertIn("seen_text", before["note_links"][0])
        export_workspace(self.store, self.folder)
        dest = self.root / "restored.db"
        import_workspace(dest, self.folder)
        self.assertEqual(Store(dest).snapshot(), before)

    def test_guarded_export_scope_and_last_review_cleared(self):
        self.store.create_graph("Other", "other")
        before = self.root / "before"
        export_workspace(self.store, before, graph_id="other")
        self.assert_format(2, before)
        mirror = self.store.attach_mirror(MirrorManager(self.store, self.folder))
        mirror.start()
        self.review(self.edge, "rejected")
        self.assert_format(3)
        self.assertEqual(schema(self.store), 4)
        other = self.root / "other"
        export_workspace(self.store, other, graph_id="other")
        self.assertEqual(tree(other), tree(before))

        # A v2 publisher with an already-open store must check the disk manifest
        # even during an explicit export or a forced sync.
        cached = tree(self.folder)
        writer = Store(self.root / "old.db")
        publisher = MirrorManager(writer, self.folder)
        with patch("moldloft.markdown_io.FORMAT_VERSION", 2):
            with self.assertRaisesRegex(DomainError, "Unsupported workspace format 3"):
                export_workspace(writer, self.folder)
            self.assertEqual(publisher.sync(force=True)["state"], "error")
            self.assertEqual(tree(self.folder), cached)
        self.review(self.edge, None)
        self.assertEqual(mirror.status()["state"], "synced")
        self.assert_format(2)
        self.assertEqual(schema(self.store), 4)
        self.assertEqual(yaml.safe_load((self.files / "edges.yaml").read_bytes()), [[1, 2]])
        with patch("moldloft.markdown_io.FORMAT_VERSION", 2):
            import_workspace(writer.db_path, self.folder)
            self.assertEqual(publisher.sync()["state"], "synced")
        self.assertEqual(schema(writer), 3)
        self.assertEqual(writer.snapshot(), self.store.snapshot())

    def test_review_needs_version_three_even_when_manifest_is_relabelled(self):
        self.review(self.supports[0], "accepted")
        export_workspace(self.store, self.folder)
        self.assert_format(3)
        self.manifest.write_bytes(self.manifest.read_bytes().replace(b"version: 3", b"version: 2"))
        with self.assertRaises(DomainError):
            import_workspace(self.root / "invalid.db", self.folder)

    def test_failed_replace_rolls_back_schema_upgrade(self):
        self.review(self.edge, "accepted")
        self.store.create_graph("Other", "other")
        export_workspace(self.store, self.folder)
        # Duplicate names violate SQLite uniqueness only after preparing the import.
        data = yaml.safe_load(self.manifest.read_bytes())
        data["graphs"][1]["name"] = data["graphs"][0]["name"]
        self.manifest.write_text(yaml.safe_dump(data), encoding="utf-8")
        original = Store(self.root / "original.db")
        original.create_graph("Keep", "keep")
        with self.assertRaisesRegex(DomainError, "UNIQUE"):
            import_workspace(original.db_path, self.folder, replace=True)
        self.assertEqual(schema(original), 3)
        self.assertEqual(original.get_graph("keep")["name"], "Keep")

    def test_invalid_review_or_manifest_cannot_replace_workspace(self):
        self.review(self.edge, "rejected")
        self.review(self.supports[0], "accepted")
        export_workspace(self.store, self.folder)
        target = Store(self.root / "target.db")
        before = target.snapshot()
        edge = self.files / "edges.yaml"
        note = self.files / "notes/n-result.md"
        for path, old, replacement in (
            (self.manifest, b"min_writer_version: 3", b"min_writer_version: 2"),
            (self.manifest, b"min_writer_version: 3", b""),
            (self.manifest, b"format_version: 3", b"format_version: 2"),
            (edge, b"source_version: 2", b"source_version: 3"),
            (edge, b"target_version: 2", b"target_version: true"),
            (edge, b"state: rejected", b"stale: false"),
            (edge, b"state: rejected", b"state: approved"),
            (note, b"target_version: 1", b"target_version: 2"),
            (note, b"state: accepted", b"state: accepted\n    stale: false"),
            (note, b"reviewed_at: ", b"reviewed_at: invalid #"),
        ):
            with self.subTest(path=path, replacement=replacement):
                original = path.read_bytes()
                self.assertIn(old, original)
                path.write_bytes(original.replace(old, replacement))
                try:
                    with self.assertRaises(DomainError):
                        import_workspace(target.db_path, self.folder, replace=True)
                    self.assertEqual(target.snapshot(), before)
                    self.assertEqual(schema(target), 3)
                finally:
                    path.write_bytes(original)
