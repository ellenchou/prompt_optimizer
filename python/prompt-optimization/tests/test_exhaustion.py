from __future__ import annotations

import unittest

from prompt_optimizer_kernel.exhaustion import (
    FunnelProfile,
    assess_hard_budget_exhaustion,
    minimum_funnel_requirements,
)


class ExhaustionTest(unittest.TestCase):
    def setUp(self) -> None:
        self.profile = FunnelProfile(
            candidate_limit=2,
            top_k=2,
            screen_sample_count=2,
            screen_repeat_count=1,
            selection_sample_count=2,
            selection_repeat_count=3,
            dev_sample_count=2,
            dev_repeat_count=3,
            protected_sample_count=2,
            protected_repeat_count=3,
        )

    def test_minimum_funnel_requirements_cover_every_evaluation_stage(self) -> None:
        self.assertEqual(dict(minimum_funnel_requirements(self.profile)), {
            "episodes": 5,
            "candidates": 2,
            "model_calls": 28,
            "screening_samples": 8,
            "selection_samples": 24,
            "development_samples": 12,
            "gate_requests": 1,
            "protected_runs": 1,
        })

    def test_assessment_is_not_exhausted_when_every_requirement_fits(self) -> None:
        requirements = minimum_funnel_requirements(self.profile)
        counters = [
            {"name": name, "hard_limit": amount + 3, "used": 2, "reserved": 1}
            for name, amount in requirements
        ]
        assessment = assess_hard_budget_exhaustion(
            counters=counters,
            requirements=requirements,
        )
        self.assertFalse(assessment.eligible)
        self.assertEqual(assessment.reason_codes, ())
        self.assertEqual(assessment.insufficient_budget_names, ())

    def test_assessment_reports_missing_and_insufficient_budgets_in_requirement_order(self) -> None:
        requirements = minimum_funnel_requirements(self.profile)
        counters = [
            {"name": name, "hard_limit": amount, "used": 0, "reserved": 0}
            for name, amount in requirements
            if name != "protected_runs"
        ]
        counters[0] = {"name": "episodes", "hard_limit": 5, "used": 1, "reserved": 0}
        assessment = assess_hard_budget_exhaustion(
            counters=counters,
            requirements=requirements,
        )
        self.assertTrue(assessment.eligible)
        self.assertEqual(assessment.reason_codes, ("NEXT_EPISODE_BUDGET_INSUFFICIENT",))
        self.assertEqual(
            assessment.insufficient_budget_names,
            ("episodes", "protected_runs"),
        )

    def test_top_k_is_bounded_by_candidate_limit(self) -> None:
        profile = FunnelProfile(**{**self.profile.__dict__, "candidate_limit": 2, "top_k": 3})
        requirements = dict(minimum_funnel_requirements(profile))
        self.assertEqual(requirements["episodes"], 5)
        self.assertEqual(requirements["selection_samples"], 24)


if __name__ == "__main__":
    unittest.main()
