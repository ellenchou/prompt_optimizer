from __future__ import annotations

import json
import unittest

from prompt_optimizer_kernel import StudyStore
from prompt_optimizer_kernel.screen import ScreenPolicy, score_screen_outputs
from prompt_optimizer_kernel.selection import SelectionCall, SelectionSample


class OptTrainScreenTest(unittest.TestCase):
    def test_screen_requires_positive_signal_and_reports_causal_counts(self) -> None:
        samples = [
            SelectionSample("target", "abcd", ("ab", "cd"), "cluster-target"),
            SelectionSample("guard", "wxyz", ("wx", "yz"), None),
        ]
        baseline = json.dumps({"outputs": [
            {"sample_id": "target", "segments": ["abcd"]},
            {"sample_id": "guard", "segments": ["wx", "yz"]},
        ]})
        candidate = json.dumps({"outputs": [
            {"sample_id": "target", "segments": ["ab", "cd"]},
            {"sample_id": "guard", "segments": ["wx", "yz"]},
        ]})
        policy = ScreenPolicy(-100, -100, -200, 0, 0, 500, "advisory", True)
        with StudyStore(":memory:") as store:
            result = score_screen_outputs(
                store.artifacts,
                evaluation_run_id="evaluation-run-" + "1" * 64,
                candidate_id="candidate-" + "2" * 64,
                checkpoint_sha256="3" * 64,
                candidate_sha256="4" * 64,
                manifest_sha256="5" * 64,
                target_cluster_ids=["cluster-target"],
                samples=samples,
                calls=[
                    SelectionCall("evaluation-call-" + "6" * 64, "baseline", 1, baseline),
                    SelectionCall("evaluation-call-" + "7" * 64, "candidate", 1, candidate),
                ],
                repeat_count=1,
                policy=policy,
            )
        self.assertEqual(result.decision, "pass")
        self.assertEqual(result.reason_code, "SCREEN_THRESHOLDS_MET")
        self.assertEqual(result.metrics["fixed_badcase_count"], 1)
        self.assertEqual(result.metrics["new_regression_count"], 0)
        self.assertEqual(result.metrics["positive_direction_bps"], 10_000)

    def test_screen_rejects_no_positive_signal(self) -> None:
        output = json.dumps({"outputs": [
            {"sample_id": "target", "segments": ["ab", "cd"]},
            {"sample_id": "guard", "segments": ["wx", "yz"]},
        ]})
        with StudyStore(":memory:") as store:
            result = score_screen_outputs(
                store.artifacts,
                evaluation_run_id="evaluation-run-" + "1" * 64,
                candidate_id="candidate-" + "2" * 64,
                checkpoint_sha256="3" * 64,
                candidate_sha256="4" * 64,
                manifest_sha256="5" * 64,
                target_cluster_ids=["cluster-target"],
                samples=[
                    SelectionSample("target", "abcd", ("ab", "cd"), "cluster-target"),
                    SelectionSample("guard", "wxyz", ("wx", "yz"), None),
                ],
                calls=[
                    SelectionCall("evaluation-call-" + "6" * 64, "baseline", 1, output),
                    SelectionCall("evaluation-call-" + "7" * 64, "candidate", 1, output),
                ],
                repeat_count=1,
                policy=ScreenPolicy(-100, -100, -200, 0, 0, 500, "advisory", True),
            )
        self.assertEqual(result.decision, "reject")
        self.assertEqual(result.reason_code, "SCREEN_NO_POSITIVE_SIGNAL")


if __name__ == "__main__":
    unittest.main()
