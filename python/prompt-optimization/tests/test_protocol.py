from __future__ import annotations

import io
import json
import tempfile
import unittest
from pathlib import Path

from prompt_optimizer_kernel.protocol import handle_request, serve_once
from prompt_optimizer_kernel.store import StudyStore
from test_store import (
    CandidatePoolSelectionTest, bind, bootstrap_owned, controller, controller_context,
    directive, evaluate_finalist, materialize, propose, screen, seed, select, select_candidates, select_finalist,
)
from test_selection import (
    PROTECTED_BASELINE_OUTPUT,
    PROTECTED_CANDIDATE_OUTPUT,
    complete_selection,
    completion_authorization,
    gate,
    worker_request,
)


def complete_promotion(store: StudyStore) -> dict[str, object]:
    candidate, selection = complete_selection(store)
    prepared = store.request_gate(
        gate(str(candidate["candidate_id"]), evidence_refs=[selection["evidence_ref"]])
    )
    run_id = str(prepared["evaluation_run_id"])
    job_id = "prompt-optimization-evaluation-6"
    store.bind_evaluation_job(bind(run_id, job_id=job_id))
    request = worker_request(run_id, job_id=job_id)
    work = store.evaluation_work(request)
    for call in work["calls"]:
        store.record_evaluation_call(
            {
                **request,
                "call_id": call["call_id"],
                "output_text": (
                    PROTECTED_BASELINE_OUTPUT
                    if call["arm"] == "baseline"
                    else PROTECTED_CANDIDATE_OUTPUT
                ),
            }
        )
    return store.settle_evaluation({**request, "outcome": "completed"})


def write_import_sources(root: Path) -> dict[str, str]:
    data = root / "data"
    data.mkdir()
    relative_paths = {
        "opt_train": "data/opt_train.jsonl",
        "opt_val": "data/opt_val.jsonl",
        "dev": "data/dev.jsonl",
        "protected": "data/protected.jsonl",
    }
    for split, relative_path in relative_paths.items():
        rows = [
            {"text": f"{split}样本{index}手机壳", "gold_seg": f"{split}/样本{index}/手机壳"}
            for index in range(1, 4)
        ]
        (root / relative_path).write_text(
            "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows),
            encoding="utf-8",
        )
    return relative_paths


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


    def test_dataset_import_round_trip_and_protocol_rejection(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            relative_paths = write_import_sources(root)
            template_file = root / "template.json"
            template_file.write_text(json.dumps(seed(), ensure_ascii=False), encoding="utf-8")
            with StudyStore(root / "studies.db", root / "artifacts") as store:
                listed = handle_request(store, {
                    "version": 1,
                    "method": "dataset_sources",
                    "params": {
                        "workspace_root": str(root),
                        "workspace_id": "workspace-1",
                        "harness_session_id": "session-1",
                        "query": "data/",
                    },
                })
                handles = {
                    split: next(
                        source["handle_id"]
                        for source in listed["result"]["sources"]
                        if source["relative_path"] == relative_path
                    )
                    for split, relative_path in relative_paths.items()
                }
                preview_request = {
                    "study_id": "imported-study",
                    "workspace_id": "workspace-1",
                    "harness_session_id": "session-1",
                    "source_handle_ids": handles,
                    "template_file": str(template_file),
                }
                previewed = handle_request(store, {
                    "version": 1, "method": "dataset_import_preview", "params": preview_request,
                })
                commit_request = {
                    "study_id": "imported-study",
                    "workspace_id": "workspace-1",
                    "harness_session_id": "session-1",
                    "preview_id": previewed["result"]["preview_id"],
                    "source_fingerprint": previewed["result"]["source_fingerprint"],
                    "idempotency_key": "dataset-import-1",
                    "template_file": str(template_file),
                }
                malformed = handle_request(store, {
                    "version": 1,
                    "method": "dataset_import_preview",
                    "params": {**preview_request, "source_handle_ids": {**handles, "dev": "not-a-handle"}},
                })
                committed = handle_request(store, {
                    "version": 1, "method": "dataset_import_commit", "params": commit_request,
                })
                replayed = handle_request(store, {
                    "version": 1, "method": "dataset_import_commit", "params": commit_request,
                })
                unknown = handle_request(store, {
                    "version": 1,
                    "method": "dataset_sources",
                    "params": {
                        "workspace_root": str(root),
                        "workspace_id": "workspace-1",
                        "harness_session_id": "session-1",
                        "query": "",
                        "absolute_path": "/private/data.jsonl",
                    },
                })

        self.assertTrue(listed["ok"])
        self.assertTrue(previewed["ok"])
        self.assertTrue(previewed["result"]["valid"])
        self.assertTrue(committed["ok"])
        self.assertEqual(replayed["result"], committed["result"])
        self.assertEqual(committed["result"]["revision"], 1)
        self.assertFalse(unknown["ok"])
        self.assertEqual(unknown["error"]["code"], "INVALID_REQUEST")
        self.assertFalse(malformed["ok"])
        self.assertEqual(malformed["error"]["code"], "INVALID_REQUEST")

    def test_dataset_import_idempotency_conflict_is_stable(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            relative_paths = write_import_sources(root)
            template_file = root / "template.json"
            template_file.write_text(json.dumps(seed(), ensure_ascii=False), encoding="utf-8")
            with StudyStore(root / "studies.db", root / "artifacts") as store:
                listed = handle_request(store, {
                    "version": 1,
                    "method": "dataset_sources",
                    "params": {
                        "workspace_root": str(root),
                        "workspace_id": "workspace-1",
                        "harness_session_id": "session-1",
                        "query": "data/",
                    },
                })
                handles = {
                    split: next(
                        source["handle_id"]
                        for source in listed["result"]["sources"]
                        if source["relative_path"] == relative_path
                    )
                    for split, relative_path in relative_paths.items()
                }
                previews = [handle_request(store, {
                    "version": 1,
                    "method": "dataset_import_preview",
                    "params": {
                        "study_id": "imported-study",
                        "workspace_id": "workspace-1",
                        "harness_session_id": "session-1",
                        "source_handle_ids": handles,
                        "template_file": str(template_file),
                    },
                })["result"] for _ in range(2)]
                base = {
                    "study_id": "imported-study",
                    "workspace_id": "workspace-1",
                    "harness_session_id": "session-1",
                    "source_fingerprint": previews[0]["source_fingerprint"],
                    "idempotency_key": "dataset-import-conflict",
                    "template_file": str(template_file),
                }
                first = handle_request(store, {
                    "version": 1, "method": "dataset_import_commit",
                    "params": {**base, "preview_id": previews[0]["preview_id"]},
                })
                conflict = handle_request(store, {
                    "version": 1, "method": "dataset_import_commit",
                    "params": {**base, "preview_id": previews[1]["preview_id"]},
                })
        self.assertTrue(first["ok"])
        self.assertFalse(conflict["ok"])
        self.assertEqual(conflict["error"]["code"], "IDEMPOTENCY_CONFLICT")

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
            first_settlement = handle_request(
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
            )["result"]
            second = store.commit_experiment(materialize(
                expected_revision=7,
                idempotency_key="protocol-selection-candidate-second",
                candidate_prompt="Split brand prefixes while preserving model and accessory compounds.",
            ))
            second_settlement = CandidatePoolSelectionTest._settle_static_screen(
                store,
                str(second["candidate_id"]),
                expected_revision=8,
                suffix="protocol-selection-second",
                job_number=101,
            )
            shortlisted = handle_request(
                store,
                {
                    "version": 1,
                    "method": "experiment",
                    "params": select_candidates(
                        str(candidate["episode_id"]),
                        expected_revision=10,
                        idempotency_key="protocol-selection-shortlist",
                        evidence_refs=[
                            first_settlement["evidence_ref"],
                            second_settlement["evidence_ref"],
                        ],
                    ),
                },
            )
            self.assertTrue(shortlisted["ok"])
            selection = handle_request(
                store,
                {
                    "version": 1,
                    "method": "experiment",
                    "params": select(
                        str(candidate["candidate_id"]), expected_revision=11
                    ),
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
        self.assertEqual(len(work["result"]["calls"]), 6)
        self.assertNotIn("expected_segments", json.dumps(work, ensure_ascii=False))
        self.assertFalse(rejected["ok"])
        self.assertEqual(rejected["error"]["code"], "INVALID_REQUEST")


    def test_candidate_pool_actions_round_trip_and_reject_unknown_fields(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            first = store.commit_experiment(materialize())
            first_screen = CandidatePoolSelectionTest._settle_static_screen(
                store, str(first["candidate_id"]), expected_revision=5, suffix="protocol-first", job_number=1
            )
            second = store.commit_experiment(materialize(
                expected_revision=7,
                idempotency_key="protocol-candidate-second",
                candidate_prompt="Split brand and model tokens while preserving product-type compounds.",
            ))
            second_screen = CandidatePoolSelectionTest._settle_static_screen(
                store, str(second["candidate_id"]), expected_revision=8, suffix="protocol-second", job_number=2
            )
            shortlist_request = select_candidates(
                str(first["episode_id"]),
                evidence_refs=[first_screen["evidence_ref"], second_screen["evidence_ref"]],
            )
            shortlisted = handle_request(
                store, {"version": 1, "method": "experiment", "params": shortlist_request}
            )
            replayed = handle_request(
                store, {"version": 1, "method": "experiment", "params": shortlist_request}
            )
            rejected = handle_request(
                store,
                {
                    "version": 1,
                    "method": "experiment",
                    "params": {**shortlist_request, "top_k": 99},
                },
            )
            self.assertTrue(shortlisted["ok"])
            self.assertEqual(shortlisted["result"], replayed["result"])
            self.assertEqual(shortlisted["result"]["operation"], "select_candidates")
            self.assertFalse(rejected["ok"])
            self.assertEqual(rejected["error"]["code"], "INVALID_REQUEST")

            first_selection = CandidatePoolSelectionTest._settle_selection(
                store, str(first["candidate_id"]), expected_revision=11, suffix="protocol-first", job_number=3
            )
            second_selection = CandidatePoolSelectionTest._settle_selection(
                store, str(second["candidate_id"]), expected_revision=13, suffix="protocol-second", job_number=4
            )
            finalist_request = select_finalist(
                str(first["episode_id"]),
                evidence_refs=[first_selection["evidence_ref"], second_selection["evidence_ref"]],
            )
            finalist = handle_request(
                store, {"version": 1, "method": "experiment", "params": finalist_request}
            )
            self.assertTrue(finalist["ok"])
            self.assertEqual(finalist["result"]["operation"], "select_finalist")
            self.assertIn("finalist_candidate_id", finalist["result"])

            development_request = evaluate_finalist(
                str(finalist["result"]["finalist_candidate_id"]),
                evidence_refs=[finalist["result"]["report_ref"]],
            )
            development = handle_request(
                store, {"version": 1, "method": "experiment", "params": development_request}
            )
            replayed_development = handle_request(
                store, {"version": 1, "method": "experiment", "params": development_request}
            )
            rejected_development = handle_request(
                store,
                {
                    "version": 1,
                    "method": "experiment",
                    "params": {**development_request, "dev_samples": ["private"]},
                },
            )
            self.assertTrue(development["ok"])
            self.assertEqual(development["result"], replayed_development["result"])
            self.assertEqual(development["result"]["operation"], "evaluate_finalist")
            self.assertEqual(development["result"]["evaluation_scope"], "development")
            self.assertEqual(development["result"]["development"]["repeat_count"], 3)
            self.assertEqual(development["result"]["development"]["evaluator_temperature"], 0.2)
            self.assertFalse(rejected_development["ok"])
            self.assertEqual(rejected_development["error"]["code"], "INVALID_REQUEST")


    def test_continuation_directive_round_trip_and_unknown_field_rejection(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            episode_id = "episode-" + "1" * 64
            store._connection.execute(
                "UPDATE episodes SET status = 'closed', closed_revision = 4 WHERE study_id = ? AND episode_id = ?",
                ("segmentation-v1", episode_id),
            )
            report = store.artifacts.put_text(
                "pareto_report",
                '{"schema_version":1,"status":"closed"}',
                max_bytes=1_048_576,
            )
            store._connection.execute(
                "INSERT INTO artifact_objects VALUES (?, ?, 'pareto_report', 'application/json', ?, ?)",
                (report.ref, report.sha256, report.byte_size, "candidate-pool-action-" + "8" * 64),
            )
            store._connection.execute(
                "INSERT INTO artifact_refs VALUES (?, ?, ?)",
                ("segmentation-v1", 4, report.ref),
            )
            store._connection.execute(
                """
                INSERT INTO candidate_pool_actions
                  (study_id, action_id, idempotency_key, operation, episode_id,
                   controller_lease_id, controller_generation, harness_session_id,
                   goal_id, expected_revision, committed_revision, request_sha256,
                   request_json, result_json, report_ref, report_sha256)
                VALUES (?, ?, ?, 'select_finalist', ?, ?, 1, 'session-main', 'goal-main', 3, 4, ?, '{}', '{}', ?, ?)
                """,
                (
                    "segmentation-v1", "candidate-pool-action-" + "8" * 64,
                    "seeded-closed-ranking", episode_id,
                    "controller-lease-" + "0" * 64, "8" * 64, report.ref, report.sha256,
                ),
            )
            store._connection.commit()
            request = directive(
                episode_id,
                expected_revision=4,
                evidence_refs=[report.ref],
            )
            committed = handle_request(
                store, {"version": 1, "method": "directive", "params": request}
            )
            replayed = handle_request(
                store, {"version": 1, "method": "directive", "params": request}
            )
            rejected = handle_request(
                store,
                {
                    "version": 1,
                    "method": "directive",
                    "params": {**request, "workflow": ["materialize", "screen"]},
                },
            )
        self.assertTrue(committed["ok"])
        self.assertEqual(committed["result"], replayed["result"])
        self.assertEqual(committed["result"]["operation"], "continue")
        self.assertEqual(committed["result"]["next_action"], "open_episode")
        self.assertFalse(rejected["ok"])
        self.assertEqual(rejected["error"]["code"], "INVALID_REQUEST")


    def test_goal_completion_authorization_round_trip_and_field_rejection(self) -> None:
        with StudyStore(":memory:") as store:
            settlement = complete_promotion(store)
            authorized = handle_request(
                store,
                {
                    "version": 1,
                    "method": "goal_completion_authorization",
                    "params": completion_authorization(),
                },
            )
            rejected = handle_request(
                store,
                {
                    "version": 1,
                    "method": "goal_completion_authorization",
                    "params": {**completion_authorization(), "study_id": "segmentation-v1"},
                },
            )
            observed = handle_request(
                store,
                {
                    "version": 1,
                    "method": "observe",
                    "params": {"study_id": "segmentation-v1", **controller_context()},
                },
            )
        self.assertTrue(authorized["ok"])
        self.assertEqual(
            authorized["result"], settlement["completion_certificate"]
        )
        self.assertFalse(rejected["ok"])
        self.assertEqual(rejected["error"]["code"], "INVALID_REQUEST")
        self.assertTrue(observed["ok"])
        self.assertEqual(observed["result"]["schema_version"], 12)
        self.assertEqual(
            observed["result"]["completion_certificate"],
            settlement["completion_certificate"],
        )
        self.assertNotIn("harness_session_id", json.dumps(authorized))

    def test_gate_round_trip_and_unknown_field_rejection(self) -> None:
        with StudyStore(":memory:") as store:
            candidate, selection = complete_selection(store)
            request = gate(
                str(candidate["candidate_id"]),
                evidence_refs=[selection["evidence_ref"]],
            )
            prepared = handle_request(
                store,
                {"version": 1, "method": "gate", "params": request},
            )
            replayed = handle_request(
                store,
                {"version": 1, "method": "gate", "params": request},
            )
            rejected = handle_request(
                store,
                {
                    "version": 1,
                    "method": "gate",
                    "params": {**request, "protected_path": "/tmp/secret.json"},
                },
            )
        self.assertTrue(prepared["ok"])
        self.assertEqual(prepared["result"], replayed["result"])
        self.assertEqual(prepared["result"]["operation"], "request_gate")
        self.assertEqual(prepared["result"]["evaluation_scope"], "protected")
        self.assertNotIn("manifest", json.dumps(prepared["result"], ensure_ascii=False))
        self.assertFalse(rejected["ok"])
        self.assertEqual(rejected["error"]["code"], "INVALID_REQUEST")


if __name__ == "__main__":
    unittest.main()
