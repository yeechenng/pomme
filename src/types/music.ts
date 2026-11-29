export type Hand = 'right' | 'left';
export type HandMode = 'both' | 'right' | 'left';
export type PracticeMode = 'wait' | 'rhythm';
export type SightAidLevel = 'full' | 'smart' | 'pure';
export type ThemeMode = 'dark' | 'light';

export type PitchStep = 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';

export interface NoteEvent {
  id: string;
  midi: number; // 21 (A0) to 108 (C8)
  step: PitchStep;
  alter: -1 | 0 | 1;
  octave: number;
  hand: Hand;
  measureIndex: number; // 0-based
  beat: number; // 0-based quarter-note beat within measure
  duration: number; // quarter-note beats: 4, 2, 1.5, 1, 0.75, 0.5, 0.25
  fingering?: number;
  ornament?: 'trill' | 'mordent' | 'staccato';
  accidentalVisible?: boolean;
  dynamic?: string;
  grace?: boolean;
  tieStart?: boolean;
  tieStop?: boolean;
  arpeggio?: boolean;
  tenuto?: boolean;
  fermata?: boolean;
  tuplet?: { actual: number; normal: number };
  octaveShift?: 1 | -1; // 1 = 8va, -1 = 8vb
}

export interface DemoNote {
  midi: number;
  delayMs: number;
  durationMs: number;
  velocity?: number;
}

export interface TheoryAnnotation {
  id: string;
  measureIndex: number;
  endMeasureIndex?: number;
  anchorBeat?: number; // organic horizontal position within the measure
  placement?: 'above' | 'between' | 'below'; // organic vertical resting spot
  shortLabel?: string; // 2-4 char whisper label on the score
  category: 'form' | 'harmony' | 'technique' | 'rhythm' | 'ornament';
  badge: string;
  title: string;
  summary: string;
  practiceTip: string;
  demoNotes?: DemoNote[];
}

export interface ScoreData {
  id: string;
  title: string;
  subtitle: string;
  composer: string;
  levelTag: string;
  keyFifths: number;
  timeSignature: {
    beats: number;
    beatType: number;
  };
  defaultBpm: number;
  measureCount: number;
  notes: NoteEvent[];
  theoryAnnotations: TheoryAnnotation[];
}

export interface TimingJudgement {
  kind: 'perfect' | 'early' | 'late' | 'wrong';
  label: string;
  deltaMs?: number;
  timestamp: number;
}

export interface MeasureMastery {
  attempts: number;
  hits: number;
  perfects: number;
  bestAccuracy: number; // 0..100
  status: 'unplayed' | 'practicing' | 'silver' | 'gold';
}

export interface PracticeProgress {
  dailyMinutes: number;
  lastPracticeDate: string; // YYYY-MM-DD
  weeklyDays: string[]; // YYYY-MM-DD[]
  readTheoryIds: string[];
  masteryByScore: Record<string, Record<number, MeasureMastery>>;
}

export interface FlyingNoteRequest {
  id: string;
  x: number;
  y: number;
  hand: Hand;
  velocity: number; // 0..127
  quality: 'perfect' | 'good';
}
