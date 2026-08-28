from __future__ import annotations

import unittest

from prompt_optimizer_kernel.gate_policy import PairedGatePolicy, evaluate_paired_gate


POLICY = PairedGatePolicy(
    min_overall_f1_lcb_bps=-100,
    min_target_f1_lcb_bps=200,
    min_guard_f1_lcb_bps=-200,
    min_overall_combined_lcb_bps=-100,
    min_hard_validity_bps=9_000,
    max_parse_failure_count=0,
)


def passing_metrics() -> dict[str, int]:
    return {
        "parse_failure_count": 0,
        "overall_baseline_hard_validity_bps": 9_500,
        "overall_candidate_hard_validity_bps": 9_500,
        "target_baseline_hard_validity_bps": 9_000,
        "target_candidate_hard_validity_bps": 9_000,
        "guard_baseline_hard_validity_bps": 10_000,
        "guard_candidate_hard_validity_bps": 10_000,
        "overall_delta_boundary_f1_lcb_bps": -100,
        "target_delta_boundary_f1_lcb_bps": 200,
        "guard_delta_boundary_f1_lcb_bps": -200,
        "overall_delta_combined_score_lcb_bps": -100,
    }


class PairedGatePolicyTest(unittest.TestCase):
    def test_passes_at_every_inclusive_threshold(self) -> None:
        self.assertEqual(
            evaluate_paired_gate(passing_metrics(), POLICY, reason_prefix="PUBLIC"),
            ("pass", "PUBLIC_THRESHOLDS_MET"),
        )

    def test_veto_order_is_stable(self) -> None:
        cases = [
            ("parse_failure_count", 1, "PUBLIC_PARSE_FAILURES"),
            ("overall_candidate_hard_validity_bps", 8_999, "PUBLIC_OVERALL_HARD_VALIDITY"),
            ("target_candidate_hard_validity_bps", 8_999, "PUBLIC_TARGET_HARD_VALIDITY"),
            ("guard_candidate_hard_validity_bps", 8_999, "PUBLIC_GUARD_HARD_VALIDITY"),
            ("overall_delta_boundary_f1_lcb_bps", -101, "PUBLIC_OVERALL_REGRESSION"),
            ("target_delta_boundary_f1_lcb_bps", 199, "PUBLIC_TARGET_THRESHOLD_NOT_MET"),
            ("guard_delta_boundary_f1_lcb_bps", -201, "PUBLIC_GUARD_REGRESSION"),
            ("overall_delta_combined_score_lcb_bps", -101, "PUBLIC_OVERALL_COMBINED_REGRESSION"),
        ]
        for field, value, reason in cases:
            with self.subTest(field=field):
                metrics = passing_metrics()
                metrics[field] = value
                self.assertEqual(
                    evaluate_paired_gate(metrics, POLICY, reason_prefix="PUBLIC"),
                    ("veto", reason),
                )

    def test_hard_validity_is_noninferior_to_a_stronger_baseline(self) -> None:
        metrics = passing_metrics()
        metrics["overall_baseline_hard_validity_bps"] = 10_000
        metrics["overall_candidate_hard_validity_bps"] = 9_999
        self.assertEqual(
            evaluate_paired_gate(metrics, POLICY, reason_prefix="PUBLIC"),
            ("veto", "PUBLIC_OVERALL_HARD_VALIDITY"),
        )


if __name__ == "__main__":
    unittest.main()
