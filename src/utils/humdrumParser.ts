import { Hand, NoteEvent, PitchStep, ScoreData, TheoryAnnotation } from '../types/music';
import { pitchToMidi } from './musicTheory';

/**
 * Browser Humdrum (**kern) parser supporting two-hand piano scores,
 * dynamic spine splits (*^) and merges (*v), chords, ties, grace notes,
 * ornaments, key signatures, time signatures, and tempo.
 */

const SHARP_ORDER = ['f', 'c', 'g', 'd', 'a', 'e', 'b'];

function parseKernDuration(token: string): number | null {
  // Handle grace note marker q/Q
  if (/[qQ]/.test(token)) return 0.25;
  const m = token.match(/(\d+)(\.*)/);
  if (!m) return null;
  const num = parseInt(m[1], 10);
  if (!num || num <= 0) return null;
  // In Humdrum: 0 = breve (8 quarters), 1 = whole (4), 2 = half (2), 4 = quarter (1), 8 = eighth (0.5), 12 = eighth triplet (4/12)
  const base = num === 0 ? 8 : 4 / num;
  let total = base;
  let add = base / 2;
  for (let i = 0; i < m[2].length; i++) {
    total += add;
    add /= 2;
  }
  return total;
}

function parseKernPitch(token: string): { step: PitchStep; alter: -1 | 0 | 1; octave: number; midi: number } | null {
  // Match repeated pitch letter (e.g., "cc#", "EE-", "g", "AAA")
  const m = token.match(/([a-g]+|[A-G]+)([#-]*)/);
  if (!m) return null;
  const letters = m[1];
  const accStr = m[2] || '';
  const first = letters[0];
  const isLower = first >= 'a' && first <= 'g';
  const step = first.toUpperCase() as PitchStep;
  const count = letters.length;

  // Humdrum pitch convention: c = C4, cc = C5, ccc = C6; C = C3, CC = C2, CCC = C1
  const octave = isLower ? 4 + (count - 1) : 3 - (count - 1);
  let alter: -1 | 0 | 1 = 0;
  if (accStr.includes('#')) alter = 1;
  else if (accStr.includes('-')) alter = -1;

  const midi = pitchToMidi(step, octave, alter);
  if (midi < 21 || midi > 108) return null;
  return { step, alter, octave, midi };
}

function parseKeySigFifths(interp: string): number {
  const m = interp.match(/^\*k\[(.*)\]$/);
  if (!m) return 0;
  const body = m[1];
  if (!body) return 0;
  let sharps = 0;
  let flats = 0;
  for (const ch of body) {
    if (ch === '#') sharps++;
    if (ch === '-') flats++;
  }
  return sharps > 0 ? Math.min(7, sharps) : flats > 0 ? -Math.min(7, flats) : 0;
}

export function parseHumdrumString(
  text: string,
  fallbackMeta?: { title?: string; composer?: string; subtitle?: string; levelTag?: string }
): ScoreData {
  const lines = text.replace(/\r/g, '').split('\n');

  let title = fallbackMeta?.title || '未命名钢琴曲';
  let composer = fallbackMeta?.composer || '古典公版乐谱';
  let keyFifths = 0;
  let beats = 4;
  let beatType = 4;
  let defaultBpm = 92;

  // Spine tracking: each spine has a hand ('left' | 'right') and isKern flag
  let spines: { isKern: boolean; hand: Hand }[] = [];
  let measureIndex = -1;
  let currentBeat = 0;
  let sawFirstBarline = false;
  let notes: NoteEvent[] = [];
  let noteCounter = 0;

  // Pre-scan metadata headers
  for (const rawLine of lines) {
    if (rawLine.startsWith('!!!OTL:') && !fallbackMeta?.title) {
      const v = rawLine.slice(7).trim();
      if (v) title = v;
    } else if (rawLine.startsWith('!!!COM:') && !fallbackMeta?.composer) {
      const v = rawLine.slice(7).trim();
      if (v) composer = v;
    }
  }

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line || line.startsWith('!')) continue;

    // Exclusive interpretation header (**kern)
    if (line.startsWith('**')) {
      const cols = line.split('\t');
      let kernCount = 0;
      spines = cols.map((c) => {
        const isKern = c === '**kern';
        const hand: Hand = isKern && kernCount === 0 ? 'left' : 'right';
        if (isKern) kernCount++;
        return { isKern, hand };
      });
      // If only 1 kern spine exists, assign right hand
      if (kernCount === 1) {
        spines = spines.map((s) => (s.isKern ? { ...s, hand: 'right' } : s));
      }
      continue;
    }

    if (spines.length === 0) continue;

    // Tandem interpretations (*k[], *M4/4, *MM, *^, *v, *rh, *lh, *clefG2, *clefF4)
    if (line.startsWith('*')) {
      const cols = line.split('\t');

      // Check for spine manipulator (*^ split, *v merge, *- terminate)
      if (cols.some((c) => c === '*^' || c === '*v' || c === '*-')) {
        const nextSpines: { isKern: boolean; hand: Hand }[] = [];
        let i = 0;
        while (i < cols.length && i < spines.length) {
          const tok = cols[i];
          if (tok === '*-') {
            i++;
            continue;
          } else if (tok === '*^') {
            nextSpines.push({ ...spines[i] });
            nextSpines.push({ ...spines[i] });
            i++;
          } else if (tok === '*v') {
            const merged = { ...spines[i] };
            while (i + 1 < cols.length && cols[i + 1] === '*v') {
              i++;
            }
            nextSpines.push(merged);
            i++;
          } else {
            nextSpines.push({ ...spines[i] });
            i++;
          }
        }
        spines = nextSpines;
        continue;
      }

      cols.forEach((tok, idx) => {
        if (idx >= spines.length) return;
        if (tok === '*lh' || tok === '*staff2') spines[idx].hand = 'left';
        else if (tok === '*rh' || tok === '*staff1') spines[idx].hand = 'right';
        else if (tok.startsWith('*k[')) {
          keyFifths = parseKeySigFifths(tok);
        } else if (/^\*M\d+\/\d+$/.test(tok)) {
          const m = tok.match(/^\*M(\d+)\/(\d+)$/);
          if (m && measureIndex <= 0) {
            beats = parseInt(m[1], 10) || 4;
            beatType = parseInt(m[2], 10) || 4;
          }
        } else if (/^\*MM\d/.test(tok)) {
          const v = parseFloat(tok.slice(3));
          if (!Number.isNaN(v) && v >= 36 && v <= 200) {
            defaultBpm = Math.round(v);
          }
        }
      });
      continue;
    }

    // Barline (=1, =2, ==)
    if (line.startsWith('=')) {
      if (line.startsWith('==')) continue; // final double barline
      if (!sawFirstBarline) {
        sawFirstBarline = true;
        measureIndex = measureIndex < 0 ? 0 : measureIndex + 1;
      } else {
        measureIndex += 1;
      }
      currentBeat = 0;
      continue;
    }

    // Data record
    if (measureIndex < 0) {
      // Pickup measure before =1 -> treat as measure 0
      measureIndex = 0;
    }

    const cols = line.split('\t');
    let rowMinDur = Infinity;

    cols.forEach((cell, colIdx) => {
      if (colIdx >= spines.length || !spines[colIdx].isKern) return;
      const trimmed = cell.trim();
      if (!trimmed || trimmed === '.') return;

      const subTokens = trimmed.split(/\s+/);
      let cellMinDur = Infinity;

      for (const tok of subTokens) {
        const dur = parseKernDuration(tok);
        const isGrace = /[qQ]/.test(tok);
        if (dur !== null && !isGrace) {
          cellMinDur = Math.min(cellMinDur, dur);
        }

        if (tok.includes('r')) continue; // rest

        const pitch = parseKernPitch(tok);
        if (!pitch) continue;

        const tieStart = tok.includes('[');
        const tieStop = tok.includes(']') || tok.includes('_');
        const hasTrill = /[Tt]/.test(tok);
        const hasMordent = /[MmWwS]/.test(tok);
        const hasStaccato = tok.includes("'");
        const hasFermata = tok.includes(';');
        const hasTenuto = tok.includes('~');

        // Determine if accidental differs from key signature
        const keySharps = keyFifths > 0 ? SHARP_ORDER.slice(0, keyFifths) : [];
        const keyFlats = keyFifths < 0 ? SHARP_ORDER.slice(7 + keyFifths).reverse() : [];
        const lowerStep = pitch.step.toLowerCase();
        const expectedAlter = keySharps.includes(lowerStep)
          ? 1
          : keyFlats.includes(lowerStep)
            ? -1
            : 0;

        notes.push({
          id: `krn-${noteCounter++}`,
          midi: pitch.midi,
          step: pitch.step,
          alter: pitch.alter,
          octave: pitch.octave,
          hand: spines[colIdx].hand,
          measureIndex,
          beat: isGrace
            ? Math.max(0, Number((currentBeat - 0.12).toFixed(3)))
            : Number(currentBeat.toFixed(3)),
          duration: Number((dur ?? 0.5).toFixed(3)),
          ornament: hasTrill ? 'trill' : hasMordent ? 'mordent' : hasStaccato ? 'staccato' : undefined,
          accidentalVisible: pitch.alter !== expectedAlter || tok.includes('n') || undefined,
          grace: isGrace || undefined,
          tieStart: tieStart || undefined,
          tieStop: tieStop || undefined,
          fermata: hasFermata || undefined,
          tenuto: hasTenuto || undefined,
        });
      }

      if (cellMinDur < Infinity) {
        rowMinDur = Math.min(rowMinDur, cellMinDur);
      }
    });

    if (rowMinDur < Infinity && rowMinDur > 0) {
      currentBeat += rowMinDur;
    }
  }

  if (notes.length === 0) {
    throw new Error('未能从 Humdrum (.krn) 乐谱中解析出有效音符');
  }

  // Deduplicate exact same note at same hand/measure/beat/midi
  const seen = new Set<string>();
  notes = notes.filter((n) => {
    const k = `${n.hand}:${n.measureIndex}:${n.beat}:${n.midi}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  const maxMeasure = notes.reduce((acc, n) => Math.max(acc, n.measureIndex), 0);
  const measureCount = maxMeasure + 1;

  const theoryAnnotations: TheoryAnnotation[] = [
    {
      id: `krn-theory-intro`,
      measureIndex: 0,
      anchorBeat: 1.0,
      placement: 'above',
      shortLabel: '原谱导览',
      category: 'form',
      badge: '公版原谱 · 自动导入',
      title: `${title}（共 ${measureCount} 小节）`,
      summary: `已从开源古典乐谱库自动导入 ${measureCount} 小节、${notes.length} 个原版音符。包含完整的左右手声部、调号、延音线与装饰音信息。`,
      practiceTip: '建议点右下角「练琴调节」先框选前 4–8 小节，以 65–75% 速度分手熟谱，再逐步合手提速。',
    },
  ];

  return {
    id: `krn-${Date.now()}`,
    title,
    subtitle: fallbackMeta?.subtitle || `${composer} · ${measureCount} 小节原版乐谱`,
    composer,
    levelTag: fallbackMeta?.levelTag || '开源古典原谱',
    keyFifths,
    timeSignature: { beats, beatType },
    defaultBpm,
    measureCount,
    notes,
    theoryAnnotations,
  };
}
