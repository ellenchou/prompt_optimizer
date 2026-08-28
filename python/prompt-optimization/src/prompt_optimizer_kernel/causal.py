"""Deterministic opt_val-only causal ledger summaries."""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from dataclasses import dataclass
from typing import Any, Mapping, Sequence

from .artifact_store import ArtifactRecord, ArtifactStore

MAX_CAUSAL_EVIDENCE_BYTES = 8_388_608


@dataclass(frozen=True)
class CausalLedgerResult:
    """Aggregate causal record and immutable private evidence Artifact."""

    summary: dict[str, Any]
    evidence: ArtifactRecord


def _metric(metrics: Mapping[str, Any], name: str) -> int:
    value = metrics.get(name)
    if not isinstance(value, int) or isinstance(value, bool):
        raise ValueError(f"causal reflection requires integer metric {name}")
    return value


def build_reflection_summary(
    *,
    metrics: Mapping[str, Any],
    outcome_counts: Mapping[str, Any],
    cluster_outcomes: Sequence[Mapping[str, Any]],
) -> dict[str, Any]:
    """Build a bounded aggregate packet for the next autonomous research round."""

    prioritized: list[dict[str, Any]] = []
    clustered_unresolved = 0
    for cluster in cluster_outcomes:
        cluster_id = cluster.get("cluster_id")
        raw_counts = cluster.get("outcome_counts")
        if not isinstance(cluster_id, str) or not isinstance(raw_counts, Mapping):
            raise ValueError("causal reflection cluster aggregate is invalid")
        new_regressions = int(raw_counts.get("new_regression", 0))
        persistent_failures = int(raw_counts.get("persistent_failure", 0))
        unstable = int(raw_counts.get("unstable", 0))
        if min(new_regressions, persistent_failures, unstable) < 0:
            raise ValueError("causal reflection cluster counts cannot be negative")
        unresolved = new_regressions + persistent_failures + unstable
        clustered_unresolved += unresolved
        if unresolved > 0:
            prioritized.append({
                "cluster_id": cluster_id,
                "unresolved_count": unresolved,
                "new_regression_count": new_regressions,
                "persistent_failure_count": persistent_failures,
                "unstable_count": unstable,
            })
    prioritized.sort(
        key=lambda item: (
            -int(item["unresolved_count"]),
            -int(item["new_regression_count"]),
            -int(item["persistent_failure_count"]),
            -int(item["unstable_count"]),
            str(item["cluster_id"]),
        )
    )
    fixed_badcases = int(outcome_counts.get("fixed_badcase", 0))
    new_regressions = int(outcome_counts.get("new_regression", 0))
    persistent_failures = int(outcome_counts.get("persistent_failure", 0))
    unstable = int(outcome_counts.get("unstable", 0))
    if min(fixed_badcases, new_regressions, persistent_failures, unstable) < 0:
        raise ValueError("causal reflection outcome counts cannot be negative")
    unresolved = new_regressions + persistent_failures + unstable
    return {
        "schema_version": 1,
        "prioritized_failing_clusters": prioritized,
        "unclustered_failure_count": max(0, unresolved - clustered_unresolved),
        "parse_failure_count": _metric(metrics, "parse_failure_count"),
        "candidate_hard_validity_bps": _metric(
            metrics, "overall_candidate_hard_validity_bps"
        ),
        "delta_combined_score_bps": {
            bucket: _metric(metrics, f"{bucket}_delta_combined_score_bps")
            for bucket in ("overall", "target", "guard")
        },
        "transition_counts": {
            "fixed_badcase": fixed_badcases,
            "new_regression": new_regressions,
            "persistent_failure": persistent_failures,
        },
    }


def build_causal_ledger(
    artifacts: ArtifactStore,
    *,
    evaluation_run_id: str,
    candidate_id: str,
    hypothesis_id: str,
    metrics: Mapping[str, Any],
    sample_outcomes: Sequence[Mapping[str, Any]],
) -> CausalLedgerResult:
    """Aggregate aligned opt_val transitions without exposing sample content."""

    counts = Counter(str(row["outcome"]) for row in sample_outcomes)
    by_cluster: dict[str, Counter[str]] = defaultdict(Counter)
    for row in sample_outcomes:
        cluster_id = row.get("cluster_id")
        if isinstance(cluster_id, str):
            by_cluster[cluster_id][str(row["outcome"])] += 1
    fixed = counts["fixed_badcase"]
    regressions = counts["new_regression"]
    if fixed > regressions and fixed > 0:
        hypothesis_outcome = "supported"
    elif regressions > fixed:
        hypothesis_outcome = "rejected"
    else:
        hypothesis_outcome = "inconclusive"
    summary: dict[str, Any] = {
        "schema_version": 1,
        "scope": "opt_val_only",
        "evaluation_run_id": evaluation_run_id,
        "candidate_id": candidate_id,
        "hypothesis_id": hypothesis_id,
        "hypothesis_outcome": hypothesis_outcome,
        "aligned_sample_count": len(sample_outcomes),
        "outcome_counts": {
            name: counts[name]
            for name in (
                "fixed_badcase",
                "new_regression",
                "persistent_failure",
                "retained_correct",
                "unstable",
            )
        },
        "cluster_outcomes": [
            {
                "cluster_id": cluster_id,
                "outcome_counts": dict(sorted(cluster_counts.items())),
            }
            for cluster_id, cluster_counts in sorted(by_cluster.items())
        ],
    }
    summary["reflection"] = build_reflection_summary(
        metrics=metrics,
        outcome_counts=summary["outcome_counts"],
        cluster_outcomes=summary["cluster_outcomes"],
    )
    payload = json.dumps(
        {**summary, "sample_outcomes": list(sample_outcomes)},
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    evidence = artifacts.put_text(
        "causal_evidence",
        payload,
        max_bytes=MAX_CAUSAL_EVIDENCE_BYTES,
    )
    return CausalLedgerResult(summary=summary, evidence=evidence)
