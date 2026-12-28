from __future__ import annotations

import re
from typing import Any

DEFAULT_SPEAKING_RATE = 2.3  # words per second
MIN_BEAT_DURATION_MS = 1500


def count_words(text: str | None) -> int:
    if not text:
        return 0
    # Strip surrounding quotes while preserving contractions (e.g., I've, I'm = 1 word)
    cleaned = re.sub(r'["“”]+', " ", text)
    cleaned = re.sub(r"(?<!\w)['‘’]|['‘’](?!\w)", " ", cleaned).strip()
    if not cleaned:
        return 0
    return len([w for w in cleaned.split() if w])


def estimate_duration_ms(
    vo: str | None,
    duration_ms: int | None = None,
    speaking_rate: float = DEFAULT_SPEAKING_RATE,
) -> int:
    """Duration = typed duration_ms, else max(1500, round(vo_words / speaking_rate * 1000))."""
    if duration_ms is not None and duration_ms > 0:
        return int(duration_ms)
    rate = speaking_rate if speaking_rate and speaking_rate > 0 else DEFAULT_SPEAKING_RATE
    words = count_words(vo)
    if words == 0:
        return MIN_BEAT_DURATION_MS
    return max(MIN_BEAT_DURATION_MS, int(round((words / rate) * 1000)))


def format_tc_ms(ms: int) -> str:
    safe = max(0, int(round(ms)))
    total_sec = safe // 1000
    tenths = (safe % 1000) // 100
    mm = total_sec // 60
    ss = total_sec % 60
    return f"{mm:02d}:{ss:02d}.{tenths}"


def format_srt_ms(ms: int) -> str:
    safe = max(0, int(round(ms)))
    hh = safe // 3_600_000
    mm = (safe % 3_600_000) // 60_000
    ss = (safe % 60_000) // 1000
    mmm = safe % 1000
    return f"{hh:02d}:{mm:02d}:{ss:02d},{mmm:03d}"


def compute_beat_timeline(
    beats: list[dict[str, Any]],
    speaking_rate: float = DEFAULT_SPEAKING_RATE,
) -> dict[str, Any]:
    """Computes start_ms, end_ms, computed_duration_ms, tc label, and overlap/gap warnings."""
    cursor_ms = 0
    timed: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []

    for idx, beat in enumerate(beats):
        dur_raw = beat.get("duration_ms")
        dur_ms = estimate_duration_ms(beat.get("vo"), dur_raw, speaking_rate)
        anchor = beat.get("anchor_ms")

        if anchor is not None and int(anchor) >= 0:
            anchor_val = int(anchor)
            if idx > 0:
                if anchor_val < cursor_ms:
                    warnings.append(
                        {
                            "beat_id": beat.get("id"),
                            "type": "overlap",
                            "delta_ms": cursor_ms - anchor_val,
                            "message": f"Overlaps previous beat by {format_tc_ms(cursor_ms - anchor_val)}",
                        }
                    )
                elif anchor_val > cursor_ms:
                    warnings.append(
                        {
                            "beat_id": beat.get("id"),
                            "type": "gap",
                            "delta_ms": anchor_val - cursor_ms,
                            "message": f"Gap of {format_tc_ms(anchor_val - cursor_ms)} before anchored beat",
                        }
                    )
            start_ms = anchor_val
        else:
            start_ms = cursor_ms

        end_ms = start_ms + dur_ms
        cursor_ms = end_ms

        entry = dict(beat)
        entry["computed_duration_ms"] = dur_ms
        entry["start_ms"] = start_ms
        entry["end_ms"] = end_ms
        entry["start_tc"] = format_tc_ms(start_ms)
        entry["end_tc"] = format_tc_ms(end_ms)
        timed.append(entry)

    return {
        "beats": timed,
        "total_duration_ms": cursor_ms,
        "total_tc": format_tc_ms(cursor_ms),
        "warnings": warnings,
    }
