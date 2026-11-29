import { PitchStep } from '../types/music';

const STEP_SEMITONES: Record<PitchStep, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const STEP_ORDER: PitchStep[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

const MIDI_TO_SHARP: { step: PitchStep; alter: 0 | 1 }[] = [
  { step: 'C', alter: 0 },
  { step: 'C', alter: 1 },
  { step: 'D', alter: 0 },
  { step: 'D', alter: 1 },
  { step: 'E', alter: 0 },
  { step: 'F', alter: 0 },
  { step: 'F', alter: 1 },
  { step: 'G', alter: 0 },
  { step: 'G', alter: 1 },
  { step: 'A', alter: 0 },
  { step: 'A', alter: 1 },
  { step: 'B', alter: 0 },
];

export function pitchToMidi(step: PitchStep, octave: number, alter: -1 | 0 | 1 = 0): number {
  return (octave + 1) * 12 + STEP_SEMITONES[step] + alter;
}

export function midiToPitch(midi: number): { step: PitchStep; octave: number; alter: 0 | 1 } {
  const octave = Math.floor(midi / 12) - 1;
  const pc = ((midi % 12) + 12) % 12;
  const info = MIDI_TO_SHARP[pc];
  return { step: info.step, octave, alter: info.alter };
}

export function midiToNoteName(midi: number): string {
  const { step, octave, alter } = midiToPitch(midi);
  return `${step}${alter === 1 ? '#' : ''}${octave}`;
}

export function formatNoteLabel(step: PitchStep, octave: number, alter: -1 | 0 | 1): string {
  const acc = alter === 1 ? '♯' : alter === -1 ? '♭' : '';
  return `${step}${acc}${octave}`;
}

export function isBlackKey(midi: number): boolean {
  const pc = ((midi % 12) + 12) % 12;
  return pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10;
}

/**
 * Returns diatonic step index relative to C4 (Middle C = 0).
 * D4 = 1, E4 = 2, ..., B3 = -1, A3 = -2, etc.
 */
export function getDiatonicIndex(step: PitchStep, octave: number): number {
  const stepIdx = STEP_ORDER.indexOf(step);
  return (octave - 4) * 7 + stepIdx;
}

/**
 * Returns whether a note requires ledger lines on the given staff.
 * Treble staff lines: E4 (2) to F5 (10).
 * Bass staff lines: G2 (-10) to A3 (-2).
 */
export function needsLedgerLines(step: PitchStep, octave: number, hand: 'right' | 'left'): boolean {
  const d = getDiatonicIndex(step, octave);
  if (hand === 'right') {
    return d <= 0 || d >= 12; // C4 or lower, A5 or higher
  }
  return d >= 0 || d <= -12; // C4 or higher, E2 or lower
}

export function keyFifthsToName(fifths: number): string {
  const map: Record<number, string> = {
    [-5]: 'D♭ 大调',
    [-4]: 'A♭ 大调',
    [-3]: 'E♭ 大调',
    [-2]: 'B♭ 大调',
    [-1]: 'F 大调',
    0: 'C 大调',
    1: 'G 大调',
    2: 'D 大调',
    3: 'A 大调',
    4: 'E 大调',
    5: 'B 大调',
  };
  return map[fifths] ?? 'C 大调';
}

export function getKeySignatureAlters(fifths: number): Partial<Record<PitchStep, -1 | 1>> {
  const sharps: PitchStep[] = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
  const flats: PitchStep[] = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];
  const result: Partial<Record<PitchStep, -1 | 1>> = {};
  if (fifths > 0) {
    for (let i = 0; i < Math.min(fifths, 7); i++) {
      result[sharps[i]] = 1;
    }
  } else if (fifths < 0) {
    for (let i = 0; i < Math.min(-fifths, 7); i++) {
      result[flats[i]] = -1;
    }
  }
  return result;
}
