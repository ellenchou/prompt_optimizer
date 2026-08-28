from __future__ import annotations

import unittest

from prompt_optimizer_kernel.certificate import (
    artifact_manifest_sha256,
    build_completion_certificate,
    build_exhaustion_certificate,
    budget_audit_sha256,
    canonical_artifact_manifest,
    canonical_budget_audit,
    canonical_exhaustion_summary,
    canonical_metrics_summary,
    canonical_sha256,
    exhaustion_summary_sha256,
    metrics_summary_sha256,
    public_completion_certificate,
    public_exhaustion_certificate,
)


class CompletionCertificateTest(unittest.TestCase):
    def test_canonical_hash_ignores_mapping_and_collection_order(self) -> None:
        left = canonical_metrics_summary(
            aggregate_metrics={"b": 2, "a": 1},
            evaluations=[
                {
                    "evaluation_run_id": "run-b",
                    "candidate_id": "candidate-b",
                    "evaluation_scope": "screen",
                    "evaluation_profile": "static-v1",
                    "status": "completed",
                    "attempt": 1,
                    "aggregate_metrics": {"z": 3, "a": 1},
                    "evidence_sha256": "b" * 64,
                },
                {
                    "evaluation_run_id": "run-a",
                    "candidate_id": "candidate-a",
                    "evaluation_scope": "selection",
                    "evaluation_profile": "selection-v1",
                    "status": "completed",
                    "attempt": 1,
                    "aggregate_metrics": {"score": 7},
                    "evidence_sha256": "a" * 64,
                },
            ],
            rankings=[{"action_id": "ranking-b", "episode_id": "episode-b"}, {"action_id": "ranking-a", "episode_id": "episode-a"}],
            causal_ledger=[{"evaluation_run_id": "run-b"}, {"evaluation_run_id": "run-a"}],
            finalist_decisions=[{"evaluation_run_id": "run-b"}, {"evaluation_run_id": "run-a"}],
            gate_decision={
                "evaluation_run_id": "run-protected",
                "candidate_id": "candidate-a",
                "decision": "pass",
                "reason_code": "PROTECTED_THRESHOLDS_MET",
                "repeat_count": 3,
                "decision_hash": "c" * 64,
                "committed_revision": 22,
            },
        )
        right = canonical_metrics_summary(
            aggregate_metrics={"a": 1, "b": 2},
            evaluations=list(reversed([
                {
                    "evaluation_run_id": "run-b",
                    "candidate_id": "candidate-b",
                    "evaluation_scope": "screen",
                    "evaluation_profile": "static-v1",
                    "status": "completed",
                    "attempt": 1,
                    "aggregate_metrics": {"a": 1, "z": 3},
                    "evidence_sha256": "b" * 64,
                },
                {
                    "evaluation_run_id": "run-a",
                    "candidate_id": "candidate-a",
                    "evaluation_scope": "selection",
                    "evaluation_profile": "selection-v1",
                    "status": "completed",
                    "attempt": 1,
                    "aggregate_metrics": {"score": 7},
                    "evidence_sha256": "a" * 64,
                },
            ])),
            rankings=[{"action_id": "ranking-a", "episode_id": "episode-a"}, {"action_id": "ranking-b", "episode_id": "episode-b"}],
            causal_ledger=[{"evaluation_run_id": "run-a"}, {"evaluation_run_id": "run-b"}],
            finalist_decisions=[{"evaluation_run_id": "run-a"}, {"evaluation_run_id": "run-b"}],
            gate_decision={
                "evaluation_run_id": "run-protected",
                "candidate_id": "candidate-a",
                "decision": "pass",
                "reason_code": "PROTECTED_THRESHOLDS_MET",
                "repeat_count": 3,
                "decision_hash": "c" * 64,
                "committed_revision": 22,
            },
        )
        self.assertEqual(canonical_sha256(left), canonical_sha256(right))

    def test_protected_private_fields_are_excluded_from_metrics_summary(self) -> None:
        summary = canonical_metrics_summary(
            aggregate_metrics={"score": 1},
            evaluations=[{
                "evaluation_run_id": "run-protected",
                "candidate_id": "candidate-a",
                "evaluation_scope": "protected",
                "evaluation_profile": "protected-v1",
                "status": "completed",
                "attempt": 1,
                "aggregate_metrics": {"secret_metric": 9_999},
                "evidence_sha256": "e" * 64,
                "protected_manifest_sha256": "f" * 64,
                "gate_decision": {
                    "decision": "pass",
                    "reason_code": "PROTECTED_THRESHOLDS_MET",
                    "repeat_count": 3,
                    "decision_hash": "d" * 64,
                    "promoted": True,
                },
            }],
            rankings=[],
            causal_ledger=[],
            finalist_decisions=[],
            gate_decision={
                "evaluation_run_id": "run-protected",
                "candidate_id": "candidate-a",
                "decision": "pass",
                "reason_code": "PROTECTED_THRESHOLDS_MET",
                "repeat_count": 3,
                "decision_hash": "d" * 64,
                "committed_revision": 22,
            },
        )
        encoded = str(summary)
        self.assertNotIn("secret_metric", encoded)
        self.assertNotIn("protected_manifest", encoded)
        self.assertNotIn("e" * 64, encoded)
        self.assertIn("d" * 64, encoded)

    def test_budget_and_artifact_hashes_are_order_independent(self) -> None:
        counters = [
            {"name": "model_calls", "hard_limit": 20, "used": 6, "reserved": 0},
            {"name": "episodes", "hard_limit": 8, "used": 3, "reserved": 0},
        ]
        reservations = [
            {"evaluation_run_id": "run-b", "budget_name": "model_calls", "amount": 6, "committed_amount": 6, "released_amount": 0, "status": "committed"},
            {"evaluation_run_id": "run-a", "budget_name": "episodes", "amount": 1, "committed_amount": 1, "released_amount": 0, "status": "committed"},
        ]
        self.assertEqual(
            budget_audit_sha256(counters=counters, reservations=reservations),
            budget_audit_sha256(counters=list(reversed(counters)), reservations=list(reversed(reservations))),
        )
        self.assertEqual(
            canonical_budget_audit(counters=counters, reservations=reservations)["counters"][0]["name"],
            "episodes",
        )

        artifacts = [
            {"ref": "artifact:sha256:" + "b" * 64, "sha256": "b" * 64, "kind": "candidate_prompt", "byte_size": 4},
            {"ref": "artifact:sha256:" + "a" * 64, "sha256": "a" * 64, "kind": None, "byte_size": None},
        ]
        self.assertEqual(artifact_manifest_sha256(artifacts), artifact_manifest_sha256(list(reversed(artifacts))))
        self.assertIsNone(canonical_artifact_manifest(artifacts)["artifacts"][0]["kind"])

    def test_changed_evidence_or_artifact_changes_the_hash(self) -> None:
        common = {
            "aggregate_metrics": {"score": 1},
            "evaluations": [],
            "rankings": [],
            "causal_ledger": [],
            "finalist_decisions": [],
            "gate_decision": {
                "evaluation_run_id": "run",
                "candidate_id": "candidate",
                "decision": "pass",
                "reason_code": "PASS",
                "repeat_count": 3,
                "decision_hash": "a" * 64,
                "committed_revision": 2,
            },
        }
        changed = {**common, "aggregate_metrics": {"score": 2}}
        self.assertNotEqual(metrics_summary_sha256(**common), metrics_summary_sha256(**changed))
        self.assertNotEqual(
            artifact_manifest_sha256([{"ref": "artifact:sha256:" + "a" * 64, "sha256": "a" * 64, "kind": None, "byte_size": None}]),
            artifact_manifest_sha256([{"ref": "artifact:sha256:" + "b" * 64, "sha256": "b" * 64, "kind": None, "byte_size": None}]),
        )

    def test_certificate_identity_is_derived_from_its_private_body(self) -> None:
        certificate = build_completion_certificate(
            study_id="segmentation-v1",
            study_revision=22,
            candidate_id="candidate-" + "a" * 64,
            evaluation_run_id="evaluation-run-" + "b" * 64,
            harness_session_id="session-main",
            goal_id="goal-main",
            goal_objective_sha256="c" * 64,
            metrics_summary_sha256="d" * 64,
            protected_decision_sha256="e" * 64,
            budget_audit_sha256="f" * 64,
            artifact_manifest_sha256="1" * 64,
        )
        body = {key: value for key, value in certificate.items() if key not in {"certificate_id", "certificate_sha256"}}
        self.assertEqual(certificate["certificate_sha256"], canonical_sha256(body))
        self.assertEqual(certificate["certificate_id"], "completion-certificate-" + certificate["certificate_sha256"])
        self.assertNotIn("harness_session_id", public_completion_certificate(certificate))

    def test_certificate_rejects_invalid_revision_and_hashes(self) -> None:
        values = dict(
            study_id="study",
            study_revision=1,
            candidate_id="candidate",
            evaluation_run_id="run",
            harness_session_id="session",
            goal_id="goal",
            goal_objective_sha256="a" * 64,
            metrics_summary_sha256="b" * 64,
            protected_decision_sha256="c" * 64,
            budget_audit_sha256="d" * 64,
            artifact_manifest_sha256="e" * 64,
        )
        with self.assertRaises(ValueError):
            build_completion_certificate(**{**values, "study_revision": 0})
        with self.assertRaises(ValueError):
            build_completion_certificate(**{**values, "goal_objective_sha256": "not-a-hash"})

    def test_exhaustion_summary_is_order_independent(self) -> None:
        values = {
            "directive_id": "directive-1",
            "episode_id": "episode-1",
            "hypothesis_id": "hypothesis-1",
            "reason_codes": ["NEXT_EPISODE_BUDGET_INSUFFICIENT"],
            "insufficient_budget_names": ["model_calls", "episodes"],
            "requirements": [
                {"name": "model_calls", "required": 28, "remaining": 4},
                {"name": "episodes", "required": 5, "remaining": 1},
            ],
            "evidence_refs": ["artifact:b", "artifact:a"],
        }
        reversed_values = {
            **values,
            "insufficient_budget_names": list(reversed(values["insufficient_budget_names"])),
            "requirements": list(reversed(values["requirements"])),
            "evidence_refs": list(reversed(values["evidence_refs"])),
        }
        self.assertEqual(
            canonical_exhaustion_summary(**values),
            canonical_exhaustion_summary(**reversed_values),
        )
        self.assertEqual(
            exhaustion_summary_sha256(**values),
            exhaustion_summary_sha256(**reversed_values),
        )

    def test_exhaustion_certificate_identity_and_public_projection(self) -> None:
        certificate = build_exhaustion_certificate(
            study_id="segmentation-v1",
            study_revision=23,
            directive_id="directive-" + "a" * 64,
            episode_id="episode-" + "b" * 64,
            hypothesis_id="hypothesis-1",
            reason_codes=["NEXT_EPISODE_BUDGET_INSUFFICIENT"],
            insufficient_budget_names=["episodes", "model_calls"],
            harness_session_id="session-main",
            goal_id="goal-main",
            goal_objective_sha256="c" * 64,
            exhaustion_summary_sha256="d" * 64,
            budget_audit_sha256="e" * 64,
            artifact_manifest_sha256="f" * 64,
        )
        body = {
            key: value
            for key, value in certificate.items()
            if key not in {"certificate_id", "certificate_sha256"}
        }
        self.assertEqual(certificate["certificate_sha256"], canonical_sha256(body))
        self.assertEqual(
            certificate["certificate_id"],
            "completion-certificate-" + str(certificate["certificate_sha256"]),
        )
        public = public_exhaustion_certificate(certificate)
        self.assertNotIn("harness_session_id", public)
        self.assertEqual(public["terminal_state"], "exhausted")
        self.assertEqual(public["outcome"], "exhausted")

    def test_exhaustion_certificate_requires_reason_and_budget_evidence(self) -> None:
        values = dict(
            study_id="study",
            study_revision=1,
            directive_id="directive",
            episode_id="episode",
            hypothesis_id="hypothesis",
            reason_codes=["NEXT_EPISODE_BUDGET_INSUFFICIENT"],
            insufficient_budget_names=["model_calls"],
            harness_session_id="session",
            goal_id="goal",
            goal_objective_sha256="a" * 64,
            exhaustion_summary_sha256="b" * 64,
            budget_audit_sha256="c" * 64,
            artifact_manifest_sha256="d" * 64,
        )
        with self.assertRaises(ValueError):
            build_exhaustion_certificate(**{**values, "reason_codes": []})
        with self.assertRaises(ValueError):
            build_exhaustion_certificate(**{**values, "insufficient_budget_names": []})


if __name__ == "__main__":
    unittest.main()
