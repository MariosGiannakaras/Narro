"""Executable fixtures for the optional frame classifier."""

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from PIL import Image, ImageDraw


SCRIPT = Path(__file__).with_name("analyze-focus-transition-frames.py")


class FocusFrameAnalysisTests(unittest.TestCase):
    def test_reports_only_pale_text_free_run(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            for index in range(5):
                image = Image.new("RGB", (80, 50), "#eeeeee")
                if index in (0, 4):
                    ImageDraw.Draw(image).rectangle((8, 4, 55, 14), fill="#222222")
                elif index == 3:
                    ImageDraw.Draw(image).rectangle((0, 0, 79, 49), fill="#111111")
                image.save(directory / f"frame-{index:03d}.png")
            result = subprocess.run(
                [sys.executable, str(SCRIPT), str(directory), "--region", "0", "0", "80", "50"],
                check=True, capture_output=True, text=True,
            )
            report = json.loads(result.stdout)
            self.assertEqual(report["candidateBlankRuns"], [[1, 2]])
            self.assertEqual(report["frames"], 5)

    def test_rejects_missing_frames(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            result = subprocess.run(
                [sys.executable, str(SCRIPT), temp], capture_output=True, text=True,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("no frame-*.png files found", result.stderr)


class FocusTimestampAnalysisTests(unittest.TestCase):
    def run_pts(self, timestamps, *intervals, refresh="144", quantum="1"):
        with tempfile.TemporaryDirectory() as temp:
            csv_path = Path(temp) / "video-pts.csv"
            csv_path.write_text("\n".join(timestamps) + "\n", encoding="utf-8")
            args = [sys.executable, str(SCRIPT), "--pts-csv", str(csv_path),
                    "--refresh-hz", refresh, "--timestamp-quantum-ms", quantum]
            for start, end in intervals:
                args.extend(["--interval", start, end])
            return subprocess.run(args, capture_output=True, text=True)

    def test_quantized_144hz_is_compatible_not_a_pass(self):
        result = self.run_pts(["0.000000,H.264 SEI side data", "0.007", "0.014", "0.021", "0.028"],
                              ("0.001", "0.025"))
        self.assertEqual(result.returncode, 0, result.stderr)
        report = json.loads(result.stdout)
        self.assertEqual(report["intervals"][0]["status"], "TIMING_COMPATIBLE_ONLY")
        self.assertEqual(report["intervals"][0]["maxGapMs"], 7)
        self.assertEqual(report["intervals"][0]["framesInside"], 3)

    def test_gap_at_window_boundary_and_repeated_pts_are_not_hidden(self):
        result = self.run_pts(["0", "0.007", "0.014", "0.028", "0.028", "0.035", "0.042"],
                              ("0.015", "0.038"), ("0", "0.014"))
        self.assertEqual(result.returncode, 0, result.stderr)
        bad, good = json.loads(result.stdout)["intervals"]
        self.assertEqual(bad["status"], "INCONCLUSIVE")
        self.assertEqual(bad["maxGapMs"], 14)
        self.assertEqual(bad["overBudgetPairs"], 1)
        self.assertEqual(bad["repeatedPairs"], 1)
        self.assertEqual(good["status"], "TIMING_COMPATIBLE_ONLY")

    def test_missing_interval_boundary_or_samples_is_inconclusive(self):
        result = self.run_pts(["0.007", "0.014", "0.021"], ("0", "0.028"), ("0.008", "0.009"))
        self.assertEqual(result.returncode, 0, result.stderr)
        missing, empty = json.loads(result.stdout)["intervals"]
        self.assertIn("UNBRACKETED_INTERVAL", missing["reasons"])
        self.assertIn("INSUFFICIENT_INTERVAL_SAMPLES", empty["reasons"])

    def test_coarse_timestamps_are_inconclusive(self):
        result = self.run_pts(["0", "0.007", "0.014"], ("0", "0.014"), quantum="10")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("TIMESTAMP_RESOLUTION_TOO_COARSE", json.loads(result.stdout)["intervals"][0]["reasons"])

    def test_invalid_or_decreasing_pts_fail_closed(self):
        for timestamps in (["0", "N/A"], ["0", "NaN"], ["0.014", "0.007"], ["0"], ["0", ",side data"]):
            with self.subTest(timestamps=timestamps):
                self.assertNotEqual(self.run_pts(timestamps, ("0", "0.014")).returncode, 0)

    def test_invalid_parameters_fail_closed(self):
        for refresh, quantum, interval in (("0", "1", ("0", "0.014")),
                                           ("144", "-1", ("0", "0.014")),
                                           ("NaN", "1", ("0", "0.014")),
                                           ("144", "1", ("0.014", "0"))):
            with self.subTest(refresh=refresh, quantum=quantum, interval=interval):
                self.assertNotEqual(self.run_pts(["0", "0.007", "0.014"], interval,
                                                 refresh=refresh, quantum=quantum).returncode, 0)


if __name__ == "__main__":
    unittest.main()
