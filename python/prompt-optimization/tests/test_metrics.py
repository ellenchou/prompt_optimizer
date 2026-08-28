from __future__ import annotations

import unittest

from prompt_optimizer_kernel.metrics import (
    boundary_precision_recall_f1_bps,
    paired_repeat_statistics,
    score_segmentation_sample,
)


class SegmentationMetricsTest(unittest.TestCase):
    def test_scores_boundary_exact_validity_and_combined(self) -> None:
        exact = score_segmentation_sample("abcd", ("ab", "cd"), ("ab", "cd"))
        self.assertEqual(exact, {
            "boundary_precision_bps": 10_000,
            "boundary_recall_bps": 10_000,
            "boundary_f1_bps": 10_000,
            "exact_match_bps": 10_000,
            "hard_validity_bps": 10_000,
            "combined_score_bps": 10_000,
        })
        partial = score_segmentation_sample("abcd", ("a", "b", "cd"), ("ab", "cd"))
        self.assertEqual(partial["boundary_precision_bps"], 10_000)
        self.assertEqual(partial["boundary_recall_bps"], 5_000)
        self.assertEqual(partial["boundary_f1_bps"], 6_667)
        self.assertEqual(partial["exact_match_bps"], 0)
        self.assertEqual(partial["hard_validity_bps"], 10_000)
        self.assertEqual(partial["combined_score_bps"], 4_667)

    def test_invalid_output_receives_zero_for_every_quality_metric(self) -> None:
        self.assertEqual(
            score_segmentation_sample("abcd", ("ab", "cd"), ("ab", "x")),
            {
                "boundary_precision_bps": 0,
                "boundary_recall_bps": 0,
                "boundary_f1_bps": 0,
                "exact_match_bps": 0,
                "hard_validity_bps": 0,
                "combined_score_bps": 0,
            },
        )
        self.assertEqual(
            score_segmentation_sample("abcd", ("ab", "cd"), None)["hard_validity_bps"],
            0,
        )

    def test_boundary_metric_handles_no_boundaries(self) -> None:
        self.assertEqual(
            boundary_precision_recall_f1_bps(("abcd",), ("abcd",)),
            (10_000, 10_000, 10_000),
        )
        self.assertEqual(
            boundary_precision_recall_f1_bps(("abcd",), ("ab", "cd")),
            (0, 0, 0),
        )

    def test_paired_repeat_statistics_are_stable_for_zero_variance(self) -> None:
        self.assertEqual(
            paired_repeat_statistics([8_000, 8_000, 8_000], [8_500, 8_500, 8_500]),
            {
                "repeat_count": 3,
                "mean_bps": 500,
                "std_bps": 0,
                "sem_bps": 0,
                "lcb_bps": 500,
                "ucb_bps": 500,
            },
        )

    def test_paired_repeat_statistics_include_uncertainty(self) -> None:
        stats = paired_repeat_statistics([8_000, 8_000, 8_000], [8_100, 8_500, 8_900])
        self.assertEqual(stats["repeat_count"], 3)
        self.assertEqual(stats["mean_bps"], 500)
        self.assertEqual(stats["std_bps"], 400)
        self.assertEqual(stats["sem_bps"], 231)
        self.assertEqual(stats["lcb_bps"], 47)
        self.assertEqual(stats["ucb_bps"], 953)

    def test_paired_repeat_statistics_reject_misalignment(self) -> None:
        with self.assertRaises(ValueError):
            paired_repeat_statistics([1, 2], [1])
        with self.assertRaises(ValueError):
            paired_repeat_statistics([], [])


if __name__ == "__main__":
    unittest.main()
