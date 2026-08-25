"""Private Selection Evaluation work construction and deterministic aggregate scoring."""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any, Mapping, Sequence

from .artifact_store import ArtifactRecord, ArtifactStore
from .store_errors import KernelError

SELECTION_PROFILE = "selection-v1"
SELECTION_REQUEST_TEMPLATE = "segmentation-boundaries-v1"
SUPPORTED_SELECTION_PROFILES = {SELECTION_PROFILE}
MAX_SELECTION_EVIDENCE_BYTES = 131_072
MAX_SELECTION_OUTPUT_BYTES = 131_072


@dataclass(frozen=True)
class SelectionSample:
    """One trusted private sample used by the deterministic scorer."""

    sample_id: str
    input_text: str
    expected_segments: tuple[str, ...]
    cluster_id: str | None


@dataclass(frozen=True)
class SelectionCall:
    """One frozen baseline or Candidate model call in a Selection Evaluation."""

    call_id: str
    arm: str
    repeat_index: int
    output_text: str


@dataclass(frozen=True)
class SelectionEvaluationResult:
    """Aggregate Selection metrics and their immutable evidence object."""

    metrics: dict[str, int]
    evidence: ArtifactRecord


def build_selection_work(prompt: str, samples: Sequence[SelectionSample]) -> dict[str, str]:
    """Build one private model request without including expected outputs."""

    system_prompt = (
        f"{prompt.rstrip()}\n\n"
        "Evaluation protocol: return exactly one JSON object with an outputs array. "
        "Each output must contain the supplied sample_id and a segments array of non-empty strings. "
        "The segments must concatenate exactly to the input text. Do not add prose or Markdown."
    )
    user_prompt = json.dumps(
        {
            "task": "segment each input into contiguous spans",
            "samples": [
                {"sample_id": sample.sample_id, "input": sample.input_text}
                for sample in samples
            ],
        },
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    return {"system_prompt": system_prompt, "user_prompt": user_prompt}


def _boundary_f1_bps(expected: Sequence[str], predicted: Sequence[str]) -> int:
    expected_boundaries = set()
    offset = 0
    for segment in expected[:-1]:
        offset += len(segment)
        expected_boundaries.add(offset)
    predicted_boundaries = set()
    offset = 0
    for segment in predicted[:-1]:
        offset += len(segment)
        predicted_boundaries.add(offset)
    denominator = len(expected_boundaries) + len(predicted_boundaries)
    if denominator == 0:
        return 10_000
    true_positive = len(expected_boundaries & predicted_boundaries)
    return (20_000 * true_positive + denominator // 2) // denominator


def _parse_call_output(output_text: str, samples: Sequence[SelectionSample]) -> tuple[dict[str, list[str] | None], int]:
    try:
        value = json.loads(output_text)
    except json.JSONDecodeError as error:
        raise KernelError("EVALUATION_OUTPUT_INVALID", "Selection output is not valid JSON") from error
    if not isinstance(value, dict) or set(value) != {"outputs"} or not isinstance(value["outputs"], list):
        raise KernelError(
            "EVALUATION_OUTPUT_INVALID",
            "Selection output must be an object containing only an outputs array",
        )
    expected_ids = {sample.sample_id for sample in samples}
    parsed: dict[str, list[str] | None] = {}
    parse_failures = 0
    for index, raw in enumerate(value["outputs"]):
        if not isinstance(raw, dict) or set(raw) != {"sample_id", "segments"}:
            raise KernelError(
                "EVALUATION_OUTPUT_INVALID",
                f"Selection outputs[{index}] must contain exactly sample_id and segments",
            )
        sample_id = raw.get("sample_id")
        if not isinstance(sample_id, str) or sample_id not in expected_ids:
            raise KernelError(
                "EVALUATION_OUTPUT_INVALID",
                "Selection output references an unknown sample_id",
            )
        if sample_id in parsed:
            raise KernelError(
                "EVALUATION_OUTPUT_INVALID",
                "Selection output repeats a sample_id",
            )
        segments = raw.get("segments")
        if (
            not isinstance(segments, list)
            or not segments
            or any(not isinstance(segment, str) or not segment for segment in segments)
        ):
            parsed[sample_id] = None
            parse_failures += 1
            continue
        parsed[sample_id] = segments
    missing = sorted(expected_ids - set(parsed))
    if missing:
        raise KernelError(
            "EVALUATION_OUTPUT_INVALID",
            "Selection output omits required sample_ids",
            {"sample_ids": missing},
        )
    return parsed, parse_failures


def _average(values: Sequence[int], subject: str) -> int:
    if not values:
        raise KernelError(
            "SELECTION_MANIFEST_INVALID",
            f"Selection manifest has no {subject} samples",
        )
    return (sum(values) + len(values) // 2) // len(values)


def score_selection_outputs(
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
) -> SelectionEvaluationResult:
    """Validate paired outputs, score boundary F1, and persist aggregate evidence."""

    expected_call_keys = {
        (arm, repeat_index)
        for repeat_index in range(1, repeat_count + 1)
        for arm in ("baseline", "candidate")
    }
    call_by_key: dict[tuple[str, int], SelectionCall] = {}
    for call in calls:
        key = (call.arm, call.repeat_index)
        if key not in expected_call_keys or key in call_by_key:
            raise KernelError(
                "EVALUATION_CALL_SET_INVALID",
                "Selection call results do not match the frozen evaluation plan",
            )
        call_by_key[key] = call
    if set(call_by_key) != expected_call_keys:
        raise KernelError(
            "EVALUATION_CALL_SET_INCOMPLETE",
            "Selection Evaluation is missing model call results",
        )

    target_ids = set(target_cluster_ids)
    target_sample_count = sum(sample.cluster_id in target_ids for sample in samples)
    guard_sample_count = len(samples) - target_sample_count
    if target_sample_count == 0 or guard_sample_count == 0:
        raise KernelError(
            "SELECTION_MANIFEST_INVALID",
            "Selection Evaluation requires at least one target and one guard sample",
        )
    scores: dict[str, dict[str, list[int]]] = {
        "baseline": {"overall": [], "target": [], "guard": []},
        "candidate": {"overall": [], "target": [], "guard": []},
    }
    parse_failure_count = 0
    sample_by_id = {sample.sample_id: sample for sample in samples}
    for key in sorted(expected_call_keys, key=lambda item: (item[1], item[0])):
        arm, _repeat_index = key
        parsed, failures = _parse_call_output(call_by_key[key].output_text, samples)
        parse_failure_count += failures
        for sample_id, predicted in parsed.items():
            sample = sample_by_id[sample_id]
            if predicted is None or "".join(predicted) != sample.input_text:
                score = 0
                if predicted is not None:
                    parse_failure_count += 1
            else:
                score = _boundary_f1_bps(sample.expected_segments, predicted)
            scores[arm]["overall"].append(score)
            bucket = "target" if sample.cluster_id in target_ids else "guard"
            scores[arm][bucket].append(score)

    metrics: dict[str, int] = {
        "overall_baseline_f1_bps": _average(scores["baseline"]["overall"], "overall"),
        "overall_candidate_f1_bps": _average(scores["candidate"]["overall"], "overall"),
        "target_baseline_f1_bps": _average(scores["baseline"]["target"], "target"),
        "target_candidate_f1_bps": _average(scores["candidate"]["target"], "target"),
        "guard_baseline_f1_bps": _average(scores["baseline"]["guard"], "guard"),
        "guard_candidate_f1_bps": _average(scores["candidate"]["guard"], "guard"),
        "selection_sample_count": len(samples),
        "target_sample_count": target_sample_count,
        "guard_sample_count": guard_sample_count,
        "selection_repeat_count": repeat_count,
        "selection_call_count": len(calls),
        "parse_failure_count": parse_failure_count,
    }
    metrics["overall_delta_f1_bps"] = (
        metrics["overall_candidate_f1_bps"] - metrics["overall_baseline_f1_bps"]
    )
    metrics["target_delta_f1_bps"] = (
        metrics["target_candidate_f1_bps"] - metrics["target_baseline_f1_bps"]
    )
    metrics["guard_delta_f1_bps"] = (
        metrics["guard_candidate_f1_bps"] - metrics["guard_baseline_f1_bps"]
    )
    evidence_payload = json.dumps(
        {
            "schema_version": 1,
            "evaluation_profile": SELECTION_PROFILE,
            "request_template": SELECTION_REQUEST_TEMPLATE,
            "evaluation_run_id": evaluation_run_id,
            "candidate_id": candidate_id,
            "checkpoint_sha256": checkpoint_sha256,
            "candidate_sha256": candidate_sha256,
            "selection_manifest_sha256": manifest_sha256,
            "metrics": metrics,
        },
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    evidence = artifacts.put_text(
        "evaluation_evidence",
        evidence_payload,
        max_bytes=MAX_SELECTION_EVIDENCE_BYTES,
    )
    return SelectionEvaluationResult(metrics=metrics, evidence=evidence)
