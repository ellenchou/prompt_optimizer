from __future__ import annotations

import hashlib
import json
import sqlite3
import unittest

from prompt_optimizer_kernel import KernelError, StudyStore
from prompt_optimizer_kernel.selection import SelectionCall, SelectionSample, score_selection_outputs
from test_store import (
    bind,
    bootstrap_owned,
    controller_context,
    directive,
    evaluate_finalist,
    evaluator_metadata,
    materialize,
    open_episode,
    screen,
    seed,
    select,
    select_candidates,
    select_finalist,
)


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

DEV_BASELINE_OUTPUT = json.dumps(
    {
        "outputs": [
            {"sample_id": "dev-target-1", "segments": ["小米14ultra", "保护壳"]},
            {"sample_id": "dev-guard-1", "segments": ["三星手机", "数据线"]},
        ]
    },
    ensure_ascii=False,
)
DEV_CANDIDATE_OUTPUT = json.dumps(
    {
        "outputs": [
            {"sample_id": "dev-target-1", "segments": ["小米", "14ultra", "保护壳"]},
            {"sample_id": "dev-guard-1", "segments": ["三星手机", "数据线"]},
        ]
    },
    ensure_ascii=False,
)


def complete_screen_after_existing_lease(store: StudyStore) -> dict[str, object]:
    candidate = store.commit_experiment(materialize())
    prepared = store.commit_experiment(screen(str(candidate["candidate_id"])))
    store.bind_evaluation_job(bind(str(prepared["evaluation_run_id"])))
    store.run_screen_evaluation("segmentation-v1", str(prepared["evaluation_run_id"]))
    first_screen = store.settle_evaluation(
        {
            "study_id": "segmentation-v1",
            "evaluation_run_id": prepared["evaluation_run_id"],
            "attempt": 1,
            "job_id": "prompt-optimization-evaluation-1",
            "outcome": "completed",
        }
    )
    second = store.commit_experiment(materialize(
        expected_revision=7,
        idempotency_key="agent-candidate-selection-second",
        candidate_prompt=(
            "Split recognized product brands from model identifiers while preserving "
            "complete accessory noun compounds and conservative guard behavior."
        ),
    ))
    second_prepared = store.commit_experiment(screen(
        str(second["candidate_id"]),
        expected_revision=8,
        idempotency_key="agent-screen-selection-second",
    ))
    second_job_id = "prompt-optimization-evaluation-101"
    store.bind_evaluation_job(bind(str(second_prepared["evaluation_run_id"]), job_id=second_job_id))
    store.run_screen_evaluation("segmentation-v1", str(second_prepared["evaluation_run_id"]))
    second_screen = store.settle_evaluation(
        {
            "study_id": "segmentation-v1",
            "evaluation_run_id": second_prepared["evaluation_run_id"],
            "attempt": 1,
            "job_id": second_job_id,
            "outcome": "completed",
        }
    )
    store.commit_experiment(select_candidates(
        str(candidate["episode_id"]),
        expected_revision=10,
        idempotency_key="agent-select-candidates-selection",
        evidence_refs=[first_screen["evidence_ref"], second_screen["evidence_ref"]],
    ))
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


PROTECTED_BASELINE_OUTPUT = json.dumps(
    {
        "outputs": [
            {"sample_id": "protected-target-1", "segments": ["TOP_SECRET_PROTECTED_SAMPLE"]},
            {"sample_id": "protected-guard-1", "segments": ["HIDDEN_GUARD", "_SAMPLE"]},
        ]
    },
    ensure_ascii=False,
)
PROTECTED_CANDIDATE_OUTPUT = json.dumps(
    {
        "outputs": [
            {"sample_id": "protected-target-1", "segments": ["TOP_SECRET", "_PROTECTED_SAMPLE"]},
            {"sample_id": "protected-guard-1", "segments": ["HIDDEN_GUARD", "_SAMPLE"]},
        ]
    },
    ensure_ascii=False,
)
GOAL_OBJECTIVE_SHA256 = hashlib.sha256(
    b"Run the governed Prompt Optimization funnel."
).hexdigest()


def completion_authorization(**overrides: object) -> dict[str, object]:
    request: dict[str, object] = {
        "harness_session_id": "session-main",
        "goal_id": "goal-main",
        "goal_phase": "active",
        "goal_objective_sha256": GOAL_OBJECTIVE_SHA256,
    }
    request.update(overrides)
    return request


PROTECTED_REGRESSING_OUTPUT = json.dumps(
    {
        "outputs": [
            {"sample_id": "protected-target-1", "segments": ["TOP_SECRET_PROTECTED_SAMPLE"]},
            {"sample_id": "protected-guard-1", "segments": ["HIDDEN_GUARD_SAMPLE"]},
        ]
    },
    ensure_ascii=False,
)


def complete_selection(
    store: StudyStore,
    *,
    candidate_output: str = CANDIDATE_OUTPUT,
) -> tuple[dict[str, object], dict[str, object]]:
    bootstrap_owned(store)
    return complete_selection_after_existing_lease(store, candidate_output=candidate_output)


def gate(candidate_id: str, expected_revision: int = 18, **overrides: object) -> dict[str, object]:
    request: dict[str, object] = {
        "study_id": "segmentation-v1",
        "expected_revision": expected_revision,
        "idempotency_key": "agent-gate-1",
        "candidate_id": candidate_id,
        "evidence_refs": [artifact_ref for artifact_ref in ["artifact:sha256:" + "b" * 64]],
        "rationale": "Request protected validation for the sole gate-ready finalist.",
        **evaluator_metadata(temperature=None),
        "goal_objective_sha256": GOAL_OBJECTIVE_SHA256,
        **controller_context(),
    }
    request.update(overrides)
    return request



def prepare_finalist_after_existing_lease(
    store: StudyStore,
    *,
    candidate_output: str = CANDIDATE_OUTPUT,
) -> tuple[dict[str, object], dict[str, object], list[str]]:
    candidate = complete_screen_after_existing_lease(store)
    candidates = store._connection.execute(
        "SELECT candidate_id FROM candidates WHERE study_id = ? ORDER BY candidate_ordinal",
        ("segmentation-v1",),
    ).fetchall()
    selection_evidence_refs: list[str] = []
    for index, row in enumerate(candidates):
        prepared = store.commit_experiment(select(
            str(row["candidate_id"]),
            expected_revision=11 + index * 2,
            idempotency_key=f"agent-selection-{index + 1}",
        ))
        run_id = str(prepared["evaluation_run_id"])
        job_id = f"prompt-optimization-evaluation-{index + 2}"
        request = worker_request(run_id, job_id=job_id)
        store.bind_evaluation_job(bind(run_id, job_id=job_id))
        work = store.evaluation_work(request)
        for call in work["calls"]:
            store.record_evaluation_call(
                {
                    **request,
                    "call_id": call["call_id"],
                    "output_text": BASELINE_OUTPUT if call["arm"] == "baseline" else candidate_output,
                }
            )
        settlement = store.settle_evaluation({**request, "outcome": "completed"})
        selection_evidence_refs.append(str(settlement["evidence_ref"]))

    finalist = store.commit_experiment(select_finalist(
        str(candidate["episode_id"]),
        expected_revision=15,
        evidence_refs=selection_evidence_refs,
    ))
    return candidate, finalist, selection_evidence_refs

def complete_selection_after_existing_lease(
    store: StudyStore,
    *,
    candidate_output: str = CANDIDATE_OUTPUT,
) -> tuple[dict[str, object], dict[str, object]]:
    candidate, finalist, selection_evidence_refs = prepare_finalist_after_existing_lease(
        store,
        candidate_output=candidate_output,
    )
    finalist_id = str(finalist["finalist_candidate_id"])
    prepared = store.commit_experiment(evaluate_finalist(
        finalist_id,
        expected_revision=16,
        evidence_refs=[finalist["report_ref"], *selection_evidence_refs],
    ))
    run_id = str(prepared["evaluation_run_id"])
    job_id = "prompt-optimization-evaluation-4"
    request = worker_request(run_id, job_id=job_id)
    store.bind_evaluation_job(bind(run_id, job_id=job_id))
    work = store.evaluation_work(request)
    for call in work["calls"]:
        store.record_evaluation_call(
            {
                **request,
                "call_id": call["call_id"],
                "output_text": DEV_BASELINE_OUTPUT if call["arm"] == "baseline" else DEV_CANDIDATE_OUTPUT,
            }
        )
    settlement = store.settle_evaluation({**request, "outcome": "completed"})
    return {"candidate_id": finalist_id}, settlement


class EvaluatorEvidenceAuthorityTest(unittest.TestCase):
    def test_selection_rejects_advisory_evidence_backend(self) -> None:
        with StudyStore(":memory:") as store:
            candidate = complete_screen(store)
            with self.assertRaises(KernelError) as raised:
                store.commit_experiment(select(
                    str(candidate["candidate_id"]),
                    expected_revision=11,
                    idempotency_key="advisory-selection",
                    **evaluator_metadata(
                        backend_id="online_evaluator",
                        evidence_grade="advisory",
                    ),
                ))
            self.assertEqual(raised.exception.code, "EVALUATOR_EVIDENCE_INSUFFICIENT")

    def test_development_rejects_advisory_evidence_backend(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            _candidate, finalist, evidence_refs = prepare_finalist_after_existing_lease(store)
            finalist_id = str(finalist["finalist_candidate_id"])
            with self.assertRaises(KernelError) as raised:
                store.commit_experiment(evaluate_finalist(
                    finalist_id,
                    expected_revision=16,
                    idempotency_key="advisory-development",
                    evidence_refs=[finalist["report_ref"], *evidence_refs],
                    **evaluator_metadata(
                        backend_id="online_evaluator",
                        evidence_grade="advisory",
                    ),
                ))
            self.assertEqual(raised.exception.code, "EVALUATOR_EVIDENCE_INSUFFICIENT")

    def test_protected_gate_rejects_advisory_evidence_backend(self) -> None:
        with StudyStore(":memory:") as store:
            candidate, selection = complete_selection(store)
            with self.assertRaises(KernelError) as raised:
                store.request_gate(gate(
                    str(candidate["candidate_id"]),
                    evidence_refs=[selection["evidence_ref"]],
                    **evaluator_metadata(
                        backend_id="online_evaluator",
                        evidence_grade="advisory",
                        temperature=None,
                    ),
                ))
            self.assertEqual(raised.exception.code, "EVALUATOR_EVIDENCE_INSUFFICIENT")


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
        prepared = store.commit_experiment(select(
            str(candidate["candidate_id"]), expected_revision=11
        ))
        return candidate, prepared

    def test_selection_requires_successful_screen_after_shortlisting(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            candidate = store.commit_experiment(materialize())
            store._connection.execute(
                "UPDATE episodes SET status = 'selection' WHERE study_id = ? AND episode_id = ?",
                ("segmentation-v1", candidate["episode_id"]),
            )
            store._connection.execute(
                "UPDATE candidates SET status = 'shortlisted' WHERE study_id = ? AND candidate_id = ?",
                ("segmentation-v1", candidate["candidate_id"]),
            )
            store._connection.commit()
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
                    {"name": "episodes", "reserved": 1, "remaining": 3},
                    {"name": "model_calls", "reserved": 6, "remaining": 26},
                    {"name": "selection_samples", "reserved": 12, "remaining": 88},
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
            self.assertEqual(
                [call["arm"] for call in work["calls"]],
                ["baseline", "candidate", "baseline", "candidate", "baseline", "candidate"],
            )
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
            self.assertEqual([item["committed"] for item in settled["budgets"]], [1, 6, 12])
            observed = store.observe("segmentation-v1", 13, **controller_context())
            encoded = json.dumps(observed, ensure_ascii=False)
            self.assertNotIn("华为mate60pro手机壳", encoded)
            self.assertNotIn(BASELINE_OUTPUT, encoded)
            self.assertEqual(observed["evaluations"][2]["evaluation_scope"], "selection")
            self.assertEqual(observed["evaluations"][2]["aggregate_metrics"], worker["metrics"])
            counters = {item["name"]: item for item in observed["budget"]["counters"]}
            self.assertEqual(counters["episodes"]["used"], 5)
            self.assertEqual(counters["model_calls"]["used"], 6)
            self.assertEqual(counters["selection_samples"]["used"], 12)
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
            self.assertEqual(observed["evaluations"][2]["status"], "running")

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
            self.assertEqual(observed["revision"], 12)
            self.assertEqual(observed["state"], "job_running")
            self.assertEqual(observed["evaluations"][2]["status"], "running")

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
                    {"name": "episodes", "committed": 0, "released": 1, "remaining": 4},
                    {"name": "model_calls", "committed": 1, "released": 5, "remaining": 31},
                    {"name": "selection_samples", "committed": 2, "released": 10, "remaining": 98},
                ],
            )
            observed = store.observe("segmentation-v1")
            budgets = {
                budget["name"]: budget for budget in observed["evaluations"][2]["budgets"]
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
                store.commit_experiment(select(
                    str(candidate["candidate_id"]), expected_revision=11
                ))
            self.assertEqual(raised.exception.code, "SELECTION_MANIFEST_INVALID")

    def test_shared_work_payload_stays_bounded_for_a_large_legal_manifest(self) -> None:
        configured = seed()
        large_prompt = "p" * 131_072
        configured["study"]["checkpoint_prompt"] = large_prompt
        configured["study"]["prompt_sha256"] = __import__("hashlib").sha256(
            large_prompt.encode("utf-8")
        ).hexdigest()
        for budget in configured["budgets"]:
            if budget["name"] == "selection_samples":
                budget["hard_limit"] = 1_000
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
            candidate = complete_screen_after_existing_lease(store)
            selected = store.commit_experiment(select(
                str(candidate["candidate_id"]), expected_revision=11
            ))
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
                    "expected_revision": 12,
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
            self.assertEqual(len(resumed_work["calls"]), 5)
            self.assertEqual(resumed_work["calls"][0]["arm"], "candidate")
            calls = store._connection.execute(
                "SELECT call_id, created_attempt FROM evaluation_call_results"
            ).fetchall()
            self.assertEqual([(row["call_id"], row["created_attempt"]) for row in calls], [(baseline["call_id"], 1)])
            counters = {item["name"]: item for item in store.observe("segmentation-v1")["budget"]["counters"]}
            self.assertEqual(counters["episodes"]["reserved"], 1)
            self.assertEqual(counters["model_calls"]["used"], 1)
            self.assertEqual(counters["model_calls"]["reserved"], 5)
            self.assertEqual(counters["selection_samples"]["used"], 2)
            self.assertEqual(counters["selection_samples"]["reserved"], 10)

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
                store.commit_experiment(select(
                    str(candidate["candidate_id"]), expected_revision=11
                ))
            self.assertEqual(raised.exception.code, "ARTIFACT_INTEGRITY_ERROR")
            self.assertEqual(store.observe("segmentation-v1")["revision"], 11)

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
                store.commit_experiment(select(
                    str(candidate["candidate_id"]), expected_revision=11
                ))
            self.assertEqual(raised.exception.code, "ARTIFACT_INTEGRITY_ERROR")
            self.assertEqual(store.observe("segmentation-v1")["revision"], 11)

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
                store.commit_experiment(select(
                    str(candidate["candidate_id"]), expected_revision=11
                ))
            self.assertEqual(raised.exception.code, "BUDGET_EXHAUSTED")
            self.assertEqual(
                store._connection.execute("SELECT COUNT(*) FROM budget_reservations").fetchone()[0],
                2,
            )


class ProtectedGateStoreTest(unittest.TestCase):
    def _prepared(self, store: StudyStore) -> tuple[dict[str, object], dict[str, object]]:
        candidate, selection = complete_selection(store)
        prepared = store.request_gate(
            gate(
                str(candidate["candidate_id"]),
                evidence_refs=[selection["evidence_ref"]],
            )
        )
        return candidate, prepared

    def _record_protected_outputs(
        self,
        store: StudyStore,
        prepared: dict[str, object],
        *,
        candidate_output: str = PROTECTED_CANDIDATE_OUTPUT,
    ) -> None:
        run_id = str(prepared["evaluation_run_id"])
        store.bind_evaluation_job(
            bind(run_id, job_id="prompt-optimization-evaluation-6")
        )
        work = store.evaluation_work(
            worker_request(run_id, job_id="prompt-optimization-evaluation-6")
        )
        self.assertEqual(work["evaluation_scope"], "protected")
        self.assertNotIn("expected_segments", json.dumps(work, ensure_ascii=False))
        self.assertEqual(work["protected_manifest"]["sample_count"], 2)
        for call in work["calls"]:
            store.record_evaluation_call(
                {
                    **worker_request(run_id, job_id="prompt-optimization-evaluation-6"),
                    "call_id": call["call_id"],
                    "output_text": (
                        PROTECTED_BASELINE_OUTPUT
                        if call["arm"] == "baseline"
                        else candidate_output
                    ),
                }
            )

    def test_gate_pass_atomically_promotes_and_redacts_protected_facts(self) -> None:
        with StudyStore(":memory:") as store:
            candidate, prepared = self._prepared(store)
            self.assertEqual(prepared["evaluation_scope"], "protected")
            self.assertEqual(prepared["evaluation_profile"], "protected-v1")
            self.assertEqual(
                prepared["budgets"],
                [
                    {"name": "gate_requests", "reserved": 1, "remaining": 3},
                    {"name": "model_calls", "reserved": 6, "remaining": 8},
                    {"name": "protected_runs", "reserved": 1, "remaining": 3},
                ],
            )
            self._record_protected_outputs(store, prepared)
            settled = store.settle_evaluation(
                {
                    "study_id": "segmentation-v1",
                    "evaluation_run_id": prepared["evaluation_run_id"],
                    "attempt": 1,
                    "job_id": "prompt-optimization-evaluation-6",
                    "outcome": "completed",
                }
            )
            self.assertEqual(settled["gate_decision"]["decision"], "pass")
            self.assertEqual(
                settled["gate_decision"]["reason_code"],
                "PROTECTED_THRESHOLDS_MET",
            )
            self.assertTrue(settled["gate_decision"]["promoted"])
            certificate = settled["completion_certificate"]
            self.assertEqual(certificate["study_revision"], 20)
            self.assertEqual(certificate["candidate_id"], candidate["candidate_id"])
            self.assertEqual(
                certificate["evaluation_run_id"], prepared["evaluation_run_id"]
            )
            self.assertEqual(certificate["goal_id"], "goal-main")
            self.assertEqual(
                certificate["goal_objective_sha256"], GOAL_OBJECTIVE_SHA256
            )
            self.assertEqual(
                certificate["protected_decision_sha256"],
                settled["gate_decision"]["decision_hash"],
            )
            self.assertNotIn("harness_session_id", certificate)
            self.assertNotIn("metrics", settled)
            self.assertNotIn("evidence_ref", settled)
            observation = store.observe("segmentation-v1", 20, **controller_context())
            encoded = json.dumps(observation, ensure_ascii=False)
            self.assertEqual(observation["state"], "completed")
            self.assertEqual(
                observation["promotion"]["candidate_id"], candidate["candidate_id"]
            )
            self.assertEqual(observation["completion_certificate"], certificate)
            self.assertEqual(
                store.authorize_goal_completion(completion_authorization()), certificate
            )
            self.assertEqual(
                store._connection.execute(
                    "SELECT COUNT(*) FROM completion_certificates"
                ).fetchone()[0],
                1,
            )
            self.assertEqual(next(
                item for item in observation["frontier"]["candidates"]
                if item["candidate_id"] == candidate["candidate_id"]
            )["status"], "promoted")
            protected = observation["evaluations"][-1]
            self.assertEqual(protected["gate_decision"]["decision"], "pass")
            self.assertNotIn("aggregate_metrics", protected)
            self.assertNotIn("evidence_ref", protected)
            self.assertNotIn("TOP_SECRET_PROTECTED_SAMPLE", encoded)
            self.assertNotIn("HIDDEN_GUARD_SAMPLE", encoded)
            self.assertNotIn("protected_manifest", encoded)
            self.assertEqual(
                observation["allowed_actions"],
                [
                    {
                        "kind": "complete_goal",
                        "mode": "execute",
                        "reason": (
                            "The owning Goal may complete from the revalidated "
                            "terminal certificate."
                        ),
                    }
                ],
            )

    def test_gate_veto_returns_to_exploration_without_promotion(self) -> None:
        with StudyStore(":memory:") as store:
            candidate, prepared = self._prepared(store)
            self._record_protected_outputs(
                store,
                prepared,
                candidate_output=PROTECTED_REGRESSING_OUTPUT,
            )
            settled = store.settle_evaluation(
                {
                    "study_id": "segmentation-v1",
                    "evaluation_run_id": prepared["evaluation_run_id"],
                    "attempt": 1,
                    "job_id": "prompt-optimization-evaluation-6",
                    "outcome": "completed",
                }
            )
            self.assertEqual(settled["gate_decision"]["decision"], "veto")
            self.assertEqual(
                settled["gate_decision"]["reason_code"],
                "PROTECTED_OVERALL_REGRESSION",
            )
            self.assertFalse(settled["gate_decision"]["promoted"])
            self.assertNotIn("completion_certificate", settled)
            self.assertNotIn("metrics", settled)
            observation = store.observe("segmentation-v1", 20, **controller_context())
            self.assertEqual(observation["state"], "exploring")
            self.assertIsNone(observation["promotion"])
            self.assertIsNone(observation["completion_certificate"])
            with self.assertRaises(KernelError) as missing:
                store.authorize_goal_completion(completion_authorization())
            self.assertEqual(missing.exception.code, "COMPLETION_CERTIFICATE_NOT_FOUND")
            self.assertEqual(next(
                item for item in observation["frontier"]["candidates"]
                if item["candidate_id"] == candidate["candidate_id"]
            )["status"], "vetoed")

    def test_later_gate_pass_can_promote_after_a_historical_veto(self) -> None:
        configured = seed()
        for budget in configured["budgets"]:
            if budget["name"] == "episodes":
                budget["hard_limit"] = 20
            elif budget["name"] == "model_calls":
                budget["hard_limit"] = 64
        with StudyStore(":memory:") as store:
            store.bootstrap(configured)
            store.commit_controller_lease({
                "study_id": "segmentation-v1",
                "expected_revision": 3,
                "idempotency_key": "human-acquire-1",
                "operation": "acquire",
                **controller_context(),
            })
            first_candidate, first_dev = complete_selection_after_existing_lease(store)
            first_gate = store.request_gate(gate(
                str(first_candidate["candidate_id"]),
                evidence_refs=[first_dev["evidence_ref"]],
            ))
            self._record_protected_outputs(
                store, first_gate, candidate_output=PROTECTED_REGRESSING_OUTPUT
            )
            first_settlement = store.settle_evaluation({
                "study_id": "segmentation-v1",
                "evaluation_run_id": first_gate["evaluation_run_id"],
                "attempt": 1,
                "job_id": "prompt-optimization-evaluation-6",
                "outcome": "completed",
            })
            self.assertEqual(first_settlement["gate_decision"]["decision"], "veto")

            source_episode_id = str(store._connection.execute(
                "SELECT episode_id FROM candidates WHERE study_id = ? AND candidate_id = ?",
                ("segmentation-v1", first_candidate["candidate_id"]),
            ).fetchone()["episode_id"])
            finalist_report_ref = str(store._connection.execute(
                "SELECT report_ref FROM finalist_decisions WHERE study_id = ? AND episode_id = ?",
                ("segmentation-v1", source_episode_id),
            ).fetchone()["report_ref"])
            store.commit_directive(directive(
                source_episode_id,
                expected_revision=20,
                idempotency_key="agent-continue-after-veto",
                evidence_refs=[finalist_report_ref],
            ))
            episode = store.commit_experiment(open_episode(
                expected_revision=21,
                idempotency_key="agent-second-episode",
                hypothesis_id="hypothesis-1",
            ))
            episode_id = str(episode["episode_id"])

            screen_evidence_refs: list[str] = []
            for index, prompt in enumerate((
                "Keep product model suffixes intact and preserve accessory nouns.",
                "Prefer complete model identifiers while retaining conservative guard segmentation.",
            )):
                materialized = store.commit_experiment(materialize(
                    expected_revision=22 + index * 3,
                    idempotency_key=f"agent-second-candidate-{index + 1}",
                    episode_id=episode_id,
                    candidate_prompt=prompt,
                ))
                prepared_screen = store.commit_experiment(screen(
                    str(materialized["candidate_id"]),
                    expected_revision=23 + index * 3,
                    idempotency_key=f"agent-second-screen-{index + 1}",
                ))
                screen_job_id = f"prompt-optimization-evaluation-{20 + index}"
                store.bind_evaluation_job(bind(
                    str(prepared_screen["evaluation_run_id"]), job_id=screen_job_id
                ))
                store.run_screen_evaluation(
                    "segmentation-v1", str(prepared_screen["evaluation_run_id"])
                )
                screen_settlement = store.settle_evaluation({
                    "study_id": "segmentation-v1",
                    "evaluation_run_id": prepared_screen["evaluation_run_id"],
                    "attempt": 1,
                    "job_id": screen_job_id,
                    "outcome": "completed",
                })
                screen_evidence_refs.append(str(screen_settlement["evidence_ref"]))

            store.commit_experiment(select_candidates(
                episode_id,
                expected_revision=28,
                idempotency_key="agent-second-top-k",
                evidence_refs=screen_evidence_refs,
            ))
            second_candidates = store._connection.execute(
                "SELECT candidate_id FROM candidates WHERE study_id = ? AND episode_id = ? ORDER BY candidate_ordinal",
                ("segmentation-v1", episode_id),
            ).fetchall()
            selection_evidence_refs: list[str] = []
            for index, row in enumerate(second_candidates):
                prepared_selection = store.commit_experiment(select(
                    str(row["candidate_id"]),
                    expected_revision=29 + index * 2,
                    idempotency_key=f"agent-second-selection-{index + 1}",
                ))
                run_id = str(prepared_selection["evaluation_run_id"])
                job_id = f"prompt-optimization-evaluation-{22 + index}"
                request = worker_request(run_id, job_id=job_id)
                store.bind_evaluation_job(bind(run_id, job_id=job_id))
                work = store.evaluation_work(request)
                for call in work["calls"]:
                    store.record_evaluation_call({
                        **request,
                        "call_id": call["call_id"],
                        "output_text": BASELINE_OUTPUT if call["arm"] == "baseline" else CANDIDATE_OUTPUT,
                    })
                settlement = store.settle_evaluation({**request, "outcome": "completed"})
                selection_evidence_refs.append(str(settlement["evidence_ref"]))

            finalist = store.commit_experiment(select_finalist(
                episode_id,
                expected_revision=33,
                idempotency_key="agent-second-finalist",
                evidence_refs=selection_evidence_refs,
            ))
            finalist_id = str(finalist["finalist_candidate_id"])
            development = store.commit_experiment(evaluate_finalist(
                finalist_id,
                expected_revision=34,
                idempotency_key="agent-second-development",
                evidence_refs=[finalist["report_ref"], *selection_evidence_refs],
            ))
            development_run_id = str(development["evaluation_run_id"])
            development_job_id = "prompt-optimization-evaluation-24"
            development_request = worker_request(
                development_run_id, job_id=development_job_id
            )
            store.bind_evaluation_job(bind(
                development_run_id, job_id=development_job_id
            ))
            development_work = store.evaluation_work(development_request)
            for call in development_work["calls"]:
                store.record_evaluation_call({
                    **development_request,
                    "call_id": call["call_id"],
                    "output_text": (
                        DEV_BASELINE_OUTPUT
                        if call["arm"] == "baseline"
                        else DEV_CANDIDATE_OUTPUT
                    ),
                })
            development_settlement = store.settle_evaluation({
                **development_request, "outcome": "completed"
            })

            second_gate = store.request_gate(gate(
                finalist_id,
                expected_revision=36,
                idempotency_key="agent-second-gate",
                evidence_refs=[development_settlement["evidence_ref"]],
            ))
            second_gate_job_id = "prompt-optimization-evaluation-25"
            store.bind_evaluation_job(bind(
                str(second_gate["evaluation_run_id"]), job_id=second_gate_job_id
            ))
            second_gate_work = store.evaluation_work(worker_request(
                str(second_gate["evaluation_run_id"]), job_id=second_gate_job_id
            ))
            for call in second_gate_work["calls"]:
                store.record_evaluation_call({
                    **worker_request(
                        str(second_gate["evaluation_run_id"]), job_id=second_gate_job_id
                    ),
                    "call_id": call["call_id"],
                    "output_text": (
                        PROTECTED_BASELINE_OUTPUT
                        if call["arm"] == "baseline"
                        else PROTECTED_CANDIDATE_OUTPUT
                    ),
                })
            promoted = store.settle_evaluation({
                **worker_request(
                    str(second_gate["evaluation_run_id"]), job_id=second_gate_job_id
                ),
                "outcome": "completed",
            })

            self.assertEqual(promoted["gate_decision"]["decision"], "pass")
            self.assertEqual(promoted["completion_certificate"]["evaluation_run_id"], second_gate["evaluation_run_id"])
            self.assertEqual(store._connection.execute(
                "SELECT COUNT(*) FROM gate_decisions WHERE study_id = ?",
                ("segmentation-v1",),
            ).fetchone()[0], 2)
            self.assertEqual(store.observe(
                "segmentation-v1", 38, **controller_context()
            )["state"], "completed")

    def test_goal_objective_mismatch_and_tampered_certificate_are_rejected(self) -> None:
        with StudyStore(":memory:") as store:
            _candidate, prepared = self._prepared(store)
            self._record_protected_outputs(store, prepared)
            store.settle_evaluation(
                {
                    "study_id": "segmentation-v1",
                    "evaluation_run_id": prepared["evaluation_run_id"],
                    "attempt": 1,
                    "job_id": "prompt-optimization-evaluation-6",
                    "outcome": "completed",
                }
            )
            with self.assertRaises(KernelError) as mismatch:
                store.authorize_goal_completion(
                    completion_authorization(goal_objective_sha256="f" * 64)
                )
            self.assertEqual(mismatch.exception.code, "GOAL_OBJECTIVE_MISMATCH")

            store._connection.execute(
                "UPDATE completion_certificates SET payload_json = '{}' WHERE study_id = ?",
                ("segmentation-v1",),
            )
            store._connection.commit()
            with self.assertRaises(KernelError) as tampered:
                store.authorize_goal_completion(completion_authorization())
            self.assertEqual(tampered.exception.code, "COMPLETION_CERTIFICATE_INVALID")

    def test_certificate_insert_failure_rolls_back_promotion_and_settlement(self) -> None:
        with StudyStore(":memory:") as store:
            candidate, prepared = self._prepared(store)
            self._record_protected_outputs(store, prepared)
            store._connection.execute(
                """
                CREATE TRIGGER reject_completion_certificate
                BEFORE INSERT ON completion_certificates
                BEGIN SELECT RAISE(ABORT, 'forced certificate failure'); END
                """
            )
            store._connection.commit()
            with self.assertRaises(sqlite3.IntegrityError):
                store.settle_evaluation(
                    {
                        "study_id": "segmentation-v1",
                        "evaluation_run_id": prepared["evaluation_run_id"],
                        "attempt": 1,
                        "job_id": "prompt-optimization-evaluation-6",
                        "outcome": "completed",
                    }
                )
            observation = store.observe("segmentation-v1", 19, **controller_context())
            self.assertEqual(observation["state"], "job_running")
            self.assertIsNone(observation["promotion"])
            self.assertIsNone(observation["completion_certificate"])
            candidate_row = store._connection.execute(
                "SELECT status FROM candidates WHERE study_id = ? AND candidate_id = ?",
                ("segmentation-v1", candidate["candidate_id"]),
            ).fetchone()
            self.assertEqual(candidate_row["status"], "gate_ready")
            self.assertEqual(
                store._connection.execute("SELECT COUNT(*) FROM gate_decisions").fetchone()[0],
                0,
            )
            self.assertEqual(
                store._connection.execute("SELECT COUNT(*) FROM promotions").fetchone()[0],
                0,
            )

    def test_gate_rejects_non_finalist_stale_revision_conflict_and_budget(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            candidate = store.commit_experiment(materialize())
            with self.assertRaises(KernelError) as not_ready:
                store.request_gate(gate(str(candidate["candidate_id"]), expected_revision=5))
            self.assertEqual(not_ready.exception.code, "ACTION_NOT_ALLOWED")

        with StudyStore(":memory:") as store:
            candidate, selection = complete_selection(store)
            request = gate(
                str(candidate["candidate_id"]),
                evidence_refs=[selection["evidence_ref"]],
            )
            prepared = store.request_gate(request)
            self.assertEqual(store.request_gate(request), prepared)
            with self.assertRaises(KernelError) as conflict:
                store.request_gate({**request, "rationale": "Different Gate rationale."})
            self.assertEqual(conflict.exception.code, "IDEMPOTENCY_CONFLICT")

        configured = seed()
        for budget in configured["budgets"]:
            if budget["name"] == "gate_requests":
                budget["hard_limit"] = 0
        with StudyStore(":memory:") as store:
            store.bootstrap(configured)
            store.commit_controller_lease({
                "study_id": "segmentation-v1",
                "expected_revision": 3,
                "idempotency_key": "human-acquire-1",
                "operation": "acquire",
                **controller_context(),
            })
            candidate, selection = complete_selection_after_existing_lease(store)
            with self.assertRaises(KernelError) as budget:
                store.request_gate(
                    gate(
                        str(candidate["candidate_id"]),
                        evidence_refs=[selection["evidence_ref"]],
                    )
                )
            self.assertEqual(budget.exception.code, "BUDGET_EXHAUSTED")

    def test_gate_action_is_suggest_only_when_protected_manifest_is_missing(self) -> None:
        with StudyStore(":memory:") as store:
            _candidate, _selection = complete_selection(store)
            store._connection.execute(
                "DELETE FROM protected_manifests WHERE study_id = ?",
                ("segmentation-v1",),
            )
            store._connection.commit()
            observation = store.observe("segmentation-v1", 18, **controller_context())
            gate_action = next(
                action
                for action in observation["allowed_actions"]
                if action["kind"] == "request_gate"
            )
            self.assertEqual(gate_action["mode"], "suggest_only")

    def test_protected_failure_consumes_gate_and_run_but_releases_unspent_calls(self) -> None:
        with StudyStore(":memory:") as store:
            _candidate, prepared = self._prepared(store)
            run_id = str(prepared["evaluation_run_id"])
            store.bind_evaluation_job(
                bind(run_id, job_id="prompt-optimization-evaluation-6")
            )
            settled = store.settle_evaluation(
                {
                    "study_id": "segmentation-v1",
                    "evaluation_run_id": run_id,
                    "attempt": 1,
                    "job_id": "prompt-optimization-evaluation-6",
                    "outcome": "failed",
                    "reason_code": "WORKER_FAILED",
                }
            )
            by_name = {item["name"]: item for item in settled["budgets"]}
            self.assertEqual(by_name["gate_requests"]["committed"], 1)
            self.assertEqual(by_name["protected_runs"]["committed"], 1)
            self.assertEqual(by_name["model_calls"]["released"], 6)
            observation = store.observe("segmentation-v1", 20, **controller_context())
            self.assertEqual(observation["state"], "gate_ready")
            self.assertEqual(observation["allowed_actions"][0]["kind"], "request_gate")

    def test_protected_abandon_commits_request_only_and_releases_execution_budget(self) -> None:
        with StudyStore(":memory:") as store:
            _candidate, prepared = self._prepared(store)
            request = {
                "study_id": "segmentation-v1",
                "evaluation_run_id": prepared["evaluation_run_id"],
                "action_id": prepared["action_id"],
                "attempt": 1,
                "reason_code": "JOB_START_FAILED",
            }
            settled = store.abandon_evaluation(request)
            self.assertEqual(store.abandon_evaluation(request), settled)
            by_name = {item["name"]: item for item in settled["budgets"]}
            self.assertEqual(by_name["gate_requests"]["committed"], 1)
            self.assertEqual(by_name["gate_requests"]["released"], 0)
            self.assertEqual(by_name["protected_runs"]["committed"], 0)
            self.assertEqual(by_name["protected_runs"]["released"], 1)
            self.assertEqual(by_name["model_calls"]["committed"], 0)
            self.assertEqual(by_name["model_calls"]["released"], 6)
            observation = store.observe("segmentation-v1", 20, **controller_context())
            self.assertEqual(observation["state"], "gate_ready")
            self.assertEqual(observation["allowed_actions"][0]["kind"], "request_gate")

    def test_protected_recovery_reuses_calls_and_reservations(self) -> None:
        with StudyStore(":memory:") as store:
            _candidate, prepared = self._prepared(store)
            run_id = str(prepared["evaluation_run_id"])
            store.bind_evaluation_job(
                bind(run_id, job_id="prompt-optimization-evaluation-6")
            )
            work = store.evaluation_work(
                worker_request(run_id, job_id="prompt-optimization-evaluation-6")
            )
            baseline = work["calls"][0]
            store.record_evaluation_call(
                {
                    **worker_request(
                        run_id, job_id="prompt-optimization-evaluation-6"
                    ),
                    "call_id": baseline["call_id"],
                    "output_text": PROTECTED_BASELINE_OUTPUT,
                }
            )
            recovered = store.recover_evaluation(
                {
                    "study_id": "segmentation-v1",
                    "expected_revision": 19,
                    "idempotency_key": "recover-protected-1",
                    "evaluation_run_id": run_id,
                    "rationale": "Resume the protected Run after its Harness Job disappeared.",
                    **controller_context(),
                }
            )
            self.assertEqual(recovered["attempt"], 2)
            self.assertEqual(recovered["budgets"], prepared["budgets"])
            store.bind_evaluation_job(
                bind(run_id, attempt=2, job_id="prompt-optimization-evaluation-7")
            )
            resumed_work = store.evaluation_work(
                worker_request(
                    run_id,
                    attempt=2,
                    job_id="prompt-optimization-evaluation-7",
                )
            )
            self.assertEqual(len(resumed_work["calls"]), 5)
            for call in resumed_work["calls"]:
                store.record_evaluation_call(
                    {
                        **worker_request(
                            run_id,
                            attempt=2,
                            job_id="prompt-optimization-evaluation-7",
                        ),
                        "call_id": call["call_id"],
                        "output_text": (
                            PROTECTED_BASELINE_OUTPUT
                            if call["arm"] == "baseline"
                            else PROTECTED_CANDIDATE_OUTPUT
                        ),
                    }
                )
            settled = store.settle_evaluation(
                {
                    "study_id": "segmentation-v1",
                    "evaluation_run_id": run_id,
                    "attempt": 2,
                    "job_id": "prompt-optimization-evaluation-7",
                    "outcome": "completed",
                }
            )
            self.assertEqual(settled["gate_decision"]["decision"], "pass")
            self.assertNotIn("metrics", settled)
            counters = {
                item["name"]: item
                for item in store.observe("segmentation-v1", 21)["budget"]["counters"]
            }
            self.assertEqual(counters["gate_requests"]["used"], 1)
            self.assertEqual(counters["gate_requests"]["reserved"], 0)
            self.assertEqual(counters["protected_runs"]["used"], 1)
            self.assertEqual(counters["protected_runs"]["reserved"], 0)
            self.assertEqual(counters["model_calls"]["used"], 24)
            self.assertEqual(counters["model_calls"]["reserved"], 0)

    def test_protected_manifest_drift_fails_before_private_work(self) -> None:
        with StudyStore(":memory:") as store:
            _candidate, prepared = self._prepared(store)
            run_id = str(prepared["evaluation_run_id"])
            store.bind_evaluation_job(
                bind(run_id, job_id="prompt-optimization-evaluation-6")
            )
            store._connection.execute(
                """
                UPDATE protected_samples SET input_text = ?
                WHERE study_id = ? AND sample_id = ?
                """,
                ("tampered-protected-input", "segmentation-v1", "protected-target-1"),
            )
            store._connection.commit()
            with self.assertRaises(KernelError) as raised:
                store.evaluation_work(
                    worker_request(run_id, job_id="prompt-optimization-evaluation-6")
                )
            self.assertEqual(raised.exception.code, "ARTIFACT_INTEGRITY_ERROR")


if __name__ == "__main__":
    unittest.main()
