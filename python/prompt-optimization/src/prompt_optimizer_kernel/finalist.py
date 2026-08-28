"""Adaptive opt_val/dev eligibility policy for one Pareto finalist."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Mapping


@dataclass(frozen=True)
class AdaptiveGatePolicy:
    """Fixed-point adaptive thresholds for repeated finalist evaluation."""

    band_low_mid_boundary_bps: int
    band_mid_high_enter_bps: int
    band_mid_high_exit_bps: int
    low_band_target_f1_lcb_bps: int
    mid_band_target_f1_lcb_bps: int
    high_band_target_f1_lcb_bps: int
    min_opt_val_overall_f1_lcb_bps: int
    min_opt_val_guard_f1_lcb_bps: int
    min_opt_val_overall_combined_lcb_bps: int
    min_dev_overall_f1_lcb_bps: int
    min_dev_target_f1_lcb_bps: int
    min_dev_guard_f1_lcb_bps: int
    min_dev_overall_combined_lcb_bps: int
    min_hard_validity_bps: int
    max_parse_failure_count: int
    late_target_f1_lcb_bps: int
    late_overall_f1_lcb_bps: int
    late_overall_combined_lcb_bps: int
    late_min_fixed_badcases: int
    late_max_new_regressions: int


def compute_gate_band(
    baseline_overall_f1_bps: int,
    previous_band: str | None,
    policy: AdaptiveGatePolicy,
) -> str:
    """Apply low/mid/high thresholds with high-band hysteresis."""

    if baseline_overall_f1_bps < policy.band_low_mid_boundary_bps:
        return "low"
    if previous_band == "high":
        return (
            "high"
            if baseline_overall_f1_bps >= policy.band_mid_high_exit_bps
            else "mid"
        )
    if baseline_overall_f1_bps >= policy.band_mid_high_enter_bps:
        return "high"
    return "mid"


def _target_threshold(band: str, policy: AdaptiveGatePolicy) -> int:
    if band == "low":
        return policy.low_band_target_f1_lcb_bps
    if band == "high":
        return policy.high_band_target_f1_lcb_bps
    return policy.mid_band_target_f1_lcb_bps


def _validity_reasons(
    split: str,
    metrics: Mapping[str, int],
    policy: AdaptiveGatePolicy,
) -> list[str]:
    reasons: list[str] = []
    if int(metrics.get("parse_failure_count", 2**63 - 1)) > policy.max_parse_failure_count:
        reasons.append(f"FINALIST_{split.upper()}_PARSE_FAILURES")
    for bucket in ("overall", "target", "guard"):
        baseline = int(metrics.get(f"{bucket}_baseline_hard_validity_bps", -1))
        candidate = int(metrics.get(f"{bucket}_candidate_hard_validity_bps", -1))
        if candidate < max(policy.min_hard_validity_bps, baseline):
            reasons.append(f"FINALIST_{split.upper()}_{bucket.upper()}_HARD_VALIDITY")
    return reasons


def evaluate_finalist_gate(
    *,
    opt_val_metrics: Mapping[str, int],
    dev_metrics: Mapping[str, int],
    previous_band: str | None,
    policy: AdaptiveGatePolicy,
) -> tuple[str, str, str, tuple[str, ...]]:
    """Return eligible/reject, reason, new band, and complete audit reasons."""

    band = compute_gate_band(
        int(opt_val_metrics.get("overall_baseline_boundary_f1_bps", 0)),
        previous_band,
        policy,
    )
    reasons = [
        *_validity_reasons("opt_val", opt_val_metrics, policy),
        *_validity_reasons("dev", dev_metrics, policy),
    ]
    standard_checks = (
        (
            "FINALIST_OPT_VAL_TARGET_THRESHOLD",
            int(opt_val_metrics.get("target_delta_boundary_f1_lcb_bps", -10_000)),
            _target_threshold(band, policy),
        ),
        (
            "FINALIST_OPT_VAL_OVERALL_REGRESSION",
            int(opt_val_metrics.get("overall_delta_boundary_f1_lcb_bps", -10_000)),
            policy.min_opt_val_overall_f1_lcb_bps,
        ),
        (
            "FINALIST_OPT_VAL_GUARD_REGRESSION",
            int(opt_val_metrics.get("guard_delta_boundary_f1_lcb_bps", -10_000)),
            policy.min_opt_val_guard_f1_lcb_bps,
        ),
        (
            "FINALIST_OPT_VAL_COMBINED_REGRESSION",
            int(opt_val_metrics.get("overall_delta_combined_score_lcb_bps", -10_000)),
            policy.min_opt_val_overall_combined_lcb_bps,
        ),
        (
            "FINALIST_DEV_OVERALL_REGRESSION",
            int(dev_metrics.get("overall_delta_boundary_f1_lcb_bps", -10_000)),
            policy.min_dev_overall_f1_lcb_bps,
        ),
        (
            "FINALIST_DEV_TARGET_REGRESSION",
            int(dev_metrics.get("target_delta_boundary_f1_lcb_bps", -10_000)),
            policy.min_dev_target_f1_lcb_bps,
        ),
        (
            "FINALIST_DEV_GUARD_REGRESSION",
            int(dev_metrics.get("guard_delta_boundary_f1_lcb_bps", -10_000)),
            policy.min_dev_guard_f1_lcb_bps,
        ),
        (
            "FINALIST_DEV_COMBINED_REGRESSION",
            int(dev_metrics.get("overall_delta_combined_score_lcb_bps", -10_000)),
            policy.min_dev_overall_combined_lcb_bps,
        ),
    )
    failed = [name for name, value, threshold in standard_checks if value < threshold]
    if not reasons and not failed:
        return "eligible", "FINALIST_THRESHOLDS_MET", band, ()

    if band == "high" and not reasons:
        late_checks = (
            int(opt_val_metrics.get("target_delta_boundary_f1_lcb_bps", -10_000))
            >= policy.late_target_f1_lcb_bps,
            int(opt_val_metrics.get("overall_delta_boundary_f1_lcb_bps", -10_000))
            >= policy.late_overall_f1_lcb_bps,
            int(opt_val_metrics.get("overall_delta_combined_score_lcb_bps", -10_000))
            >= policy.late_overall_combined_lcb_bps,
            int(dev_metrics.get("overall_delta_boundary_f1_lcb_bps", -10_000))
            >= policy.min_dev_overall_f1_lcb_bps,
            int(opt_val_metrics.get("fixed_badcase_count", 0))
            >= policy.late_min_fixed_badcases,
            int(opt_val_metrics.get("new_regression_count", 2**63 - 1))
            <= policy.late_max_new_regressions,
        )
        if all(late_checks):
            return "eligible", "FINALIST_LATE_ROUND_EVIDENCE_MET", band, tuple(failed)

    audit = tuple([*reasons, *failed])
    return "reject", audit[0] if audit else "FINALIST_THRESHOLDS_NOT_MET", band, audit
