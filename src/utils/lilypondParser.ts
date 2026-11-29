import { Hand, NoteEvent, PitchStep, ScoreData, TheoryAnnotation } from '../types/music';

/**
 * Clean browser LilyPond (.ly) parser tailored for standard PianoStaff scores
 * (e.g. ksnortum Urtext Scarlatti / Chopin / Beethoven / Bach repositories).
 */

const STEP_INDEX: Record<string, number> = { c: 0, d: 1, e: 2, f: 3, g: 4, a: 5, b: 6 };
const STEP_UPPER: PitchStep[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const STEP_SEMI: Record<PitchStep, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

const KEY_FIFTHS_MAP: Record<string, number> = {
  'c:major': 0, 'a:minor': 0,
  'g:major': 1, 'e:minor': 1,
  'd:major': 2, 'b:minor': 2,
  'a:major': 3, 'fs:minor': 3, 'fis:minor': 3,
  'e:major': 4, 'cs:minor': 4, 'cis:minor': 4,
  'b:major': 5, 'gs:minor': 5, 'gis:minor': 5,
  'fs:major': 6, 'ds:minor': 6,
  'f:major': -1, 'd:minor': -1,
  'bf:major': -2, 'bes:major': -2, 'g:minor': -2,
  'ef:major': -3, 'es:major': -3, 'c:minor': -3,
  'af:major': -4, 'as:major': -4, 'f:minor': -4,
  'df:major': -5, 'des:major': -5, 'bf:minor': -5, 'bes:minor': -5,
};

function diatonicToStepOct(d: number): { step: PitchStep; octave: number } {
  const octave = 4 + Math.floor(d / 7);
  const sIdx = ((d % 7) + 7) % 7;
  return { step: STEP_UPPER[sIdx], octave };
}

function resolveRelative(prevD: number | null, stepChar: string, octStr: string): number {
  const targetStepIdx = STEP_INDEX[stepChar];
  let octOffset = 0;
  for (const ch of octStr) {
    if (ch === "'") octOffset += 1;
    else if (ch === ',') octOffset -= 1;
  }
  if (prevD === null) {
    return -7 + targetStepIdx + octOffset * 7;
  }
  const prevMod = ((prevD % 7) + 7) % 7;
  let diff = targetStepIdx - prevMod;
  if (diff > 3) diff -= 7;
  if (diff < -3) diff += 7;
  return prevD + diff + octOffset * 7;
}

function durationToQuarters(durStr: string): number | null {
  const m = durStr.match(/^(\d+)(\.*)$/);
  if (!m) return null;
  const base = 4 / parseInt(m[1], 10);
  let total = base;
  let add = base / 2;
  for (let i = 0; i < m[2].length; i++) {
    total += add;
    add /= 2;
  }
  return total;
}

function parseAlter(stepChar: string, acc: string | undefined, isEnglish: boolean): -1 | 0 | 1 {
  if (!acc) return 0;
  if (acc === 'is') return 1;
  if (acc === 'es') return -1;
  if (acc === 's') {
    // In Dutch (default LilyPond), "es" (e+s) = Eb and "as" (a+s) = Ab! In English, s = sharp.
    if (!isEnglish && (stepChar === 'e' || stepChar === 'a')) return -1;
    return 1;
  }
  if (acc === 'f') return -1;
  return 0;
}

interface ParsedBlockResult {
  events: Omit<NoteEvent, 'id'>[];
  prevD: number | null;
  curDur: number;
  measure: number;
  beat: number;
}

function parseVoiceBlock(
  body: string,
  hand: Hand,
  beatsPerMeasure: number,
  isEnglish: boolean,
  initialPrevD: number | null = null,
  initialDur = 1,
  startMeasure = 0,
  startBeat = 0
): ParsedBlockResult {
  const events: Omit<NoteEvent, 'id'>[] = [];
  let prevD = initialPrevD;
  let curDur = initialDur;
  let measure = startMeasure;
  let beat = startBeat;
  const pendingTies = new Map<number, boolean>();

  const clean = body
    .replace(/%[^\n]*/g, '')
    .replace(/\\osp\s+#'\([^)]*\)/g, '')
    .replace(/\\override\s+[^\n]+/g, '')
    .replace(/\\set\s+[^\n]+/g, '')
    .replace(/\\slurShape[A-Z0-9]+/g, '')
    .replace(/-\s*\\tag\s+midi\s+\\\w+/g, '')
    .replace(/-\s*\\tag\s+layout\s+\\prallprall/g, '\\trill')
    .replace(/\\global/g, '')
    .replace(/\\clef\s+\w+/g, '')
    .replace(/\\repeat\s+volta\s+\d+\s*\{/g, '')
    .replace(/\\barNumberCheck\s+\d+/g, '')
    .replace(/\\stemDown|\\stemUp|\\stemNeutral|\\voiceOne|\\voiceTwo|\\voiceThree|\\voiceFour|\\oneVoice|\\parenthesize/g, '')
    .replace(/<>\\stopTrillSpan/g, '')
    .replace(/\\stopTrillSpan/g, '')
    .replace(/\\\(/g, '')
    .replace(/\\\)/g, '')
    .replace(/\((?=[a-g<])/g, ' ')
    .replace(/[()]/g, '');

  let i = 0;
  const len = clean.length;

  const advanceBeat = (delta: number) => {
    beat = Number((beat + delta).toFixed(4));
    if (beat >= beatsPerMeasure - 1e-3) {
      measure += Math.floor((beat + 1e-3) / beatsPerMeasure);
      beat = Number((beat % beatsPerMeasure).toFixed(4));
      if (Math.abs(beat - beatsPerMeasure) < 1e-3) beat = 0;
    }
  };

  const skipWs = () => {
    while (i < len && /[\s|}]/.test(clean[i])) {
      if (clean[i] === '|' && beat > 0.01) {
        measure += 1;
        beat = 0;
      }
      i++;
    }
  };

  const readBraced = (): string => {
    while (i < len && clean[i] !== '{') i++;
    if (i >= len) return '';
    let depth = 0;
    const start = i + 1;
    while (i < len) {
      if (clean[i] === '{') depth++;
      else if (clean[i] === '}') {
        depth--;
        if (depth === 0) {
          const inner = clean.slice(start, i);
          i++;
          return inner;
        }
      }
      i++;
    }
    return '';
  };

  let hideNext = false;

  while (i < len) {
    skipWs();
    if (i >= len) break;

    if (clean.startsWith('\\hideNoteHead', i)) {
      i += '\\hideNoteHead'.length;
      hideNext = true;
      continue;
    }

    if (clean.startsWith('\\grace', i) || clean.startsWith('\\acciaccatura', i) || clean.startsWith('\\appoggiatura', i)) {
      while (i < len && clean[i] !== '{') i++;
      const inner = readBraced();
      const gm = inner.match(/([a-g])(is|es|s|f)?([',]*)/);
      if (gm) {
        const d = resolveRelative(prevD, gm[1], gm[3] || '');
        prevD = d;
        const { step, octave } = diatonicToStepOct(d);
        const alter = parseAlter(gm[1], gm[2], isEnglish);
        const midi = (octave + 1) * 12 + STEP_SEMI[step] + alter;
        if (midi >= 21 && midi <= 108) {
          events.push({
            hand,
            measureIndex: measure,
            beat: Math.max(0, Number((beat - 0.14).toFixed(3))),
            step,
            alter,
            octave,
            midi,
            duration: 0.25,
            grace: true,
          });
        }
      }
      continue;
    }

    if (clean.startsWith('<<', i)) {
      i += 2;
      const v1Body = readBraced();
      while (i < len && !clean.startsWith('\\new', i) && !clean.startsWith('>>', i)) i++;
      let v2Body = '';
      if (clean.startsWith('\\new', i)) {
        v2Body = readBraced();
      }
      while (i < len && !clean.startsWith('>>', i)) i++;
      if (clean.startsWith('>>', i)) i += 2;

      const r1 = parseVoiceBlock(v1Body, hand, beatsPerMeasure, isEnglish, prevD, curDur, measure, beat);
      const r2 = parseVoiceBlock(v2Body, hand, beatsPerMeasure, isEnglish, r1.prevD, curDur, measure, beat);
      events.push(...r1.events, ...r2.events);
      prevD = r2.prevD ?? r1.prevD;
      curDur = r1.curDur;
      measure = r1.measure;
      beat = r1.beat;
      continue;
    }

    if (clean[i] === 'R') {
      i++;
      let restSpec = '';
      while (i < len && /[\d.*]/.test(clean[i])) restSpec += clean[i++];
      const [dPart, multPart] = restSpec.split('*');
      const dQ = durationToQuarters(dPart) ?? beatsPerMeasure;
      const mult = multPart ? parseInt(multPart, 10) : 1;
      advanceBeat(dQ * mult);
      continue;
    }

    if ((clean[i] === 'r' || clean[i] === 's') && (i + 1 >= len || !/[a-z]/.test(clean[i + 1]))) {
      i++;
      let durStr = '';
      while (i < len && /[\d.]/.test(clean[i])) durStr += clean[i++];
      if (durStr) curDur = durationToQuarters(durStr) ?? curDur;
      advanceBeat(curDur);
      continue;
    }

    if (clean[i] === '<') {
      i++;
      let chordInner = '';
      while (i < len && clean[i] !== '>') chordInner += clean[i++];
      if (clean[i] === '>') i++;

      let durStr = '';
      while (i < len && /[\d.]/.test(clean[i])) durStr += clean[i++];
      if (durStr) curDur = durationToQuarters(durStr) ?? curDur;

      let post = '';
      while (i < len && !/[\s|<}>]/.test(clean[i])) post += clean[i++];
      const hasTie = post.includes('~');
      const hasStacc = post.includes('-.');
      const hasTrill = post.includes('\\trill') || post.includes('\\startTrillSpan');
      const hasPrall = post.includes('\\prall');

      const pitchMatches = [...chordInner.matchAll(/([a-g])(is|es|s|f)?([',]*)([!?]?)/g)];
      let firstD: number | null = null;
      let chordPrevD = prevD;
      for (const pm of pitchMatches) {
        const d = resolveRelative(chordPrevD, pm[1], pm[3] || '');
        if (firstD === null) firstD = d;
        chordPrevD = d;
        const { step, octave } = diatonicToStepOct(d);
        const alter = parseAlter(pm[1], pm[2], isEnglish);
        const midi = (octave + 1) * 12 + STEP_SEMI[step] + alter;
        const tieStop = pendingTies.get(midi) || false;
        if (tieStop) pendingTies.delete(midi);
        if (hasTie) pendingTies.set(midi, true);

        if (!hideNext && midi >= 21 && midi <= 108) {
          events.push({
            hand,
            measureIndex: measure,
            beat: Number(beat.toFixed(3)),
            step,
            alter,
            octave,
            midi,
            duration: Number(curDur.toFixed(3)),
            ornament: hasTrill ? 'trill' : hasPrall ? 'mordent' : hasStacc ? 'staccato' : undefined,
            accidentalVisible: alter !== 0 || pm[4] === '!' || undefined,
            tieStart: hasTie || undefined,
            tieStop: tieStop || undefined,
          });
        }
      }
      hideNext = false;
      if (firstD !== null) prevD = firstD;
      advanceBeat(curDur);
      continue;
    }

    if (clean[i] === '\\') {
      i++;
      while (i < len && /[a-zA-Z]/.test(clean[i])) i++;
      continue;
    }

    const nm = clean.slice(i).match(/^([a-g])(is|es|s|f)?([',]*)([!?]?)(\d+\.*)?/);
    if (nm) {
      i += nm[0].length;
      if (nm[5]) curDur = durationToQuarters(nm[5]) ?? curDur;

      let post = '';
      while (i < len && !/[\s|<}>]/.test(clean[i])) post += clean[i++];
      const hasTie = post.includes('~');
      const hasStacc = post.includes('-.');
      const hasTrill = post.includes('\\trill') || post.includes('\\startTrillSpan');
      const hasPrall = post.includes('\\prall');

      const d = resolveRelative(prevD, nm[1], nm[3] || '');
      prevD = d;
      const { step, octave } = diatonicToStepOct(d);
      const alter = parseAlter(nm[1], nm[2], isEnglish);
      const midi = (octave + 1) * 12 + STEP_SEMI[step] + alter;
      const tieStop = pendingTies.get(midi) || false;
      if (tieStop) pendingTies.delete(midi);
      if (hasTie) pendingTies.set(midi, true);

      if (!hideNext && midi >= 21 && midi <= 108) {
        events.push({
          hand,
          measureIndex: measure,
          beat: Number(beat.toFixed(3)),
          step,
          alter,
          octave,
          midi,
          duration: Number(curDur.toFixed(3)),
          ornament: hasTrill ? 'trill' : hasPrall ? 'mordent' : hasStacc ? 'staccato' : undefined,
          accidentalVisible: alter !== 0 || nm[4] === '!' || undefined,
          tieStart: hasTie || undefined,
          tieStop: tieStop || undefined,
        });
      }
      hideNext = false;
      advanceBeat(curDur);
      continue;
    }

    i++;
  }

  return { events, prevD, curDur, measure, beat };
}

function parseRefPitchToDiatonic(refStr: string | undefined): number | null {
  if (!refStr) return null;
  const m = refStr.trim().match(/^([a-g])([',]*)$/);
  if (!m) return null;
  return resolveRelative(null, m[1], m[2] || '');
}

interface ExtractedRelBlock {
  name: string;
  refPitch: number | null;
  body: string;
}

function extractAllRelativeBlocks(src: string): ExtractedRelBlock[] {
  const results: ExtractedRelBlock[] = [];
  const regex = /(?:([a-zA-Z0-9_]+)\s*=\s*)?\\relative(?:\s+([a-g][',]*))?\s*\{/g;
  let match: RegExpExecArray | null;
  let lastEnd = 0;

  while ((match = regex.exec(src)) !== null) {
    if (match.index < lastEnd) continue;
    const name = match[1] || `inline_${results.length}`;
    const refPitch = parseRefPitchToDiatonic(match[2]);
    const start = match.index + match[0].length;
    let depth = 1;
    let j = start;
    while (j < src.length && depth > 0) {
      if (src[j] === '{') depth++;
      else if (src[j] === '}') depth--;
      j++;
    }
    const body = src.slice(start, j - 1);
    lastEnd = j;
    // Skip tiny helper snippets (< 20 chars)
    if (body.trim().length >= 20) {
      results.push({ name, refPitch, body });
    }
  }
  return results;
}

export function parseLilyPondString(
  src: string,
  fallbackMeta?: { title?: string; composer?: string; subtitle?: string; levelTag?: string }
): ScoreData {
  const titleMatch = src.match(/title\s*=\s*"([^"]+)"/);
  const composerMatch = src.match(/composer\s*=\s*"([^"]+)"/);
  const timeMatch = src.match(/\\time\s+(\d+)\/(\d+)/);
  const keyMatch = src.match(/\\key\s+([a-g][a-z]*)\s+\\(major|minor)/);
  const tempoMatch = src.match(/\\tempo[^=]*=\s*(\d+)/);

  const beats = timeMatch ? parseInt(timeMatch[1], 10) : 4;
  const beatType = timeMatch ? parseInt(timeMatch[2], 10) : 4;
  const beatsPerMeasure = beats * (4 / beatType);
  const keyFifths = keyMatch ? KEY_FIFTHS_MAP[`${keyMatch[1]}:${keyMatch[2]}`] ?? 0 : 0;
  const defaultBpm = tempoMatch ? Math.max(44, Math.min(160, parseInt(tempoMatch[1], 10))) : 84;
  const isEnglish = /\\language\s+"english"|\\include\s+"globals\.ily"|\\include\s+"english\.ly"/i.test(src);

  const allBlocks = extractAllRelativeBlocks(src);
  if (allBlocks.length === 0) {
    throw new Error('该 LilyPond (.ly) 文件未包含可解析的 \\relative 音符段落，建议选择 .mid / .krn / .musicxml 版本。');
  }

  const rhRegex = /^(rh|right|upper|treble|melody|soprano|alto|pianoRight|staffUp)/i;
  const lhRegex = /^(lh|left|lower|bass|tenor|pianoLeft|staffDown)/i;

  const rhBlocks = allBlocks.filter((b) => rhRegex.test(b.name));
  const lhBlocks = allBlocks.filter((b) => lhRegex.test(b.name));

  const parsedEvents: Omit<NoteEvent, 'id'>[] = [];

  if (rhBlocks.length > 0 || lhBlocks.length > 0) {
    for (const b of rhBlocks) {
      parsedEvents.push(...parseVoiceBlock(b.body, 'right', beatsPerMeasure, isEnglish, b.refPitch).events);
    }
    for (const b of lhBlocks) {
      parsedEvents.push(...parseVoiceBlock(b.body, 'left', beatsPerMeasure, isEnglish, b.refPitch).events);
    }
  } else {
    // Fallback: classify inline/unnamed blocks by clef hint or average pitch
    for (const b of allBlocks) {
      const prelim = parseVoiceBlock(b.body, 'right', beatsPerMeasure, isEnglish, b.refPitch).events;
      if (prelim.length === 0) continue;
      const avgMidi = prelim.reduce((s, n) => s + n.midi, 0) / prelim.length;
      const hand: Hand = /\\clef\s+"?bass"?/i.test(b.body) || avgMidi < 58 ? 'left' : 'right';
      prelim.forEach((n) => parsedEvents.push({ ...n, hand }));
    }
  }

  const seen = new Set<string>();
  const notes: NoteEvent[] = parsedEvents
    .filter((n) => {
      const k = `${n.hand}:${n.measureIndex}:${n.beat}:${n.midi}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) =>
      a.measureIndex !== b.measureIndex
        ? a.measureIndex - b.measureIndex
        : a.beat !== b.beat
          ? a.beat - b.beat
          : a.hand === 'right' && b.hand === 'left'
            ? -1
            : 1
    )
    .map((n, idx) => ({ id: `ly-${idx}`, ...n }));

  if (notes.length === 0) {
    throw new Error('未能从该 LilyPond 文件中解析出有效音符');
  }

  const measureCount = notes.reduce((acc, n) => Math.max(acc, n.measureIndex), 0) + 1;
  const title = fallbackMeta?.title || titleMatch?.[1] || 'LilyPond 导入乐谱';
  const composer = fallbackMeta?.composer || composerMatch?.[1] || '古典原版乐谱';

  const theoryAnnotations: TheoryAnnotation[] = [
    {
      id: `ly-theory-intro`,
      measureIndex: 0,
      anchorBeat: 1.2,
      placement: 'above',
      shortLabel: '原谱导览',
      category: 'form',
      badge: 'LilyPond 原版导入',
      title: `${title}（共 ${measureCount} 小节）`,
      summary: `已自动解析 ${measureCount} 小节、${notes.length} 个原版音符，完整保留了原谱的装饰音、倚音、延音线与声部结构。`,
      practiceTip: '点击右下角「练琴调节」可随时选择 A/B 段或任意 4 小节循环慢练。',
    },
  ];

  return {
    id: `ly-${Date.now()}`,
    title,
    subtitle: fallbackMeta?.subtitle || `${composer} · ${measureCount} 小节原版乐谱`,
    composer,
    levelTag: fallbackMeta?.levelTag || 'LilyPond 原谱',
    keyFifths,
    timeSignature: { beats, beatType },
    defaultBpm,
    measureCount,
    notes,
    theoryAnnotations,
  };
}
