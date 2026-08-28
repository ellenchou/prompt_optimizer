"""Private paired Evaluation work construction and deterministic aggregate scoring."""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any, Mapping, Sequence

from .artifact_store import ArtifactRecord, ArtifactStore
from .metrics import mean_bps, paired_repeat_statistics, score_segmentation_sample
from .store_errors import KernelError

SELECTION_PROFILE = "selection-v1"
DEVELOPMENT_PROFILE = "dev-v1"
SELECTION_REQUEST_TEMPLATE = "segmentation-slash-v1"
SUPPORTED_SELECTION_PROFILES = {SELECTION_PROFILE}
SUPPORTED_DEVELOPMENT_PROFILES = {DEVELOPMENT_PROFILE}
MAX_SELECTION_EVIDENCE_BYTES = 8_388_608
MAX_SELECTION_OUTPUT_BYTES = 8_388_608


@dataclass(frozen=True)
class SelectionSample:
    """One trusted private sample used by the deterministic scorer."""

    sample_id: str
    input_text: str
    expected_segments: tuple[str, ...]
    cluster_id: str | None


@dataclass(frozen=True)
class SelectionCall:
    """One frozen baseline or Candidate model call in a paired Evaluation."""

    call_id: str
    arm: str
    repeat_index: int
    output_text: str


@dataclass(frozen=True)
class PairedScore:
    """Aggregate metrics plus opaque per-sample transition classifications."""

    metrics: dict[str, int]
    sample_outcomes: tuple[dict[str, Any], ...]


@dataclass(frozen=True)
class SelectionEvaluationResult:
    """Aggregate Selection metrics and their immutable evidence object."""

    metrics: dict[str, int]
    sample_outcomes: tuple[dict[str, Any], ...]
    evidence: ArtifactRecord


def build_selection_work(prompt: str, samples: Sequence[SelectionSample]) -> dict[str, str]:
    """Build one private model request without including expected outputs."""

    system_prompt = prompt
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


def _parse_call_output(
    output_text: str,
    samples: Sequence[SelectionSample],
) -> tuple[dict[str, list[str] | None], int]:
    try:
        value = json.loads(output_text)
    except json.JSONDecodeError as error:
        raise KernelError("EVALUATION_OUTPUT_INVALID", "Evaluation output is not valid JSON") from error
    if not isinstance(value, dict) or set(value) != {"outputs"} or not isinstance(value["outputs"], list):
        raise KernelError(
            "EVALUATION_OUTPUT_INVALID",
            "Evaluation output must be an object containing only an outputs array",
        )
    expected_ids = {sample.sample_id for sample in samples}
    parsed: dict[str, list[str] | None] = {}
    parse_failures = 0
    for index, raw in enumerate(value["outputs"]):
        if not isinstance(raw, dict) or set(raw) != {"sample_id", "segments"}:
            raise KernelError(
                "EVALUATION_OUTPUT_INVALID",
                f"Evaluation outputs[{index}] must contain exactly sample_id and segments",
            )
        sample_id = raw.get("sample_id")
        if not isinstance(sample_id, str) or sample_id not in expected_ids:
            raise KernelError(
                "EVALUATION_OUTPUT_INVALID",
                "Evaluation output references an unknown sample_id",
            )
        if sample_id in parsed:
            raise KernelError(
                "EVALUATION_OUTPUT_INVALID",
                "Evaluation output repeats a sample_id",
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
            "Evaluation output omits required sample_ids",
            {"sample_ids": missing},
        )
    return parsed, parse_failures


def _stability(exact_match_values: Sequence[int]) -> str:
    if all(value == 10_000 for value in exact_match_values):
        return "stable_right"
    if all(value == 0 for value in exact_match_values):
        return "stable_wrong"
    return "unstable"


def _transition(baseline: str, candidate: str) -> str:
    if baseline == "stable_wrong" and candidate == "stable_right":
        return "fixed_badcase"
    if baseline == "stable_right" and candidate == "stable_wrong":
        return "new_regression"
    if baseline == "stable_wrong" and candidate == "stable_wrong":
        return "persistent_failure"
    if baseline == "stable_right" and candidate == "stable_right":
        return "retained_correct"
    return "unstable"


def score_paired_outputs_detailed(
    *,
    target_cluster_ids: Sequence[str],
    samples: Sequence[SelectionSample],
    calls: Sequence[SelectionCall],
    repeat_count: int,
) -> PairedScore:
    """Validate paired outputs and return aggregate metrics plus sample transitions."""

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
                "Evaluation call results do not match the frozen evaluation plan",
            )
        call_by_key[key] = call
    if set(call_by_key) != expected_call_keys:
        raise KernelError(
            "EVALUATION_CALL_SET_INCOMPLETE",
            "Evaluation is missing model call results",
        )

    target_ids = set(target_cluster_ids)
    target_sample_count = sum(sample.cluster_id in target_ids for sample in samples)
    guard_sample_count = len(samples) - target_sample_count
    if target_sample_count == 0 or guard_sample_count == 0:
        raise KernelError(
            "SELECTION_MANIFEST_INVALID",
            "Paired Evaluation requires at least one target and one guard sample",
        )

    metric_names = (
        "boundary_f1_bps",
        "exact_match_bps",
        "hard_validity_bps",
        "combined_score_bps",
    )
    repeat_summaries: dict[str, dict[str, dict[str, list[int]]]] = {
        arm: {bucket: {name: [] for name in metric_names} for bucket in ("overall", "target", "guard")}
        for arm in ("baseline", "candidate")
    }
    sample_metrics: dict[str, dict[str, list[dict[str, int]]]] = {
        sample.sample_id: {"baseline": [], "candidate": []} for sample in samples
    }
    parse_failure_count = 0
    sample_by_id = {sample.sample_id: sample for sample in samples}
    for repeat_index in range(1, repeat_count + 1):
        for arm in ("baseline", "candidate"):
            parsed, failures = _parse_call_output(
                call_by_key[(arm, repeat_index)].output_text, samples
            )
            parse_failure_count += failures
            current: dict[str, dict[str, list[int]]] = {
                bucket: {name: [] for name in metric_names}
                for bucket in ("overall", "target", "guard")
            }
            for sample_id, predicted in parsed.items():
                sample = sample_by_id[sample_id]
                if predicted is not None and "".join(predicted) != sample.input_text:
                    parse_failure_count += 1
                scored = score_segmentation_sample(
                    sample.input_text, sample.expected_segments, predicted
                )
                sample_metrics[sample_id][arm].append(scored)
                bucket = "target" if sample.cluster_id in target_ids else "guard"
                for metric_name in metric_names:
                    value = scored[metric_name]
                    current["overall"][metric_name].append(value)
                    current[bucket][metric_name].append(value)
            for bucket in ("overall", "target", "guard"):
                for metric_name in metric_names:
                    values = current[bucket][metric_name]
                    if not values:
                        raise KernelError(
                            "SELECTION_MANIFEST_INVALID",
                            f"Evaluation manifest has no {bucket} samples",
                        )
                    repeat_summaries[arm][bucket][metric_name].append(mean_bps(values))

    outcomes: list[dict[str, Any]] = []
    outcome_counts = {
        "fixed_badcase": 0,
        "new_regression": 0,
        "persistent_failure": 0,
        "retained_correct": 0,
        "unstable": 0,
    }
    for sample in samples:
        baseline_rows = sample_metrics[sample.sample_id]["baseline"]
        candidate_rows = sample_metrics[sample.sample_id]["candidate"]
        baseline_status = _stability([row["exact_match_bps"] for row in baseline_rows])
        candidate_status = _stability([row["exact_match_bps"] for row in candidate_rows])
        outcome = _transition(baseline_status, candidate_status)
        outcome_counts[outcome] += 1
        item: dict[str, Any] = {
            "sample_id": sample.sample_id,
            "bucket": "target" if sample.cluster_id in target_ids else "guard",
            "outcome": outcome,
            "baseline_status": baseline_status,
            "candidate_status": candidate_status,
            "baseline_boundary_f1_bps": mean_bps(
                [row["boundary_f1_bps"] for row in baseline_rows]
            ),
            "candidate_boundary_f1_bps": mean_bps(
                [row["boundary_f1_bps"] for row in candidate_rows]
            ),
            "baseline_combined_score_bps": mean_bps(
                [row["combined_score_bps"] for row in baseline_rows]
            ),
            "candidate_combined_score_bps": mean_bps(
                [row["combined_score_bps"] for row in candidate_rows]
            ),
        }
        if sample.cluster_id is not None:
            item["cluster_id"] = sample.cluster_id
        outcomes.append(item)

    metrics: dict[str, int] = {
        "selection_sample_count": len(samples),
        "target_sample_count": target_sample_count,
        "guard_sample_count": guard_sample_count,
        "selection_repeat_count": repeat_count,
        "selection_call_count": len(calls),
        "parse_failure_count": parse_failure_count,
        "fixed_badcase_count": outcome_counts["fixed_badcase"],
        "new_regression_count": outcome_counts["new_regression"],
        "persistent_failure_count": outcome_counts["persistent_failure"],
        "retained_correct_count": outcome_counts["retained_correct"],
        "unstable_sample_count": outcome_counts["unstable"],
        "badcase_recovery_rate_bps": (
            mean_bps(
                [
                    10_000 if item["outcome"] == "fixed_badcase" else 0
                    for item in outcomes
                    if item["baseline_status"] == "stable_wrong"
                ]
            )
            if any(item["baseline_status"] == "stable_wrong" for item in outcomes)
            else 0
        ),
        "new_regression_rate_bps": mean_bps(
            [10_000 if item["outcome"] == "new_regression" else 0 for item in outcomes]
        ),
    }
    for bucket in ("overall", "target", "guard"):
        for metric_name in metric_names:
            short_name = metric_name.removesuffix("_bps")
            baseline_values = repeat_summaries["baseline"][bucket][metric_name]
            candidate_values = repeat_summaries["candidate"][bucket][metric_name]
            metrics[f"{bucket}_baseline_{short_name}_bps"] = mean_bps(baseline_values)
            metrics[f"{bucket}_candidate_{short_name}_bps"] = mean_bps(candidate_values)
            stats = paired_repeat_statistics(baseline_values, candidate_values)
            metrics[f"{bucket}_delta_{short_name}_bps"] = stats["mean_bps"]
            metrics[f"{bucket}_delta_{short_name}_std_bps"] = stats["std_bps"]
            metrics[f"{bucket}_delta_{short_name}_sem_bps"] = stats["sem_bps"]
            metrics[f"{bucket}_delta_{short_name}_lcb_bps"] = stats["lcb_bps"]
            metrics[f"{bucket}_delta_{short_name}_ucb_bps"] = stats["ucb_bps"]

    for bucket in ("overall", "target", "guard"):
        metrics[f"{bucket}_baseline_f1_bps"] = metrics[
            f"{bucket}_baseline_boundary_f1_bps"
        ]
        metrics[f"{bucket}_candidate_f1_bps"] = metrics[
            f"{bucket}_candidate_boundary_f1_bps"
        ]
        metrics[f"{bucket}_delta_f1_bps"] = metrics[
            f"{bucket}_delta_boundary_f1_bps"
        ]
    return PairedScore(metrics=metrics, sample_outcomes=tuple(outcomes))


def score_paired_outputs(
    *,
    target_cluster_ids: Sequence[str],
    samples: Sequence[SelectionSample],
    calls: Sequence[SelectionCall],
    repeat_count: int,
) -> dict[str, int]:
    """Validate paired outputs and return deterministic aggregate quality metrics."""

    return score_paired_outputs_detailed(
        target_cluster_ids=target_cluster_ids,
        samples=samples,
        calls=calls,
        repeat_count=repeat_count,
    ).metrics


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
    evaluation_profile: str = SELECTION_PROFILE,
    manifest_field: str = "selection_manifest_sha256",
    artifact_kind: str = "evaluation_evidence",
) -> SelectionEvaluationResult:
    """Validate paired outputs and persist aggregate opt_val or dev evidence."""

    if evaluation_profile not in {SELECTION_PROFILE, DEVELOPMENT_PROFILE}:
        raise ValueError("unsupported paired Evaluation profile")
    if manifest_field not in {"selection_manifest_sha256", "dev_manifest_sha256"}:
        raise ValueError("unsupported paired Evaluation manifest field")
    if artifact_kind not in {"evaluation_evidence", "finalist_evaluation_evidence"}:
        raise ValueError("unsupported paired Evaluation Artifact kind")

    score = score_paired_outputs_detailed(
        target_cluster_ids=target_cluster_ids,
        samples=samples,
        calls=calls,
        repeat_count=repeat_count,
    )
    evidence_payload = json.dumps(
        {
            "schema_version": 2,
            "evaluation_profile": evaluation_profile,
            "request_template": SELECTION_REQUEST_TEMPLATE,
            "evaluation_run_id": evaluation_run_id,
            "candidate_id": candidate_id,
            "checkpoint_sha256": checkpoint_sha256,
            "candidate_sha256": candidate_sha256,
            manifest_field: manifest_sha256,
            "metrics": score.metrics,
            "sample_outcomes": score.sample_outcomes,
        },
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    evidence = artifacts.put_text(
        artifact_kind,
        evidence_payload,
        max_bytes=MAX_SELECTION_EVIDENCE_BYTES,
    )
    return SelectionEvaluationResult(
        metrics=score.metrics,
        sample_outcomes=score.sample_outcomes,
        evidence=evidence,
    )
