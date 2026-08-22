from __future__ import annotations

import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

from prompt_optimizer_kernel import KernelError, StudyStore
from prompt_optimizer_kernel.store import APPLICATION_ID, SCHEMA_VERSION, validate_public_observation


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
            "prompt_sha256": "a" * 64,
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
        ],
        "artifact_refs": [artifact("d")],
        "protected_samples": [
            {"sample_id": "protected-1", "payload": "TOP_SECRET_PROTECTED_SAMPLE"}
        ],
    }


def propose(**overrides: object) -> dict[str, object]:
    request: dict[str, object] = {
        "study_id": "segmentation-v1",
        "expected_revision": 3,
        "idempotency_key": "agent-propose-1",
        "operation": "propose",
        "hypothesis_id": "hypothesis-2",
        "statement": "Adding explicit compound-noun counterexamples should reduce over-segmentation.",
        "falsification_condition": "Reject when the model-suffix cluster score does not improve by 50 bps.",
        "target_cluster_ids": ["cluster-model-suffix"],
        "evidence_refs": [artifact("b")],
        "rationale": "Cluster evidence shows suffix boundaries dominate remaining failures.",
    }
    request.update(overrides)
    return request


def retire(**overrides: object) -> dict[str, object]:
    request: dict[str, object] = {
        "study_id": "segmentation-v1",
        "expected_revision": 3,
        "idempotency_key": "agent-retire-1",
        "operation": "retire",
        "hypothesis_id": "hypothesis-1",
        "evidence_refs": [artifact("c")],
        "rationale": "A narrower hypothesis now owns this evidence and research direction.",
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
            self.assertEqual(
                observation["allowed_actions"],
                [
                    {
                        "kind": "propose_hypothesis",
                        "mode": "execute",
                        "reason": "The study accepts one revision-fenced hypothesis mutation.",
                    },
                    {
                        "kind": "request_experiment",
                        "mode": "suggest_only",
                        "reason": "A mutable hypothesis exists, but no experiment executor is installed.",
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
                },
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

    def test_version_one_database_is_rejected_without_migration(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            database = Path(directory) / "studies.db"
            connection = sqlite3.connect(database)
            connection.execute(f"PRAGMA application_id = {APPLICATION_ID}")
            connection.execute("PRAGMA user_version = 1")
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
        self.assertEqual(version, SCHEMA_VERSION)
        self.assertIn("request_json", action_columns)
        self.assertIn("committed_revision", action_columns)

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


class HypothesisLedgerTest(unittest.TestCase):
    def test_propose_commits_and_observe_shows_new_revision(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
            result = store.commit_hypothesis(propose())
            self.assertEqual(result["study_id"], "segmentation-v1")
            self.assertEqual(result["hypothesis_id"], "hypothesis-2")
            self.assertEqual(result["operation"], "propose")
            self.assertEqual(result["status"], "proposed")
            self.assertEqual(result["previous_revision"], 3)
            self.assertEqual(result["new_revision"], 4)
            self.assertRegex(result["action_id"], r"^hypothesis-action-[0-9a-f]{64}$")
            observation = store.observe("segmentation-v1")
            proposed = [item for item in observation["hypotheses"] if item["hypothesis_id"] == "hypothesis-2"]
            self.assertEqual(observation["revision"], 4)
            self.assertEqual(len(proposed), 1)
            self.assertEqual(proposed[0]["status"], "proposed")
            self.assertEqual(proposed[0]["target_cluster_ids"], ["cluster-model-suffix"])
            self.assertEqual(proposed[0]["evidence_refs"], [artifact("b")])

    def test_propose_replay_returns_identical_result_after_later_commit(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
            first = store.commit_hypothesis(propose())
            store.commit_hypothesis(
                propose(
                    idempotency_key="agent-revise-1",
                    operation="revise",
                    expected_revision=4,
                    statement="Refocus the hypothesis on compound-noun counterexamples only.",
                    rationale="Narrowing scope keeps the same cluster ownership.",
                )
            )
            replayed = store.commit_hypothesis(propose())
            self.assertEqual(replayed, first)
            self.assertEqual(store.observe("segmentation-v1")["revision"], 5)

    def test_idempotency_conflict_is_rejected(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
            store.commit_hypothesis(propose())
            conflict = propose(
                hypothesis_id="hypothesis-3",
                expected_revision=4,
                statement="A changed statement for the same idempotency key.",
            )
            with self.assertRaises(KernelError) as raised:
                store.commit_hypothesis(conflict)
            self.assertEqual(raised.exception.code, "IDEMPOTENCY_CONFLICT")

    def test_stale_revision_is_rejected_without_an_action_record(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
            with self.assertRaises(KernelError) as raised:
                store.commit_hypothesis(propose(expected_revision=2))
            self.assertEqual(raised.exception.code, "STUDY_REVISION_MISMATCH")
            count = store._connection.execute("SELECT COUNT(*) FROM mutation_actions").fetchone()[0]
            self.assertEqual(count, 0)

    def test_unknown_cluster_is_rejected(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
            with self.assertRaises(KernelError) as raised:
                store.commit_hypothesis(propose(target_cluster_ids=["cluster-not-real"]))
            self.assertEqual(raised.exception.code, "UNKNOWN_REFERENCE")

    def test_missing_or_trivial_falsification_condition_is_rejected(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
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
            store.bootstrap(seed())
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
            store.bootstrap(seed())
            with self.assertRaises(KernelError) as raised:
                store.commit_hypothesis(propose(evidence_refs=[artifact("e")]))
            self.assertEqual(raised.exception.code, "FORBIDDEN_ARTIFACT_REF")

    def test_missing_and_duplicate_hypothesis_ids_are_rejected(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
            with self.assertRaises(KernelError) as missing:
                store.commit_hypothesis(propose(hypothesis_id=None))
            self.assertEqual(missing.exception.code, "INVALID_HYPOTHESIS_ID")
            with self.assertRaises(KernelError) as duplicate:
                store.commit_hypothesis(propose(hypothesis_id="hypothesis-1"))
            self.assertEqual(duplicate.exception.code, "HYPOTHESIS_ALREADY_EXISTS")

    def test_revise_updates_projection_and_preserves_action_history(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
            store.commit_hypothesis(propose())
            revised = store.commit_hypothesis(
                propose(
                    idempotency_key="agent-revise-1",
                    operation="revise",
                    expected_revision=4,
                    statement="Refocus the hypothesis on compound-noun counterexamples only.",
                    rationale="Narrowing scope keeps the same cluster ownership.",
                )
            )
            self.assertEqual(revised["operation"], "revise")
            self.assertEqual(revised["status"], "proposed")
            observation = store.observe("segmentation-v1")
            entry = [item for item in observation["hypotheses"] if item["hypothesis_id"] == "hypothesis-2"][0]
            self.assertEqual(entry["statement"], "Refocus the hypothesis on compound-noun counterexamples only.")
            self.assertEqual(observation["revision"], 5)
            actions = store._connection.execute(
                "SELECT request_json FROM mutation_actions ORDER BY committed_revision"
            ).fetchall()
            self.assertEqual(len(actions), 2)
            self.assertIn("Adding explicit compound-noun", actions[0]["request_json"])
            self.assertIn("Refocus the hypothesis", actions[1]["request_json"])

    def test_retire_records_a_distinct_terminal_status_and_rationale(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
            retired = store.commit_hypothesis(retire())
            self.assertEqual(retired["status"], "retired")
            action = store._connection.execute(
                "SELECT request_json FROM mutation_actions WHERE idempotency_key = 'agent-retire-1'"
            ).fetchone()
            self.assertIn("narrower hypothesis", action["request_json"])
            observed = store.observe("segmentation-v1")
            self.assertEqual(observed["hypotheses"][0]["status"], "retired")
            with self.assertRaises(KernelError) as raised:
                store.commit_hypothesis(retire(idempotency_key="agent-retire-2", expected_revision=4))
            self.assertEqual(raised.exception.code, "HYPOTHESIS_NOT_MUTABLE")

    def test_retire_rejects_replacement_fields(self) -> None:
        with StudyStore(":memory:") as store:
            store.bootstrap(seed())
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
                store.commit_hypothesis(propose())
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


if __name__ == "__main__":
    unittest.main()
