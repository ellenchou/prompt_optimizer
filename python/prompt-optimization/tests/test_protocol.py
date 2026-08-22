from __future__ import annotations

import io
import json
import tempfile
import unittest
from pathlib import Path

from prompt_optimizer_kernel.protocol import handle_request, serve_once
from prompt_optimizer_kernel.store import StudyStore
from test_store import propose, seed


class ProtocolTest(unittest.TestCase):
    def test_bootstrap_and_observe_round_trip(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            database = str(root / "studies.db")
            seed_file = root / "seed.json"
            seed_file.write_text(json.dumps(seed()), encoding="utf-8")
            with StudyStore(database) as store:
                bootstrapped = handle_request(
                    store,
                    {"version": 1, "method": "bootstrap", "params": {"seed_file": str(seed_file)}},
                )
                observed = handle_request(
                    store,
                    {
                        "version": 1,
                        "method": "observe",
                        "params": {"study_id": "segmentation-v1", "expected_revision": 3},
                    },
                )
            self.assertTrue(bootstrapped["ok"])
            self.assertTrue(observed["ok"])
            self.assertNotIn("TOP_SECRET_PROTECTED_SAMPLE", json.dumps(observed))

    def test_wire_errors_are_json_and_do_not_expose_input_paths(self) -> None:
        sink = io.StringIO()
        serve_once(":memory:", io.StringIO("not-json"), sink)
        response = json.loads(sink.getvalue())
        self.assertEqual(response["error"]["code"], "INVALID_REQUEST")

        with StudyStore(":memory:") as store:
            missing = handle_request(
                store,
                {"version": 1, "method": "bootstrap", "params": {"seed_file": "/tmp/secret.json"}},
            )
        self.assertEqual(missing["error"]["code"], "INVALID_SEED")
        self.assertNotIn("/tmp/secret.json", json.dumps(missing))

    def test_unknown_version_method_and_fields_fail_closed(self) -> None:
        with StudyStore(":memory:") as store:
            responses = [
                handle_request(store, {"version": 2, "method": "health"}),
                handle_request(store, {"version": 1, "method": "unknown"}),
                handle_request(
                    store,
                    {
                        "version": 1,
                        "method": "observe",
                        "params": {"study_id": "x", "expected_revision": True},
                    },
                ),
                handle_request(
                    store,
                    {"version": 1, "method": "health", "params": {}, "unexpected": True},
                ),
                handle_request(
                    store,
                    {"version": 1, "method": "observe", "params": {"study_id": "x", "extra": 1}},
                ),
            ]
        self.assertEqual(
            [response["error"]["code"] for response in responses],
            ["INVALID_REQUEST", "METHOD_NOT_FOUND", "INVALID_REQUEST", "INVALID_REQUEST", "INVALID_REQUEST"],
        )

    def test_hypothesis_round_trip_and_payload_rejection(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            database = str(root / "studies.db")
            seed_file = root / "seed.json"
            seed_file.write_text(json.dumps(seed()), encoding="utf-8")
            with StudyStore(database) as store:
                handle_request(
                    store,
                    {"version": 1, "method": "bootstrap", "params": {"seed_file": str(seed_file)}},
                )
                committed = handle_request(
                    store,
                    {"version": 1, "method": "hypothesis", "params": propose()},
                )
                replayed = handle_request(
                    store,
                    {"version": 1, "method": "hypothesis", "params": propose()},
                )
                observed = handle_request(
                    store,
                    {"version": 1, "method": "observe", "params": {"study_id": "segmentation-v1"}},
                )
                rejected = handle_request(
                    store,
                    {
                        "version": 1,
                        "method": "hypothesis",
                        "params": propose(idempotency_key="agent-bad-field", protected_evidence="leak"),
                    },
                )
            self.assertTrue(committed["ok"])
            self.assertEqual(committed["result"]["previous_revision"], 3)
            self.assertEqual(replayed["result"], committed["result"])
            self.assertTrue(observed["ok"])
            self.assertEqual(observed["result"]["revision"], 4)
            self.assertNotIn("TOP_SECRET_PROTECTED_SAMPLE", json.dumps(observed))
            self.assertFalse(rejected["ok"])
            self.assertEqual(rejected["error"]["code"], "INVALID_REQUEST")


if __name__ == "__main__":
    unittest.main()
