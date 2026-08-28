"""Deterministic, model-safe Candidate screen evaluation."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass

from .artifact_store import ArtifactRecord, ArtifactStore

STATIC_SCREEN_PROFILE = "static-v1"
MODEL_SCREEN_PROFILE = "opt-train-screen-v1"
SUPPORTED_SCREEN_PROFILES = {STATIC_SCREEN_PROFILE, MODEL_SCREEN_PROFILE}
MAX_EVALUATION_EVIDENCE_BYTES = 131_072
_TOKEN_PATTERN = re.compile(r"\w+", re.UNICODE)


@dataclass(frozen=True)
class ScreenEvaluationResult:
    """Aggregate screen metrics and their immutable evidence object."""

    metrics: dict[str, int]
    evidence: ArtifactRecord


def run_static_screen(
    artifacts: ArtifactStore,
    candidate_id: str,
    prompt: str,
    profile: str,
) -> ScreenEvaluationResult:
    """Evaluate one Candidate with the repository-owned deterministic static profile."""

    if profile not in SUPPORTED_SCREEN_PROFILES:
        raise ValueError("unsupported screen profile")
    prompt_bytes = prompt.encode("utf-8")
    nonempty_lines = sum(1 for line in prompt.splitlines() if line.strip()) or 1
    unique_terms = len({match.group(0).casefold() for match in _TOKEN_PATTERN.finditer(prompt)})
    metrics = {
        "prompt_bytes": len(prompt_bytes),
        "prompt_nonempty_lines": nonempty_lines,
        "prompt_unique_terms": unique_terms,
        "static_screen_pass_bps": 10_000,
    }
    evidence_payload = json.dumps(
        {
            "schema_version": 1,
            "evaluation_profile": profile,
            "candidate_id": candidate_id,
            "metrics": metrics,
        },
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    evidence = artifacts.put_text(
        "evaluation_evidence",
        evidence_payload,
        max_bytes=MAX_EVALUATION_EVIDENCE_BYTES,
    )
    return ScreenEvaluationResult(metrics=metrics, evidence=evidence)
