from __future__ import annotations

import re
from typing import Any

from app.services.timecode import DEFAULT_SPEAKING_RATE, estimate_duration_ms

_TC_PREFIX_RE = re.compile(r"^(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\s*[—–-]\s*(.+)$")
_TC_RANGE_RE = re.compile(
    r"^(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\s*[–—-]\s*(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?(?:\s*\(([^)]*)\))?\s*(?:[—–:-]\s*(.*))?$"
)
_PART_HEADER_RE = re.compile(r"^(PART\s+\d+[^:\n]*|OPENING\s+HOOK|OUTRO|INTRO|TEASER|CLIMAX|ENDING)(?::\s*(.*))?$", re.IGNORECASE)
_QUOTE_RE = re.compile(r'["“]([^"”]+)["”]')
_ARROW_RE = re.compile(r"\s*(?:->|→)\s*")
_HEX_RE = re.compile(r"#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?\b")

_SFX_KEYWORDS = [
    "reverse riser",
    "impact flash",
    "bass drop",
    "beat drop",
    "smash-cut",
    "smash cut",
    "bass hit",
    "silence drop",
    "silence",
    "reverb",
    "rewind",
    "flash",
    "riser",
    "glitch",
    "whoosh",
    "boom",
]

_GRADE_KEYWORDS = [
    "chilli red",
    "coal black",
    "halftone",
    "16mm grain",
    "posterize time",
    "raw color",
    "b&w",
    "teal",
    "gold",
]


def _append_unique(current: str, value: str) -> str:
    v = value.strip()
    if not v:
        return current
    cur = current.strip()
    if not cur:
        return v
    if v.lower() in cur.lower():
        return cur
    return f"{cur} · {v}"


def _parse_tc_ms(mm: str, ss: str, frac: str | None) -> int:
    total_ms = (int(mm) * 60 + int(ss)) * 1000
    if frac:
        total_ms += int(frac.ljust(3, "0")[:3])
    return total_ms


def _extract_keywords(text: str, keywords: list[str]) -> list[str]:
    low = text.lower()
    found: list[str] = []
    for kw in keywords:
        if kw in low:
            # Avoid duplicating 'silence' if 'silence drop' already matched
            if kw == "silence" and "silence drop" in found:
                continue
            found.append(kw.upper() if kw == "b&w" else kw)
    return found


def parse_outline(text: str, speaking_rate: float = DEFAULT_SPEAKING_RATE) -> list[dict[str, Any]]:
    """
    Deterministic 100% offline outline parser.
    Rules:
      - `00:00 — TITLE` -> section name + anchor_ms
      - Quoted "..." text -> vo
      - A -> B -> C / A → B → C -> transition
      - SFX keywords (reverb, silence, bass hit, rewind, flash, riser, glitch) -> sfx
      - Grade keywords (B&W, teal, gold, raw color) -> grade
      - Unmatched text -> visual (NEVER drop a line!)
    """
    raw_lines = [ln.strip() for ln in (text or "").splitlines() if ln.strip()]
    beats: list[dict[str, Any]] = []
    current_section: str | None = None
    pending_anchor: int | None = None
    pending_duration: int | None = None

    for line in raw_lines:
        # 0. Check teaser time range `00:53.00 – 00:54.80 (1.80s) — Title: body`
        range_match = _TC_RANGE_RE.match(line)
        if range_match:
            m1, s1, f1, m2, s2, f2, _paren, rest = range_match.groups()
            start_ms = _parse_tc_ms(m1, s1, f1)
            end_ms = _parse_tc_ms(m2, s2, f2)
            pending_anchor = start_ms
            pending_duration = (end_ms - start_ms) if end_ms > start_ms else None
            rest_clean = (rest or "").strip()
            if ":" in rest_clean and len(rest_clean.split(":", 1)[0]) <= 42:
                title_part, body_part = rest_clean.split(":", 1)
                current_section = title_part.strip()
                working_rest = body_part.strip()
                if not working_rest:
                    continue
                line = working_rest
            else:
                current_section = rest_clean or current_section
                continue

        # 1. Check `00:00 — TITLE` section header (attaches to next beat)
        tc_match = _TC_PREFIX_RE.match(line)
        if tc_match and not range_match:
            mm, ss, frac, rest = tc_match.groups()
            pending_anchor = _parse_tc_ms(mm, ss, frac)
            pending_duration = None
            current_section = rest.strip()
            continue

        section = current_section
        anchor_ms = pending_anchor
        duration_ms = pending_duration
        working = line

        # 2. Check `PART 1 ENDING: "..."` inline header
        part_match = _PART_HEADER_RE.match(working)
        if part_match:
            section = part_match.group(1).strip()
            current_section = section
            remainder = (part_match.group(2) or "").strip()
            if not remainder:
                # Header-only line, keep section for the next line
                continue
            working = remainder

        # 3. Quoted VO extraction
        vo_parts: list[str] = []
        for qm in _QUOTE_RE.finditer(working):
            q = qm.group(1).strip()
            if q:
                vo_parts.append(q)
        vo = " ".join(vo_parts)
        outside = _QUOTE_RE.sub("", working).strip(" :\t-—–")

        # 4. Transition chain (A -> B -> C / A → B → C)
        transition = ""
        visual = ""
        sfx = ""
        grade = ""

        if _ARROW_RE.search(outside):
            transition = " → ".join([p.strip() for p in _ARROW_RE.split(outside) if p.strip()])
        elif outside:
            visual = outside

        # 5. Extract SFX, Grade & hex swatch keywords from non-quoted text
        if outside:
            for kw in _extract_keywords(outside, _SFX_KEYWORDS):
                sfx = _append_unique(sfx, kw)
            for gk in _extract_keywords(outside, _GRADE_KEYWORDS):
                grade = _append_unique(grade, gk)
            for hx in _HEX_RE.findall(outside):
                grade = _append_unique(grade, hx.upper())

        # Guarantee never dropping a line: if everything ended up empty, preserve line in visual
        if not visual and not vo and not transition and not sfx and not grade:
            visual = line

        # Consume pending anchor & duration on first emitted beat under that header
        pending_anchor = None
        pending_duration = None

        beats.append(
            {
                "section": section,
                "raw_text": line,
                "visual": visual,
                "vo": vo,
                "sfx": sfx,
                "transition": transition,
                "grade": grade,
                "speed": "",
                "duration_ms": duration_ms,
                "estimated_duration_ms": estimate_duration_ms(vo, duration_ms, speaking_rate),
                "anchor_ms": anchor_ms,
                "hold_ok": 0,
            }
        )

    return beats
