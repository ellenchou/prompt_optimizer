"""Private protected evaluation and deterministic Gate decision protocol."""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Sequence

from .artifact_store import ArtifactRecord, ArtifactStore
from .gate_policy import PairedGatePolicy, evaluate_paired_gate
from .selection import (
    SELECTION_REQUEST_TEMPLATE,
    SelectionCall,
    SelectionSample,
    score_paired_outputs,
)

PROTECTED_PROFILE = "protected-v1"
SUPPORTED_PROTECTED_PROFILES = {PROTECTED_PROFILE}
MAX_PROTECTED_EVIDENCE_BYTES = 131_072
ProtectedGatePolicy = PairedGatePolicy


@dataclass(frozen=True)
class ProtectedEvaluationResult:
    """Aggregate protected metrics, deterministic decision, and private evidence."""

    metrics: dict[str, int]
    decision: str
    reason_code: str
    evidence: ArtifactRecord


def score_protected_outputs(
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
    policy: ProtectedGatePolicy,
) -> ProtectedEvaluationResult:
    """Score private protected calls and persist the deterministic Gate decision."""

    metrics = score_paired_outputs(
        target_cluster_ids=target_cluster_ids,
        samples=samples,
        calls=calls,
        repeat_count=repeat_count,
    )
    decision, reason_code = evaluate_paired_gate(
        metrics,
        policy,
        reason_prefix="PROTECTED",
    )
    evidence_payload = json.dumps(
        {
            "schema_version": 2,
            "evaluation_profile": PROTECTED_PROFILE,
            "request_template": SELECTION_REQUEST_TEMPLATE,
            "evaluation_run_id": evaluation_run_id,
            "candidate_id": candidate_id,
            "checkpoint_sha256": checkpoint_sha256,
            "candidate_sha256": candidate_sha256,
            "protected_manifest_sha256": manifest_sha256,
            "policy": {
                "min_overall_f1_lcb_bps": policy.min_overall_f1_lcb_bps,
                "min_target_f1_lcb_bps": policy.min_target_f1_lcb_bps,
                "min_guard_f1_lcb_bps": policy.min_guard_f1_lcb_bps,
                "min_overall_combined_lcb_bps": policy.min_overall_combined_lcb_bps,
                "min_hard_validity_bps": policy.min_hard_validity_bps,
                "max_parse_failure_count": policy.max_parse_failure_count,
            },
            "metrics": metrics,
            "decision": decision,
            "reason_code": reason_code,
        },
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    evidence = artifacts.put_text(
        "protected_evaluation_evidence",
        evidence_payload,
        max_bytes=MAX_PROTECTED_EVIDENCE_BYTES,
    )
    return ProtectedEvaluationResult(
        metrics=metrics,
        decision=decision,
        reason_code=reason_code,
        evidence=evidence,
    )
