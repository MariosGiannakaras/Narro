"""Diagnose visible Focus frames or timestamp coverage of a frozen capture.

This is a diagnostic aid, not a compositor PASS oracle. Supply an unobstructed
fixed desktop crop that contains the Focus surface in every frame. Pillow is
required only for PNG analysis. Timestamp mode reads the original ffprobe CSV
without decoding, resampling, or changing the frozen capture.
"""

from __future__ import annotations

import argparse
from bisect import bisect_left, bisect_right
import csv
from decimal import Decimal, InvalidOperation
import json
from pathlib import Path

def classify(frame: Path, region: tuple[int, int, int, int]) -> dict[str, object]:
    from PIL import Image

    with Image.open(frame) as image:
        if image.width < region[2] or image.height < region[3]:
            raise ValueError(f"{frame}: region exceeds {image.width}x{image.height}")
        sample = image.convert("RGB").crop(region)
        pixels = list(sample.get_flattened_data())

    total = len(pixels)
    pale = sum(min(pixel) >= 215 for pixel in pixels) / total
    dark = sum(max(pixel) <= 160 for pixel in pixels) / total
    return {
        "frame": frame.name,
        "paleFraction": round(pale, 4),
        "darkFraction": round(dark, 4),
        "candidateBlank": pale >= 0.92 and dark <= 0.005,
    }


def runs(indexes: list[int]) -> list[list[int]]:
    grouped: list[list[int]] = []
    for index in indexes:
        if not grouped or index != grouped[-1][-1] + 1:
            grouped.append([index])
        else:
            grouped[-1].append(index)
    return [[group[0], group[-1]] for group in grouped]


def finite_decimal(value: str) -> Decimal:
    try:
        result = Decimal(value)
    except InvalidOperation as error:
        raise ValueError(f"invalid timestamp/number: {value!r}") from error
    if not result.is_finite():
        raise ValueError(f"nonfinite timestamp/number: {value!r}")
    return result


def read_pts(path: Path) -> list[Decimal]:
    # physical-session.mjs writes ffprobe best_effort_timestamp_time, in seconds.
    # ffprobe can append side-data columns; the first column is the PTS.
    timestamps: list[Decimal] = []
    with path.open(encoding="utf-8-sig", newline="") as source:
        for line, row in enumerate(csv.reader(source), 1):
            if not row:
                continue
            try:
                pts = finite_decimal(row[0])
            except ValueError as error:
                raise ValueError(f"{path}:{line}: {error}") from error
            if timestamps and pts < timestamps[-1]:
                raise ValueError(f"{path}:{line}: PTS decreased; cannot align windows")
            timestamps.append(pts)
    if len(timestamps) < 2:
        raise ValueError("at least two original frame timestamps required")
    return timestamps


def timestamp_report(path: Path, refresh: Decimal, quantum_ms: Decimal,
                     intervals: list[tuple[Decimal, Decimal]]) -> dict[str, object]:
    if refresh <= 0 or quantum_ms < 0:
        raise ValueError("refresh must be positive and timestamp quantum nonnegative")
    period_ms = Decimal(1000) / refresh
    # Quantized PTS can differ from a refresh period by one timestamp quantum.
    # This is a conservative compatibility bound, not proof of scanout coverage.
    limit_ms = period_ms + quantum_ms
    pts = read_pts(path)
    reports = []
    for start, end in intervals:
        if end <= start:
            raise ValueError("each interval must have start < end (video PTS seconds)")
        first, after = bisect_left(pts, start), bisect_right(pts, end)
        # Include the immediately preceding/following samples where needed, so
        # a missing frame at an interval boundary cannot evade the gap test.
        lo = max(0, first - (first == len(pts) or pts[first] > start))
        hi = min(len(pts), after + (after == 0 or pts[after - 1] < end))
        gaps = [(right - left) * 1000 for left, right in zip(pts[lo:hi], pts[lo+1:hi])]
        duplicate_count = sum(gap == 0 for gap in gaps)
        over_count = sum(gap > limit_ms for gap in gaps)
        reasons = []
        if pts[0] > start or pts[-1] < end:
            reasons.append("UNBRACKETED_INTERVAL")
        if after - first < 2:
            reasons.append("INSUFFICIENT_INTERVAL_SAMPLES")
        if quantum_ms >= period_ms:
            reasons.append("TIMESTAMP_RESOLUTION_TOO_COARSE")
        if duplicate_count:
            reasons.append("REPEATED_PTS")
        if over_count:
            reasons.append("GAP_EXCEEDS_REFRESH_PLUS_QUANTUM")
        reports.append({
            "startPtsSeconds": str(start), "endPtsSeconds": str(end),
            "framesInside": after - first,
            "maxGapMs": float(max(gaps)) if gaps else None,
            "repeatedPairs": duplicate_count, "overBudgetPairs": over_count,
            "status": "INCONCLUSIVE" if reasons else "TIMING_COMPATIBLE_ONLY",
            "reasons": reasons,
        })
    return {
        "frames": len(pts), "firstPtsSeconds": str(pts[0]), "lastPtsSeconds": str(pts[-1]),
        "refreshHz": float(refresh), "refreshPeriodMs": float(period_ms),
        "timestampQuantumMs": float(quantum_ms), "gapLimitMs": float(limit_ms),
        "intervals": reports,
        "limitation": "PTS compatibility cannot prove every display refresh, visual continuity, source identity, or compositor PASS. Inspect original frames and trace alignment separately.",
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("frames_dir", type=Path, nargs="?")
    parser.add_argument("--pts-csv", type=Path, help="original ffprobe frame PTS CSV")
    parser.add_argument("--refresh-hz", help="observed display refresh rate, not requested recorder FPS")
    parser.add_argument("--timestamp-quantum-ms", help="actual media timestamp time-base in milliseconds")
    parser.add_argument("--interval", nargs=2, action="append", metavar=("START", "END"),
                        help="trace-aligned original video PTS seconds; repeat for each transition")
    parser.add_argument(
        "--region", type=int, nargs=4, metavar=("LEFT", "TOP", "RIGHT", "BOTTOM"),
        default=(8, 0, 348, 110),
        help="fixed crop within each captured frame; default samples Timer-sized top area",
    )
    args = parser.parse_args()
    if args.pts_csv is not None:
        if args.frames_dir is not None or args.region != (8, 0, 348, 110):
            parser.error("use PNG analysis or --pts-csv, not both")
        if args.refresh_hz is None or args.timestamp_quantum_ms is None or not args.interval:
            parser.error("--pts-csv requires --refresh-hz, --timestamp-quantum-ms and --interval")
        try:
            report = timestamp_report(
                args.pts_csv, finite_decimal(args.refresh_hz), finite_decimal(args.timestamp_quantum_ms),
                [(finite_decimal(start), finite_decimal(end)) for start, end in args.interval],
            )
        except (ValueError, OSError, csv.Error, ArithmeticError) as error:
            parser.error(str(error))
        print(json.dumps(report, indent=2, allow_nan=False))
        return
    if args.frames_dir is None or any(value is not None for value in (
        args.refresh_hz, args.timestamp_quantum_ms, args.interval,
    )):
        parser.error("specify frames_dir or --pts-csv with its required options")
    region = tuple(args.region)
    if region[0] < 0 or region[1] < 0 or region[2] <= region[0] or region[3] <= region[1]:
        parser.error("region must have positive width and height")
    frames = sorted(args.frames_dir.glob("frame-*.png"))
    if not frames:
        parser.error("no frame-*.png files found")
    results = [classify(frame, region) for frame in frames]
    blank = [index for index, result in enumerate(results) if result["candidateBlank"]]
    print(json.dumps({
        "region": region,
        "frames": len(results),
        "candidateBlankRuns": runs(blank),
        "candidates": [results[index] for index in blank],
    }, indent=2))


if __name__ == "__main__":
    main()
