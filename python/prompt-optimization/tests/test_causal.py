from __future__ import annotations

import json
import unittest

from prompt_optimizer_kernel import StudyStore
from prompt_optimizer_kernel.causal import build_causal_ledger


class CausalLedgerTest(unittest.TestCase):
    def test_ledger_uses_opt_val_transitions_without_raw_content(self) -> None:
        outcomes = [
            {"sample_id": "s1", "cluster_id": "cluster-a", "outcome": "fixed_badcase"},
            {"sample_id": "s2", "cluster_id": "cluster-a", "outcome": "retained_correct"},
        ]
        with StudyStore(":memory:") as store:
            result = build_causal_ledger(
                store.artifacts,
                evaluation_run_id="evaluation-run-" + "1" * 64,
                candidate_id="candidate-" + "2" * 64,
                hypothesis_id="hypothesis-1",
                metrics={
                    "parse_failure_count": 0,
                    "overall_candidate_hard_validity_bps": 10_000,
                    "overall_delta_combined_score_bps": 500,
                    "target_delta_combined_score_bps": 1_000,
                    "guard_delta_combined_score_bps": 0,
                },
                sample_outcomes=outcomes,
            )
            payload = store.artifacts.read_text(result.evidence.ref, max_bytes=131_072)
        self.assertEqual(result.summary["hypothesis_outcome"], "supported")
        self.assertEqual(result.summary["outcome_counts"]["fixed_badcase"], 1)
        self.assertEqual(result.summary["reflection"], {
            "schema_version": 1,
            "prioritized_failing_clusters": [],
            "unclustered_failure_count": 0,
            "parse_failure_count": 0,
            "candidate_hard_validity_bps": 10_000,
            "delta_combined_score_bps": {
                "overall": 500, "target": 1_000, "guard": 0,
            },
            "transition_counts": {
                "fixed_badcase": 1, "new_regression": 0, "persistent_failure": 0,
            },
        })
        evidence = json.loads(payload)
        self.assertEqual(evidence["reflection"], result.summary["reflection"])
        self.assertNotIn("input_text", evidence)

    def test_reflection_prioritizes_aggregate_unresolved_clusters(self) -> None:
        outcomes = [
            {"sample_id": "s1", "cluster_id": "cluster-b", "outcome": "persistent_failure"},
            {"sample_id": "s2", "cluster_id": "cluster-b", "outcome": "new_regression"},
            {"sample_id": "s3", "cluster_id": "cluster-a", "outcome": "persistent_failure"},
            {"sample_id": "s4", "outcome": "unstable"},
        ]
        with StudyStore(":memory:") as store:
            result = build_causal_ledger(
                store.artifacts,
                evaluation_run_id="evaluation-run-" + "1" * 64,
                candidate_id="candidate-" + "2" * 64,
                hypothesis_id="hypothesis-1",
                metrics={
                    "parse_failure_count": 2,
                    "overall_candidate_hard_validity_bps": 9_000,
                    "overall_delta_combined_score_bps": -50,
                    "target_delta_combined_score_bps": 100,
                    "guard_delta_combined_score_bps": -200,
                },
                sample_outcomes=outcomes,
            )
        reflection = result.summary["reflection"]
        self.assertEqual(
            [item["cluster_id"] for item in reflection["prioritized_failing_clusters"]],
            ["cluster-b", "cluster-a"],
        )
        self.assertEqual(reflection["unclustered_failure_count"], 1)
        self.assertEqual(reflection["parse_failure_count"], 2)
        self.assertEqual(reflection["candidate_hard_validity_bps"], 9_000)


if __name__ == "__main__":
    unittest.main()
