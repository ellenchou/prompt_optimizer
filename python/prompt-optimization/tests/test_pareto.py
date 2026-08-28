from __future__ import annotations

import unittest

from prompt_optimizer_kernel.pareto import CandidateEvidence, ParetoPolicy, select_pareto_finalist


def evidence(candidate_id: str, *, target: int, overall: int, recovery: int, growth: int, guard: int = 0):
    return CandidateEvidence(
        candidate_id,
        {
            "target_delta_combined_score_lcb_bps": target,
            "overall_delta_combined_score_lcb_bps": overall,
            "badcase_recovery_rate_bps": recovery,
            "guard_delta_boundary_f1_lcb_bps": guard,
            "guard_delta_combined_score_lcb_bps": guard,
            "parse_failure_count": 0,
            "overall_baseline_hard_validity_bps": 10_000,
            "overall_candidate_hard_validity_bps": 10_000,
            "target_baseline_hard_validity_bps": 10_000,
            "target_candidate_hard_validity_bps": 10_000,
            "guard_baseline_hard_validity_bps": 10_000,
            "guard_candidate_hard_validity_bps": 10_000,
        },
        100 + growth,
        100,
    )


class ParetoSelectionTest(unittest.TestCase):
    def test_frontier_and_tie_break_are_deterministic(self) -> None:
        result = select_pareto_finalist(
            [
                evidence("candidate-a", target=500, overall=100, recovery=5000, growth=20),
                evidence("candidate-b", target=400, overall=200, recovery=7000, growth=10),
                evidence("candidate-c", target=100, overall=0, recovery=1000, growth=30),
            ],
            ParetoPolicy(3, -200, -200, 10_000, 0),
        )
        self.assertEqual(result.finalist_candidate_id, "candidate-a")
        self.assertEqual(set(result.frontier_candidate_ids), {"candidate-a", "candidate-b"})
        self.assertEqual(result.ranked_candidate_ids, ("candidate-a", "candidate-b"))

    def test_safety_filter_precedes_pareto(self) -> None:
        result = select_pareto_finalist(
            [evidence("candidate-a", target=900, overall=900, recovery=9000, growth=1, guard=-500)],
            ParetoPolicy(2, -200, -200, 10_000, 0),
        )
        self.assertIsNone(result.finalist_candidate_id)
        self.assertEqual(result.rejected[0]["reason_codes"], [
            "PARETO_GUARD_F1_REGRESSION",
            "PARETO_GUARD_COMBINED_REGRESSION",
        ])


if __name__ == "__main__":
    unittest.main()
