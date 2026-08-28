"""Model-backed opt_train Candidate Screen and deterministic admission policy."""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Sequence

from .artifact_store import ArtifactRecord, ArtifactStore
from .selection import (
    SELECTION_REQUEST_TEMPLATE,
    SelectionCall,
    SelectionSample,
    score_paired_outputs_detailed,
)

SCREEN_PROFILE = "opt-train-screen-v1"
SUPPORTED_SCREEN_PROFILES = {SCREEN_PROFILE}
MAX_SCREEN_EVIDENCE_BYTES = 8_388_608


@dataclass(frozen=True)
class ScreenPolicy:
    """Fixed-point policy for inexpensive opt_train Candidate screening."""

    min_overall_f1_delta_bps: int
    min_target_f1_delta_bps: int
    min_guard_f1_delta_bps: int
    min_hard_validity_delta_bps: int
    max_parse_failure_count: int
    max_new_regression_rate_bps: int
    new_regression_policy: str
    require_positive_direction: bool


@dataclass(frozen=True)
class ScreenEvaluationResult:
    """Aggregate opt_train metrics, admission decision, and evidence Artifact."""

    metrics: dict[str, int]
    decision: str
    reason_code: str
    evidence: ArtifactRecord


def evaluate_screen_policy(
    metrics: dict[str, int],
    policy: ScreenPolicy,
) -> tuple[str, str, dict[str, int]]:
    """Apply hard screen constraints and derive deterministic ranking values."""

    target_delta = int(metrics["target_delta_combined_score_bps"])
    overall_delta = int(metrics["overall_delta_combined_score_bps"])
    guard_delta = int(metrics["guard_delta_combined_score_bps"])
    utility = (6 * target_delta + 3 * overall_delta + guard_delta) // 10
    positive = target_delta > 0 or int(metrics["target_delta_boundary_f1_bps"]) > 0
    enriched = {
        **metrics,
        "screen_utility_bps": utility,
        "positive_direction_bps": 10_000 if positive else 0,
        "new_regression_advisory_exceeded_bps": (
            10_000
            if int(metrics["new_regression_rate_bps"])
            > policy.max_new_regression_rate_bps
            else 0
        ),
    }
    if int(metrics["parse_failure_count"]) > policy.max_parse_failure_count:
        return "reject", "SCREEN_PARSE_FAILURES", enriched
    for bucket in ("overall", "target", "guard"):
        baseline = int(metrics[f"{bucket}_baseline_hard_validity_bps"])
        candidate = int(metrics[f"{bucket}_candidate_hard_validity_bps"])
        if candidate - baseline < policy.min_hard_validity_delta_bps:
            return "reject", f"SCREEN_{bucket.upper()}_HARD_VALIDITY", enriched
    checks = (
        ("SCREEN_OVERALL_REGRESSION", "overall_delta_boundary_f1_bps", policy.min_overall_f1_delta_bps),
        ("SCREEN_TARGET_REGRESSION", "target_delta_boundary_f1_bps", policy.min_target_f1_delta_bps),
        ("SCREEN_GUARD_REGRESSION", "guard_delta_boundary_f1_bps", policy.min_guard_f1_delta_bps),
    )
    for reason, name, threshold in checks:
        if int(metrics[name]) < threshold:
            return "reject", reason, enriched
    if (
        policy.new_regression_policy == "hard_veto"
        and int(metrics["new_regression_rate_bps"]) > policy.max_new_regression_rate_bps
    ):
        return "reject", "SCREEN_NEW_REGRESSION_RATE", enriched
    if policy.require_positive_direction and not positive:
        return "reject", "SCREEN_NO_POSITIVE_SIGNAL", enriched
    return "pass", "SCREEN_THRESHOLDS_MET", enriched


def score_screen_outputs(
    artifacts: ArtifactStore,
    *,
    evaluation_run_id: str,
    candidate_id: str,
    checkpoint_sha256: str,
    candidate_sha256: str,
    manifest_sha256: str,
    target_cluster_ids: Sequence[str],
    samples: Sequence[SelectionSample],
    calls: Sequence[SelectionCall],
    repeat_count: int,
    policy: ScreenPolicy,
) -> ScreenEvaluationResult:
    """Score one K=1 opt_train screen and persist aggregate evidence."""

    score = score_paired_outputs_detailed(
        target_cluster_ids=target_cluster_ids,
        samples=samples,
        calls=calls,
        repeat_count=repeat_count,
    )
    decision, reason_code, metrics = evaluate_screen_policy(score.metrics, policy)
    metrics["screen_pass_bps"] = 10_000 if decision == "pass" else 0
    payload = json.dumps(
        {
            "schema_version": 1,
            "evaluation_profile": SCREEN_PROFILE,
            "request_template": SELECTION_REQUEST_TEMPLATE,
            "evaluation_run_id": evaluation_run_id,
            "candidate_id": candidate_id,
            "checkpoint_sha256": checkpoint_sha256,
            "candidate_sha256": candidate_sha256,
            "screen_manifest_sha256": manifest_sha256,
            "decision": decision,
            "reason_code": reason_code,
            "metrics": metrics,
            "sample_outcomes": score.sample_outcomes,
        },
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    evidence = artifacts.put_text(
        "evaluation_evidence",
        payload,
        max_bytes=MAX_SCREEN_EVIDENCE_BYTES,
    )
    return ScreenEvaluationResult(
        metrics=metrics,
        decision=decision,
        reason_code=reason_code,
        evidence=evidence,
    )
