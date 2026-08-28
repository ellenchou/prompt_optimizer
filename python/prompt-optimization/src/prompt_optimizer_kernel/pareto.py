"""Deterministic CandidatePool ranking and Pareto finalist selection."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Mapping, Sequence


@dataclass(frozen=True)
class CandidateEvidence:
    """Public-safe evidence used to rank one fully evaluated Candidate."""

    candidate_id: str
    metrics: Mapping[str, int]
    prompt_byte_size: int
    checkpoint_byte_size: int


@dataclass(frozen=True)
class ParetoPolicy:
    """Safety floors and bounded finalist count for opt_val ranking."""

    top_k: int
    min_guard_f1_lcb_bps: int
    min_guard_combined_lcb_bps: int
    min_hard_validity_bps: int
    max_parse_failure_count: int


@dataclass(frozen=True)
class ParetoResult:
    """Deterministic Pareto frontier, rejection reasons, and one finalist."""

    finalist_candidate_id: str | None
    frontier_candidate_ids: tuple[str, ...]
    ranked_candidate_ids: tuple[str, ...]
    rejected: tuple[dict[str, object], ...]
    candidate_objectives: dict[str, dict[str, int]]


def _objectives(candidate: CandidateEvidence) -> dict[str, int]:
    metrics = candidate.metrics
    return {
        "target_combined_lcb_bps": int(
            metrics.get("target_delta_combined_score_lcb_bps", -10_000)
        ),
        "overall_combined_lcb_bps": int(
            metrics.get("overall_delta_combined_score_lcb_bps", -10_000)
        ),
        "badcase_recovery_rate_bps": int(
            metrics.get("badcase_recovery_rate_bps", 0)
        ),
        "prompt_growth_bytes": candidate.prompt_byte_size
        - candidate.checkpoint_byte_size,
    }


def _safety_reasons(
    candidate: CandidateEvidence,
    policy: ParetoPolicy,
) -> list[str]:
    metrics = candidate.metrics
    reasons: list[str] = []
    if int(metrics.get("parse_failure_count", 2**63 - 1)) > policy.max_parse_failure_count:
        reasons.append("PARETO_PARSE_FAILURES")
    for bucket in ("overall", "target", "guard"):
        baseline = int(metrics.get(f"{bucket}_baseline_hard_validity_bps", -1))
        current = int(metrics.get(f"{bucket}_candidate_hard_validity_bps", -1))
        if current < max(policy.min_hard_validity_bps, baseline):
            reasons.append(f"PARETO_{bucket.upper()}_HARD_VALIDITY")
    if int(metrics.get("guard_delta_boundary_f1_lcb_bps", -10_000)) < policy.min_guard_f1_lcb_bps:
        reasons.append("PARETO_GUARD_F1_REGRESSION")
    if int(metrics.get("guard_delta_combined_score_lcb_bps", -10_000)) < policy.min_guard_combined_lcb_bps:
        reasons.append("PARETO_GUARD_COMBINED_REGRESSION")
    return reasons


def _dominates(left: Mapping[str, int], right: Mapping[str, int]) -> bool:
    directions = {
        "target_combined_lcb_bps": 1,
        "overall_combined_lcb_bps": 1,
        "badcase_recovery_rate_bps": 1,
        "prompt_growth_bytes": -1,
    }
    at_least_as_good = True
    strictly_better = False
    for name, direction in directions.items():
        left_value = direction * int(left[name])
        right_value = direction * int(right[name])
        if left_value < right_value:
            at_least_as_good = False
            break
        if left_value > right_value:
            strictly_better = True
    return at_least_as_good and strictly_better


def select_pareto_finalist(
    candidates: Sequence[CandidateEvidence],
    policy: ParetoPolicy,
) -> ParetoResult:
    """Filter unsafe Candidates, compute a Pareto frontier, and choose one finalist."""

    if policy.top_k < 1:
        raise ValueError("top_k must be positive")
    if len({candidate.candidate_id for candidate in candidates}) != len(candidates):
        raise ValueError("candidate ids must be unique")
    objectives = {
        candidate.candidate_id: _objectives(candidate) for candidate in candidates
    }
    accepted: list[CandidateEvidence] = []
    rejected: list[dict[str, object]] = []
    for candidate in candidates:
        reasons = _safety_reasons(candidate, policy)
        if reasons:
            rejected.append(
                {"candidate_id": candidate.candidate_id, "reason_codes": reasons}
            )
        else:
            accepted.append(candidate)

    frontier = [
        candidate
        for candidate in accepted
        if not any(
            _dominates(objectives[other.candidate_id], objectives[candidate.candidate_id])
            for other in accepted
            if other.candidate_id != candidate.candidate_id
        )
    ]
    ranked = sorted(
        frontier,
        key=lambda candidate: (
            -objectives[candidate.candidate_id]["target_combined_lcb_bps"],
            -objectives[candidate.candidate_id]["overall_combined_lcb_bps"],
            -objectives[candidate.candidate_id]["badcase_recovery_rate_bps"],
            objectives[candidate.candidate_id]["prompt_growth_bytes"],
            candidate.candidate_id,
        ),
    )[: policy.top_k]
    finalist = ranked[0].candidate_id if ranked else None
    return ParetoResult(
        finalist_candidate_id=finalist,
        frontier_candidate_ids=tuple(candidate.candidate_id for candidate in frontier),
        ranked_candidate_ids=tuple(candidate.candidate_id for candidate in ranked),
        rejected=tuple(rejected),
        candidate_objectives=objectives,
    )
