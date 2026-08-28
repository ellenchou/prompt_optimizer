"""Deterministic completion certificates for governed Prompt Optimization promotion."""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Mapping, Sequence
from typing import Any

_SHA256_PATTERN = re.compile(r"^[0-9a-f]{64}$")
_CERTIFICATE_ID_PREFIX = "completion-certificate-"
_MAX_SAFE_INTEGER = 9_007_199_254_740_991


def canonical_json(value: object) -> str:
    """Serialize one JSON value with stable UTF-8 key and separator rules."""

    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def canonical_sha256(value: object) -> str:
    """Hash one canonical JSON value with SHA-256."""

    return hashlib.sha256(canonical_json(value).encode("utf-8")).hexdigest()


def canonical_metrics_summary(
    *,
    aggregate_metrics: Mapping[str, int],
    evaluations: Sequence[Mapping[str, Any]],
    rankings: Sequence[Mapping[str, Any]],
    causal_ledger: Sequence[Mapping[str, Any]],
    finalist_decisions: Sequence[Mapping[str, Any]],
    gate_decision: Mapping[str, Any],
) -> dict[str, object]:
    """Return the stable public-evidence summary certified at promotion."""

    public_evaluations: list[dict[str, object]] = []
    for item in evaluations:
        scope = str(item["evaluation_scope"])
        projected: dict[str, object] = {
            "evaluation_run_id": str(item["evaluation_run_id"]),
            "candidate_id": str(item["candidate_id"]),
            "evaluation_scope": scope,
            "evaluation_profile": str(item["evaluation_profile"]),
            "status": str(item["status"]),
            "attempt": int(item["attempt"]),
        }
        for name in (
            "screen_manifest_sha256",
            "selection_manifest_sha256",
            "dev_manifest_sha256",
        ):
            value = item.get(name)
            if value is not None:
                projected[name] = str(value)
        if scope == "protected":
            decision = item.get("gate_decision")
            if isinstance(decision, Mapping):
                projected["gate_decision"] = {
                    "decision": str(decision["decision"]),
                    "reason_code": str(decision["reason_code"]),
                    "repeat_count": int(decision["repeat_count"]),
                    "decision_hash": str(decision["decision_hash"]),
                    "promoted": bool(decision["promoted"]),
                }
        else:
            metrics = item.get("aggregate_metrics")
            if isinstance(metrics, Mapping):
                projected["aggregate_metrics"] = {
                    str(name): int(value) for name, value in sorted(metrics.items())
                }
            evidence_sha256 = item.get("evidence_sha256")
            if evidence_sha256 is not None:
                projected["evidence_sha256"] = str(evidence_sha256)
        reason_code = item.get("reason_code")
        if reason_code is not None:
            projected["reason_code"] = str(reason_code)
        public_evaluations.append(projected)

    return {
        "aggregate_metrics": {
            str(name): int(value) for name, value in sorted(aggregate_metrics.items())
        },
        "evaluations": sorted(
            public_evaluations, key=lambda item: str(item["evaluation_run_id"])
        ),
        "rankings": sorted(
            [dict(item) for item in rankings],
            key=lambda item: (str(item.get("episode_id", "")), str(item.get("action_id", ""))),
        ),
        "causal_ledger": sorted(
            [dict(item) for item in causal_ledger],
            key=lambda item: str(item.get("evaluation_run_id", "")),
        ),
        "finalist_decisions": sorted(
            [dict(item) for item in finalist_decisions],
            key=lambda item: str(item.get("evaluation_run_id", "")),
        ),
        "gate_decision": {
            "evaluation_run_id": str(gate_decision["evaluation_run_id"]),
            "candidate_id": str(gate_decision["candidate_id"]),
            "decision": str(gate_decision["decision"]),
            "reason_code": str(gate_decision["reason_code"]),
            "repeat_count": int(gate_decision["repeat_count"]),
            "decision_hash": str(gate_decision["decision_hash"]),
            "committed_revision": int(gate_decision["committed_revision"]),
        },
    }


def metrics_summary_sha256(**values: Any) -> str:
    """Hash the canonical public-evidence summary."""

    return canonical_sha256(canonical_metrics_summary(**values))


def canonical_budget_audit(
    *,
    counters: Sequence[Mapping[str, Any]],
    reservations: Sequence[Mapping[str, Any]],
) -> dict[str, object]:
    """Return stable hard-budget counters and terminal reservation accounting."""

    return {
        "counters": sorted(
            [
                {
                    "name": str(item["name"]),
                    "hard_limit": int(item["hard_limit"]),
                    "used": int(item["used"]),
                    "reserved": int(item["reserved"]),
                }
                for item in counters
            ],
            key=lambda item: item["name"],
        ),
        "reservations": sorted(
            [
                {
                    "evaluation_run_id": str(item["evaluation_run_id"]),
                    "budget_name": str(item["budget_name"]),
                    "amount": int(item["amount"]),
                    "committed_amount": int(item["committed_amount"]),
                    "released_amount": int(item["released_amount"]),
                    "status": str(item["status"]),
                }
                for item in reservations
            ],
            key=lambda item: (item["evaluation_run_id"], item["budget_name"]),
        ),
    }


def budget_audit_sha256(**values: Any) -> str:
    """Hash the canonical hard-budget audit."""

    return canonical_sha256(canonical_budget_audit(**values))


def canonical_artifact_manifest(
    artifacts: Sequence[Mapping[str, Any]],
) -> dict[str, object]:
    """Return stable Study Artifact identities without reading private content."""

    return {
        "artifacts": sorted(
            [
                {
                    "ref": str(item["ref"]),
                    "sha256": str(item["sha256"]),
                    "kind": None if item.get("kind") is None else str(item["kind"]),
                    "byte_size": (
                        None if item.get("byte_size") is None else int(item["byte_size"])
                    ),
                }
                for item in artifacts
            ],
            key=lambda item: item["ref"],
        )
    }


def artifact_manifest_sha256(artifacts: Sequence[Mapping[str, Any]]) -> str:
    """Hash the canonical Study Artifact manifest."""

    return canonical_sha256(canonical_artifact_manifest(artifacts))


def canonical_exhaustion_summary(
    *,
    directive_id: str,
    episode_id: str,
    hypothesis_id: str,
    reason_codes: Sequence[str],
    insufficient_budget_names: Sequence[str],
    requirements: Sequence[Mapping[str, Any]],
    evidence_refs: Sequence[str],
) -> dict[str, object]:
    """Return the stable public evidence supporting one exhaustion decision."""

    return {
        "directive_id": directive_id,
        "episode_id": episode_id,
        "hypothesis_id": hypothesis_id,
        "reason_codes": sorted(str(code) for code in reason_codes),
        "insufficient_budget_names": sorted(
            str(name) for name in insufficient_budget_names
        ),
        "requirements": sorted(
            [
                {
                    "name": str(item["name"]),
                    "required": int(item["required"]),
                    "remaining": int(item["remaining"]),
                }
                for item in requirements
            ],
            key=lambda item: item["name"],
        ),
        "evidence_refs": sorted(str(ref) for ref in evidence_refs),
    }


def exhaustion_summary_sha256(**values: Any) -> str:
    """Hash the canonical public exhaustion evidence."""

    return canonical_sha256(canonical_exhaustion_summary(**values))


def build_completion_certificate(
    *,
    study_id: str,
    study_revision: int,
    candidate_id: str,
    evaluation_run_id: str,
    harness_session_id: str,
    goal_id: str,
    goal_objective_sha256: str,
    metrics_summary_sha256: str,
    protected_decision_sha256: str,
    budget_audit_sha256: str,
    artifact_manifest_sha256: str,
) -> dict[str, object]:
    """Build one deterministic promotion completion certificate envelope."""

    if not study_id or not candidate_id or not evaluation_run_id:
        raise ValueError("certificate study, Candidate, and Evaluation identities are required")
    if not harness_session_id or not goal_id:
        raise ValueError("certificate Session and Goal identities are required")
    if study_revision < 1 or study_revision > _MAX_SAFE_INTEGER:
        raise ValueError("certificate Study revision must be a positive safe integer")
    hashes = (
        goal_objective_sha256,
        metrics_summary_sha256,
        protected_decision_sha256,
        budget_audit_sha256,
        artifact_manifest_sha256,
    )
    if any(_SHA256_PATTERN.fullmatch(value) is None for value in hashes):
        raise ValueError("certificate hashes must be lowercase SHA-256 values")

    body: dict[str, object] = {
        "schema_version": 1,
        "study_id": study_id,
        "study_revision": study_revision,
        "terminal_state": "completed",
        "outcome": "promoted",
        "candidate_id": candidate_id,
        "evaluation_run_id": evaluation_run_id,
        "harness_session_id": harness_session_id,
        "goal_id": goal_id,
        "goal_objective_sha256": goal_objective_sha256,
        "metrics_summary_sha256": metrics_summary_sha256,
        "protected_decision_sha256": protected_decision_sha256,
        "budget_audit_sha256": budget_audit_sha256,
        "artifact_manifest_sha256": artifact_manifest_sha256,
    }
    digest = canonical_sha256(body)
    return {
        **body,
        "certificate_id": f"{_CERTIFICATE_ID_PREFIX}{digest}",
        "certificate_sha256": digest,
    }


def build_exhaustion_certificate(
    *,
    study_id: str,
    study_revision: int,
    directive_id: str,
    episode_id: str,
    hypothesis_id: str,
    reason_codes: Sequence[str],
    insufficient_budget_names: Sequence[str],
    harness_session_id: str,
    goal_id: str,
    goal_objective_sha256: str,
    exhaustion_summary_sha256: str,
    budget_audit_sha256: str,
    artifact_manifest_sha256: str,
) -> dict[str, object]:
    """Build one deterministic hard-budget exhaustion certificate envelope."""

    identities = (study_id, directive_id, episode_id, hypothesis_id)
    if any(not value for value in identities):
        raise ValueError(
            "exhaustion certificate Study, directive, Episode, and Hypothesis identities are required"
        )
    if not harness_session_id or not goal_id:
        raise ValueError("certificate Session and Goal identities are required")
    if study_revision < 1 or study_revision > _MAX_SAFE_INTEGER:
        raise ValueError("certificate Study revision must be a positive safe integer")
    normalized_reasons = sorted(dict.fromkeys(str(code) for code in reason_codes))
    normalized_budgets = sorted(
        dict.fromkeys(str(name) for name in insufficient_budget_names)
    )
    if not normalized_reasons or not normalized_budgets:
        raise ValueError("exhaustion certificate requires deterministic budget evidence")
    hashes = (
        goal_objective_sha256,
        exhaustion_summary_sha256,
        budget_audit_sha256,
        artifact_manifest_sha256,
    )
    if any(_SHA256_PATTERN.fullmatch(value) is None for value in hashes):
        raise ValueError("certificate hashes must be lowercase SHA-256 values")

    body: dict[str, object] = {
        "schema_version": 1,
        "study_id": study_id,
        "study_revision": study_revision,
        "terminal_state": "exhausted",
        "outcome": "exhausted",
        "directive_id": directive_id,
        "episode_id": episode_id,
        "hypothesis_id": hypothesis_id,
        "reason_codes": normalized_reasons,
        "insufficient_budget_names": normalized_budgets,
        "harness_session_id": harness_session_id,
        "goal_id": goal_id,
        "goal_objective_sha256": goal_objective_sha256,
        "exhaustion_summary_sha256": exhaustion_summary_sha256,
        "budget_audit_sha256": budget_audit_sha256,
        "artifact_manifest_sha256": artifact_manifest_sha256,
    }
    digest = canonical_sha256(body)
    return {
        **body,
        "certificate_id": f"{_CERTIFICATE_ID_PREFIX}{digest}",
        "certificate_sha256": digest,
    }


def public_completion_certificate(certificate: Mapping[str, Any]) -> dict[str, object]:
    """Project one persisted certificate without its private Session identity."""

    return {
        key: certificate[key]
        for key in (
            "schema_version",
            "certificate_id",
            "certificate_sha256",
            "study_id",
            "study_revision",
            "terminal_state",
            "outcome",
            "candidate_id",
            "evaluation_run_id",
            "goal_id",
            "goal_objective_sha256",
            "metrics_summary_sha256",
            "protected_decision_sha256",
            "budget_audit_sha256",
            "artifact_manifest_sha256",
        )
    }


def public_exhaustion_certificate(certificate: Mapping[str, Any]) -> dict[str, object]:
    """Project one persisted exhaustion certificate without its private Session identity."""

    return {
        key: certificate[key]
        for key in (
            "schema_version",
            "certificate_id",
            "certificate_sha256",
            "study_id",
            "study_revision",
            "terminal_state",
            "outcome",
            "directive_id",
            "episode_id",
            "hypothesis_id",
            "reason_codes",
            "insufficient_budget_names",
            "goal_id",
            "goal_objective_sha256",
            "exhaustion_summary_sha256",
            "budget_audit_sha256",
            "artifact_manifest_sha256",
        )
    }
