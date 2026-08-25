from __future__ import annotations

import json
import hashlib
import os
import sqlite3
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from prompt_optimizer_kernel import ArtifactStore, KernelError, StudyStore
from prompt_optimizer_kernel.store import APPLICATION_ID, SCHEMA_VERSION, validate_public_observation


CHECKPOINT_PROMPT = (
    "Segment Chinese product queries conservatively. Return only JSON with a segments array."
)


def artifact(digit: str) -> str:
    return f"artifact:sha256:{digit * 64}"


def seed() -> dict[str, object]:
    return {
        "schema_version": 1,
        "study": {
            "id": "segmentation-v1",
            "revision": 3,
            "state": "exploring",
            "objective": "Improve Chinese product-query segmentation precision.",
            "checkpoint_prompt": CHECKPOINT_PROMPT,
            "prompt_sha256": hashlib.sha256(CHECKPOINT_PROMPT.encode("utf-8")).hexdigest(),
            "aggregate_metrics": {
                "baseline_score_bps": 8210,
                "current_score_bps": 8340,
                "evaluated_cases": 120,
            },
        },
        "failure_clusters": [
            {
                "cluster_id": "cluster-model-suffix",
                "label": "model suffix boundaries",
                "count": 18,
                "rate_bps": 1500,
                "evidence_ref": artifact("b"),
            }
        ],
        "hypotheses": [
            {
                "hypothesis_id": "hypothesis-1",
                "status": "active",
                "statement": "Explicit suffix counterexamples may reduce over-segmentation.",
                "falsification_condition": "Reject if the cluster score does not improve by 50 bps.",
                "target_cluster_ids": ["cluster-model-suffix"],
                "evidence_refs": [artifact("c")],
                "rationale": "The aggregate suffix cluster remains the largest observed failure mode.",
            }
        ],
        "budgets": [
            {"name": "episodes", "hard_limit": 8, "used": 2},
            {"name": "candidates", "hard_limit": 32, "used": 7},
            {"name": "model_calls", "hard_limit": 20, "used": 0},
            {"name": "selection_samples", "hard_limit": 100, "used": 0},
        ],
        "artifact_refs": [artifact("d")],
        "selection_manifest": {
            "manifest_id": "selection-segmentation-v1",
            "task": "segmentation_boundaries",
            "repeat_count": 1,
            "samples": [
                {
                    "sample_id": "selection-target-1",
                    "input": "华为mate60pro手机壳",
                    "expected_segments": ["华为", "mate60pro", "手机壳"],
                    "cluster_id": "cluster-model-suffix",
                },
                {
                    "sample_id": "selection-guard-1",
                    "input": "苹果手机充电器",
                    "expected_segments": ["苹果手机", "充电器"],
                    "cluster_id": None,
                },
            ],
        },
        "protected_samples": [
            {"sample_id": "protected-1", "payload": "TOP_SECRET_PROTECTED_SAMPLE"}
        ],
    }


def controller(operation: str = "acquire", **overrides: object) -> dict[str, object]:
    request: dict[str, object] = {
        "study_id": "segmentation-v1",
        "expected_revision": 3,
        "idempotency_key": f"human-{operation}-1",
        "operation": operation,
        "harness_session_id": "session-main",
        "goal_id": "goal-main",
        "goal_phase": "active",
    }
    request.update(overrides)
    return request


def controller_context(**overrides: object) -> dict[str, object]:
    context: dict[str, object] = {
        "harness_session_id": "session-main",
        "goal_id": "goal-main",
        "goal_phase": "active",
    }
    context.update(overrides)
    return context


def bootstrap_owned(store: StudyStore) -> dict[str, object]:
    store.bootstrap(seed())
    return store.commit_controller_lease(controller())


def propose(**overrides: object) -> dict[str, object]:
    request: dict[str, object] = {
        "study_id": "segmentation-v1",
        "expected_revision": 4,
        "idempotency_key": "agent-propose-1",
        "operation": "propose",
        "hypothesis_id": "hypothesis-2",
        "statement": "Adding explicit compound-noun counterexamples should reduce over-segmentation.",
        "falsification_condition": "Reject when the model-suffix cluster score does not improve by 50 bps.",
        "target_cluster_ids": ["cluster-model-suffix"],
        "evidence_refs": [artifact("b")],
        "rationale": "Cluster evidence shows suffix boundaries dominate remaining failures.",
        **controller_context(),
    }
    request.update(overrides)
    return request


def materialize(**overrides: object) -> dict[str, object]:
    request: dict[str, object] = {
        "study_id": "segmentation-v1",
        "expected_revision": 4,
        "idempotency_key": "agent-candidate-1",
        "operation": "materialize_candidate",
        "hypothesis_id": "hypothesis-1",
        "parent_candidate_ids": [],
        "candidate_prompt": (
            "Segment Chinese product queries conservatively and keep model suffix compounds intact."
        ),
        "evidence_refs": [artifact("b")],
        "rationale": "The candidate directly targets the largest aggregate failure cluster.",
        **controller_context(),
    }
    request.update(overrides)
    return request


def screen(candidate_id: str, **overrides: object) -> dict[str, object]:
    request: dict[str, object] = {
        "study_id": "segmentation-v1",
        "expected_revision": 5,
        "idempotency_key": "agent-screen-1",
        "operation": "screen_candidate",
        "candidate_id": candidate_id,
        "evaluation_profile": "static-v1",
        "evidence_refs": [artifact("b")],
        "rationale": "Run one bounded deterministic screen before choosing the next research action.",
        **controller_context(),
    }
    request.update(overrides)
    return request


def select(candidate_id: str, **overrides: object) -> dict[str, object]:
    request: dict[str, object] = {
        "study_id": "segmentation-v1",
        "expected_revision": 7,
        "idempotency_key": "agent-selection-1",
        "operation": "evaluate_candidate",
        "candidate_id": candidate_id,
        "evaluation_profile": "selection-v1",
        "evaluator_provider": "mock-provider",
        "evaluator_model": "mock-model",
        "evaluator_max_tokens": 4096,
        "evidence_refs": [artifact("b")],
        "rationale": "Compare the screened Candidate against the frozen checkpoint on trusted selection data.",
        **controller_context(),
    }
    request.update(overrides)
    return request


def bind(run_id: str, attempt: int = 1, job_id: str = "prompt-optimization-evaluation-1") -> dict[str, object]:
    return {
        "study_id": "segmentation-v1",
        "evaluation_run_id": run_id,
        "attempt": attempt,
        "job_id": job_id,
        **controller_context(),
    }


def retire(**overrides: object) -> dict[str, object]:
    request: dict[str, object] = {
        "study_id": "segmentation-v1",
        "expected_revision": 4,
        "idempotency_key": "agent-retire-1",
        "operation": "retire",
        "hypothesis_id": "hypothesis-1",
        "evidence_refs": [artifact("c")],
        "rationale": "A narrower hypothesis now owns this evidence and research direction.",
        **controller_context(),
    }
    request.update(overrides)
    return request


class StudyStoreTest(unittest.TestCase):
    def test_bootstrap_is_idempotent_and_observe_is_blind(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            database = str(Path(directory) / "studies.db")
            with StudyStore(database) as store:
                self.assertEqual(
                    store.bootstrap(seed()),
                    {"study_id": "segmentation-v1", "revision": 3, "created": True},
                )
                self.assertEqual(store.bootstrap(seed())["created"], False)
                observation = store.observe("segmentation-v1", 3)

            encoded = json.dumps(observation, ensure_ascii=False, sort_keys=True)
            self.assertNotIn("TOP_SECRET_PROTECTED_SAMPLE", encoded)
            self.assertNotIn("protected_samples", encoded)
            self.assertNotIn(directory, encoded)
            self.assertEqual(observation["budget"]["counters"][0]["remaining"], 6)
            self.assertEqual(observation["controller"], {"status": "unbound"})
            self.assertEqual(
                observation["allowed_actions"],
                [
                    {
                        "kind": "propose_hypothesis",
                        "mode": "suggest_only",
                        "reason": "A human must attach this Study to the current Session and Goal before hypothesis writes.",
                    },
                    {
                        "kind": "request_experiment",
                        "mode": "suggest_only",
                        "reason": "A human must attach this Study before Candidate or evaluation actions.",
                    },
                    {
                        "kind": "stop",
                        "mode": "suggest_only",
                        "reason": "The agent may recommend stopping, but this slice cannot terminate the study.",
                    },
                ],
            )
            self.assertEqual(
                observation["protection"],
                {
                    "raw_examples_included": False,
                    "per_example_outputs_included": False,
                    "protected_metrics_included": False,
                    "selection_inputs_included": False,
                    "selection_outputs_included": False,
                },
            )
            self.assertEqual(
                observation["prompt"]["artifact_ref"],
                f"artifact:sha256:{observation['prompt']['sha256']}",
            )

    def test_revision_and_identity_errors_are_stable(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
            with self.assertRaises(KernelError) as mismatch:
                store.observe("segmentation-v1", 2)
            self.assertEqual(mismatch.exception.code, "STUDY_REVISION_MISMATCH")
            with self.assertRaises(KernelError) as missing:
                store.observe("missing-study")
            self.assertEqual(missing.exception.code, "STUDY_NOT_FOUND")
            with self.assertRaises(KernelError) as invalid:
                store.observe("../escape")
            self.assertEqual(invalid.exception.code, "INVALID_STUDY_ID")
            with self.assertRaises(KernelError) as unsafe_revision:
                store.observe("segmentation-v1", 9_007_199_254_740_992)
            self.assertEqual(unsafe_revision.exception.code, "INVALID_REVISION")

    def test_different_seed_cannot_replace_a_study(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
            changed = seed()
            changed["study"]["objective"] = "A different objective"
            with self.assertRaises(KernelError) as conflict:
                store.bootstrap(changed)
            self.assertEqual(conflict.exception.code, "STUDY_ALREADY_EXISTS")

    def test_seed_rejects_invalid_references_and_overspent_budget(self) -> None:
        invalid_ref = seed()
        invalid_ref["artifact_refs"] = ["/tmp/protected.json"]
        with StudyStore(":memory:") as store:
            with self.assertRaises(KernelError) as artifact_error:
                store.bootstrap(invalid_ref)
            self.assertEqual(artifact_error.exception.code, "INVALID_SEED")

        invalid_cluster = seed()
        invalid_cluster["failure_clusters"][0]["cluster_id"] = "../escape"
        with StudyStore(":memory:") as store:
            with self.assertRaises(KernelError) as cluster_error:
                store.bootstrap(invalid_cluster)
            self.assertEqual(cluster_error.exception.code, "INVALID_SEED")

        invalid_budget = seed()
        invalid_budget["budgets"] = [{"name": "episodes", "hard_limit": 1, "used": 2}]
        with StudyStore(":memory:") as store:
            with self.assertRaises(KernelError) as budget_error:
                store.bootstrap(invalid_budget)
            self.assertEqual(budget_error.exception.code, "INVALID_SEED")

    def test_seed_rejects_numbers_outside_the_json_safe_integer_range(self) -> None:
        invalid_revision = seed()
        invalid_revision["study"]["revision"] = 9_007_199_254_740_992
        with StudyStore(":memory:") as store:
            with self.assertRaises(KernelError) as revision_error:
                store.bootstrap(invalid_revision)
            self.assertEqual(revision_error.exception.code, "INVALID_SEED")

        invalid_metric = seed()
        invalid_metric["study"]["aggregate_metrics"]["evaluated_cases"] = 9_007_199_254_740_992
        with StudyStore(":memory:") as store:
            with self.assertRaises(KernelError) as metric_error:
                store.bootstrap(invalid_metric)
            self.assertEqual(metric_error.exception.code, "INVALID_SEED")

    def test_version_five_database_is_rejected_without_migration(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            database = Path(directory) / "studies.db"
            connection = sqlite3.connect(database)
            connection.execute(f"PRAGMA application_id = {APPLICATION_ID}")
            connection.execute("PRAGMA user_version = 5")
            connection.execute("CREATE TABLE legacy_marker (value TEXT) STRICT")
            connection.commit()
            connection.close()
            with self.assertRaises(KernelError) as incompatible:
                StudyStore(str(database))
            self.assertEqual(incompatible.exception.code, "INCOMPATIBLE_DATABASE")

    def test_schema_version_matches_the_current_layout(self) -> None:
        with StudyStore(":memory:") as store:
            version = store._connection.execute("PRAGMA user_version").fetchone()[0]
            action_columns = {
                row[1] for row in store._connection.execute("PRAGMA table_info(mutation_actions)")
            }
            lease_columns = {
                row[1] for row in store._connection.execute("PRAGMA table_info(controller_leases)")
            }
            candidate_columns = {
                row[1] for row in store._connection.execute("PRAGMA table_info(candidates)")
            }
            candidate_action_columns = {
                row[1] for row in store._connection.execute("PRAGMA table_info(candidate_actions)")
            }
            evaluation_run_columns = {
                row[1] for row in store._connection.execute("PRAGMA table_info(evaluation_runs)")
            }
            evaluation_action_columns = {
                row[1] for row in store._connection.execute("PRAGMA table_info(evaluation_actions)")
            }
            reservation_columns = {
                row[1] for row in store._connection.execute("PRAGMA table_info(budget_reservations)")
            }
            study_columns = {
                row[1] for row in store._connection.execute("PRAGMA table_info(studies)")
            }
            manifest_columns = {
                row[1] for row in store._connection.execute("PRAGMA table_info(selection_manifests)")
            }
            call_columns = {
                row[1] for row in store._connection.execute("PRAGMA table_info(evaluation_call_results)")
            }
        self.assertEqual(version, SCHEMA_VERSION)
        self.assertIn("request_json", action_columns)
        self.assertIn("committed_revision", action_columns)
        self.assertIn("controller_lease_id", action_columns)
        self.assertIn("generation", lease_columns)
        self.assertIn("harness_session_id", lease_columns)
        self.assertIn("prompt_artifact_ref", candidate_columns)
        self.assertIn("created_action_id", candidate_columns)
        self.assertIn("status", candidate_action_columns)
        self.assertIn("request_json", candidate_action_columns)
        self.assertIn("current_attempt", evaluation_run_columns)
        self.assertIn("evaluation_scope", evaluation_run_columns)
        self.assertIn("evaluator_provider", evaluation_run_columns)
        self.assertIn("job_id", evaluation_action_columns)
        self.assertIn("status", reservation_columns)
        self.assertIn("prompt_artifact_ref", study_columns)
        self.assertIn("manifest_sha256", manifest_columns)
        self.assertIn("output_sha256", call_columns)

    def test_protected_canary_comparison_uses_unescaped_string_values(self) -> None:
        leaked = seed()
        leaked["study"]["objective"] = 'TOP_SECRET_"QUOTED"\nCANARY'
        leaked["protected_samples"] = [
            {"sample_id": "protected-quoted", "payload": 'TOP_SECRET_"QUOTED"\nCANARY'}
        ]
        with StudyStore(":memory:") as store:
            store.bootstrap(leaked)
            with self.assertRaises(KernelError) as error:
                store.observe("segmentation-v1")
        self.assertEqual(error.exception.code, "OBSERVATION_LEAK")

    def test_public_observation_rejects_common_filesystem_locators(self) -> None:
        for locator in (
            "/etc/protected.json",
            "./protected.json",
            "../protected.json",
            r"C:\\protected.json",
            "C:/protected.json",
            r"\\\\server\\share\\protected.json",
            "file:///tmp/protected.json",
        ):
            with self.subTest(locator=locator), self.assertRaises(KernelError) as error:
                validate_public_observation({"objective": locator})
            self.assertEqual(error.exception.code, "OBSERVATION_LEAK")

class ControllerLeaseTest(unittest.TestCase):
    def test_acquire_commits_owner_relative_authority(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
            action = store.commit_controller_lease(controller())
            self.assertEqual(action["operation"], "acquire")
            self.assertEqual(action["status"], "active")
            self.assertEqual(action["lease_generation"], 1)
            self.assertEqual(action["previous_revision"], 3)
            self.assertEqual(action["new_revision"], 4)
            self.assertRegex(action["lease_id"], r"^controller-lease-[0-9a-f]{64}$")
            observed = store.observe("segmentation-v1", 4, **controller_context())
            self.assertEqual(observed["controller"], {"status": "owned", "lease_generation": 1})
            self.assertTrue(any(item["mode"] == "execute" for item in observed["allowed_actions"]))

    def test_acquire_replay_is_identical_and_conflicting_key_is_rejected(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
            first = store.commit_controller_lease(controller())
            self.assertEqual(store.commit_controller_lease(controller()), first)
            with self.assertRaises(KernelError) as conflict:
                store.commit_controller_lease(controller(goal_id="goal-other"))
            self.assertEqual(conflict.exception.code, "IDEMPOTENCY_CONFLICT")
            self.assertEqual(store.observe("segmentation-v1")["revision"], 4)

    def test_acquire_rejects_an_existing_lease(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            with self.assertRaises(KernelError) as held:
                store.commit_controller_lease(
                    controller(
                        expected_revision=4,
                        idempotency_key="human-acquire-2",
                        harness_session_id="session-other",
                        goal_id="goal-other",
                    )
                )
            self.assertEqual(held.exception.code, "CONTROLLER_LEASE_HELD")

    def test_transfer_fences_the_previous_controller(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            transferred = store.commit_controller_lease(
                controller(
                    "transfer",
                    expected_revision=4,
                    harness_session_id="session-child",
                    goal_id="goal-child",
                )
            )
            self.assertEqual(transferred["lease_generation"], 2)
            self.assertEqual(transferred["new_revision"], 5)
            old_view = store.observe("segmentation-v1", 5, **controller_context())
            child_view = store.observe(
                "segmentation-v1",
                5,
                **controller_context(
                    harness_session_id="session-child", goal_id="goal-child"
                ),
            )
            self.assertEqual(old_view["controller"]["status"], "held_by_other")
            self.assertEqual(child_view["controller"]["status"], "owned")
            with self.assertRaises(KernelError) as old_owner:
                store.commit_hypothesis(propose(expected_revision=5))
            self.assertEqual(old_owner.exception.code, "CONTROLLER_LEASE_MISMATCH")
            committed = store.commit_hypothesis(
                propose(
                    expected_revision=5,
                    idempotency_key="child-propose-1",
                    harness_session_id="session-child",
                    goal_id="goal-child",
                )
            )
            self.assertEqual(committed["controller_lease_generation"], 2)

    def test_release_removes_write_authority(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            released = store.commit_controller_lease(
                controller("release", expected_revision=4)
            )
            self.assertEqual(released["status"], "released")
            self.assertEqual(released["new_revision"], 5)
            observed = store.observe("segmentation-v1", 5, **controller_context())
            self.assertEqual(observed["controller"], {"status": "unbound"})
            self.assertFalse(any(item["mode"] == "execute" for item in observed["allowed_actions"]))
            with self.assertRaises(KernelError) as missing:
                store.commit_hypothesis(propose(expected_revision=5))
            self.assertEqual(missing.exception.code, "CONTROLLER_LEASE_REQUIRED")

    def test_controller_operations_validate_state_owner_and_shape(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
            with self.assertRaises(KernelError) as invalid:
                store.commit_controller_lease(controller(goal_id=""))
            self.assertEqual(invalid.exception.code, "CONTROLLER_LEASE_OPERATION_INVALID")
            with self.assertRaises(KernelError) as missing:
                store.commit_controller_lease(controller("release"))
            self.assertEqual(missing.exception.code, "CONTROLLER_LEASE_NOT_FOUND")
            bootstrap = store.commit_controller_lease(controller(idempotency_key="human-acquire-2"))
            self.assertEqual(bootstrap["new_revision"], 4)
            with self.assertRaises(KernelError) as mismatch:
                store.commit_controller_lease(
                    controller(
                        "release",
                        expected_revision=4,
                        harness_session_id="session-other",
                        goal_id="goal-other",
                    )
                )
            self.assertEqual(mismatch.exception.code, "CONTROLLER_LEASE_MISMATCH")

    def test_inactive_goal_has_read_only_authority_and_cannot_write(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            observed = store.observe(
                "segmentation-v1", 4, **controller_context(goal_phase="paused")
            )
            self.assertEqual(observed["controller"]["status"], "owned")
            self.assertFalse(any(item["mode"] == "execute" for item in observed["allowed_actions"]))
            with self.assertRaises(KernelError) as inactive:
                store.commit_hypothesis(propose(goal_phase="paused"))
            self.assertEqual(inactive.exception.code, "CONTROLLER_GOAL_NOT_WRITABLE")

    def test_hypothesis_without_a_lease_is_rejected_without_mutation(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
            with self.assertRaises(KernelError) as missing:
                store.commit_hypothesis(propose(expected_revision=3))
            self.assertEqual(missing.exception.code, "CONTROLLER_LEASE_REQUIRED")
            self.assertEqual(store.observe("segmentation-v1")["revision"], 3)
            self.assertEqual(
                store._connection.execute("SELECT COUNT(*) FROM mutation_actions").fetchone()[0],
                0,
            )


class HypothesisLedgerTest(unittest.TestCase):
    def test_propose_commits_and_observe_shows_new_revision(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            result = store.commit_hypothesis(propose())
            self.assertEqual(result["study_id"], "segmentation-v1")
            self.assertEqual(result["hypothesis_id"], "hypothesis-2")
            self.assertEqual(result["operation"], "propose")
            self.assertEqual(result["status"], "proposed")
            self.assertEqual(result["previous_revision"], 4)
            self.assertEqual(result["new_revision"], 5)
            self.assertRegex(result["action_id"], r"^hypothesis-action-[0-9a-f]{64}$")
            observation = store.observe("segmentation-v1")
            proposed = [item for item in observation["hypotheses"] if item["hypothesis_id"] == "hypothesis-2"]
            self.assertEqual(observation["revision"], 5)
            self.assertEqual(len(proposed), 1)
            self.assertEqual(proposed[0]["status"], "proposed")
            self.assertEqual(proposed[0]["target_cluster_ids"], ["cluster-model-suffix"])
            self.assertEqual(proposed[0]["evidence_refs"], [artifact("b")])

    def test_propose_replay_returns_identical_result_after_later_commit(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            first = store.commit_hypothesis(propose())
            store.commit_hypothesis(
                propose(
                    idempotency_key="agent-revise-1",
                    operation="revise",
                    expected_revision=5,
                    statement="Refocus the hypothesis on compound-noun counterexamples only.",
                    rationale="Narrowing scope keeps the same cluster ownership.",
                )
            )
            replayed = store.commit_hypothesis(propose())
            self.assertEqual(replayed, first)
            self.assertEqual(store.observe("segmentation-v1")["revision"], 6)

    def test_idempotency_conflict_is_rejected(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            store.commit_hypothesis(propose())
            conflict = propose(
                hypothesis_id="hypothesis-3",
                expected_revision=5,
                statement="A changed statement for the same idempotency key.",
            )
            with self.assertRaises(KernelError) as raised:
                store.commit_hypothesis(conflict)
            self.assertEqual(raised.exception.code, "IDEMPOTENCY_CONFLICT")

    def test_stale_revision_is_rejected_without_an_action_record(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            with self.assertRaises(KernelError) as raised:
                store.commit_hypothesis(propose(expected_revision=3))
            self.assertEqual(raised.exception.code, "STUDY_REVISION_MISMATCH")
            count = store._connection.execute("SELECT COUNT(*) FROM mutation_actions").fetchone()[0]
            self.assertEqual(count, 0)

    def test_unknown_cluster_is_rejected(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            with self.assertRaises(KernelError) as raised:
                store.commit_hypothesis(propose(target_cluster_ids=["cluster-not-real"]))
            self.assertEqual(raised.exception.code, "UNKNOWN_REFERENCE")

    def test_missing_or_trivial_falsification_condition_is_rejected(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            for condition in (None, "none"):
                with self.subTest(condition=condition), self.assertRaises(KernelError) as raised:
                    store.commit_hypothesis(
                        propose(
                            idempotency_key=f"agent-falsification-{condition or 'missing'}",
                            falsification_condition=condition,
                        )
                    )
                self.assertEqual(raised.exception.code, "HYPOTHESIS_NOT_FALSIFIABLE")

    def test_empty_scope_and_non_array_references_are_rejected(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            with self.assertRaises(KernelError) as cluster_error:
                store.commit_hypothesis(propose(target_cluster_ids=[]))
            self.assertEqual(cluster_error.exception.code, "HYPOTHESIS_SCHEMA_INVALID")
            with self.assertRaises(KernelError) as evidence_error:
                store.commit_hypothesis(
                    propose(idempotency_key="agent-no-evidence", evidence_refs=[])
                )
            self.assertEqual(evidence_error.exception.code, "HYPOTHESIS_SCHEMA_INVALID")
            with self.assertRaises(KernelError) as cluster_shape_error:
                store.commit_hypothesis(
                    propose(idempotency_key="agent-cluster-shape", target_cluster_ids={})
                )
            self.assertEqual(cluster_shape_error.exception.code, "HYPOTHESIS_SCHEMA_INVALID")
            with self.assertRaises(KernelError) as evidence_shape_error:
                store.commit_hypothesis(
                    propose(idempotency_key="agent-evidence-shape", evidence_refs={})
                )
            self.assertEqual(evidence_shape_error.exception.code, "HYPOTHESIS_SCHEMA_INVALID")

    def test_foreign_artifact_ref_is_rejected(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            with self.assertRaises(KernelError) as raised:
                store.commit_hypothesis(propose(evidence_refs=[artifact("e")]))
            self.assertEqual(raised.exception.code, "FORBIDDEN_ARTIFACT_REF")

    def test_missing_and_duplicate_hypothesis_ids_are_rejected(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            with self.assertRaises(KernelError) as missing:
                store.commit_hypothesis(propose(hypothesis_id=None))
            self.assertEqual(missing.exception.code, "INVALID_HYPOTHESIS_ID")
            with self.assertRaises(KernelError) as duplicate:
                store.commit_hypothesis(propose(hypothesis_id="hypothesis-1"))
            self.assertEqual(duplicate.exception.code, "HYPOTHESIS_ALREADY_EXISTS")

    def test_revise_updates_projection_and_preserves_action_history(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            store.commit_hypothesis(propose())
            revised = store.commit_hypothesis(
                propose(
                    idempotency_key="agent-revise-1",
                    operation="revise",
                    expected_revision=5,
                    statement="Refocus the hypothesis on compound-noun counterexamples only.",
                    rationale="Narrowing scope keeps the same cluster ownership.",
                )
            )
            self.assertEqual(revised["operation"], "revise")
            self.assertEqual(revised["status"], "proposed")
            observation = store.observe("segmentation-v1")
            entry = [item for item in observation["hypotheses"] if item["hypothesis_id"] == "hypothesis-2"][0]
            self.assertEqual(entry["statement"], "Refocus the hypothesis on compound-noun counterexamples only.")
            self.assertEqual(observation["revision"], 6)
            actions = store._connection.execute(
                "SELECT request_json FROM mutation_actions ORDER BY committed_revision"
            ).fetchall()
            self.assertEqual(len(actions), 2)
            self.assertIn("Adding explicit compound-noun", actions[0]["request_json"])
            self.assertIn("Refocus the hypothesis", actions[1]["request_json"])

    def test_retire_records_a_distinct_terminal_status_and_rationale(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            retired = store.commit_hypothesis(retire())
            self.assertEqual(retired["status"], "retired")
            action = store._connection.execute(
                "SELECT request_json FROM mutation_actions WHERE idempotency_key = 'agent-retire-1'"
            ).fetchone()
            self.assertIn("narrower hypothesis", action["request_json"])
            observed = store.observe("segmentation-v1")
            self.assertEqual(observed["hypotheses"][0]["status"], "retired")
            with self.assertRaises(KernelError) as raised:
                store.commit_hypothesis(retire(idempotency_key="agent-retire-2", expected_revision=5))
            self.assertEqual(raised.exception.code, "HYPOTHESIS_NOT_MUTABLE")

    def test_retire_rejects_replacement_fields(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            for value in ("Do not silently ignore this field.", None):
                with self.subTest(value=value), self.assertRaises(KernelError) as raised:
                    store.commit_hypothesis(retire(statement=value))
                self.assertEqual(raised.exception.code, "HYPOTHESIS_SCHEMA_INVALID")

    def test_terminal_study_rejects_mutation(self) -> None:
        with StudyStore(":memory:") as store:
            seeded = seed()
            seeded["study"]["state"] = "completed"
            store.bootstrap(seeded)
            with self.assertRaises(KernelError) as raised:
                store.commit_hypothesis(propose(expected_revision=3))
            self.assertEqual(raised.exception.code, "ACTION_NOT_ALLOWED")

    def test_maximum_safe_revision_exposes_no_write_authority(self) -> None:
        with StudyStore(":memory:") as store:
            seeded = seed()
            seeded["study"]["revision"] = 9_007_199_254_740_991
            store.bootstrap(seeded)
            observed = store.observe("segmentation-v1")
            self.assertFalse(any(action["mode"] == "execute" for action in observed["allowed_actions"]))
            with self.assertRaises(KernelError) as raised:
                store.commit_hypothesis(
                    propose(expected_revision=9_007_199_254_740_991)
                )
            self.assertEqual(raised.exception.code, "ACTION_NOT_ALLOWED")


class ArtifactStoreMetadataSecurityTest(unittest.TestCase):
    def test_rejects_windows_reparse_metadata_for_directories_and_files(self) -> None:
        owner = os.geteuid() if hasattr(os, "geteuid") else 0
        directory = type("Metadata", (), {
            "st_mode": stat.S_IFDIR | 0o700,
            "st_uid": owner,
            "st_file_attributes": 0x400,
        })()
        artifact = type("Metadata", (), {
            "st_mode": stat.S_IFREG | 0o600,
            "st_uid": owner,
            "st_file_attributes": 0x400,
        })()

        with self.assertRaises(KernelError) as directory_error:
            ArtifactStore._validate_private_directory(directory, "artifact root")
        self.assertEqual(directory_error.exception.code, "ARTIFACT_STORE_UNAVAILABLE")
        with self.assertRaises(KernelError) as artifact_error:
            ArtifactStore._validate_private_file(artifact)
        self.assertEqual(artifact_error.exception.code, "ARTIFACT_INTEGRITY_ERROR")


@unittest.skipUnless(os.name == "nt", "requires Windows reparse-point semantics")
class ArtifactStoreWindowsReparseTest(unittest.TestCase):
    def _create_junction(self, link: Path, target: Path) -> None:
        completed = subprocess.run(
            ["cmd.exe", "/d", "/c", "mklink", "/J", str(link), str(target)],
            check=False,
            capture_output=True,
            text=True,
        )
        if completed.returncode != 0:
            detail = completed.stderr.strip() or completed.stdout.strip()
            self.skipTest(f"Windows junction creation is unavailable: {detail}")

    def test_rejects_root_replaced_by_junction_before_read(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            root = base / "artifacts"
            store = ArtifactStore(root)
            record = store.put_text(
                "candidate_prompt",
                "Candidate Prompt stored before the artifact root is replaced.",
                max_bytes=131_072,
            )
            relocated_root = base / "relocated-artifacts"
            root.rename(relocated_root)
            self._create_junction(root, relocated_root)
            try:
                with self.assertRaises(KernelError) as raised:
                    store.verify(record.ref, byte_size=record.byte_size, max_bytes=131_072)
                self.assertEqual(raised.exception.code, "ARTIFACT_STORE_UNAVAILABLE")
                replacement = "A different Candidate Prompt must not traverse the replaced root."
                replacement_digest = store.digest_from_ref(
                    store.ref_for(replacement.encode("utf-8"))
                )
                with self.assertRaises(KernelError) as write_error:
                    store.put_text("candidate_prompt", replacement, max_bytes=131_072)
                self.assertEqual(write_error.exception.code, "ARTIFACT_STORE_UNAVAILABLE")
                self.assertFalse(
                    (relocated_root / replacement_digest[:2] / replacement_digest).exists()
                )
            finally:
                if root.exists():
                    os.rmdir(root)

    def test_rejects_shard_replaced_by_junction_before_read(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            root = base / "artifacts"
            store = ArtifactStore(root)
            record = store.put_text(
                "candidate_prompt",
                "Candidate Prompt stored before its shard is replaced.",
                max_bytes=131_072,
            )
            shard = root / record.sha256[:2]
            relocated_shard = base / "relocated-shard"
            shard.rename(relocated_shard)
            self._create_junction(shard, relocated_shard)
            try:
                with self.assertRaises(KernelError) as raised:
                    store.verify(record.ref, byte_size=record.byte_size, max_bytes=131_072)
                self.assertEqual(raised.exception.code, "ARTIFACT_STORE_UNAVAILABLE")
            finally:
                if shard.exists():
                    os.rmdir(shard)

    def test_rejects_artifact_object_reparse_point(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            root = base / "artifacts"
            store = ArtifactStore(root)
            content = "Candidate Prompt replaced by an object reparse point."
            record = store.put_text("candidate_prompt", content, max_bytes=131_072)
            artifact_path = root / record.sha256[:2] / record.sha256
            outside = base / "outside-artifact"
            outside.write_text(content, encoding="utf-8")
            artifact_path.unlink()
            try:
                os.symlink(outside, artifact_path, target_is_directory=False)
            except OSError as error:
                self.skipTest(f"Windows file symlink creation is unavailable: {error}")
            try:
                with self.assertRaises(KernelError) as raised:
                    store.verify(record.ref, byte_size=record.byte_size, max_bytes=131_072)
                self.assertEqual(raised.exception.code, "ARTIFACT_INTEGRITY_ERROR")
            finally:
                artifact_path.unlink(missing_ok=True)


@unittest.skipUnless(os.name == "posix" and hasattr(os, "symlink"), "requires POSIX symlink semantics")
class ArtifactStoreSecurityTest(unittest.TestCase):
    def test_rejects_symbolic_link_root_and_shard(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            outside = base / "outside"
            outside.mkdir(mode=0o700)
            root_link = base / "artifact-link"
            root_link.symlink_to(outside, target_is_directory=True)
            with self.assertRaises(KernelError) as root_error:
                ArtifactStore(root_link)
            self.assertEqual(root_error.exception.code, "ARTIFACT_STORE_UNAVAILABLE")
            with self.assertRaises(KernelError) as store_error:
                StudyStore(":memory:", str(root_link))
            self.assertEqual(store_error.exception.code, "ARTIFACT_STORE_UNAVAILABLE")

            root = base / "artifacts"
            store = ArtifactStore(root)
            content = "Candidate Prompt content for a symlink-shard regression."
            digest = store.digest_from_ref(store.ref_for(content.encode("utf-8")))
            (root / digest[:2]).symlink_to(outside, target_is_directory=True)
            with self.assertRaises(KernelError) as shard_error:
                store.put_text("candidate_prompt", content, max_bytes=131_072)
            self.assertEqual(shard_error.exception.code, "ARTIFACT_STORE_UNAVAILABLE")
            self.assertFalse((outside / digest).exists())

    def test_rejects_non_private_existing_directories_and_artifacts(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "artifacts"
            root.mkdir(mode=0o755)
            root.chmod(0o755)
            with self.assertRaises(KernelError) as root_error:
                ArtifactStore(root)
            self.assertEqual(root_error.exception.code, "ARTIFACT_STORE_UNAVAILABLE")

            root.chmod(0o700)
            store = ArtifactStore(root)
            content = "Candidate Prompt content with intentionally unsafe permissions."
            record = store.put_text("candidate_prompt", content, max_bytes=131_072)
            artifact_path = root / record.sha256[:2] / record.sha256
            artifact_path.chmod(0o644)
            with self.assertRaises(KernelError) as artifact_error:
                store.verify(record.ref, byte_size=record.byte_size, max_bytes=131_072)
            self.assertEqual(artifact_error.exception.code, "ARTIFACT_INTEGRITY_ERROR")

    def test_syncs_a_directory_after_installing_an_artifact(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            store = ArtifactStore(Path(directory) / "artifacts")
            synchronized_modes: list[int] = []
            original_fsync = os.fsync

            def record_fsync(descriptor: int) -> None:
                synchronized_modes.append(os.fstat(descriptor).st_mode)
                original_fsync(descriptor)

            with patch("prompt_optimizer_kernel.artifact_store.os.fsync", side_effect=record_fsync):
                store.put_text(
                    "candidate_prompt",
                    "Candidate Prompt content whose directory entry must be durable.",
                    max_bytes=131_072,
                )
            self.assertTrue(any(stat.S_ISDIR(mode) for mode in synchronized_modes))

    def test_portable_fallback_rejects_replaced_root_and_shard(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            root = base / "artifacts"
            store = ArtifactStore(root)
            record = store.put_text(
                "candidate_prompt",
                "Candidate Prompt stored before portable-path replacement.",
                max_bytes=131_072,
            )

            shard = root / record.sha256[:2]
            relocated_shard = base / "relocated-shard"
            shard.rename(relocated_shard)
            shard.symlink_to(relocated_shard, target_is_directory=True)
            try:
                with (
                    patch("prompt_optimizer_kernel.artifact_store._SUPPORTS_DIRECTORY_FDS", False),
                    self.assertRaises(KernelError) as shard_error,
                ):
                    store.verify(record.ref, byte_size=record.byte_size, max_bytes=131_072)
                self.assertEqual(shard_error.exception.code, "ARTIFACT_STORE_UNAVAILABLE")
            finally:
                shard.unlink(missing_ok=True)
                relocated_shard.rename(shard)

            relocated_root = base / "relocated-artifacts"
            root.rename(relocated_root)
            root.symlink_to(relocated_root, target_is_directory=True)
            try:
                with (
                    patch("prompt_optimizer_kernel.artifact_store._SUPPORTS_DIRECTORY_FDS", False),
                    self.assertRaises(KernelError) as root_error,
                ):
                    store.verify(record.ref, byte_size=record.byte_size, max_bytes=131_072)
                self.assertEqual(root_error.exception.code, "ARTIFACT_STORE_UNAVAILABLE")
            finally:
                root.unlink(missing_ok=True)

    def test_portable_fallback_syncs_the_directory_after_install(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            store = ArtifactStore(Path(directory) / "artifacts")
            events: list[str] = []
            original_fsync = os.fsync
            original_replace = os.replace

            def record_fsync(descriptor: int) -> None:
                mode = os.fstat(descriptor).st_mode
                events.append("directory-sync" if stat.S_ISDIR(mode) else "file-sync")
                original_fsync(descriptor)

            def record_replace(source: Path, destination: Path) -> None:
                events.append("replace")
                original_replace(source, destination)

            with (
                patch("prompt_optimizer_kernel.artifact_store._SUPPORTS_DIRECTORY_FDS", False),
                patch("prompt_optimizer_kernel.artifact_store.os.fsync", side_effect=record_fsync),
                patch("prompt_optimizer_kernel.artifact_store.os.replace", side_effect=record_replace),
            ):
                store.put_text(
                    "candidate_prompt",
                    "Candidate Prompt content persisted through the portable fallback.",
                    max_bytes=131_072,
                )

            replace_index = events.index("replace")
            self.assertIn("directory-sync", events[replace_index + 1:])


class CandidateArtifactTest(unittest.TestCase):
    def test_materialize_commits_content_addressed_candidate_and_budget(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            result = store.commit_experiment(materialize())
            self.assertEqual(result["operation"], "materialize_candidate")
            self.assertEqual(result["hypothesis_id"], "hypothesis-1")
            self.assertEqual(result["status"], "materialized")
            self.assertEqual(result["generation"], 1)
            self.assertEqual(result["parent_candidate_ids"], [])
            self.assertEqual(result["previous_revision"], 4)
            self.assertEqual(result["new_revision"], 5)
            self.assertEqual(result["budget"], {"name": "candidates", "committed": 1, "remaining": 24})
            self.assertRegex(result["action_id"], r"^candidate-action-[0-9a-f]{64}$")
            self.assertRegex(result["candidate_id"], r"^candidate-[0-9a-f]{64}$")
            self.assertEqual(
                result["prompt_artifact_ref"],
                f"artifact:sha256:{result['prompt_sha256']}",
            )
            self.assertEqual(
                store.artifacts.read_text(
                    result["prompt_artifact_ref"], max_bytes=131_072
                ),
                materialize()["candidate_prompt"],
            )
            observed = store.observe("segmentation-v1", 5, **controller_context())
            self.assertEqual(observed["frontier"]["candidates"], [{
                "candidate_id": result["candidate_id"],
                "hypothesis_id": "hypothesis-1",
                "status": "materialized",
                "generation": 1,
                "parent_candidate_ids": [],
                "prompt": {
                    "sha256": result["prompt_sha256"],
                    "artifact_ref": result["prompt_artifact_ref"],
                },
            }])
            candidate_budget = next(
                item for item in observed["budget"]["counters"] if item["name"] == "candidates"
            )
            self.assertEqual(candidate_budget, {
                "name": "candidates", "hard_limit": 32, "used": 8, "reserved": 0, "remaining": 24,
            })
            self.assertIn(result["prompt_artifact_ref"], observed["artifact_refs"])
            self.assertIn(
                {"kind": "request_experiment", "mode": "execute", "reason": "The active Goal may materialize one Candidate or screen one materialized Candidate."},
                observed["allowed_actions"],
            )

    def test_materialize_replay_is_identical_and_does_not_double_spend(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            first = store.commit_experiment(materialize())
            replayed = store.commit_experiment(materialize())
            self.assertEqual(replayed, first)
            observed = store.observe("segmentation-v1")
            candidate_budget = next(
                item for item in observed["budget"]["counters"] if item["name"] == "candidates"
            )
            self.assertEqual(candidate_budget["used"], 8)
            self.assertEqual(len(observed["frontier"]["candidates"]), 1)
            audit = store._connection.execute(
                "SELECT request_json FROM candidate_actions WHERE study_id = ?",
                ("segmentation-v1",),
            ).fetchone()
            self.assertNotIn(str(materialize()["candidate_prompt"]), audit["request_json"])
            self.assertIn("candidate_prompt_sha256", audit["request_json"])

    def test_materialize_records_parent_lineage_and_generation(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            parent = store.commit_experiment(materialize())
            child = store.commit_experiment(materialize(
                expected_revision=5,
                idempotency_key="agent-candidate-2",
                parent_candidate_ids=[parent["candidate_id"]],
                candidate_prompt="Preserve product model suffixes before applying dictionary-based segmentation rules.",
            ))
            self.assertEqual(child["generation"], 2)
            self.assertEqual(child["parent_candidate_ids"], [parent["candidate_id"]])
            observed = store.observe("segmentation-v1", 6, **controller_context())
            self.assertEqual(observed["frontier"]["candidates"][1]["generation"], 2)
            self.assertEqual(
                observed["frontier"]["candidates"][1]["parent_candidate_ids"],
                [parent["candidate_id"]],
            )

    def test_candidate_rejects_conflicts_unknown_refs_and_duplicate_content(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            first = store.commit_experiment(materialize())
            with self.assertRaises(KernelError) as conflict:
                store.commit_experiment(materialize(candidate_prompt="A different prompt for the same key."))
            self.assertEqual(conflict.exception.code, "IDEMPOTENCY_CONFLICT")
            with self.assertRaises(KernelError) as unknown_parent:
                store.commit_experiment(materialize(
                    expected_revision=5,
                    idempotency_key="agent-candidate-parent",
                    parent_candidate_ids=["candidate-" + "f" * 64],
                    candidate_prompt="A distinct prompt that cites a Candidate outside this Study.",
                ))
            self.assertEqual(unknown_parent.exception.code, "UNKNOWN_REFERENCE")
            with self.assertRaises(KernelError) as foreign_artifact:
                store.commit_experiment(materialize(
                    expected_revision=5,
                    idempotency_key="agent-candidate-artifact",
                    evidence_refs=[artifact("e")],
                    candidate_prompt="A distinct prompt with a foreign evidence reference.",
                ))
            self.assertEqual(foreign_artifact.exception.code, "FORBIDDEN_ARTIFACT_REF")
            with self.assertRaises(KernelError) as duplicate:
                store.commit_experiment(materialize(
                    expected_revision=5,
                    idempotency_key="agent-candidate-duplicate",
                ))
            self.assertEqual(duplicate.exception.code, "CANDIDATE_ALREADY_EXISTS")
            self.assertEqual(store.observe("segmentation-v1")["revision"], first["new_revision"])

    def test_candidate_rejects_invalid_hypothesis_prompt_and_protected_content(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            cases = [
                (materialize(hypothesis_id="missing"), "HYPOTHESIS_NOT_FOUND"),
                (materialize(idempotency_key="short-prompt", candidate_prompt="short"), "INVALID_CANDIDATE_PROMPT"),
                (materialize(idempotency_key="large-prompt", candidate_prompt="字" * 50_000), "CANDIDATE_PROMPT_TOO_LARGE"),
                (materialize(idempotency_key="protected-prompt", candidate_prompt="Prefix TOP_SECRET_PROTECTED_SAMPLE suffix"), "FORBIDDEN_CANDIDATE_CONTENT"),
                (materialize(idempotency_key="surrogate-prompt", candidate_prompt="Candidate Prompt with invalid surrogate \ud800"), "INVALID_CANDIDATE_PROMPT"),
            ]
            for request, code in cases:
                with self.subTest(code=code), self.assertRaises(KernelError) as raised:
                    store.commit_experiment(request)
                self.assertEqual(raised.exception.code, code)
            self.assertEqual(store.observe("segmentation-v1")["revision"], 4)

    def test_candidate_hard_budget_is_atomic(self) -> None:
        exhausted = seed()
        exhausted["budgets"][1] = {"name": "candidates", "hard_limit": 7, "used": 7}
        with StudyStore(":memory:") as store:
            store.bootstrap(exhausted)
            store.commit_controller_lease(controller())
            observed = store.observe("segmentation-v1", 4, **controller_context())
            self.assertIn(
                {
                    "kind": "request_experiment",
                    "mode": "suggest_only",
                    "reason": "The candidates hard budget is exhausted.",
                },
                observed["allowed_actions"],
            )
            with self.assertRaises(KernelError) as raised:
                store.commit_experiment(materialize())
            self.assertEqual(raised.exception.code, "BUDGET_EXHAUSTED")
            self.assertEqual(store.observe("segmentation-v1")["revision"], 4)

    def test_prepared_action_blocks_other_mutations_and_same_retry_recovers(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            original = store.artifacts.put_text
            with patch.object(
                store.artifacts,
                "put_text",
                side_effect=KernelError("ARTIFACT_STORE_UNAVAILABLE", "temporary failure"),
            ):
                with self.assertRaises(KernelError) as failed:
                    store.commit_experiment(materialize())
            self.assertEqual(failed.exception.code, "ARTIFACT_STORE_UNAVAILABLE")
            prepared = store._connection.execute(
                "SELECT status FROM candidate_actions WHERE study_id = ?",
                ("segmentation-v1",),
            ).fetchone()
            self.assertEqual(prepared["status"], "prepared")
            with self.assertRaises(KernelError) as hypothesis_blocked:
                store.commit_hypothesis(propose())
            self.assertEqual(hypothesis_blocked.exception.code, "ACTION_IN_PROGRESS")
            with self.assertRaises(KernelError) as lease_blocked:
                store.commit_controller_lease(controller("release", expected_revision=4))
            self.assertEqual(lease_blocked.exception.code, "ACTION_IN_PROGRESS")
            store.artifacts.put_text = original
            recovered = store.commit_experiment(materialize())
            self.assertEqual(recovered["new_revision"], 5)
            self.assertEqual(
                store._connection.execute(
                    "SELECT status FROM candidate_actions WHERE study_id = ?",
                    ("segmentation-v1",),
                ).fetchone()["status"],
                "committed",
            )

    def test_committed_replay_detects_missing_or_tampered_artifact(self) -> None:
        with StudyStore(":memory:") as store:
            bootstrap_owned(store)
            committed = store.commit_experiment(materialize())
            digest = committed["prompt_sha256"]
            artifact_path = store.artifacts.root / digest[:2] / digest
            artifact_path.write_text("tampered", encoding="utf-8")
            with self.assertRaises(KernelError) as raised:
                store.commit_experiment(materialize())
            self.assertEqual(raised.exception.code, "ARTIFACT_INTEGRITY_ERROR")



class ScreenEvaluationTest(unittest.TestCase):
    def _materialized(self, store: StudyStore) -> dict[str, object]:
        bootstrap_owned(store)
        return store.commit_experiment(materialize())

    def test_screen_reserves_binds_runs_and_settles_exactly_once(self) -> None:
        with StudyStore(":memory:") as store:
            candidate = self._materialized(store)
            prepared = store.commit_experiment(screen(str(candidate["candidate_id"])))
            self.assertEqual(prepared["status"], "prepared")
            self.assertEqual(prepared["previous_revision"], 5)
            self.assertEqual(prepared["new_revision"], 6)
            self.assertEqual(prepared["budgets"], [{"name": "episodes", "reserved": 1, "remaining": 5}])
            running = store.bind_evaluation_job(bind(str(prepared["evaluation_run_id"])))
            self.assertEqual(running["status"], "running")
            self.assertEqual(running["job_id"], "prompt-optimization-evaluation-1")
            worker = store.run_screen_evaluation("segmentation-v1", str(prepared["evaluation_run_id"]))
            settled = store.settle_evaluation({
                "study_id": "segmentation-v1",
                "evaluation_run_id": prepared["evaluation_run_id"],
                "attempt": 1,
                "job_id": "prompt-optimization-evaluation-1",
                "outcome": "completed",
            })
            replayed = store.settle_evaluation({
                "study_id": "segmentation-v1",
                "evaluation_run_id": prepared["evaluation_run_id"],
                "attempt": 1,
                "job_id": "prompt-optimization-evaluation-1",
                "outcome": "completed",
            })
            self.assertEqual(replayed, settled)
            self.assertEqual(settled["status"], "completed")
            self.assertEqual(settled["previous_revision"], 6)
            self.assertEqual(settled["new_revision"], 7)
            self.assertEqual(settled["budgets"], [{"name": "episodes", "committed": 1, "released": 0, "remaining": 5}])
            observed = store.observe("segmentation-v1", 7, **controller_context())
            self.assertEqual(observed["state"], "exploring")
            self.assertEqual(observed["evaluations"][0]["status"], "completed")
            self.assertEqual(observed["evaluations"][0]["aggregate_metrics"], worker["metrics"])
            self.assertEqual(observed["budget"]["counters"][0], {
                "name": "episodes", "hard_limit": 8, "used": 3, "reserved": 0, "remaining": 5,
            })

    def test_same_candidate_cannot_repeat_deterministic_screen(self) -> None:
        with StudyStore(":memory:") as store:
            candidate = self._materialized(store)
            prepared = store.commit_experiment(screen(str(candidate["candidate_id"])))
            store.bind_evaluation_job(bind(str(prepared["evaluation_run_id"])))
            store.settle_evaluation({
                "study_id": "segmentation-v1",
                "evaluation_run_id": prepared["evaluation_run_id"],
                "attempt": 1,
                "job_id": "prompt-optimization-evaluation-1",
                "outcome": "completed",
            })
            with self.assertRaises(KernelError) as raised:
                store.commit_experiment(screen(
                    str(candidate["candidate_id"]),
                    expected_revision=7,
                    idempotency_key="agent-screen-2",
                ))
            self.assertEqual(raised.exception.code, "EVALUATION_ALREADY_EXISTS")

    def test_job_start_failure_abandons_prepared_attempt_exactly_once(self) -> None:
        with StudyStore(":memory:") as store:
            candidate = self._materialized(store)
            prepared = store.commit_experiment(screen(str(candidate["candidate_id"])))
            request = {
                "study_id": "segmentation-v1",
                "evaluation_run_id": prepared["evaluation_run_id"],
                "action_id": prepared["action_id"],
                "attempt": 1,
                "reason_code": "JOB_START_FAILED",
            }
            abandoned = store.abandon_evaluation(request)
            replayed = store.abandon_evaluation(request)
            self.assertEqual(replayed, abandoned)
            self.assertEqual(abandoned["status"], "failed")
            self.assertEqual(abandoned["reason_code"], "JOB_START_FAILED")
            self.assertEqual(abandoned["previous_revision"], 6)
            self.assertEqual(abandoned["new_revision"], 7)
            self.assertEqual(
                abandoned["budgets"],
                [{"name": "episodes", "committed": 0, "released": 1, "remaining": 6}],
            )
            observed = store.observe("segmentation-v1", 7, **controller_context())
            self.assertEqual(observed["state"], "exploring")
            self.assertEqual(observed["evaluations"][0]["status"], "failed")
            self.assertEqual(observed["evaluations"][0]["reason_code"], "JOB_START_FAILED")
            self.assertEqual(observed["budget"]["counters"][0]["reserved"], 0)
            with self.assertRaises(KernelError) as stale:
                store.bind_evaluation_job(bind(str(prepared["evaluation_run_id"])))
            self.assertEqual(stale.exception.code, "EVALUATION_ATTEMPT_STALE")

    def test_cancel_releases_reservation_without_spending(self) -> None:
        with StudyStore(":memory:") as store:
            candidate = self._materialized(store)
            prepared = store.commit_experiment(screen(str(candidate["candidate_id"])))
            store.bind_evaluation_job(bind(str(prepared["evaluation_run_id"])))
            settled = store.settle_evaluation({
                "study_id": "segmentation-v1",
                "evaluation_run_id": prepared["evaluation_run_id"],
                "attempt": 1,
                "job_id": "prompt-optimization-evaluation-1",
                "outcome": "killed",
                "reason_code": "CANCELLED_BY_OWNER",
            })
            self.assertEqual(settled["budgets"], [{"name": "episodes", "committed": 0, "released": 1, "remaining": 6}])
            self.assertEqual(store.observe("segmentation-v1")["budget"]["counters"][0]["used"], 2)

    def test_active_evaluation_blocks_mutations_and_recovery_reuses_reservation(self) -> None:
        with StudyStore(":memory:") as store:
            candidate = self._materialized(store)
            prepared = store.commit_experiment(screen(str(candidate["candidate_id"])))
            store.bind_evaluation_job(bind(str(prepared["evaluation_run_id"])))
            with self.assertRaises(KernelError) as blocked:
                store.commit_hypothesis(propose(expected_revision=6, idempotency_key="blocked-hypothesis"))
            self.assertEqual(blocked.exception.code, "ACTION_IN_PROGRESS")
            recovered = store.recover_evaluation({
                "study_id": "segmentation-v1",
                "expected_revision": 6,
                "idempotency_key": "recover-screen-1",
                "evaluation_run_id": prepared["evaluation_run_id"],
                "rationale": "The prior process-local Harness Job is no longer available after restart.",
                **controller_context(),
            })
            self.assertEqual(recovered["operation"], "recover")
            self.assertEqual(recovered["attempt"], 2)
            self.assertEqual(recovered["budgets"], [{"name": "episodes", "reserved": 1, "remaining": 5}])
            self.assertEqual(store.observe("segmentation-v1")["budget"]["counters"][0]["reserved"], 1)
            old = store._connection.execute(
                "SELECT status FROM evaluation_actions WHERE evaluation_run_id = ? AND attempt = 1",
                (prepared["evaluation_run_id"],),
            ).fetchone()
            self.assertEqual(old["status"], "lost")
            store.bind_evaluation_job(bind(str(prepared["evaluation_run_id"]), attempt=2, job_id="prompt-optimization-evaluation-2"))
            settled = store.settle_evaluation({
                "study_id": "segmentation-v1",
                "evaluation_run_id": prepared["evaluation_run_id"],
                "attempt": 2,
                "job_id": "prompt-optimization-evaluation-2",
                "outcome": "failed",
                "reason_code": "WORKER_FAILED",
            })
            self.assertEqual(settled["new_revision"], 8)
            self.assertEqual(settled["budgets"][0]["released"], 1)

    def test_screen_rejects_unknown_candidate_profile_budget_and_conflicting_replay(self) -> None:
        with StudyStore(":memory:") as store:
            candidate = self._materialized(store)
            with self.assertRaises(KernelError) as missing:
                store.commit_experiment(screen("candidate-" + "f" * 64))
            self.assertEqual(missing.exception.code, "CANDIDATE_NOT_FOUND")
            with self.assertRaises(KernelError) as profile:
                store.commit_experiment(screen(str(candidate["candidate_id"]), idempotency_key="screen-profile", evaluation_profile="arbitrary"))
            self.assertEqual(profile.exception.code, "EVALUATION_PROFILE_INVALID")
            prepared = store.commit_experiment(screen(str(candidate["candidate_id"])))
            replayed = store.commit_experiment(screen(str(candidate["candidate_id"])))
            self.assertEqual(replayed, prepared)
            with self.assertRaises(KernelError) as conflict:
                store.commit_experiment(screen(str(candidate["candidate_id"]), rationale="A different rationale under the same idempotency key."))
            self.assertEqual(conflict.exception.code, "IDEMPOTENCY_CONFLICT")

        exhausted = seed()
        exhausted["budgets"][0] = {"name": "episodes", "hard_limit": 2, "used": 2}
        with StudyStore(":memory:") as store:
            store.bootstrap(exhausted)
            store.commit_controller_lease(controller())
            candidate = store.commit_experiment(materialize())
            with self.assertRaises(KernelError) as budget:
                store.commit_experiment(screen(str(candidate["candidate_id"])))
            self.assertEqual(budget.exception.code, "BUDGET_EXHAUSTED")
            self.assertEqual(store.observe("segmentation-v1")["revision"], 5)


if __name__ == "__main__":
    unittest.main()
