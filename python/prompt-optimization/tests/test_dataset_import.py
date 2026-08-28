from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from prompt_optimizer_kernel import KernelError, StudyStore
from prompt_optimizer_kernel.dataset_import import read_workspace_dataset
from test_store import seed


SPLIT_FILES = {
    "opt_train": "data/opt_train.jsonl",
    "opt_val": "data/opt_val.jsonl",
    "dev": "data/dev.jsonl",
    "protected": "data/protected.jsonl",
}


def rows(prefix: str) -> list[dict[str, object]]:
    return [
        {"text": f"{prefix}样本{i}手机壳", "gold_seg": f"{prefix}/样本{i}/手机壳"}
        for i in range(1, 7)
    ]


class DatasetImportTest(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        (self.root / "data").mkdir()
        self.template = self.root / "template.json"
        self.template.write_text(json.dumps(seed(), ensure_ascii=False), encoding="utf-8")
        for split, relative in SPLIT_FILES.items():
            path = self.root / relative
            path.write_text(
                "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows(split)),
                encoding="utf-8",
            )
        self.store = StudyStore(":memory:", self.root / "artifacts")

    def tearDown(self) -> None:
        self.store.close()
        self.temporary.cleanup()

    def source_handles(self) -> dict[str, str]:
        result = self.store.list_dataset_sources({
            "workspace_root": str(self.root),
            "workspace_id": "workspace-1",
            "harness_session_id": "session-1",
            "query": "data/",
        })
        by_path = {item["relative_path"]: item["handle_id"] for item in result["sources"]}
        return {split: by_path[path] for split, path in SPLIT_FILES.items()}

    def preview(self, handles: dict[str, str] | None = None) -> dict[str, object]:
        return self.store.preview_dataset_import({
            "study_id": "imported-study",
            "workspace_id": "workspace-1",
            "harness_session_id": "session-1",
            "source_handle_ids": handles or self.source_handles(),
            "template_file": str(self.template),
        })

    def test_lists_only_regular_jsonl_files_and_reuses_handles(self) -> None:
        (self.root / "data" / "notes.txt").write_text("ignored", encoding="utf-8")
        first = self.store.list_dataset_sources({
            "workspace_root": str(self.root),
            "workspace_id": "workspace-1",
            "harness_session_id": "session-1",
            "query": "opt_",
        })
        second = self.store.list_dataset_sources({
            "workspace_root": str(self.root),
            "workspace_id": "workspace-1",
            "harness_session_id": "session-1",
            "query": "opt_",
        })
        self.assertEqual(
            [item["relative_path"] for item in first["sources"]],
            ["data/opt_train.jsonl", "data/opt_val.jsonl"],
        )
        self.assertEqual(first, second)
        self.assertNotIn(str(self.root), json.dumps(first))

    def test_preview_and_commit_create_an_immutable_study(self) -> None:
        handles = self.source_handles()
        preview = self.preview(handles)
        self.assertTrue(preview["valid"])
        self.assertEqual(preview["schema_version"], 2)
        self.assertEqual(preview["splits"]["opt_val"]["sample_count"], 6)
        self.assertEqual(preview["estimated_minimum_budget"], {
            "screening_samples": 24,
            "selection_samples": 72,
            "development_samples": 36,
            "protected_samples": 36,
            "inference_requests": 168,
        })
        self.assertEqual(preview["budget_shortfalls"], [])
        request = {
            "study_id": "imported-study",
            "workspace_id": "workspace-1",
            "harness_session_id": "session-1",
            "preview_id": preview["preview_id"],
            "source_fingerprint": preview["source_fingerprint"],
            "idempotency_key": "import-1",
            "template_file": str(self.template),
        }
        action = self.store.commit_dataset_import(request)
        replay = self.store.commit_dataset_import(request)
        self.assertEqual(action, replay)
        self.assertEqual(action["revision"], 1)
        self.assertEqual(action["sample_counts"], {split: 6 for split in SPLIT_FILES})
        observed = self.store.observe("imported-study")
        self.assertEqual(observed["state"], "ready")
        self.assertEqual(observed["revision"], 1)
        self.assertEqual(observed["aggregate_metrics"]["imported_opt_train_samples"], 6)
        for table in ("screen_samples", "selection_samples", "dev_samples", "protected_samples"):
            count = self.store._connection.execute(
                f"SELECT COUNT(*) FROM {table} WHERE study_id = ?", ("imported-study",)
            ).fetchone()[0]
            self.assertEqual(count, 6)
        artifact_kinds = {
            row[0] for row in self.store._connection.execute(
                "SELECT kind FROM artifact_objects"
            ).fetchall()
        }
        self.assertIn("dataset_source", artifact_kinds)
        source_rows = self.store._connection.execute(
            """
            SELECT split, source_artifact_ref, source_sha256, sample_count
            FROM study_dataset_sources
            WHERE study_id = ? ORDER BY split
            """,
            ("imported-study",),
        ).fetchall()
        self.assertEqual(len(source_rows), 4)
        self.assertTrue(all(row[1] == f"artifact:sha256:{row[2]}" for row in source_rows))
        self.assertTrue(all(row[3] == 6 for row in source_rows))
        for relative in SPLIT_FILES.values():
            (self.root / relative).unlink()
        self.assertEqual(self.store.observe("imported-study")["revision"], 1)
        self.assertNotIn("protected.jsonl", json.dumps(action))

    def test_slash_encoded_gold_segments_round_trip(self) -> None:
        parsed = self.store.preview_dataset_import({
            "study_id": "unused-study",
            "workspace_id": "workspace-1",
            "harness_session_id": "session-1",
            "source_handle_ids": self.source_handles(),
            "template_file": str(self.template),
        })
        self.assertTrue(parsed["valid"])

        source = self.root / SPLIT_FILES["opt_train"]
        records = rows("opt_train")
        records[0] = {"text": "a/b", "gold_seg": "a///b"}
        source.write_text(
            "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in records),
            encoding="utf-8",
        )
        refreshed = self.preview()
        self.assertTrue(refreshed["valid"])
        handles = self.source_handles()
        source_row = self.store._dataset_source_row(handles["opt_train"])
        from prompt_optimizer_kernel.dataset_import import parse_dataset_jsonl, read_workspace_dataset
        dataset = parse_dataset_jsonl(read_workspace_dataset(self.store._dataset_file_from_row(source_row)))
        self.assertEqual(dataset.samples[0]["expected_segments"], ["a/", "b"])

    def test_whitespace_segment_is_preserved_by_import_normalization(self) -> None:
        source = self.root / SPLIT_FILES["opt_train"]
        records = rows("opt_train")
        records[0] = {"text": "17pro max", "gold_seg": "17/pro/ /max"}
        source.write_text(
            "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in records),
            encoding="utf-8",
        )
        preview = self.preview()
        self.assertTrue(preview["valid"])
        handles = self.source_handles()
        parsed = self.store._read_dataset_sources(
            handles, harness_session_id="session-1", workspace_id="workspace-1"
        )
        normalized = self.store._build_import_seed(
            "imported-study",
            json.loads(self.template.read_text(encoding="utf-8")),
            parsed,
        )
        self.assertEqual(
            normalized["screen_manifest"]["samples"][0]["expected_segments"],
            ["17", "pro", " ", "max"],
        )

    def test_invalid_slash_encoded_gold_segment_is_redacted(self) -> None:
        source = self.root / SPLIT_FILES["opt_train"]
        records = rows("opt_train")
        records[0] = {"text": "TOP_SECRET_INVALID_SEGMENT", "gold_seg": "/TOP_SECRET_INVALID_SEGMENT"}
        source.write_text(
            "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in records),
            encoding="utf-8",
        )
        preview = self.preview()
        self.assertFalse(preview["valid"])
        self.assertEqual(preview["splits"]["opt_train"]["issues"][0], {
            "line": 1, "code": "invalid_gold_seg",
        })
        self.assertNotIn("TOP_SECRET_INVALID_SEGMENT", json.dumps(preview))

    def test_budget_shortfall_blocks_import_with_exact_minimum_funnel(self) -> None:
        template = seed()
        for budget in template["budgets"]:
            if budget["name"] == "selection_samples":
                budget["hard_limit"] = 71
        self.template.write_text(json.dumps(template, ensure_ascii=False), encoding="utf-8")
        preview = self.preview()
        self.assertFalse(preview["valid"])
        self.assertEqual(preview["budget_shortfalls"], [{
            "name": "selection_samples",
            "required": 72,
            "available": 71,
            "shortfall": 1,
        }])
        with self.assertRaises(KernelError) as caught:
            self.store.commit_dataset_import({
                "study_id": "imported-study",
                "workspace_id": "workspace-1",
                "harness_session_id": "session-1",
                "preview_id": preview["preview_id"],
                "source_fingerprint": preview["source_fingerprint"],
                "idempotency_key": "import-insufficient-budget",
                "template_file": str(self.template),
            })
        self.assertEqual(caught.exception.code, "DATASET_BUDGET_INSUFFICIENT")
        self.assertEqual(caught.exception.details, {"budget_names": ["selection_samples"]})

    def test_changed_source_invalidates_preview(self) -> None:
        handles = self.source_handles()
        preview = self.preview(handles)
        (self.root / SPLIT_FILES["dev"]).write_text(
            json.dumps({"text": "changed", "gold_seg": "changed"}) + "\n",
            encoding="utf-8",
        )
        with self.assertRaises(KernelError) as caught:
            self.store.commit_dataset_import({
                "study_id": "imported-study",
                "workspace_id": "workspace-1",
                "harness_session_id": "session-1",
                "preview_id": preview["preview_id"],
                "source_fingerprint": preview["source_fingerprint"],
                "idempotency_key": "import-changed",
                "template_file": str(self.template),
            })
        self.assertEqual(caught.exception.code, "DATASET_SOURCE_CHANGED")

    def test_source_change_between_validation_and_artifact_write_rolls_back(self) -> None:
        handles = self.source_handles()
        preview = self.preview(handles)
        dev_reads = 0

        def read_with_race(source):
            nonlocal dev_reads
            data = read_workspace_dataset(source)
            if source.relative_path != SPLIT_FILES["dev"]:
                return data
            dev_reads += 1
            if dev_reads == 2:
                return data.replace(b"dev", b"DEV", 1)
            return data

        with patch(
            "prompt_optimizer_kernel.store.read_workspace_dataset",
            side_effect=read_with_race,
        ):
            with self.assertRaises(KernelError) as caught:
                self.store.commit_dataset_import({
                    "study_id": "imported-study",
                    "workspace_id": "workspace-1",
                    "harness_session_id": "session-1",
                    "preview_id": preview["preview_id"],
                    "source_fingerprint": preview["source_fingerprint"],
                    "idempotency_key": "import-raced",
                    "template_file": str(self.template),
                })
        self.assertEqual(caught.exception.code, "DATASET_SOURCE_CHANGED")
        self.assertIsNone(self.store._connection.execute(
            "SELECT 1 FROM studies WHERE id = ?", ("imported-study",)
        ).fetchone())

    def test_cross_split_input_overlap_blocks_commit(self) -> None:
        duplicate = rows("opt_train")[0]
        path = self.root / SPLIT_FILES["opt_val"]
        path.write_text(
            json.dumps(duplicate, ensure_ascii=False) + "\n"
            + "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows("opt_val")),
            encoding="utf-8",
        )
        preview = self.preview()
        self.assertFalse(preview["valid"])
        self.assertEqual(preview["overlaps"][0]["count"], 1)
        with self.assertRaises(KernelError) as caught:
            self.store.commit_dataset_import({
                "study_id": "imported-study",
                "workspace_id": "workspace-1",
                "harness_session_id": "session-1",
                "preview_id": preview["preview_id"],
                "source_fingerprint": preview["source_fingerprint"],
                "idempotency_key": "import-overlap",
                "template_file": str(self.template),
            })
        self.assertEqual(caught.exception.code, "DATASET_SCHEMA_INVALID")


    def test_template_change_invalidates_preview(self) -> None:
        preview = self.preview()
        template = seed()
        template["study"]["objective"] = "Changed after preview."
        self.template.write_text(json.dumps(template, ensure_ascii=False), encoding="utf-8")
        with self.assertRaises(KernelError) as caught:
            self.store.commit_dataset_import({
                "study_id": "imported-study",
                "workspace_id": "workspace-1",
                "harness_session_id": "session-1",
                "preview_id": preview["preview_id"],
                "source_fingerprint": preview["source_fingerprint"],
                "idempotency_key": "import-template-changed",
                "template_file": str(self.template),
            })
        self.assertEqual(caught.exception.code, "DATASET_IMPORT_PREVIEW_STALE")

    def test_listing_reports_truncation_only_when_results_are_omitted(self) -> None:
        for index in range(196):
            (self.root / "data" / f"extra-{index:03d}.jsonl").write_text("{}\n", encoding="utf-8")
        exact = self.store.list_dataset_sources({
            "workspace_root": str(self.root),
            "workspace_id": "workspace-1",
            "harness_session_id": "session-1",
            "query": "",
        })
        self.assertEqual(len(exact["sources"]), 200)
        self.assertFalse(exact["truncated"])

        (self.root / "data" / "overflow.jsonl").write_text("{}\n", encoding="utf-8")
        overflow = self.store.list_dataset_sources({
            "workspace_root": str(self.root),
            "workspace_id": "workspace-1",
            "harness_session_id": "session-1",
            "query": "",
        })
        self.assertEqual(len(overflow["sources"]), 200)
        self.assertTrue(overflow["truncated"])

    def test_workspace_root_symlink_is_rejected(self) -> None:
        linked_root = self.root.parent / f"{self.root.name}-link"
        try:
            linked_root.symlink_to(self.root, target_is_directory=True)
        except (OSError, NotImplementedError):
            self.skipTest("directory symlinks unavailable")
        try:
            with self.assertRaises(KernelError) as caught:
                self.store.list_dataset_sources({
                    "workspace_root": str(linked_root),
                    "workspace_id": "workspace-1",
                    "harness_session_id": "session-1",
                    "query": "",
                })
            self.assertEqual(caught.exception.code, "DATASET_SOURCE_LINK_FORBIDDEN")
        finally:
            linked_root.unlink(missing_ok=True)

    def test_symlink_source_is_not_discoverable(self) -> None:
        target = self.root / SPLIT_FILES["opt_train"]
        link = self.root / "data" / "linked.jsonl"
        try:
            link.symlink_to(target)
        except (OSError, NotImplementedError):
            self.skipTest("symlinks unavailable")
        result = self.store.list_dataset_sources({
            "workspace_root": str(self.root),
            "workspace_id": "workspace-1",
            "harness_session_id": "session-1",
            "query": "linked",
        })
        self.assertEqual(result["sources"], [])


if __name__ == "__main__":
    unittest.main()
