"""Deterministic public-eligibility and protected-veto policy evaluation."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Mapping


@dataclass(frozen=True)
class PairedGatePolicy:
    """Fixed-point thresholds applied to aggregate paired Evaluation metrics."""

    min_overall_f1_lcb_bps: int
    min_target_f1_lcb_bps: int
    min_guard_f1_lcb_bps: int
    min_overall_combined_lcb_bps: int
    min_hard_validity_bps: int
    max_parse_failure_count: int


def evaluate_paired_gate(
    metrics: Mapping[str, int],
    policy: PairedGatePolicy,
    *,
    reason_prefix: str,
) -> tuple[str, str]:
    """Return a deterministic pass or veto decision and stable reason code."""

    if int(metrics.get("parse_failure_count", 2**63 - 1)) > policy.max_parse_failure_count:
        return "veto", f"{reason_prefix}_PARSE_FAILURES"
    hard_validity_checks = (
        ("OVERALL_HARD_VALIDITY", "overall"),
        ("TARGET_HARD_VALIDITY", "target"),
        ("GUARD_HARD_VALIDITY", "guard"),
    )
    for reason, bucket in hard_validity_checks:
        baseline = int(metrics.get(f"{bucket}_baseline_hard_validity_bps", -1))
        candidate = int(metrics.get(f"{bucket}_candidate_hard_validity_bps", -1))
        if candidate < max(policy.min_hard_validity_bps, baseline):
            return "veto", f"{reason_prefix}_{reason}"
    checks = (
        ("OVERALL_REGRESSION", "overall_delta_boundary_f1_lcb_bps", policy.min_overall_f1_lcb_bps),
        ("TARGET_THRESHOLD_NOT_MET", "target_delta_boundary_f1_lcb_bps", policy.min_target_f1_lcb_bps),
        ("GUARD_REGRESSION", "guard_delta_boundary_f1_lcb_bps", policy.min_guard_f1_lcb_bps),
        (
            "OVERALL_COMBINED_REGRESSION",
            "overall_delta_combined_score_lcb_bps",
            policy.min_overall_combined_lcb_bps,
        ),
    )
    for reason, metric_name, threshold in checks:
        if int(metrics.get(metric_name, -(2**63))) < threshold:
            return "veto", f"{reason_prefix}_{reason}"
    return "pass", f"{reason_prefix}_THRESHOLDS_MET"
