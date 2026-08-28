"""Deterministic hard-budget exhaustion assessment for Prompt Optimization."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass


@dataclass(frozen=True)
class FunnelProfile:
    """Trusted manifest and ranking dimensions for one complete Candidate funnel."""

    candidate_limit: int
    top_k: int
    screen_sample_count: int
    screen_repeat_count: int
    selection_sample_count: int
    selection_repeat_count: int
    dev_sample_count: int
    dev_repeat_count: int
    protected_sample_count: int
    protected_repeat_count: int


@dataclass(frozen=True)
class ExhaustionAssessment:
    """Model-safe result of comparing remaining budgets with one complete funnel."""

    eligible: bool
    reason_codes: tuple[str, ...]
    insufficient_budget_names: tuple[str, ...]
    requirements: tuple[tuple[str, int], ...]


def minimum_funnel_requirements(profile: FunnelProfile) -> tuple[tuple[str, int], ...]:
    """Return the worst-case hard resources required by one complete Episode."""

    shortlisted = min(profile.candidate_limit, profile.top_k)
    return (
        ("episodes", profile.candidate_limit + shortlisted + 1),
        ("candidates", profile.candidate_limit),
        (
            "model_calls",
            2 * (
                profile.candidate_limit * profile.screen_repeat_count
                + shortlisted * profile.selection_repeat_count
                + profile.dev_repeat_count
                + profile.protected_repeat_count
            ),
        ),
        (
            "screening_samples",
            2
            * profile.candidate_limit
            * profile.screen_sample_count
            * profile.screen_repeat_count,
        ),
        (
            "selection_samples",
            2
            * shortlisted
            * profile.selection_sample_count
            * profile.selection_repeat_count,
        ),
        (
            "development_samples",
            2 * profile.dev_sample_count * profile.dev_repeat_count,
        ),
        ("gate_requests", 1),
        ("protected_runs", 1),
    )


def assess_hard_budget_exhaustion(
    *,
    counters: Sequence[Mapping[str, int]],
    requirements: Sequence[tuple[str, int]],
) -> ExhaustionAssessment:
    """Return whether remaining hard budgets cannot fund the supplied funnel."""

    remaining = {
        str(counter["name"]): int(counter["hard_limit"])
        - int(counter["used"])
        - int(counter.get("reserved", 0))
        for counter in counters
    }
    ordered_requirements = tuple((str(name), int(amount)) for name, amount in requirements)
    insufficient = tuple(
        name for name, amount in ordered_requirements if remaining.get(name, 0) < amount
    )
    return ExhaustionAssessment(
        eligible=bool(insufficient),
        reason_codes=("NEXT_EPISODE_BUDGET_INSUFFICIENT",) if insufficient else (),
        insufficient_budget_names=insufficient,
        requirements=ordered_requirements,
    )
