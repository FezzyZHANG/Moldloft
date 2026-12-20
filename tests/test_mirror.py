import asyncio
from contextlib import redirect_stderr, redirect_stdout
import io
import json
import os
from pathlib import Path
import time
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
import yaml

from moldloft.__main__ import main
from moldloft.app import _events, create_app
from moldloft.config import resolve_mirror_path
from moldloft.markdown_io import MirrorDivergenceError, export_workspace, read_archive_revisions
from moldloft.mirror import MirrorManager
from tests import StoreCase


def wait_for(predicate, timeout=3.0, step=0.02):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(step)
    return predicate()


class MirrorTests(StoreCase):
    def setUp(self):
        super().setUp()
        env = patch.dict(
            os.environ,
            {k: v for k, v in os.environ.items() if not k.startswith("MOLDLOFT_")},
            clear=True,
        )
        env.start()
        self.addCleanup(env.stop)

    def test_resolve_mirror_path_is_explicit(self):
        self.assertIsNone(resolve_mirror_path())
        self.assertIsNone(resolve_mirror_path("   "))
        target = self.root / "mirror"
        self.assertEqual(resolve_mirror_path(str(target)), target.resolve())
        with patch.dict(os.environ, {"MOLDLOFT_MIRROR": str(target)}):
            self.assertEqual(resolve_mirror_path(), target.resolve())

    def test_old_writers_refuse_the_manifest_before_pruning_files(self):
        self.note("n-result", kind="claim", state="supported")
        folder = self.root / "shared"
        export_workspace(self.store, folder)
        path = folder / "manifest.yaml"
        manifest = yaml.safe_load(path.read_bytes())
        self.assertEqual(manifest["min_writer_version"], 2)
        # v1 _keys rejects extra fields even on equal revision or a forced sync.
        self.assertTrue(manifest.keys() - {"format_version", "graphs", "sequences"})
        doc = folder / "graphs/default/notes/n-result.md"
        manifest.pop("min_writer_version")
        path.write_bytes(yaml.safe_dump(manifest).encode())
        doc.write_bytes(b"independent copy")
        self.assertEqual(MirrorManager(self.store, folder).start()["state"], "synced")
        self.assertEqual(doc.read_bytes(), b"independent copy")
        self.assertEqual(yaml.safe_load(path.read_bytes())["min_writer_version"], 2)
        manifest["min_writer_version"] = 3
        path.write_bytes(yaml.safe_dump(manifest).encode())
        self.assertEqual(MirrorManager(self.store, folder).sync(force=True)["state"], "error")
        self.assertEqual(doc.read_bytes(), b"independent copy")

    def test_startup_rejects_invalid_revision_maps_without_republishing(self):
        folder = self.root / "archive"
        export_workspace(self.store, folder)
        path = folder / "manifest.yaml"
        data = yaml.safe_load(path.read_bytes())
        graph, = data["graphs"]
        for graphs in ([dict(graph, id=[])], [graph, graph], [dict(graph, revision=False)],
                       [dict(graph, revision="0")], [dict(graph, revision=-1)]):
            with self.subTest(graphs=graphs):
                raw = yaml.safe_dump(dict(data, graphs=graphs)).encode()
                path.write_bytes(raw)
                self.assertEqual(MirrorManager(self.store, folder).start()["state"], "error")
                self.assertEqual(path.read_bytes(), raw)

    def test_manifest_stays_readable_until_publication_and_failure_rolls_back_documents(self):
        folder = self.root / "shared"
        ticket = self.ticket("Before")
        export_workspace(self.store, folder)
        self.store.patch_ticket(ticket, {"title": "After"}, version=1)
        manifest = folder / "manifest.yaml"
        doc = folder / f"graphs/default/tickets/{ticket:04d}.md"
        previous = (manifest.read_bytes(), doc.read_bytes())
        replace = Path.replace

        def interrupt(path, dest):
            self.assertNotEqual(path, manifest)
            self.assertEqual(read_archive_revisions(folder), {"default": 1})
            if dest == manifest:
                self.assertIn(b"After", doc.read_bytes())
                raise OSError("Publication interrupted")
            return replace(path, dest)

        with patch.object(Path, "replace", interrupt), self.assertRaisesRegex(OSError, "interrupted"):
            export_workspace(self.store, folder)
        self.assertEqual((manifest.read_bytes(), doc.read_bytes()), previous)
        export_workspace(self.store, folder)
        self.assertEqual(read_archive_revisions(folder), {"default": 2})

    def test_incremental_publish_skips_unchanged_files(self):
        first = self.ticket("Stable ticket")
        second = self.ticket("Changing ticket")
        mirror_dir = self.root / "archive"
        export_workspace(self.store, mirror_dir)

        stable_file = mirror_dir / "graphs" / "default" / "tickets" / f"{first:04d}.md"
        changing_file = mirror_dir / "graphs" / "default" / "tickets" / f"{second:04d}.md"
        old_mtime = stable_file.stat().st_mtime_ns - 5_000_000_000
        os.utime(stable_file, ns=(old_mtime, old_mtime))

        self.store.patch_ticket(second, {"title": "Updated ticket"}, version=1)
        export_workspace(self.store, mirror_dir)

        self.assertEqual(stable_file.stat().st_mtime_ns, old_mtime)
        self.assertIn("Updated ticket", changing_file.read_text(encoding="utf-8"))

        self.store.mutate([dict(op="ticket_delete", ticket_id=second)])
        export_workspace(self.store, mirror_dir)
        self.assertFalse(changing_file.exists())
        self.assertEqual(stable_file.stat().st_mtime_ns, old_mtime)

    def test_divergence_guard_blocks_clobber_and_allows_force(self):
        self.ticket("Initial")
        mirror_dir = self.root / "archive"
        mirror = self.store.attach_mirror(MirrorManager(self.store, mirror_dir, mode="sync"))
        self.assertEqual(mirror.start()["state"], "synced")
        self.assertEqual(read_archive_revisions(mirror_dir), {"default": 1})

        # Simulate external git pull advancing archive manifest ahead of live SQLite
        manifest_path = mirror_dir / "manifest.yaml"
        manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
        manifest["graphs"][0]["revision"] = 99
        manifest_path.write_text(yaml.safe_dump(manifest, sort_keys=False), encoding="utf-8")

        with self.assertRaises(MirrorDivergenceError):
            export_workspace(self.store, mirror_dir, check_divergence=True)

        # Committing to SQLite still succeeds, but mirror refuses to overwrite archive
        err = io.StringIO()
        with redirect_stderr(err):
            self.ticket("Local edit while diverged")
        self.assertEqual(mirror.status()["state"], "diverged")
        self.assertIn("DIVERGED", err.getvalue())
        self.assertEqual(read_archive_revisions(mirror_dir), {"default": 99})

        # Explicit force sync overrides divergence cleanly
        forced = mirror.sync(force=True)
        self.assertEqual(forced["state"], "synced")
        self.assertEqual(read_archive_revisions(mirror_dir), {"default": 2})

    def test_external_branch_change_detected_after_initial_sync(self):
        self.ticket("One")
        self.ticket("Two")
        mirror_dir = self.root / "archive"
        mirror = self.store.attach_mirror(MirrorManager(self.store, mirror_dir, mode="sync"))
        self.assertEqual(mirror.start()["state"], "synced")
        self.assertEqual(read_archive_revisions(mirror_dir), {"default": 2})

        # Simulate switching to another branch with an older revision (1 != last synced 2)
        manifest_path = mirror_dir / "manifest.yaml"
        manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
        manifest["graphs"][0]["revision"] = 1
        manifest_path.write_text(yaml.safe_dump(manifest, sort_keys=False), encoding="utf-8")

        st = mirror.sync(force=False)
        self.assertEqual(st["state"], "diverged")
        self.assertEqual(read_archive_revisions(mirror_dir), {"default": 1})

    def test_workbench_follows_cli_publications_even_without_an_intervening_read(self):
        folder = self.root / "shared"
        args = ["--db", str(self.store.db_path), "--mirror", str(folder)]
        app = create_app(self.store.db_path, repos={}, mirror_dir=folder)
        with TestClient(app, base_url="http://localhost:8787") as client, redirect_stdout(io.StringIO()):
            self.assertEqual(main([*args, "new", "First CLI ticket"]), 0)
            self.assertEqual(client.get("/api/mirror").json()["revisions"], {"default": 1})
            self.assertEqual(main([*args, "new", "Second CLI ticket"]), 0)
            event = app.state.store.event_state("default")
            self.assertEqual(event["mirror"]["revisions"], {"default": 2})
            self.assertEqual(main([*args, "done", "1"]), 0)
            # No SSE poll or status request before the next workbench write.
            result = client.post("/api/graphs/default/tickets", json={"fields": {"title": "Workbench"}})
            self.assertEqual(result.status_code, 200)
        self.assertEqual(read_archive_revisions(folder), {"default": 4})
        self.assertIn("status: done", (folder / "graphs/default/tickets/0001.md").read_text(encoding="utf-8"))
        self.assertIn("Workbench", (folder / "graphs/default/tickets/0003.md").read_text(encoding="utf-8"))

    def test_external_archive_with_matching_revision_but_different_content_is_not_a_peer(self):
        folder = self.root / "shared"
        mirror = self.store.attach_mirror(MirrorManager(self.store, folder))
        mirror.start()
        with redirect_stdout(io.StringIO()):
            self.assertEqual(main(["--db", str(self.store.db_path), "--mirror", str(folder), "new", "CLI"]), 0)
        path = folder / "graphs/default/tickets/0001.md"
        path.write_bytes(b"Independent archive")
        self.assertEqual(mirror.status()["state"], "diverged")
        self.assertEqual(mirror.sync()["state"], "diverged")
        with redirect_stderr(io.StringIO()):
            self.ticket("Workbench")
        self.assertEqual(mirror.status()["state"], "diverged")
        self.assertEqual(path.read_bytes(), b"Independent archive")
        self.assertEqual(read_archive_revisions(folder), {"default": 1})

    def test_workbench_catching_up_to_a_different_branch_does_not_replace_it(self):
        folder = self.root / "shared"
        mirror = self.store.attach_mirror(MirrorManager(self.store, folder))
        mirror.start()
        with redirect_stdout(io.StringIO()):
            self.assertEqual(main(["--db", str(self.root / "other.db"), "--mirror", str(folder),
                                   "new", "Other branch"]), 0)
        with redirect_stderr(io.StringIO()):
            self.ticket("My branch")
        self.assertEqual(mirror.status()["state"], "diverged")
        doc = folder / "graphs/default/tickets/0001.md"
        self.assertIn("Other branch", doc.read_text(encoding="utf-8"))
        self.assertEqual(mirror.sync(force=True)["state"], "synced")
        self.assertIn("My branch", doc.read_text(encoding="utf-8"))

    def test_cli_mirror_write_through_without_manual_export(self):
        self.checkout()
        db_path = self.root / "cli.db"
        mirror_dir = self.root / "cli-archive"
        base = ["--db", str(db_path), "--repo", f"fixture={self.repo}", "--mirror", str(mirror_dir)]

        def run_cli(*args):
            out = io.StringIO()
            with redirect_stdout(out):
                code = main([*base, *args])
            self.assertEqual(code, 0)
            return json.loads(out.getvalue())

        created = run_cli("new", "Auto-mirrored ticket", "--group", "Core")
        tid = created["created"]["new:ticket"]
        self.assertEqual(read_archive_revisions(mirror_dir), {"default": 1})
        self.assertTrue((mirror_dir / "graphs" / "default" / "tickets" / f"{tid:04d}.md").is_file())

        run_cli("anchor", "add", f"#{tid}", "--repo", "fixture", "--path", self.file.name, "--lines", "1-2")
        self.assertEqual(read_archive_revisions(mirror_dir), {"default": 2})
        anchors = yaml.safe_load((mirror_dir / "graphs" / "default" / "anchors.yaml").read_text(encoding="utf-8"))
        self.assertEqual(len(anchors), 1)

        run_cli("done", str(tid))
        self.assertEqual(read_archive_revisions(mirror_dir), {"default": 3})
        ticket_md = (mirror_dir / "graphs" / "default" / "tickets" / f"{tid:04d}.md").read_text(encoding="utf-8")
        self.assertIn("status: done", ticket_md)

    def test_serve_async_mirror_api_and_sse(self):
        mirror_dir = self.root / "serve-archive"
        app = create_app(self.store.db_path, repos={}, mirror_dir=mirror_dir, mirror_debounce_s=0.05)
        with TestClient(app, base_url="http://localhost:8787") as client:
            snap = client.get("/api/graphs/default").json()
            self.assertTrue(snap["mirror"]["enabled"])
            self.assertEqual(snap["mirror"]["state"], "synced")

            res = client.post("/api/graphs/default/tickets", json={"fields": {"title": "From workbench"}})
            self.assertEqual(res.status_code, 200)
            self.assertTrue(wait_for(lambda: read_archive_revisions(mirror_dir) == {"default": 1}))
            self.assertTrue(wait_for(lambda: client.get("/api/mirror").json()["state"] == "synced"))

            # Verify SSE includes mirror state and updates when mirror transitions to diverged
            store = app.state.store
            request = AsyncMock()
            request.is_disconnected.return_value = False

            async def check_sse():
                events = _events(store, "default", request)
                first_raw = await asyncio.wait_for(anext(events), 2)
                first_data = json.loads(first_raw.split("data: ", 1)[1])
                self.assertEqual(first_data["mirror"]["state"], "synced")

                manifest_path = mirror_dir / "manifest.yaml"
                manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
                manifest["graphs"][0]["revision"] = 42
                manifest_path.write_text(yaml.safe_dump(manifest, sort_keys=False), encoding="utf-8")

                store.mirror.sync(force=False)
                second_raw = await asyncio.wait_for(anext(events), 2)
                second_data = json.loads(second_raw.split("data: ", 1)[1])
                self.assertEqual(second_data["mirror"]["state"], "diverged")

                request.is_disconnected.return_value = True
                with self.assertRaises(StopAsyncIteration):
                    await anext(events)

            asyncio.run(check_sse())

            # Force recovery via POST /api/mirror/sync
            recovered = client.post("/api/mirror/sync", json={"force": True})
            self.assertEqual(recovered.status_code, 200)
            self.assertEqual(recovered.json()["state"], "synced")
            self.assertEqual(read_archive_revisions(mirror_dir), {"default": 1})
