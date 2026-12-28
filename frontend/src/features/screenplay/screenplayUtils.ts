import { diffLines, diffWords } from 'diff';
import { SceneElementItem, SceneItem } from '@/lib/types';

export const TELUGU_CHAR_RE = /[\u0C00-\u0C7F]/;
export const STUDIO_CUE_TOKEN_RE = /\[\[(SHOT|SFX|BEAT):([^\]]+)\]\]/g;
export const STUDIO_CUE_STRIP_RE = /\s*\[\[(?:SHOT|SFX|BEAT):[^\]]+\]\]\s*/g;

export function hasTeluguChars(text: string): boolean {
  return TELUGU_CHAR_RE.test(text || '');
}

export function formatSecShort(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem === 0 ? `${m}m` : `${m}m ${rem}s`;
}

export function pluralizeCues(n: number): string {
  return `${n} ${n === 1 ? 'cue' : 'cues'}`;
}

export function computeLocalScriptMetrics(scenes: SceneItem[]) {
  let words = 0;
  let dialogueWords = 0;
  let paceSecTotal = 0;
  let targetSecTotal = 0;

  for (const sc of scenes) {
    targetSecTotal += sc.beat_target_seconds ?? sc.estimated_duration_sec ?? 0;
    if (typeof sc.script_pace_seconds === 'number' && sc.script_pace_seconds >= 0) {
      paceSecTotal += sc.script_pace_seconds;
    }
    for (const el of sc.elements || []) {
      const clean = (el.content || '').replace(STUDIO_CUE_STRIP_RE, ' ').trim();
      if (!clean) continue;
      const w = clean.split(/\s+/).filter(Boolean).length;
      words += w;
      if (el.element_type === 'dialogue') dialogueWords += w;
      if (typeof sc.script_pace_seconds !== 'number') {
        if (el.element_type === 'dialogue' || el.element_type === 'parenthetical') {
          paceSecTotal += w / 2.3 + (el.element_type === 'dialogue' ? 0.6 : 0.4);
        } else if (el.element_type === 'character' || el.element_type === 'vo' || el.element_type === 'os') {
          paceSecTotal += 0.4;
        } else {
          paceSecTotal += w / 2.5;
        }
      }
    }
  }

  const dialPct = words > 0 ? Math.round((dialogueWords / words) * 100) : 0;
  return {
    words,
    dialogueWords,
    dialPct,
    paceSeconds: Math.round(paceSecTotal),
    targetSeconds: Math.round(targetSecTotal),
    paceLabel: formatSecShort(Math.round(paceSecTotal)),
    targetLabel: formatSecShort(Math.round(targetSecTotal)),
  };
}

export function formatElementCharacterCue(el: SceneElementItem, prevSpeaker?: string | null): {
  label: string;
  base: string;
  autoContd: boolean;
} {
  const raw = (el.content || '').trim().toUpperCase();
  const base = raw.replace(/\s*\((V\.O\.|O\.S\.|CONT'D)\)\s*$/i, '').trim();
  let ext = (el.extension || '').trim().toUpperCase();
  if (!ext) {
    if (el.element_type === 'vo') ext = 'V.O.';
    else if (el.element_type === 'os') ext = 'O.S.';
  }
  const autoContd = !ext && Boolean(prevSpeaker) && Boolean(base) && base === prevSpeaker;
  const finalExt = ext || (autoContd ? "CONT'D" : '');
  return {
    label: finalExt && base ? `${base} (${finalExt})` : base,
    base,
    autoContd,
  };
}

export function scenesToFountainSource(projectTitle: string, scenes: SceneItem[]): string {
  const lines = [`Title: ${projectTitle}`, 'Credit: Written in MITHRAMANDALI STUDIO', ''];
  for (const sc of scenes) {
    lines.push(`.${(sc.slugline || 'INT. LOCATION - DAY').toUpperCase()} #${sc.scene_number}#`);
    if (sc.scene_title) {
      lines.push(`[[SCENE TITLE: ${sc.scene_title}]]`);
    }
    lines.push('');
    let prevSpeaker: string | null = null;
    for (let idx = 0; idx < (sc.elements || []).length; idx++) {
      const el = sc.elements[idx];
      const txt = (el.content || '').trim();
      if (!txt) continue;
      if (idx === 0 && el.element_type === 'scene_heading' && txt.toUpperCase() === (sc.slugline || '').toUpperCase()) {
        continue;
      }
      if (el.element_type === 'scene_heading') {
        lines.push(`.${txt.toUpperCase()}`);
        prevSpeaker = null;
      } else if (el.element_type === 'character' || el.element_type === 'vo' || el.element_type === 'os') {
        const { label, base } = formatElementCharacterCue(el, prevSpeaker);
        prevSpeaker = base || prevSpeaker;
        lines.push(`@${label}`);
      } else if (el.element_type === 'parenthetical') {
        lines.push(txt.startsWith('(') ? txt : `(${txt})`);
      } else if (el.element_type === 'transition') {
        lines.push(`> ${txt.toUpperCase()}`);
        prevSpeaker = null;
      } else {
        lines.push(txt);
      }
      lines.push('');
    }
  }
  return lines.join('\n').trim() + '\n';
}

export function computeWordDiffParts(beforeText: string, afterText: string) {
  return diffWords(beforeText || '', afterText || '');
}

export function computeLineDiffParts(beforeText: string, afterText: string) {
  return diffLines(beforeText || '', afterText || '');
}

export function parseSluglineParts(slugline: string): {
  intExt: string;
  location: string;
  timeOfDay: string;
} {
  const clean = (slugline || '').trim().toUpperCase();
  const match = clean.match(/^(INT\.\/EXT\.|I\/E\.|INT\.|EXT\.)\s*(.*?)(?:\s+-\s+([A-Z0-9 /]+))?$/);
  if (match) {
    return {
      intExt: match[1] === 'I/E.' ? 'INT./EXT.' : match[1],
      location: (match[2] || 'LOCATION').trim(),
      timeOfDay: (match[3] || 'DAY').trim(),
    };
  }
  return {
    intExt: 'INT.',
    location: clean || 'LOCATION',
    timeOfDay: 'DAY',
  };
}
