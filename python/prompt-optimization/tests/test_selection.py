from __future__ import annotations

import json
import unittest

from prompt_optimizer_kernel import KernelError, StudyStore
from prompt_optimizer_kernel.selection import SelectionCall, SelectionSample, score_selection_outputs
from test_store import bind, bootstrap_owned, controller_context, materialize, screen, seed, select


BASELINE_OUTPUT = json.dumps(
    {
        "outputs": [
            {"sample_id": "selection-target-1", "segments": ["华为mate60pro", "手机壳"]},
            {"sample_id": "selection-guard-1", "segments": ["苹果手机", "充电器"]},
        ]
    },
    ensure_ascii=False,
)
CANDIDATE_OUTPUT = json.dumps(
    {
        "outputs": [
            {"sample_id": "selection-target-1", "segments": ["华为", "mate60pro", "手机壳"]},
            {"sample_id": "selection-guard-1", "segments": ["苹果手机", "充电器"]},
        ]
    },
    ensure_ascii=False,
)


def complete_screen_after_existing_lease(store: StudyStore) -> dict[str, object]:
    candidate = store.commit_experiment(materialize())
    prepared = store.commit_experiment(screen(str(candidate["candidate_id"])))
    store.bind_evaluation_job(bind(str(prepared["evaluation_run_id"])))
    worker = store.run_screen_evaluation("segmentation-v1", str(prepared["evaluation_run_id"]))
    store.settle_evaluation(
        {
            "study_id": "segmentation-v1",
            "evaluation_run_id": prepared["evaluation_run_id"],
            "attempt": 1,
            "job_id": "prompt-optimization-evaluation-1",
            "outcome": "completed",
        }
    )
    return candidate


def complete_screen(store: StudyStore) -> dict[str, object]:
    bootstrap_owned(store)
    return complete_screen_after_existing_lease(store)


def worker_request(
    run_id: str,
    *,
    attempt: int = 1,
    job_id: str = "prompt-optimization-evaluation-2",
) -> dict[str, object]:
    return {
        "study_id": "segmentation-v1",
        "evaluation_run_id": run_id,
        "attempt": attempt,
        "job_id": job_id,
    }


class SelectionScoringTest(unittest.TestCase):
    def test_boundary_f1_aggregates_target_guard_and_signed_delta(self) -> None:
        with StudyStore(":memory:") as store:
            samples = [
                SelectionSample("target", "abcd", ("ab", "cd"), "cluster-model-suffix"),
                SelectionSample("guard", "wxyz", ("wx", "yz"), None),
            ]
            result = score_selection_outputs(
                store.artifacts,
                evaluation_run_id="evaluation-run-" + "1" * 64,
                candidate_id="candidate-" + "2" * 64,
                checkpoint_sha256="3" * 64,
                candidate_sha256="4" * 64,
                manifest_sha256="5" * 64,
                target_cluster_ids=["cluster-model-suffix"],
                samples=samples,
                calls=[
                    SelectionCall(
                        "evaluation-call-" + "6" * 64,
                        "baseline",
                        1,
                        json.dumps({"outputs": [
                            {"sample_id": "target", "segments": ["abcd"]},
                            {"sample_id": "guard", "segments": ["wx", "yz"]},
                        ]}),
                    ),
                    SelectionCall(
                        "evaluation-call-" + "7" * 64,
                        "candidate",
                        1,
                        json.dumps({"outputs": [
                            {"sample_id": "target", "segments": ["ab", "cd"]},
                            {"sample_id": "guard", "segments": ["wxyz"]},
                        ]}),
                    ),
                ],
                repeat_count=1,
            )
            self.assertEqual(result.metrics["target_delta_f1_bps"], 10_000)
            self.assertEqual(result.metrics["guard_delta_f1_bps"], -10_000)
            self.assertEqual(result.metrics["overall_delta_f1_bps"], 0)
            self.assertEqual(result.metrics["target_sample_count"], 1)
            self.assertEqual(result.metrics["guard_sample_count"], 1)

    def test_scoring_rejects_missing_target_or_guard_coverage(self) -> None:
        calls = [
            SelectionCall(
                "evaluation-call-" + "6" * 64,
                "baseline",
                1,
                json.dumps({"outputs": [{"sample_id": "only", "segments": ["ab", "cd"]}]}),
            ),
            SelectionCall(
                "evaluation-call-" + "7" * 64,
                "candidate",
                1,
                json.dumps({"outputs": [{"sample_id": "only", "segments": ["ab", "cd"]}]}),
            ),
        ]
        with StudyStore(":memory:") as store:
            for target_cluster_ids, cluster_id in [([], None), (["target"], "target")]:
                with self.subTest(target_cluster_ids=target_cluster_ids):
                    with self.assertRaises(KernelError) as raised:
                        score_selection_outputs(
                            store.artifacts,
                            evaluation_run_id="evaluation-run-" + "1" * 64,
                            candidate_id="candidate-" + "2" * 64,
                            checkpoint_sha256="3" * 64,
                            candidate_sha256="4" * 64,
                            manifest_sha256="5" * 64,
                            target_cluster_ids=target_cluster_ids,
                            samples=[SelectionSample("only", "abcd", ("ab", "cd"), cluster_id)],
                            calls=calls,
                            repeat_count=1,
                        )
                    self.assertEqual(raised.exception.code, "SELECTION_MANIFEST_INVALID")

    def test_malformed_missing_and_duplicate_sample_ids_are_rejected(self) -> None:
        samples = [
            SelectionSample("target", "abcd", ("ab", "cd"), "cluster-model-suffix"),
            SelectionSample("guard", "wxyz", ("wx", "yz"), None),
        ]
        cases = [
            "not-json",
            json.dumps({"outputs": []}),
            json.dumps({"outputs": [
                {"sample_id": "target", "segments": ["ab", "cd"]},
                {"sample_id": "target", "segments": ["ab", "cd"]},
                {"sample_id": "guard", "segments": ["wx", "yz"]},
            ]}),
        ]
        for output in cases:
            with self.subTest(output=output), StudyStore(":memory:") as store:
                with self.assertRaises(KernelError) as raised:
                    score_selection_outputs(
                        store.artifacts,
                        evaluation_run_id="evaluation-run-" + "1" * 64,
                        candidate_id="candidate-" + "2" * 64,
                        checkpoint_sha256="3" * 64,
                        candidate_sha256="4" * 64,
                        manifest_sha256="5" * 64,
                        target_cluster_ids=["cluster-model-suffix"],
                        samples=samples,
                        calls=[
                            SelectionCall("evaluation-call-" + "6" * 64, "baseline", 1, output),
                            SelectionCall(
                                "evaluation-call-" + "7" * 64,
                                "candidate",
                                1,
                                json.dumps({"outputs": [
                                    {"sample_id": "target", "segments": ["ab", "cd"]},
                                    {"sample_id": "guard", "segments": ["wx", "yz"]},
                                ]}),
                            ),
                        ],
                        repeat_count=1,
                    )
                self.assertEqual(raised.exception.code, "EVALUATION_OUTPUT_INVALID")


class SelectionEvaluationStoreTest(unittest.TestCase):
    def _prepared(self, store: StudyStore) -> tuple[dict[str, object], dict[str, object]]:
        candidate = complete_screen(store)
        prepared = store.commit_experiment(select(str(candidate["candidate_id"])))
        return candidate, prepared

    def test_selection_requires_successful_screen(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            candidate = store.commit_experiment(materialize())
            with self.assertRaises(KernelError) as raised:
                store.commit_experiment(
                    select(str(candidate["candidate_id"]), expected_revision=5)
                )
            self.assertEqual(raised.exception.code, "EVALUATION_PREREQUISITE_MISSING")
            self.assertEqual(store.observe("segmentation-v1")["revision"], 5)

    def test_selection_reserves_all_resources_scores_and_hides_private_data(self) -> None:
        with StudyStore(":memory:") as store:
            candidate, prepared = self._prepared(store)
            self.assertEqual(prepared["evaluation_scope"], "selection")
            self.assertEqual(prepared["evaluation_profile"], "selection-v1")
            self.assertEqual(
                prepared["budgets"],
                [
                    {"name": "episodes", "reserved": 1, "remaining": 4},
                    {"name": "model_calls", "reserved": 2, "remaining": 18},
                    {"name": "selection_samples", "reserved": 4, "remaining": 96},
                ],
            )
            running = store.bind_evaluation_job(
                bind(
                    str(prepared["evaluation_run_id"]),
                    job_id="prompt-optimization-evaluation-2",
                )
            )
            work = store.evaluation_work(worker_request(str(prepared["evaluation_run_id"])))
            self.assertEqual(work["evaluator_provider"], "mock-provider")
            self.assertEqual(work["evaluator_model"], "mock-model")
            self.assertEqual([call["arm"] for call in work["calls"]], ["baseline", "candidate"])
            self.assertNotIn("expected_segments", json.dumps(work, ensure_ascii=False))
            for call in work["calls"]:
                store.record_evaluation_call(
                    {
                        **worker_request(str(prepared["evaluation_run_id"])),
                        "call_id": call["call_id"],
                        "output_text": BASELINE_OUTPUT if call["arm"] == "baseline" else CANDIDATE_OUTPUT,
                    }
                )
            worker = store.score_selection_evaluation(
                worker_request(str(prepared["evaluation_run_id"]))
            )
            self.assertEqual(worker["metrics"]["target_delta_f1_bps"], 3333)
            self.assertEqual(worker["metrics"]["guard_delta_f1_bps"], 0)
            self.assertEqual(worker["metrics"]["overall_delta_f1_bps"], 1666)
            settled = store.settle_evaluation(
                {
                    "study_id": "segmentation-v1",
                    "evaluation_run_id": prepared["evaluation_run_id"],
                    "attempt": 1,
                    "job_id": "prompt-optimization-evaluation-2",
                    "outcome": "completed",
                }
            )
            self.assertEqual(settled["status"], "completed")
            self.assertEqual([item["committed"] for item in settled["budgets"]], [1, 2, 4])
            observed = store.observe("segmentation-v1", 9, **controller_context())
            encoded = json.dumps(observed, ensure_ascii=False)
            self.assertNotIn("华为mate60pro手机壳", encoded)
            self.assertNotIn(BASELINE_OUTPUT, encoded)
            self.assertEqual(observed["evaluations"][1]["evaluation_scope"], "selection")
            self.assertEqual(observed["evaluations"][1]["aggregate_metrics"], worker["metrics"])
            counters = {item["name"]: item for item in observed["budget"]["counters"]}
            self.assertEqual(counters["episodes"]["used"], 4)
            self.assertEqual(counters["model_calls"]["used"], 2)
            self.assertEqual(counters["selection_samples"]["used"], 4)
            self.assertEqual(running["job_id"], "prompt-optimization-evaluation-2")
            self.assertEqual(observed["frontier"]["candidates"][0]["candidate_id"], candidate["candidate_id"])

    def test_completed_settlement_requires_the_complete_durable_call_set(self) -> None:
        with StudyStore(":memory:") as store:
            _candidate, prepared = self._prepared(store)
            run_id = str(prepared["evaluation_run_id"])
            store.bind_evaluation_job(
                bind(run_id, job_id="prompt-optimization-evaluation-2")
            )
            with self.assertRaises(KernelError) as raised:
                store.settle_evaluation(
                    {
                        "study_id": "segmentation-v1",
                        "evaluation_run_id": run_id,
                        "attempt": 1,
                        "job_id": "prompt-optimization-evaluation-2",
                        "outcome": "completed",
                    }
                )
            self.assertEqual(raised.exception.code, "EVALUATION_CALL_SET_INCOMPLETE")
            observed = store.observe("segmentation-v1")
            self.assertEqual(observed["state"], "job_running")
            self.assertEqual(observed["evaluations"][1]["status"], "running")

    def test_completed_settlement_rejects_caller_supplied_metrics_without_mutation(self) -> None:
        with StudyStore(":memory:") as store:
            _candidate, prepared = self._prepared(store)
            run_id = str(prepared["evaluation_run_id"])
            store.bind_evaluation_job(
                bind(run_id, job_id="prompt-optimization-evaluation-2")
            )
            with self.assertRaises(KernelError) as raised:
                store.settle_evaluation(
                    {
                        "study_id": "segmentation-v1",
                        "evaluation_run_id": run_id,
                        "attempt": 1,
                        "job_id": "prompt-optimization-evaluation-2",
                        "outcome": "completed",
                        "metrics": {"forged_success_bps": 10_000},
                    }
                )
            self.assertEqual(raised.exception.code, "EVALUATION_RESULT_INVALID")
            observed = store.observe("segmentation-v1")
            self.assertEqual(observed["revision"], 8)
            self.assertEqual(observed["state"], "job_running")
            self.assertEqual(observed["evaluations"][1]["status"], "running")

    def test_failed_selection_commits_completed_calls_and_releases_only_the_remainder(self) -> None:
        with StudyStore(":memory:") as store:
            _candidate, prepared = self._prepared(store)
            run_id = str(prepared["evaluation_run_id"])
            store.bind_evaluation_job(
                bind(run_id, job_id="prompt-optimization-evaluation-2")
            )
            baseline = store.evaluation_work(worker_request(run_id))["calls"][0]
            store.record_evaluation_call(
                {
                    **worker_request(run_id),
                    "call_id": baseline["call_id"],
                    "output_text": BASELINE_OUTPUT,
                }
            )
            settled = store.settle_evaluation(
                {
                    "study_id": "segmentation-v1",
                    "evaluation_run_id": run_id,
                    "attempt": 1,
                    "job_id": "prompt-optimization-evaluation-2",
                    "outcome": "failed",
                    "reason_code": "WORKER_FAILED",
                }
            )
            self.assertEqual(
                settled["budgets"],
                [
                    {"name": "episodes", "committed": 0, "released": 1, "remaining": 5},
                    {"name": "model_calls", "committed": 1, "released": 1, "remaining": 19},
                    {"name": "selection_samples", "committed": 2, "released": 2, "remaining": 98},
                ],
            )
            observed = store.observe("segmentation-v1")
            budgets = {
                budget["name"]: budget for budget in observed["evaluations"][1]["budgets"]
            }
            self.assertEqual(budgets["episodes"]["status"], "released")
            self.assertEqual(budgets["model_calls"]["status"], "partially_committed")
            self.assertEqual(budgets["selection_samples"]["status"], "partially_committed")
            counters = {item["name"]: item for item in observed["budget"]["counters"]}
            self.assertEqual(counters["model_calls"]["used"], 1)
            self.assertEqual(counters["selection_samples"]["used"], 2)

    def test_selection_preparation_rejects_missing_guard_coverage(self) -> None:
        configured = seed()
        for sample in configured["selection_manifest"]["samples"]:
            sample["cluster_id"] = "cluster-model-suffix"
        with StudyStore(":memory:") as store:
            store.bootstrap(configured)
            store.commit_controller_lease({
                "study_id": "segmentation-v1",
                "expected_revision": 3,
                "idempotency_key": "human-acquire-1",
                "operation": "acquire",
                **controller_context(),
            })
            candidate = complete_screen_after_existing_lease(store)
            with self.assertRaises(KernelError) as raised:
                store.commit_experiment(select(str(candidate["candidate_id"])))
            self.assertEqual(raised.exception.code, "SELECTION_MANIFEST_INVALID")

    def test_shared_work_payload_stays_bounded_for_a_large_legal_manifest(self) -> None:
        configured = seed()
        large_prompt = "p" * 131_072
        configured["study"]["checkpoint_prompt"] = large_prompt
        configured["study"]["prompt_sha256"] = __import__("hashlib").sha256(
            large_prompt.encode("utf-8")
        ).hexdigest()
        configured["selection_manifest"]["samples"] = [
            {
                "sample_id": f"sample-{index}",
                "input": "x" * 6_000,
                "expected_segments": ["x" * 6_000],
                "cluster_id": "cluster-model-suffix" if index < 24 else None,
            }
            for index in range(48)
        ]
        with StudyStore(":memory:") as store:
            store.bootstrap(configured)
            store.commit_controller_lease({
                "study_id": "segmentation-v1",
                "expected_revision": 3,
                "idempotency_key": "human-acquire-1",
                "operation": "acquire",
                **controller_context(),
            })
            candidate = store.commit_experiment(
                materialize(candidate_prompt="q" * 131_072)
            )
            screened = store.commit_experiment(screen(str(candidate["candidate_id"])))
            store.bind_evaluation_job(bind(str(screened["evaluation_run_id"])))
            store.settle_evaluation(
                {
                    "study_id": "segmentation-v1",
                    "evaluation_run_id": screened["evaluation_run_id"],
                    "attempt": 1,
                    "job_id": "prompt-optimization-evaluation-1",
                    "outcome": "completed",
                }
            )
            selected = store.commit_experiment(select(str(candidate["candidate_id"])))
            store.bind_evaluation_job(
                bind(
                    str(selected["evaluation_run_id"]),
                    job_id="prompt-optimization-evaluation-2",
                )
            )
            work = store.evaluation_work(worker_request(str(selected["evaluation_run_id"])))
            encoded_size = len(json.dumps(work, ensure_ascii=False).encode("utf-8"))
            self.assertGreater(encoded_size, 262_144)
            self.assertLessEqual(encoded_size, 2_097_152)
            self.assertNotIn("system_prompt", work["calls"][0])
            self.assertNotIn("user_prompt", work["calls"][0])

    def test_recovery_reuses_call_results_and_does_not_reserve_again(self) -> None:
        with StudyStore(":memory:") as store:
            _candidate, prepared = self._prepared(store)
            run_id = str(prepared["evaluation_run_id"])
            store.bind_evaluation_job(bind(run_id, job_id="prompt-optimization-evaluation-2"))
            work = store.evaluation_work(worker_request(run_id))
            baseline = work["calls"][0]
            store.record_evaluation_call(
                {
                    **worker_request(run_id),
                    "call_id": baseline["call_id"],
                    "output_text": BASELINE_OUTPUT,
                }
            )
            recovered = store.recover_evaluation(
                {
                    "study_id": "segmentation-v1",
                    "expected_revision": 8,
                    "idempotency_key": "recover-selection-1",
                    "evaluation_run_id": run_id,
                    "rationale": "Resume the durable Selection Run after its prior Harness Job disappeared.",
                    **controller_context(),
                }
            )
            self.assertEqual(recovered["attempt"], 2)
            self.assertEqual(recovered["budgets"], prepared["budgets"])
            store.bind_evaluation_job(
                bind(run_id, attempt=2, job_id="prompt-optimization-evaluation-3")
            )
            resumed_work = store.evaluation_work(
                worker_request(
                    run_id,
                    attempt=2,
                    job_id="prompt-optimization-evaluation-3",
                )
            )
            self.assertEqual(len(resumed_work["calls"]), 1)
            self.assertEqual(resumed_work["calls"][0]["arm"], "candidate")
            calls = store._connection.execute(
                "SELECT call_id, created_attempt FROM evaluation_call_results"
            ).fetchall()
            self.assertEqual([(row["call_id"], row["created_attempt"]) for row in calls], [(baseline["call_id"], 1)])
            counters = {item["name"]: item for item in store.observe("segmentation-v1")["budget"]["counters"]}
            self.assertEqual(counters["episodes"]["reserved"], 1)
            self.assertEqual(counters["model_calls"]["used"], 1)
            self.assertEqual(counters["model_calls"]["reserved"], 1)
            self.assertEqual(counters["selection_samples"]["used"], 2)
            self.assertEqual(counters["selection_samples"]["reserved"], 2)

    def test_selection_rejects_manifest_row_drift_before_preparation(self) -> None:
        with StudyStore(":memory:") as store:
            candidate = complete_screen(store)
            store._connection.execute(
                """
                UPDATE selection_samples SET input_text = ?
                WHERE study_id = ? AND sample_id = ?
                """,
                ("tampered-selection-input", "segmentation-v1", "selection-target-1"),
            )
            store._connection.commit()
            with self.assertRaises(KernelError) as raised:
                store.commit_experiment(select(str(candidate["candidate_id"])))
            self.assertEqual(raised.exception.code, "ARTIFACT_INTEGRITY_ERROR")
            self.assertEqual(store.observe("segmentation-v1")["revision"], 7)

    def test_selection_rechecks_frozen_manifest_before_private_work(self) -> None:
        with StudyStore(":memory:") as store:
            _candidate, prepared = self._prepared(store)
            run_id = str(prepared["evaluation_run_id"])
            store.bind_evaluation_job(
                bind(run_id, job_id="prompt-optimization-evaluation-2")
            )
            store._connection.execute(
                """
                UPDATE selection_samples SET expected_segments_json = ?
                WHERE study_id = ? AND sample_id = ?
                """,
                ("not-json", "segmentation-v1", "selection-target-1"),
            )
            store._connection.commit()
            with self.assertRaises(KernelError) as raised:
                store.evaluation_work(worker_request(run_id))
            self.assertEqual(raised.exception.code, "ARTIFACT_INTEGRITY_ERROR")

    def test_selection_rejects_missing_manifest_artifact_metadata_stably(self) -> None:
        with StudyStore(":memory:") as store:
            candidate = complete_screen(store)
            manifest_ref = store._connection.execute(
                "SELECT manifest_ref FROM selection_manifests WHERE study_id = ?",
                ("segmentation-v1",),
            ).fetchone()["manifest_ref"]
            store._connection.commit()
            store._connection.execute("PRAGMA foreign_keys = OFF")
            store._connection.execute(
                "DELETE FROM artifact_objects WHERE ref = ?",
                (manifest_ref,),
            )
            store._connection.commit()
            store._connection.execute("PRAGMA foreign_keys = ON")
            with self.assertRaises(KernelError) as raised:
                store.commit_experiment(select(str(candidate["candidate_id"])))
            self.assertEqual(raised.exception.code, "ARTIFACT_INTEGRITY_ERROR")
            self.assertEqual(store.observe("segmentation-v1")["revision"], 7)

    def test_selection_budget_failure_is_atomic(self) -> None:
        configured = seed()
        configured["budgets"][2] = {"name": "model_calls", "hard_limit": 1, "used": 0}
        with StudyStore(":memory:") as store:
            store.bootstrap(configured)
            store.commit_controller_lease({
                "study_id": "segmentation-v1",
                "expected_revision": 3,
                "idempotency_key": "human-acquire-1",
                "operation": "acquire",
                **controller_context(),
            })
            candidate = complete_screen_after_existing_lease(store)
            with self.assertRaises(KernelError) as raised:
                store.commit_experiment(select(str(candidate["candidate_id"])))
            self.assertEqual(raised.exception.code, "BUDGET_EXHAUSTED")
            self.assertEqual(
                store._connection.execute("SELECT COUNT(*) FROM budget_reservations").fetchone()[0],
                1,
            )


if __name__ == "__main__":
    unittest.main()
