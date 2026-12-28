import { Fountain, Token } from 'fountain-js';
import { SceneItem } from '@/lib/types';
import { FxCategory, FxPosition, SceneFxCue } from '@/screenplay/useFxCues';
import { parseScreenplayLines } from './screenplayLineParser';

const POS_TO_TAG: Record<FxPosition, 'PRE' | 'IN' | 'POST'> = {
  before: 'PRE',
  during: 'IN',
  after: 'POST',
};

const TAG_TO_POS: Record<string, FxPosition> = {
  PRE: 'before',
  IN: 'during',
  POST: 'after',
};

const VALID_CATS = new Set<FxCategory>(['Transition', 'VFX', 'SFX', 'Grade', 'Speed', 'Title']);

export interface FountainExportOptions {
  /** true = export unquoted director notes as `[[NOTE: ...]]`; false = plain Action lines */
  notesAsFountainNotes?: boolean;
}

export interface ParsedFxTag {
  sceneIndex: number;
  sceneHeading: string;
  position: FxPosition;
  category: FxCategory;
  label: string;
  notes: string;
}

export interface ParsedFountainImport {
  title: string;
  scenes: Array<{
    slugline: string;
    lines: Array<{ kind: 'vo' | 'note' | 'character' | 'parenthetical' | 'transition'; text: string }>;
  }>;
  fxTags: ParsedFxTag[];
  /** New FX tags deduplicated against existing cues */
  newFxTags: ParsedFxTag[];
  tokens: Token[];
}

function serializeFxLine(cue: SceneFxCue): string {
  const tag = POS_TO_TAG[cue.position] || 'IN';
  const notes = (cue.notes || '').trim();
  return notes
    ? `[[${tag} FX: ${cue.category} | ${cue.label} | ${notes}]]`
    : `[[${tag} FX: ${cue.category} | ${cue.label}]]`;
}

/**
 * Exports scenes + `"..."` VO / Director Notes + `scene_fx_cues` to round-trip `.fountain` text.
 */
export function exportFountainWithFx(
  title: string,
  scenes: SceneItem[],
  fxCues: SceneFxCue[],
  options: FountainExportOptions = {}
): string {
  const { notesAsFountainNotes = true } = options;
  const blocks: string[] = [`Title: ${title || 'Untitled'}`];

  for (const sc of scenes) {
    blocks.push('');
    blocks.push(sc.slugline.trim().toUpperCase());

    const sceneCues = fxCues
      .filter((c) => c.scene_id === sc.id)
      .sort((a, b) => a.sort_order - b.sort_order);

    const preCues = sceneCues.filter((c) => c.position === 'before');
    const inCues = sceneCues.filter((c) => c.position === 'during');
    const postCues = sceneCues.filter((c) => c.position === 'after');

    for (const c of preCues) {
      blocks.push('');
      blocks.push(serializeFxLine(c));
    }

    for (const el of sc.elements || []) {
      const txt = (el.content || '').trim();
      if (!txt) continue;
      if (el.element_type === 'scene_heading' && txt.toUpperCase() === sc.slugline.trim().toUpperCase()) {
        continue;
      }
      if (el.element_type === 'character' || el.element_type === 'vo' || el.element_type === 'os') {
        blocks.push('');
        blocks.push(txt.toUpperCase());
        continue;
      }
      if (el.element_type === 'parenthetical') {
        blocks.push(txt.startsWith('(') ? txt : `(${txt})`);
        continue;
      }
      if (el.element_type === 'transition') {
        blocks.push('');
        blocks.push(txt.toUpperCase().endsWith(':') ? txt.toUpperCase() : `> ${txt.toUpperCase()}`);
        continue;
      }
      if (el.element_type === 'dialogue') {
        blocks.push(txt.startsWith('"') || txt.startsWith('“') ? txt : `"${txt}"`);
        continue;
      }

      // Action / mixed lines: split via smart `"..."` VO vs Director NOTE parser
      const parsed = parseScreenplayLines(txt);
      for (const pl of parsed) {
        if (pl.kind === 'vo') {
          blocks.push('');
          blocks.push('VO');
          blocks.push(`"${pl.displayText}"`);
        } else if (notesAsFountainNotes) {
          blocks.push('');
          blocks.push(`[[NOTE: ${pl.displayText}]]`);
        } else {
          blocks.push('');
          blocks.push(pl.displayText);
        }
      }
    }

    for (const c of inCues) {
      blocks.push('');
      blocks.push(serializeFxLine(c));
    }
    for (const c of postCues) {
      blocks.push('');
      blocks.push(serializeFxLine(c));
    }
  }

  return blocks.join('\n').trim() + '\n';
}

const FX_TAG_RE = /^(PRE|IN|POST)\s+FX:\s*([^|]+?)\s*\|\s*([^|]+?)(?:\s*\|\s*(.*))?$/i;
const NOTE_TAG_RE = /^NOTE:\s*([\s\S]+)$/i;
const INLINE_BRACKET_NOTE_RE = /\[\[([\s\S]*?)\]\]/g;

/**
 * Parses `.fountain` text using `fountain-js`, restoring `"..."` VO vs unquoted Director Notes
 * and extracting `[[PRE/IN/POST FX: Category | Label | Notes]]` tags without duplicates.
 */
export function importFountainWithFx(
  text: string,
  existingCues: SceneFxCue[] = [],
  sceneIdByHeading?: (slugline: string, index: number) => string | undefined
): ParsedFountainImport {
  const fountain = new Fountain();
  const parsed = fountain.parse(text || '', true);
  const tokens: Token[] = parsed.tokens || [];

  const scenes: ParsedFountainImport['scenes'] = [];
  const fxTags: ParsedFxTag[] = [];
  let currentIdx = -1;

  const ensureScene = (slug = 'INT. IMPORTED SCENE - DAY') => {
    if (currentIdx === -1) {
      scenes.push({ slugline: slug, lines: [] });
      currentIdx = 0;
    }
    return scenes[currentIdx];
  };

  const consumeNoteBody = (body: string) => {
    const cleanBody = body.trim();
    if (!cleanBody) return;
    const fxMatch = cleanBody.match(FX_TAG_RE);
    if (fxMatch) {
      const sc = ensureScene();
      const pos = TAG_TO_POS[fxMatch[1].toUpperCase()] || 'during';
      const rawCat = fxMatch[2].trim();
      const cat = (VALID_CATS.has(rawCat as FxCategory) ? rawCat : 'VFX') as FxCategory;
      const label = fxMatch[3].trim();
      const notes = (fxMatch[4] || '').trim();
      if (label) {
        fxTags.push({
          sceneIndex: currentIdx,
          sceneHeading: sc.slugline,
          position: pos,
          category: cat,
          label,
          notes,
        });
      }
      return;
    }
    const noteMatch = cleanBody.match(NOTE_TAG_RE);
    const sc = ensureScene();
    sc.lines.push({
      kind: 'note',
      text: (noteMatch ? noteMatch[1] : cleanBody).trim(),
    });
  };

  for (const tok of tokens) {
    const rawText = (tok.text || '').trim();
    if (!rawText) continue;

    if (tok.type === 'scene_heading') {
      scenes.push({ slugline: rawText.toUpperCase(), lines: [] });
      currentIdx = scenes.length - 1;
      continue;
    }

    if (tok.type === 'note') {
      consumeNoteBody(rawText);
      continue;
    }

    // Defensively extract any inline [[...]] tags inside action/dialogue tokens
    let remaining = rawText;
    if (INLINE_BRACKET_NOTE_RE.test(remaining)) {
      INLINE_BRACKET_NOTE_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = INLINE_BRACKET_NOTE_RE.exec(rawText)) !== null) {
        consumeNoteBody(m[1]);
      }
      remaining = rawText.replace(INLINE_BRACKET_NOTE_RE, '').trim();
      if (!remaining) continue;
    }

    const sc = ensureScene();
    if (tok.type === 'character') {
      sc.lines.push({ kind: 'character', text: remaining });
    } else if (tok.type === 'parenthetical') {
      sc.lines.push({ kind: 'parenthetical', text: remaining });
    } else if (tok.type === 'transition') {
      sc.lines.push({ kind: 'transition', text: remaining });
    } else if (tok.type === 'dialogue') {
      const clean = remaining.replace(/^["“]|["”]$/g, '').trim();
      sc.lines.push({ kind: 'vo', text: `"${clean}"` });
    } else if (tok.type === 'action') {
      const lines = parseScreenplayLines(remaining);
      for (const pl of lines) {
        sc.lines.push({
          kind: pl.kind,
          text: pl.kind === 'vo' ? `"${pl.displayText}"` : pl.displayText,
        });
      }
    }
  }

  // Dedupe extracted FX tags against existing cues
  const existingKeys = new Set(
    existingCues.map(
      (c) => `${c.scene_id}::${c.position}::${c.category.toLowerCase()}::${c.label.trim().toLowerCase()}`
    )
  );
  const newFxTags: ParsedFxTag[] = [];
  const seenImportKeys = new Set<string>();

  for (const tag of fxTags) {
    const resolvedSceneId = sceneIdByHeading?.(tag.sceneHeading, tag.sceneIndex) || `__idx_${tag.sceneIndex}`;
    const key = `${resolvedSceneId}::${tag.position}::${tag.category.toLowerCase()}::${tag.label.trim().toLowerCase()}`;
    if (existingKeys.has(key) || seenImportKeys.has(key)) continue;
    seenImportKeys.add(key);
    newFxTags.push(tag);
  }

  return {
    title: parsed.title || 'Untitled',
    scenes,
    fxTags,
    newFxTags,
    tokens,
  };
}
