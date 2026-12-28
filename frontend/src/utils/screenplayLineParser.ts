import { countWords } from '@/screenplay/timecode';

export type LineKind = 'vo' | 'note';

export interface InlineSegment {
  kind: LineKind;
  text: string;
}

export interface ParsedScreenplayLine {
  index: number;
  raw: string;
  key: string;
  detectedKind: LineKind;
  kind: LineKind;
  hasOverride: boolean;
  /** Stripped surrounding quotes when the full line is VO; otherwise trimmed raw text */
  displayText: string;
  /** Inline breakdown for mixed lines (e.g., `Whisper "Wait for me" quietly`) */
  segments: InlineSegment[];
  spokenWords: number;
}

const FULL_QUOTE_RE = /^["“]([\s\S]+)["”]$/;
const INLINE_QUOTE_RE = /(["“][^"”]+["”])/g;

function normalizeKey(line: string, index: number): string {
  return `${index}:${line.trim().slice(0, 48)}`;
}

/**
 * Pure offline parser:
 * - Double-quoted lines or inline `"..."` / `“...”` segments -> kind: 'vo'
 * - Unquoted lines -> kind: 'note' (director / visual note — NOT spoken VO)
 * - Optional per-line manual override map (`VO <-> NOTE`) without mutating raw text.
 */
export function parseScreenplayLines(
  text?: string | null,
  overrides?: Record<string, LineKind>
): ParsedScreenplayLine[] {
  if (!text) return [];
  const rawLines = text.replace(/\r\n/g, '\n').split('\n');
  const out: ParsedScreenplayLine[] = [];

  rawLines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    const key = normalizeKey(trimmed, idx);
    const fullMatch = trimmed.match(FULL_QUOTE_RE);

    let detectedKind: LineKind = 'note';
    let displayText = trimmed;
    let segments: InlineSegment[] = [{ kind: 'note', text: trimmed }];

    if (fullMatch) {
      detectedKind = 'vo';
      displayText = fullMatch[1].trim();
      segments = [{ kind: 'vo', text: displayText }];
    } else if (INLINE_QUOTE_RE.test(trimmed)) {
      INLINE_QUOTE_RE.lastIndex = 0;
      const parts = trimmed.split(INLINE_QUOTE_RE).filter(Boolean);
      const parsedSegs: InlineSegment[] = [];
      let hasVo = false;
      for (const part of parts) {
        const m = part.match(FULL_QUOTE_RE);
        if (m) {
          const inner = m[1].trim();
          if (inner) {
            parsedSegs.push({ kind: 'vo', text: inner });
            hasVo = true;
          }
        } else if (part.trim()) {
          parsedSegs.push({ kind: 'note', text: part });
        }
      }
      if (hasVo) {
        detectedKind = 'vo';
        segments = parsedSegs;
        displayText = trimmed;
      }
    }

    const override = overrides?.[key];
    const kind: LineKind = override ?? detectedKind;
    const spokenWords =
      override === 'note'
        ? 0
        : override === 'vo'
        ? countWords(trimmed.replace(/["“”]/g, ' '))
        : segments
            .filter((s) => s.kind === 'vo')
            .reduce((acc, s) => acc + countWords(s.text), 0);

    out.push({
      index: idx,
      raw: rawLine,
      key,
      detectedKind,
      kind,
      hasOverride: override !== undefined,
      displayText,
      segments,
      spokenWords,
    });
  });

  return out;
}

/** Counts spoken VO words ONLY (unquoted director notes contribute 0 words). */
export function countSpokenVoWords(
  text?: string | null,
  overrides?: Record<string, LineKind>
): number {
  return parseScreenplayLines(text, overrides).reduce((sum, l) => sum + l.spokenWords, 0);
}

/** Quick single-field classification helper for Shoot / Edit badges. */
export function classifyFieldKind(
  text?: string | null,
  override?: LineKind
): LineKind {
  if (override) return override;
  const trimmed = (text || '').trim();
  if (!trimmed) return 'note';
  const lines = parseScreenplayLines(trimmed);
  return lines.some((l) => l.kind === 'vo') ? 'vo' : 'note';
}
