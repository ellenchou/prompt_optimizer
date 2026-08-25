from __future__ import annotations

import io
import json
import tempfile
import unittest
from pathlib import Path

from prompt_optimizer_kernel.protocol import handle_request, serve_once
from prompt_optimizer_kernel.store import StudyStore
from test_store import bind, controller, controller_context, materialize, propose, screen, seed, select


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
                        "params": {
                            "study_id": "segmentation-v1",
                            "expected_revision": 3,
                            **controller_context(),
                        },
                    },
                )
            self.assertTrue(bootstrapped["ok"])
            self.assertTrue(observed["ok"])
            self.assertNotIn("TOP_SECRET_PROTECTED_SAMPLE", json.dumps(observed))

    def test_wire_errors_are_json_and_do_not_expose_input_paths(self) -> None:
        sink = io.StringIO()
        serve_once(":memory:", tempfile.mkdtemp(), io.StringIO("not-json"), sink)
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
                handle_request(
                    store,
                    {
                        "version": 1,
                        "method": "observe",
                        "params": {"study_id": "x", "harness_session_id": "session-only"},
                    },
                ),
            ]
        self.assertEqual(
            [response["error"]["code"] for response in responses],
            [
                "INVALID_REQUEST",
                "METHOD_NOT_FOUND",
                "INVALID_REQUEST",
                "INVALID_REQUEST",
                "INVALID_REQUEST",
                "INVALID_REQUEST",
            ],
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
                lease = handle_request(
                    store,
                    {"version": 1, "method": "controller_lease", "params": controller()},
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
                    {
                        "version": 1,
                        "method": "observe",
                        "params": {"study_id": "segmentation-v1", **controller_context()},
                    },
                )
                rejected = handle_request(
                    store,
                    {
                        "version": 1,
                        "method": "hypothesis",
                        "params": propose(idempotency_key="agent-bad-field", protected_evidence="leak"),
                    },
                )
            self.assertTrue(lease["ok"])
            self.assertEqual(lease["result"]["new_revision"], 4)
            self.assertTrue(committed["ok"])
            self.assertEqual(committed["result"]["previous_revision"], 4)
            self.assertEqual(replayed["result"], committed["result"])
            self.assertTrue(observed["ok"])
            self.assertEqual(observed["result"]["revision"], 5)
            self.assertNotIn("TOP_SECRET_PROTECTED_SAMPLE", json.dumps(observed))
            self.assertFalse(rejected["ok"])
            self.assertEqual(rejected["error"]["code"], "INVALID_REQUEST")

    def test_invalid_unicode_is_rejected_with_stable_wire_errors(self) -> None:
        literal_sink = io.StringIO()
        serve_once(":memory:", tempfile.mkdtemp(), io.StringIO("\ud800"), literal_sink)
        self.assertEqual(json.loads(literal_sink.getvalue())["error"]["code"], "INVALID_REQUEST")

        with tempfile.TemporaryDirectory() as directory:
            request = {
                "version": 1,
                "method": "experiment",
                "params": materialize(candidate_prompt="Candidate Prompt with invalid surrogate \ud800"),
            }
            sink = io.StringIO()
            serve_once(
                str(Path(directory) / "studies.db"),
                str(Path(directory) / "artifacts"),
                io.StringIO(json.dumps(request)),
                sink,
            )
            response = json.loads(sink.getvalue())
        self.assertEqual(response["error"]["code"], "INVALID_CANDIDATE_PROMPT")

    def test_candidate_round_trip_and_unknown_field_rejection(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
            handle_request(
                store,
                {"version": 1, "method": "controller_lease", "params": controller()},
            )
            committed = handle_request(
                store,
                {"version": 1, "method": "experiment", "params": materialize()},
            )
            replayed = handle_request(
                store,
                {"version": 1, "method": "experiment", "params": materialize()},
            )
            rejected = handle_request(
                store,
                {
                    "version": 1,
                    "method": "experiment",
                    "params": materialize(unknown_field="not allowed"),
                },
            )
        self.assertTrue(committed["ok"])
        self.assertEqual(committed["result"], replayed["result"])
        self.assertEqual(committed["result"]["new_revision"], 5)
        self.assertFalse(rejected["ok"])
        self.assertEqual(rejected["error"]["code"], "INVALID_REQUEST")



    def test_evaluation_abandon_round_trip_and_unknown_field_rejection(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
            handle_request(store, {"version": 1, "method": "controller_lease", "params": controller()})
            candidate = handle_request(
                store,
                {"version": 1, "method": "experiment", "params": materialize()},
            )["result"]
            prepared = handle_request(
                store,
                {
                    "version": 1,
                    "method": "experiment",
                    "params": screen(str(candidate["candidate_id"])),
                },
            )["result"]
            params = {
                "study_id": "segmentation-v1",
                "evaluation_run_id": prepared["evaluation_run_id"],
                "action_id": prepared["action_id"],
                "attempt": prepared["attempt"],
                "reason_code": "JOB_START_FAILED",
            }
            abandoned = handle_request(
                store,
                {"version": 1, "method": "evaluation_abandon", "params": params},
            )
            rejected = handle_request(
                store,
                {
                    "version": 1,
                    "method": "evaluation_abandon",
                    "params": {**params, "unknown": True},
                },
            )
        self.assertTrue(abandoned["ok"])
        self.assertEqual(abandoned["result"]["status"], "failed")
        self.assertEqual(abandoned["result"]["budgets"][0]["released"], 1)
        self.assertFalse(rejected["ok"])
        self.assertEqual(rejected["error"]["code"], "INVALID_REQUEST")

    def test_selection_private_worker_round_trip_and_unknown_field_rejection(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
            handle_request(store, {"version": 1, "method": "controller_lease", "params": controller()})
            candidate = handle_request(
                store,
                {"version": 1, "method": "experiment", "params": materialize()},
            )["result"]
            screened = handle_request(
                store,
                {
                    "version": 1,
                    "method": "experiment",
                    "params": screen(str(candidate["candidate_id"])),
                },
            )["result"]
            handle_request(
                store,
                {
                    "version": 1,
                    "method": "evaluation_bind",
                    "params": bind(str(screened["evaluation_run_id"])),
                },
            )
            static_worker = handle_request(
                store,
                {
                    "version": 1,
                    "method": "evaluation_execute",
                    "params": {
                        "study_id": "segmentation-v1",
                        "evaluation_run_id": screened["evaluation_run_id"],
                    },
                },
            )["result"]
            handle_request(
                store,
                {
                    "version": 1,
                    "method": "evaluation_settle",
                    "params": {
                        "study_id": "segmentation-v1",
                        "evaluation_run_id": screened["evaluation_run_id"],
                        "attempt": 1,
                        "job_id": "prompt-optimization-evaluation-1",
                        "outcome": "completed",
                    },
                },
            )
            selection = handle_request(
                store,
                {
                    "version": 1,
                    "method": "experiment",
                    "params": select(str(candidate["candidate_id"])),
                },
            )["result"]
            handle_request(
                store,
                {
                    "version": 1,
                    "method": "evaluation_bind",
                    "params": bind(
                        str(selection["evaluation_run_id"]),
                        job_id="prompt-optimization-evaluation-2",
                    ),
                },
            )
            worker_params = {
                "study_id": "segmentation-v1",
                "evaluation_run_id": selection["evaluation_run_id"],
                "attempt": 1,
                "job_id": "prompt-optimization-evaluation-2",
            }
            work = handle_request(
                store,
                {"version": 1, "method": "evaluation_work", "params": worker_params},
            )
            rejected = handle_request(
                store,
                {
                    "version": 1,
                    "method": "evaluation_work",
                    "params": {**worker_params, "unknown": True},
                },
            )
        self.assertTrue(work["ok"])
        self.assertEqual(len(work["result"]["calls"]), 2)
        self.assertNotIn("expected_segments", json.dumps(work, ensure_ascii=False))
        self.assertFalse(rejected["ok"])
        self.assertEqual(rejected["error"]["code"], "INVALID_REQUEST")


if __name__ == "__main__":
    unittest.main()
