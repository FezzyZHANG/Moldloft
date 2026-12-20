"""Black-box tests for workspace graph commands and atomic CLI batches."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, closing, redirect_stderr, redirect_stdout
from io import BytesIO, StringIO, TextIOWrapper
import json
import os
from pathlib import Path
import re
from threading import Barrier
from unittest.mock import patch

from fastapi.testclient import TestClient
import yaml

from moldloft.__main__ import main
from moldloft.app import create_app
from moldloft.db import connect, utc_now
from moldloft.errors import DomainError
from moldloft.markdown_io import export_workspace, import_workspace, read_archive_revisions
from moldloft.store import Store
from tests import StoreCase

OPS = [
    {"op": "ticket_create", "temp_id": "new:collect", "fields": {"title": "采集基线"}},
    {"op": "ticket_create", "temp_id": "new:compare", "fields": {"title": "比较基线"}},
    {"op": "edge_add", "blocker_id": "new:collect", "blocked_id": "new:compare"},
]
RECEIPT_KEYS = {"proposal_id", "request_id", "graph_id", "base_revision", "revision", "created",
                "versions", "anchors_created", "replayed", "mirror"}


def original(receipt):
    """The durable part of a receipt, which a replay must reproduce exactly."""
    return {k: v for k, v in receipt.items() if k not in ("replayed", "mirror")}


class CliCase(StoreCase):
    def setUp(self):
        super().setUp()
        env = {k: v for k, v in os.environ.items() if not k.startswith("MOLDLOFT_")}
        env["MOLDLOFT_DB"] = str(self.store.db_path)
        for isolation in (patch.dict(os.environ, env, clear=True), patch("tempfile.tempdir", str(self.root))):
            isolation.start()
            self.addCleanup(isolation.stop)

    def invoke(self, *args, code=0, raw=False, stdin=None):
        """Exit 1 returns stderr; 0 and 3 return stdout (the receipt survives a mirror failure)."""
        stdout, stderr = StringIO(), StringIO()
        with ExitStack() as stack:
            stack.enter_context(redirect_stdout(stdout))
            stack.enter_context(redirect_stderr(stderr))
            if stdin is not None:
                stream = TextIOWrapper(BytesIO(stdin.encode("utf-8")), encoding="utf-8")
                stack.enter_context(patch("sys.stdin", stream))
            result = main([str(a) for a in args])
        self.assertEqual(result, code, stderr.getvalue())
        if code == 1:
            return stderr.getvalue()
        return stdout.getvalue() if raw else json.loads(stdout.getvalue())

    def usage_error(self, *args):
        with redirect_stdout(StringIO()), redirect_stderr(StringIO()), self.assertRaises(SystemExit) as caught:
            main([str(a) for a in args])
        self.assertEqual(caught.exception.code, 2)

    def rejected(self, *args):
        """Either a usage error or exit 1 is acceptable; success is not."""
        with redirect_stdout(StringIO()), redirect_stderr(StringIO()):
            try:
                code = main([str(a) for a in args])
            except SystemExit as exc:
                code = exc.code
        self.assertIn(code, (1, 2))

    def write(self, content, name="batch.json"):
        path = self.root / name
        text = content if isinstance(content, str) else json.dumps(content, ensure_ascii=False)
        path.write_bytes(text.encode("utf-8"))
        return path

    def apply(self, batch, revision, key, *options, summary="Collect and compare", graph=None, code=0):
        source = batch if isinstance(batch, Path) else self.write(batch)
        prefix = ("--graph", graph) if graph is not None else ()
        return self.invoke(*prefix, "apply", source, "--revision", revision, "--request-id", key,
                           "--summary", summary, "--json", *options, code=code)

    def proposal_rows(self, db=None):
        with closing(connect(Path(db or self.store.db_path))) as conn:
            return [dict(r) for r in conn.execute("SELECT id, graph_id, source, status, request_id FROM proposals")]


class GraphCommandTests(CliCase):
    def test_graph_ls_reports_workspace_summaries_ordered_by_name(self):
        self.ticket("Home ticket")
        self.note("n-home")
        self.store.create_graph("Beta", "aa")
        self.store.create_graph("Alpha", "zz")
        self.store.submit_proposal([dict(op="ticket_create", temp_id="new:p", fields=dict(title="Queued"))],
                                   base_revision=0, summary="S", rationale="R", graph_id="zz")
        rows = self.invoke("graph", "ls", "--json")
        self.assertEqual([r["id"] for r in rows], ["zz", "aa", "default"])
        self.assertEqual(rows, self.store.graph_summaries())
        self.assertEqual(rows[0], dict(id="zz", name="Alpha", revision=0, ticket_count=0, note_count=0,
                                       pending_proposals=1))
        self.assertEqual((rows[2]["ticket_count"], rows[2]["note_count"], rows[2]["revision"]), (1, 1, 2))
        lines = [line.split("\t") for line in self.invoke("graph", "ls", raw=True).splitlines()]
        for row in rows:
            self.assertTrue(any(row["id"] in cells and row["name"] in cells for cells in lines), lines)

    def test_ls_still_lists_tickets_of_the_selected_graph(self):
        self.ticket("Home ticket")
        self.store.create_graph("Other", "other")
        self.invoke("--graph", "other", "new", "Away ticket")
        self.assertEqual([r["title"] for r in self.invoke("ls", "--json")], ["Home ticket"])
        self.assertEqual([r["title"] for r in self.invoke("--graph", "other", "ls", "--json")], ["Away ticket"])
        self.assertIn("Home ticket", self.invoke("ls", raw=True))

    def test_graph_new_with_explicit_and_generated_ids(self):
        explicit = self.invoke("graph", "new", "Study A", "--id", "qwen4.5-35b", "--json")
        self.assertEqual((explicit["id"], explicit["name"], explicit["revision"]), ("qwen4.5-35b", "Study A", 0))
        self.assertEqual(explicit, self.store.get_graph("qwen4.5-35b"))
        self.assertTrue(explicit["created_at"] and explicit["updated_at"])
        generated = self.invoke("graph", "new", "自动编号", "--json")
        self.assertRegex(generated["id"], r"\A[0-9a-f]{32}\Z")
        self.assertEqual(generated, self.store.get_graph(generated["id"]))
        self.assertEqual(self.store.snapshot(generated["id"])["tickets"], [])
        listed = {r["id"]: r["name"] for r in self.invoke("graph", "ls", "--json")}
        self.assertEqual(listed, {"default": "Default", "qwen4.5-35b": "Study A", generated["id"]: "自动编号"})

    def test_graph_new_rejects_duplicate_ids_and_names_without_touching_existing(self):
        self.store.create_graph("Second", "other")
        self.store.mutate([dict(op="ticket_create", temp_id="new:t", fields=dict(title="Kept"))], graph_id="other")
        before = self.store.get_graph("other")
        err = self.invoke("graph", "new", "Brand new", "--id", "other", "--json", code=1)
        self.assertTrue(re.search(r"(?i)\bID\b", err) or "other" in err, err)
        self.assertRegex(err, r"(?i)exist|already")
        for name in ("Second", "sEConD"):
            with self.subTest(name=name):
                err = self.invoke("graph", "new", name, "--id", "fresh", "--json", code=1)
                self.assertTrue(re.search(r"(?i)\bname\b", err) or name in err, err)
                self.assertRegex(err, r"(?i)exist|already")
                self.invoke("graph", "new", name, "--json", code=1)
        # A retry without --id is safe: the second attempt conflicts on the name.
        self.invoke("graph", "new", "Auto", "--json")
        self.invoke("graph", "new", "auto", "--json", code=1)
        self.assertEqual(self.store.get_graph("other"), before)
        self.assertEqual([t["title"] for t in self.store.snapshot("other")["tickets"]], ["Kept"])
        self.assertEqual(sorted(g["name"] for g in self.store.list_graphs()), ["Auto", "Default", "Second"])

    def test_graph_ids_are_validated_on_creation_only(self):
        for bad in ("a/b", "has space", "-lead", ".lead", "_lead", "x" * 65, "中文", "a:b", "a\nb"):
            with self.subTest(bad=bad):
                self.invoke("graph", "new", "Invalid", f"--id={bad}", "--json", code=1)
                with self.assertRaises(DomainError):
                    self.store.create_graph("Invalid", bad)
        self.assertEqual([g["id"] for g in self.store.list_graphs()], ["default"])
        for index, good in enumerate(("qwen4.5-35b", "Other", "g2", "a", "x" * 64, "A_b-c.d")):
            with self.subTest(good=good):
                self.assertEqual(self.invoke("graph", "new", f"Valid {index}", "--id", good, "--json")["id"], good)
        # Graphs that predate validation stay addressable.
        with closing(connect(self.store.db_path)) as conn:
            now = utc_now()
            conn.execute("INSERT INTO graphs VALUES ('legacy id', 'Legacy', 0, ?, ?)", (now, now))
            conn.commit()
        self.assertIn("legacy id", [r["id"] for r in self.invoke("graph", "ls", "--json")])
        self.invoke("--graph", "legacy id", "new", "Still works")
        self.assertEqual(self.store.revision("legacy id"), 1)

    def test_graph_commands_reject_the_global_graph_option(self):
        self.assertEqual([r["id"] for r in self.invoke("graph", "ls", "--json")], ["default"])
        for args in (("--graph", "default", "graph", "ls"), ("--graph", "x", "graph", "ls", "--json"),
                     ("graph", "ls", "--graph", "default"), ("--graph", "default", "graph", "new", "Mixed"),
                     ("graph", "new", "Mixed", "--id", "mixed", "--graph", "x", "--json")):
            with self.subTest(args=args):
                self.usage_error(*args)
        self.assertEqual([g["id"] for g in self.store.list_graphs()], ["default"])

    def test_graph_new_updates_a_configured_mirror(self):
        mirror = self.root / "archive"
        self.invoke("--mirror", mirror, "graph", "new", "Mirrored", "--id", "mirrored", "--json")
        self.assertEqual(read_archive_revisions(mirror), {"default": 0, "mirrored": 0})
        self.assertTrue((mirror / "graphs" / "mirrored").is_dir())
        with patch.dict(os.environ, {"MOLDLOFT_MIRROR": str(mirror)}):
            self.invoke("graph", "new", "From env", "--id", "env-graph", "--json")
        self.assertEqual(read_archive_revisions(mirror), {"default": 0, "mirrored": 0, "env-graph": 0})


class ApplyCommandTests(CliCase):
    def test_batch_creates_tickets_and_dependency_with_a_cli_record(self):
        self.store.create_graph("Study A", "study-a")
        receipt = self.apply(OPS, 0, "batch-8d794bd3", graph="study-a", summary="创建采集和比较任务")
        self.assertLessEqual(RECEIPT_KEYS, receipt.keys())
        self.assertEqual((receipt["graph_id"], receipt["request_id"], receipt["base_revision"], receipt["revision"]),
                         ("study-a", "batch-8d794bd3", 0, 1))
        self.assertIs(receipt["replayed"], False)
        self.assertEqual((receipt["mirror"]["enabled"], receipt["mirror"]["state"]), (False, "disabled"))
        collect, compare = receipt["created"]["new:collect"], receipt["created"]["new:compare"]
        self.assertTrue(type(collect) is int and type(compare) is int)
        graph = self.store.snapshot("study-a")
        self.assertEqual({t["id"]: t["title"] for t in graph["tickets"]}, {collect: "采集基线", compare: "比较基线"})
        self.assertEqual(graph["edges"], [dict(blocker_id=collect, blocked_id=compare)])
        self.assertEqual([t["id"] for t in self.invoke("--graph", "study-a", "ready", "--json")], [collect])
        self.assertEqual(self.store.revision(), 0)
        record = self.store.get_proposal(receipt["proposal_id"])
        self.assertEqual((record["status"], record["source"], record["rationale"], record["request_id"]),
                         ("applied", "cli", "", "batch-8d794bd3"))
        self.assertEqual((record["graph_id"], record["base_revision"], record["summary"]), ("study-a", 0, "创建采集和比较任务"))
        self.assertEqual(record["operations"], OPS)
        self.assertTrue(record["decided_at"])
        self.assertEqual(record["result"]["created"], receipt["created"])
        self.assertEqual([p["id"] for p in self.store.list_proposals("study-a", "applied")], [receipt["proposal_id"]])
        self.assertEqual(self.store.list_proposals("study-a"), [])
        summary, = (g for g in self.store.graph_summaries() if g["id"] == "study-a")
        self.assertEqual((summary["ticket_count"], summary["pending_proposals"]), (2, 0))

    def test_batch_can_be_read_from_stdin(self):
        receipt = self.invoke("apply", "-", "--revision", 0, "--request-id", "from-stdin", "--summary", "Piped",
                              "--json", stdin=json.dumps(OPS, ensure_ascii=False))
        self.assertEqual(receipt["graph_id"], "default")
        self.assertEqual(sorted(t["title"] for t in self.store.snapshot()["tickets"]), ["比较基线", "采集基线"])
        self.assertEqual(self.store.get_proposal(receipt["proposal_id"])["operations"], OPS)

    def test_batch_options_are_required(self):
        path = self.write(OPS)
        required = dict(revision=("--revision", 0), key=("--request-id", "k"), summary=("--summary", "S"))
        for missing in required:
            with self.subTest(missing=missing):
                self.usage_error("apply", path, *(v for k, pair in required.items() if k != missing for v in pair))
        self.rejected("apply", path, "--revision", 0, "--request-id", "k", "--summary", " ")
        self.rejected("apply", path, "--revision", 0, "--request-id", " ", "--summary", "S")
        self.assertEqual(self.store.revision(), 0)
        self.assertEqual(self.proposal_rows(), [])

    def test_operations_cover_notes_anchors_updates_and_receipt_versions(self):
        self.checkout()
        existing = self.ticket("Existing")
        ops = [
            dict(op="ticket_create", temp_id="new:run", fields=dict(title="Run the benchmark")),
            dict(op="note_create", id="n-premise", fields=dict(title="Inputs are stable", kind="assumption",
                 links=[dict(relation="assumes", target_type="ticket", target_id="new:run")])),
            dict(op="anchor_add", target_type="ticket", target_id="new:run",
                 anchor=dict(repo="fixture", kind="file", path=self.file.name, start_line=2, end_line=3)),
            dict(op="ticket_update", ticket_id=existing, fields=dict(description="Updated by the batch")),
        ]
        receipt = self.apply(ops, 1, "with-anchor", "--repo", f"fixture={self.repo}")
        run = receipt["created"]["new:run"]
        self.assertEqual(receipt["revision"], 2)
        self.assertEqual(receipt["versions"][f"ticket:{run}"], 1)
        self.assertEqual(receipt["versions"][f"ticket:{existing}"], 2)
        anchor, = self.store.snapshot()["anchors"]
        self.assertEqual(receipt["anchors_created"], [anchor["id"]])
        self.assertEqual((anchor["target_id"], anchor["excerpt"]), (run, "bravo\ncharlie\n"))
        self.assertEqual(self.store.get_item(run)["item"]["assumptions"], ["n-premise"])
        self.assertEqual(self.store.get_item(existing)["item"]["description"], "Updated by the batch")

    def test_failed_batches_change_nothing_and_leave_the_request_id_free(self):
        a = self.ticket("Existing")
        self.store.create_graph("Other", "other")
        b = self.store.mutate([dict(op="ticket_create", temp_id="new:b", fields=dict(title="Away"))],
                              graph_id="other")["created"]["new:b"]
        create = dict(op="ticket_create", temp_id="new:x", fields=dict(title="New"))
        cases = {
            "stale revision": ([create], 0),
            "dependency cycle": ([create, dict(op="edge_add", blocker_id=a, blocked_id="new:x"),
                                  dict(op="edge_add", blocker_id="new:x", blocked_id=a)], 1),
            "invalid last operation": ([create, dict(op="edge_add", blocker_id=a, blocked_id="new:x"),
                                        dict(op="ticket_update", ticket_id=a, fields=dict(title=""))], 1),
            "unknown field": ([dict(create, fields=dict(title="New", owner="me"))], 1),
            "unknown operation key": ([dict(create, extra=True)], 1),
            "cross-graph reference": ([create, dict(op="edge_add", blocker_id="new:x", blocked_id=b)], 1),
            "empty batch": ([], 1),
            "over 100 operations": ([dict(op="ticket_create", temp_id=f"new:t{i}", fields=dict(title=f"T{i}"))
                                     for i in range(101)], 1),
            "non-array JSON": ('{"op": "ticket_create", "temp_id": "new:x", "fields": {"title": "New"}}', 1),
            "invalid JSON": ('[{"op": "ticket_create",', 1),
            "missing file": (self.root / "absent.json", 1),
        }
        before, away = self.store.snapshot(), self.store.snapshot("other")
        for label, (batch, revision) in cases.items():
            with self.subTest(label):
                self.apply(batch, revision, "retry-key", code=1)
                self.assertEqual(self.store.snapshot(), before)
                self.assertEqual(self.store.snapshot("other"), away)
                self.assertEqual(self.proposal_rows(), [])
        self.apply([create], 0, "retry-key", graph="missing-graph", code=1)
        self.assertEqual(self.proposal_rows(), [])
        receipt = self.apply([create, dict(op="edge_add", blocker_id=a, blocked_id="new:x")], 1, "retry-key")
        self.assertEqual(self.store.get_item(receipt["created"]["new:x"])["item"]["blockers"], [a])
        self.assertEqual(self.store.revision(), 2)

    def test_replay_returns_the_original_receipt_even_after_the_graph_advances(self):
        first = self.apply(OPS, 0, "lost-response")
        record = self.store.get_proposal(first["proposal_id"])
        again = self.apply(OPS, 0, "lost-response")
        self.assertIs(again["replayed"], True)
        self.assertEqual(original(again), original(first))
        self.invoke("new", "Unrelated later work")
        self.assertEqual(self.store.revision(), 2)
        # Same operations, differently formatted, still count as the same input.
        reformatted = json.dumps([dict(reversed(list(op.items()))) for op in OPS], ensure_ascii=False, indent=2)
        later = self.apply(self.write(reformatted, "reformatted.json"), 0, "lost-response")
        self.assertIs(later["replayed"], True)
        self.assertEqual(original(later), original(first))
        self.assertEqual(self.store.revision(), 2)
        self.assertEqual(len(self.store.snapshot()["tickets"]), 3)
        self.assertEqual(len(self.proposal_rows()), 1)
        self.assertEqual(self.store.get_proposal(first["proposal_id"]), record)

    def test_request_id_reuse_with_different_input_conflicts(self):
        self.apply(OPS, 0, "once")
        self.store.create_graph("Other", "other")
        before, away = self.store.snapshot(), self.store.snapshot("other")
        renamed = [dict(OPS[0], fields={"title": "采集新基线"}), *OPS[1:]]
        for label, batch, revision, summary, graph in (
            ("operations", renamed, 0, "Collect and compare", None),
            ("operation order", [OPS[1], OPS[0], OPS[2]], 0, "Collect and compare", None),
            ("summary", OPS, 0, "Another summary", None),
            ("revision", OPS, 1, "Collect and compare", None),
            ("graph", OPS, 0, "Collect and compare", "other"),
        ):
            with self.subTest(label):
                err = self.apply(batch, revision, "once", summary=summary, graph=graph, code=1)
                self.assertIn("already used", err.lower())
                self.assertEqual(self.store.snapshot(), before)
                self.assertEqual(self.store.snapshot("other"), away)
                self.assertEqual(len(self.proposal_rows()), 1)

    def test_request_ids_share_one_namespace_with_proposals(self):
        queued = self.store.submit_proposal(OPS, base_revision=0, summary="Collect and compare", rationale="R",
                                            request_id="shared")
        self.apply(OPS, 0, "shared", code=1)
        self.assertEqual(self.store.revision(), 0)
        self.assertEqual(self.store.get_proposal(queued["id"])["status"], "pending")
        self.assertEqual(len(self.proposal_rows()), 1)
        self.apply(OPS, 0, "cli-first")
        with self.assertRaises(DomainError) as caught:
            self.store.submit_proposal(OPS, base_revision=0, summary="Collect and compare", rationale="R",
                                       request_id="cli-first")
        self.assertEqual(caught.exception.status, 409)
        self.assertEqual(len(self.proposal_rows()), 2)

    def test_working_mirror_is_synced_and_archives_the_cli_record(self):
        mirror = self.root / "archive"
        receipt = self.apply(OPS, 0, "mirrored", "--mirror", mirror)
        self.assertEqual((receipt["mirror"]["enabled"], receipt["mirror"]["state"]), (True, "synced"))
        self.assertEqual(read_archive_revisions(mirror), {"default": receipt["revision"]})
        row, = yaml.safe_load((mirror / "graphs" / "default" / "proposals.yaml").read_text(encoding="utf-8"))
        self.assertEqual((row["id"], row["source"], row["status"]), (receipt["proposal_id"], "cli", "applied"))

    def test_mirror_failure_exits_3_and_a_retry_syncs_without_duplicates(self):
        blocker = self.root / "blocker"
        blocker.write_text("a regular file where the mirror's parent directory should be\n", encoding="utf-8")
        mirror = blocker / "archive"
        with self.assertRaises(OSError):
            export_workspace(self.store, mirror)
        failed = self.apply(OPS, 0, "mirror-retry", "--mirror", mirror, code=3)
        self.assertIn(failed["mirror"]["state"], ("error", "diverged"))
        self.assertTrue(failed["mirror"]["error"])
        self.assertEqual(self.store.revision(), failed["revision"])
        self.assertEqual(sorted(t["id"] for t in self.store.snapshot()["tickets"]), sorted(failed["created"].values()))
        self.assertEqual(self.store.get_proposal(failed["proposal_id"])["status"], "applied")
        still = self.apply(OPS, 0, "mirror-retry", "--mirror", mirror, code=3)
        self.assertIs(still["replayed"], True)
        self.assertEqual(original(still), original(failed))
        self.assertTrue(still["mirror"]["error"])
        blocker.unlink()
        retried = self.apply(OPS, 0, "mirror-retry", "--mirror", mirror)
        self.assertIs(retried["replayed"], True)
        self.assertEqual(original(retried), original(failed))
        self.assertEqual(retried["mirror"]["state"], "synced")
        self.assertEqual(read_archive_revisions(mirror), {"default": failed["revision"]})
        self.assertEqual(len(self.store.snapshot()["tickets"]), 2)
        self.assertEqual(len(self.proposal_rows()), 1)

    def test_diverged_mirror_exits_3_after_commit(self):
        mirror = self.root / "archive"
        export_workspace(self.store, mirror)
        manifest = mirror / "manifest.yaml"
        data = yaml.safe_load(manifest.read_text(encoding="utf-8"))
        data["graphs"][0]["revision"] = 99
        manifest.write_text(yaml.safe_dump(data, sort_keys=False), encoding="utf-8")
        receipt = self.apply(OPS, 0, "diverged", "--mirror", mirror, code=3)
        self.assertEqual(receipt["mirror"]["state"], "diverged")
        self.assertTrue(receipt["mirror"]["error"])
        self.assertEqual(self.store.revision(), 1)
        self.assertEqual(read_archive_revisions(mirror), {"default": 99})

    def test_bad_manifest_keeps_the_receipt_and_allows_retry_after_repair(self):
        folder = self.root / "archive"
        path = folder / "manifest.yaml"
        export_workspace(self.store, folder)
        for key in ("revision", "encoding"):
            with self.subTest(key=key):
                before = path.read_bytes()
                data = yaml.safe_load(before)
                data["graphs"][0]["revision"] = None
                broken = yaml.safe_dump(data).encode() if key == "revision" else b"\xff"
                path.write_bytes(broken)
                revision = self.store.revision()
                failed = self.apply(OPS, revision, key, "--mirror", folder, code=3)
                self.assertEqual(failed["mirror"]["state"], "error")
                self.assertTrue(failed["mirror"]["error"])
                self.assertEqual(path.read_bytes(), broken)
                self.assertEqual(self.store.revision(), revision + 1)
                path.write_bytes(before)
                retry = self.apply(OPS, revision, key, "--mirror", folder)
                self.assertTrue(retry["replayed"])
                self.assertEqual(original(retry), original(failed))
                self.assertEqual(read_archive_revisions(folder), {"default": revision + 1})

    def test_first_cli_write_does_not_mask_an_archive_one_revision_ahead(self):
        folder = self.root / "archive"
        self.invoke("--db", self.root / "other.db", "--mirror", folder, "new", "Independent")
        before = {p: p.read_bytes() for p in folder.rglob("*") if p.is_file()}
        receipt = self.apply(OPS, 0, "caught-up", "--mirror", folder, code=3)
        self.assertEqual(receipt["mirror"]["state"], "diverged")
        self.assertEqual(receipt["revision"], 1)
        again = self.apply(OPS, 0, "caught-up", "--mirror", folder, code=3)
        self.assertTrue(again["replayed"])
        self.assertEqual(again["mirror"]["state"], "diverged")
        later = self.apply(OPS, 1, "new-request", "--mirror", folder, code=3)
        self.assertEqual(later["revision"], 2)
        delayed = self.apply(OPS, 0, "caught-up", "--mirror", folder, code=3)
        self.assertTrue(delayed["replayed"])
        self.assertEqual(delayed["mirror"]["state"], "diverged")
        self.assertEqual({p: p.read_bytes() for p in folder.rglob("*") if p.is_file()}, before)

    def test_retry_keeps_a_pending_proposal_at_the_same_revision(self):
        folder = self.root / "archive"
        self.apply(OPS, 0, "primary", "--mirror", folder)
        p = self.store.submit_proposal([dict(op="ticket_update", ticket_id=1, fields=dict(title="Later"))],
                                       base_revision=1, summary="Pending", rationale="Check")
        again = self.apply(OPS, 0, "primary", "--mirror", folder)
        self.assertTrue(again["replayed"])
        self.assertEqual(again["mirror"]["state"], "synced")
        self.assertEqual(self.store.revision(), 1)
        self.assertIn(p["id"], (folder / "graphs/default/proposals.yaml").read_text(encoding="utf-8"))

    def test_retry_repairs_directories_omitted_by_an_older_git_checkout(self):
        folder = self.root / "archive"
        self.apply(OPS, 0, "primary", "--mirror", folder)
        notes = folder / "graphs/default/notes"
        (notes / ".gitkeep").unlink()
        notes.rmdir()
        retried = self.apply(OPS, 0, "primary", "--mirror", folder)
        self.assertTrue(retried["replayed"])
        self.assertEqual(retried["mirror"]["state"], "synced")
        self.assertEqual((notes / ".gitkeep").read_bytes(), b"")
        restored = self.root / "restored.db"
        import_workspace(restored, folder)
        self.assertEqual(Store(restored).snapshot(), self.store.snapshot())

    def test_export_and_restore_keep_the_record_and_deduplication(self):
        first = self.apply(OPS, 0, "archived")
        folder, db = self.root / "exported", self.root / "restored.db"
        self.invoke("export", folder, "--all-graphs")
        self.invoke("--db", db, "import", folder)
        record = Store(db).get_proposal(first["proposal_id"])
        self.assertEqual((record["source"], record["status"], record["request_id"]), ("cli", "applied", "archived"))
        again = self.apply(OPS, 0, "archived", "--db", db)
        self.assertIs(again["replayed"], True)
        self.assertEqual(original(again), original(first))
        self.assertEqual(Store(db).revision(), first["revision"])
        self.apply(OPS, 1, "archived", "--db", db, code=1)
        self.assertEqual(len(self.proposal_rows(db)), 1)


class ApplyConcurrencyTests(StoreCase):
    def race(self, batches):
        gate = Barrier(len(batches))
        stores = [Store(self.store.db_path) for _ in batches]

        def write(index):
            ops, key = batches[index]
            gate.wait(5)
            try:
                return stores[index].apply_batch(ops, graph_id="default", base_revision=0, request_id=key,
                                                 summary="Race")
            except DomainError as exc:
                return exc.status

        with ThreadPoolExecutor(max_workers=len(batches)) as pool:
            return list(pool.map(write, range(len(batches))))

    def test_two_writers_on_one_revision_cannot_both_win(self):
        ops = [[dict(op="ticket_create", temp_id="new:t", fields=dict(title=title))] for title in ("B", "C")]
        results = self.race([(ops[0], "writer-b"), (ops[1], "writer-c")])
        receipts = [r for r in results if isinstance(r, dict)]
        self.assertEqual(len(receipts), 1, results)
        self.assertIn(409, results)
        self.assertNotIn("mirror", receipts[0])
        self.assertEqual(self.store.revision(), 1)
        self.assertEqual(len(self.store.snapshot()["tickets"]), 1)
        self.assertEqual([p["id"] for p in self.store.list_proposals("default", "all")], [receipts[0]["proposal_id"]])

    def test_concurrent_retries_of_one_request_write_once(self):
        results = self.race([(OPS, "same-key"), (OPS, "same-key")])
        self.assertTrue(all(isinstance(r, dict) for r in results), results)
        self.assertEqual(original(results[0]), original(results[1]))
        self.assertEqual(sorted(r["replayed"] for r in results), [False, True])
        self.assertEqual(self.store.revision(), 1)
        self.assertEqual(len(self.store.snapshot()["tickets"]), 2)


class ApplyVisibilityTests(CliCase):
    def client(self):
        client = TestClient(create_app(self.store.db_path), base_url="http://localhost:8787")
        client.__enter__()
        self.addCleanup(client.__exit__, None, None, None)
        return client

    def test_cli_records_are_distinct_from_reviewed_proposals(self):
        queued = self.store.submit_proposal([dict(op="note_create", id="n-review", fields=dict(title="Review"))],
                                            base_revision=0, summary="Needs review", rationale="Human decision")
        # apply takes a batch file, never a proposal ID.
        self.apply(Path(queued["id"]), 0, "not-a-proposal", code=1)
        receipt = self.apply(OPS, 0, "visible")
        client = self.client()
        res = client.get("/api/proposals/" + receipt["proposal_id"])
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual((res.json()["source"], res.json()["status"]), ("cli", "applied"))
        applied = client.get("/api/graphs/default/proposals", params={"status": "applied"}).json()["proposals"]
        self.assertEqual([(p["id"], p["source"]) for p in applied], [(receipt["proposal_id"], "cli")])
        pending = client.get("/api/graphs/default/proposals").json()["proposals"]
        self.assertEqual([(p["id"], p["source"], p["status"]) for p in pending], [(queued["id"], "mcp", "pending")])
        self.assertEqual(client.get("/api/graphs/default").json()["pending_proposals"], 1)


class DefaultDatabaseNoticeTests(CliCase):
    def notice(self, *args, env=()):
        stderr = StringIO()
        with patch.dict(os.environ, dict(env)), redirect_stdout(StringIO()), redirect_stderr(stderr):
            self.assertEqual(main([str(a) for a in args]), 0)
        return stderr.getvalue()

    def test_explicit_database_is_silent(self):
        self.assertEqual(self.notice("ls"), "")
        os.environ.pop("MOLDLOFT_DB")
        self.assertEqual(self.notice("--db", self.store.db_path, "ls"), "")

    def test_fallback_to_the_default_database_is_reported(self):
        os.environ.pop("MOLDLOFT_DB")
        default = self.root / "default.db"
        with patch("moldloft.config.default_db_path", return_value=default):
            message = self.notice("ls")
            self.assertIn("no --db, MOLDLOFT_DB or MOLDLOFT_ENV_FILE", message)
            self.assertIn(str(default.resolve()), message)
            env_file = self.root / "workspace.env"
            env_file.write_text("MOLDLOFT_BIND_HOST=127.0.0.1\n", encoding="utf-8")
            message = self.notice("ls", env={"MOLDLOFT_ENV_FILE": str(env_file)})
            self.assertIn("MOLDLOFT_ENV_FILE does not set MOLDLOFT_DB", message)
