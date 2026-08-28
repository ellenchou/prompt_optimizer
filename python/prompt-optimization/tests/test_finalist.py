from __future__ import annotations

import unittest

from prompt_optimizer_kernel.finalist import AdaptiveGatePolicy, compute_gate_band, evaluate_finalist_gate


POLICY = AdaptiveGatePolicy(
    7500, 8600, 8400,
    400, 200, 100,
    -100, -200, -200,
    -100, -100, -200, -200,
    10_000, 0,
    -83, -20, -50, 1, 0,
)


def metrics(*, baseline: int = 8200, target: int = 300, overall: int = 0, guard: int = 0, combined: int = 0, fixed: int = 1, regressions: int = 0):
    value = {
        "parse_failure_count": 0,
        "overall_baseline_boundary_f1_bps": baseline,
        "target_delta_boundary_f1_lcb_bps": target,
        "overall_delta_boundary_f1_lcb_bps": overall,
        "guard_delta_boundary_f1_lcb_bps": guard,
        "overall_delta_combined_score_lcb_bps": combined,
        "fixed_badcase_count": fixed,
        "new_regression_count": regressions,
    }
    for bucket in ("overall", "target", "guard"):
        value[f"{bucket}_baseline_hard_validity_bps"] = 10_000
        value[f"{bucket}_candidate_hard_validity_bps"] = 10_000
    return value


class AdaptiveFinalistGateTest(unittest.TestCase):
    def test_band_hysteresis(self) -> None:
        self.assertEqual(compute_gate_band(8700, None, POLICY), "high")
        self.assertEqual(compute_gate_band(8500, "high", POLICY), "high")
        self.assertEqual(compute_gate_band(8300, "high", POLICY), "mid")
        self.assertEqual(compute_gate_band(7000, "mid", POLICY), "low")

    def test_standard_and_late_round_paths(self) -> None:
        decision = evaluate_finalist_gate(
            opt_val_metrics=metrics(baseline=8200, target=250),
            dev_metrics=metrics(target=0),
            previous_band=None,
            policy=POLICY,
        )
        self.assertEqual(decision[:3], ("eligible", "FINALIST_THRESHOLDS_MET", "mid"))
        late = evaluate_finalist_gate(
            opt_val_metrics=metrics(baseline=9000, target=-50, overall=-10, combined=-30),
            dev_metrics=metrics(target=0),
            previous_band="high",
            policy=POLICY,
        )
        self.assertEqual(late[:3], ("eligible", "FINALIST_LATE_ROUND_EVIDENCE_MET", "high"))

    def test_new_regression_blocks_late_round(self) -> None:
        decision = evaluate_finalist_gate(
            opt_val_metrics=metrics(baseline=9000, target=-50, overall=-10, combined=-30, regressions=1),
            dev_metrics=metrics(target=0),
            previous_band="high",
            policy=POLICY,
        )
        self.assertEqual(decision[0], "reject")


if __name__ == "__main__":
    unittest.main()
