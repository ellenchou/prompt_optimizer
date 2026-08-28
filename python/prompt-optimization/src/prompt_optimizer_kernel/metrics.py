"""Deterministic fixed-point metrics for Prompt Optimization evaluations."""

from __future__ import annotations

from decimal import Decimal, ROUND_HALF_UP, localcontext
from typing import Mapping, Sequence

BPS = 10_000
COMBINED_BOUNDARY_WEIGHT_BPS = 7_000
COMBINED_EXACT_WEIGHT_BPS = 3_000
DEFAULT_CONFIDENCE_Z_BPS = 19_600


def _rounded_div(numerator: int, denominator: int) -> int:
    """Divide integers with symmetric half-up rounding."""

    if denominator <= 0:
        raise ValueError("denominator must be positive")
    sign = -1 if numerator < 0 else 1
    magnitude = abs(numerator)
    return sign * ((magnitude + denominator // 2) // denominator)


def mean_bps(values: Sequence[int]) -> int:
    """Return the deterministic rounded mean of non-empty fixed-point values."""

    if not values:
        raise ValueError("values must be non-empty")
    return _rounded_div(sum(values), len(values))


def segmentation_boundaries(segments: Sequence[str]) -> frozenset[int]:
    """Return character offsets between contiguous segmentation spans."""

    boundaries: set[int] = set()
    offset = 0
    for segment in segments[:-1]:
        offset += len(segment)
        boundaries.add(offset)
    return frozenset(boundaries)


def boundary_precision_recall_f1_bps(
    expected: Sequence[str], predicted: Sequence[str]
) -> tuple[int, int, int]:
    """Score segmentation boundaries in basis points."""

    expected_boundaries = segmentation_boundaries(expected)
    predicted_boundaries = segmentation_boundaries(predicted)
    if not expected_boundaries and not predicted_boundaries:
        return BPS, BPS, BPS
    true_positive = len(expected_boundaries & predicted_boundaries)
    precision = (
        _rounded_div(BPS * true_positive, len(predicted_boundaries))
        if predicted_boundaries
        else 0
    )
    recall = (
        _rounded_div(BPS * true_positive, len(expected_boundaries))
        if expected_boundaries
        else 0
    )
    denominator = len(expected_boundaries) + len(predicted_boundaries)
    f1 = _rounded_div(2 * BPS * true_positive, denominator) if denominator else BPS
    return precision, recall, f1


def score_segmentation_sample(
    input_text: str,
    expected: Sequence[str],
    predicted: Sequence[str] | None,
) -> dict[str, int]:
    """Return deterministic per-sample quality metrics for one model output."""

    hard_validity = int(
        predicted is not None
        and bool(predicted)
        and all(isinstance(segment, str) and bool(segment) for segment in predicted)
        and "".join(predicted) == input_text
    ) * BPS
    if hard_validity == 0 or predicted is None:
        precision = recall = boundary_f1 = exact_match = combined = 0
    else:
        precision, recall, boundary_f1 = boundary_precision_recall_f1_bps(
            expected, predicted
        )
        exact_match = BPS if tuple(predicted) == tuple(expected) else 0
        combined = _rounded_div(
            COMBINED_BOUNDARY_WEIGHT_BPS * boundary_f1
            + COMBINED_EXACT_WEIGHT_BPS * exact_match,
            BPS,
        )
    return {
        "boundary_precision_bps": precision,
        "boundary_recall_bps": recall,
        "boundary_f1_bps": boundary_f1,
        "exact_match_bps": exact_match,
        "hard_validity_bps": hard_validity,
        "combined_score_bps": combined,
    }


def paired_repeat_statistics(
    baseline_values: Sequence[int],
    candidate_values: Sequence[int],
    *,
    confidence_z_bps: int = DEFAULT_CONFIDENCE_Z_BPS,
) -> dict[str, int]:
    """Summarize aligned repeat-level deltas using deterministic integer output."""

    if not baseline_values or len(baseline_values) != len(candidate_values):
        raise ValueError("paired repeat statistics require equal non-empty inputs")
    if confidence_z_bps < 0:
        raise ValueError("confidence_z_bps must be non-negative")
    deltas = [candidate - baseline for baseline, candidate in zip(baseline_values, candidate_values)]
    with localcontext() as context:
        context.prec = 50
        decimal_deltas = [Decimal(value) for value in deltas]
        count = Decimal(len(decimal_deltas))
        mean = sum(decimal_deltas, Decimal(0)) / count
        if len(decimal_deltas) > 1:
            variance = sum((value - mean) ** 2 for value in decimal_deltas) / Decimal(
                len(decimal_deltas) - 1
            )
            standard_deviation = context.sqrt(variance)
        else:
            standard_deviation = Decimal(0)
        sem = standard_deviation / context.sqrt(count)
        half_width = Decimal(confidence_z_bps) * sem / Decimal(BPS)

        def rounded(value: Decimal) -> int:
            return int(value.quantize(Decimal("1"), rounding=ROUND_HALF_UP))

        mean_value = rounded(mean)
        return {
            "repeat_count": len(deltas),
            "mean_bps": mean_value,
            "std_bps": rounded(standard_deviation),
            "sem_bps": rounded(sem),
            "lcb_bps": rounded(mean - half_width),
            "ucb_bps": rounded(mean + half_width),
        }


def summarize_metric_rows(rows: Sequence[Mapping[str, int]]) -> dict[str, int]:
    """Average every metric in aligned non-empty per-sample rows."""

    if not rows:
        raise ValueError("metric rows must be non-empty")
    names = tuple(rows[0])
    if any(tuple(row) != names for row in rows):
        raise ValueError("metric rows must have identical ordered fields")
    return {name: mean_bps([int(row[name]) for row in rows]) for name in names}
