import shutil
import sqlite3
import tempfile
from pathlib import Path

from app.services.dual_script_db import ensure_dual_script_tables
from app.services.outline_parser import parse_outline
from app.services.timecode import compute_beat_timeline, estimate_duration_ms, format_srt_ms, format_tc_ms


def test_timecode_estimation_and_math():
    assert estimate_duration_ms("hello world") == 1500  # min floor 1.5s
    assert estimate_duration_ms("one two three four five six") == round((6 / 2.3) * 1000)
    assert estimate_duration_ms("hello", duration_ms=4200) == 4200
    assert format_tc_ms(8700) == "00:08.7"
    assert format_srt_ms(8700) == "00:00:08,700"


def test_timecode_overlap_and_gap_warnings():
    res = compute_beat_timeline(
        [
            {"id": "b1", "vo": "One two three four five", "duration_ms": 4000, "anchor_ms": 0},
            {"id": "b2", "vo": "Next beat", "duration_ms": 2000, "anchor_ms": 3000},
            {"id": "b3", "vo": "Later beat", "duration_ms": 2000, "anchor_ms": 8000},
        ]
    )
    assert len(res["warnings"]) == 2
    assert res["warnings"][0]["type"] == "overlap"
    assert res["warnings"][1]["type"] == "gap"
    assert res["total_duration_ms"] == 10000


def test_exact_4_beat_outline_parser():
    sample = "\n".join(
        [
            "00:00 — OPENING HOOK",
            'B&W footage + reverb: "This is something I\'ve always imagined..."',
            "REWIND → FLASH → PIXEL REVEAL",
            "Then the actual journey begins.",
            'PART 1 ENDING: "Today, I\'m finally bringing him to you."',
        ]
    )
    beats = parse_outline(sample)
    assert len(beats) == 4

    assert beats[0]["section"] == "OPENING HOOK"
    assert beats[0]["anchor_ms"] == 0
    assert "B&W" in beats[0]["grade"]
    assert "reverb" in beats[0]["sfx"].lower()
    assert beats[0]["vo"] == "This is something I've always imagined..."

    assert "REWIND" in beats[1]["transition"]
    assert "FLASH" in beats[1]["transition"]
    assert "PIXEL REVEAL" in beats[1]["transition"]
    assert "rewind" in beats[1]["sfx"].lower()
    assert "flash" in beats[1]["sfx"].lower()

    assert beats[2]["visual"] == "Then the actual journey begins."

    assert beats[3]["section"] == "PART 1 ENDING"
    assert beats[3]["vo"] == "Today, I'm finally bringing him to you."

    tl = compute_beat_timeline(beats)
    total_sec = tl["total_duration_ms"] / 1000.0
    assert 8.0 <= total_sec <= 9.5, f"Expected ~8.7s, got {total_sec:.2f}s"


def test_additive_tables_on_temp_copy():
    real_db = Path(r"C:\Users\akshi\Documents\MithramandaliStudio\db\mithramandali_studio.db")
    with tempfile.TemporaryDirectory() as td:
        copy_db = Path(td) / "copy.db"
        if real_db.exists():
            shutil.copy2(real_db, copy_db)
        info = ensure_dual_script_tables(copy_db)
        assert info["beats_table"] == "script_beats"
        assert info["beat_shots_table"] == "script_beat_shots"
        con = sqlite3.connect(str(copy_db))
        try:
            tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
            assert "script_beats" in tables
            assert "script_beat_shots" in tables
            assert "shot_capture" in tables
            assert "beats" in tables  # original Beat Board table untouched!
        finally:
            con.close()
