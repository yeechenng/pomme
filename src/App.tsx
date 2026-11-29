import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Sun,
  Moon,
  Sparkles,
  Upload,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Info,
  X,
  ChevronDown,
  Check,
  ExternalLink,
  Search,
  Loader2,
  Globe,
} from 'lucide-react';
import { BUILTIN_SCORES } from './data/scores';
import { ONLINE_CATALOG, searchOnlineCatalog } from './data/onlineCatalog';
import {
  OnlineSearchResult,
  parseDirectScoreUrl,
  searchScoresOnline,
} from './utils/onlineSearch';
import {
  HandMode,
  MeasureMastery,
  NoteEvent,
  PracticeMode,
  PracticeProgress,
  ScoreData,
  SightAidLevel,
  ThemeMode,
  TheoryAnnotation,
  TimingJudgement,
} from './types/music';

const EMPTY_MASTERY: Record<number, MeasureMastery> = {};
const EMPTY_MIDI_SET = new Set<number>();
const EMPTY_FINGER_MAP = new Map<number, number>();
import { pianoAudio } from './audio/pianoAudio';
import { useMidi } from './hooks/useMidi';
import {
  CatalogEntry,
  fetchAndImportCatalogEntry,
  importLocalScoreFile,
} from './utils/scoreImporter';
import { keyFifthsToName } from './utils/musicTheory';
import { computeAutoFingerings } from './utils/autoFingering';
import { loadProgress, saveProgress, updateMeasureMastery } from './utils/progressStorage';
import {
  loadLastScoreId,
  loadSavedUserScores,
  saveLastScoreId,
  saveUserScores,
} from './utils/scoreStorage';
import { StarrySkyCanvas } from './components/StarrySkyCanvas';
import { SheetMusicView, SheetMusicHandle, NoteScreenCoord } from './components/SheetMusicView';
import { FlyingNotesCanvas, FlyingNotesHandle } from './components/FlyingNotesCanvas';
import { PianoKeyboard88 } from './components/PianoKeyboard88';
import { TheoryPopover } from './components/TheoryPopover';

const KEYBOARD_MIDI_MAP: Record<string, number> = {
  a: 60,
  w: 61,
  s: 62,
  e: 63,
  d: 64,
  f: 65,
  t: 66,
  g: 67,
  y: 68,
  h: 69,
  u: 70,
  j: 71,
  k: 72,
  o: 73,
  l: 74,
  p: 75,
  ';': 76,
};

interface BeatStep {
  measureIndex: number;
  beat: number;
  notes: NoteEvent[];
}

const BUILTIN_IDS = new Set(BUILTIN_SCORES.map((s) => s.id));

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>('dark');
  const initialSavedRef = useRef<ScoreData[] | null>(null);
  if (initialSavedRef.current === null) {
    initialSavedRef.current = loadSavedUserScores().filter((s) => !BUILTIN_IDS.has(s.id));
  }
  const [scores, setScores] = useState<ScoreData[]>(() => [
    ...initialSavedRef.current!,
    ...BUILTIN_SCORES,
  ]);
  const [currentScoreId, setCurrentScoreId] = useState<string>(() => {
    const savedId = loadLastScoreId();
    const all = [...initialSavedRef.current!, ...BUILTIN_SCORES];
    if (savedId && all.some((s) => s.id === savedId)) return savedId;
    return BUILTIN_SCORES[0].id;
  });
  const [scoreMenuOpen, setScoreMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [liveResults, setLiveResults] = useState<OnlineSearchResult[]>([]);
  const [isSearchingOnline, setIsSearchingOnline] = useState(false);
  const [hasSearchedOnline, setHasSearchedOnline] = useState(false);
  const [loadingCatalogId, setLoadingCatalogId] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [midiModalOpen, setMidiModalOpen] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const score = useMemo(
    () => scores.find((s) => s.id === currentScoreId) ?? scores[0],
    [scores, currentScoreId]
  );

  // Practice Settings (kept calm & tucked away in the Settings popover)
  const [practiceMode, setPracticeMode] = useState<PracticeMode>('wait');
  const [handMode, setHandMode] = useState<HandMode>('both');
  const [sightAid, setSightAid] = useState<SightAidLevel>('smart');
  const [showTheoryDots, setShowTheoryDots] = useState<boolean>(true);
  const [metronomeOn, setMetronomeOn] = useState<boolean>(true);
  const [autoAccompaniment, setAutoAccompaniment] = useState<boolean>(true);
  const [autoRampBpm, setAutoRampBpm] = useState<boolean>(false);
  const [soundMuted, setSoundMuted] = useState<boolean>(false);
  const [bpm, setBpm] = useState<number>(score.defaultBpm);
  const [loopRange, setLoopRange] = useState<[number, number] | null>(null);

  // Live Play State
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isDemoPlaying, setIsDemoPlaying] = useState<boolean>(false);
  const [countInBeat, setCountInBeat] = useState<number | null>(null);
  const [currentStepIdx, setCurrentStepIdx] = useState<number>(0);
  const [playheadMeasure, setPlayheadMeasure] = useState<number>(0);
  const [playheadBeat, setPlayheadBeat] = useState<number>(0);
  const [hitNoteIds, setHitNoteIds] = useState<Set<string>>(new Set());
  const [wrongFlashNoteIds, setWrongFlashNoteIds] = useState<Set<string>>(new Set());
  const [pressedMidis, setPressedMidis] = useState<Map<number, 'right' | 'left'>>(new Map());
  const [wrongMidis, setWrongMidis] = useState<Set<number>>(new Set());
  const [hesitating, setHesitating] = useState<boolean>(false);
  const [judgement, setJudgement] = useState<TimingJudgement | null>(null);
  const [activeTheory, setActiveTheory] = useState<TheoryAnnotation | null>(null);
  const [progress, setProgress] = useState<PracticeProgress>(() => loadProgress());
  const [octaveShift, setOctaveShift] = useState<number>(0);

  const flyingRef = useRef<FlyingNotesHandle | null>(null);
  const sheetRef = useRef<SheetMusicHandle | null>(null);
  const getNoteCoordRef = useRef<((noteId: string) => NoteScreenCoord | null) | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rhythmStartPerfRef = useRef<number>(0);
  const lastBeatIndexRef = useRef<number>(-1);
  const playedAccompIdsRef = useRef<Set<string>>(new Set());
  const demoPlayedIdsRef = useRef<Set<string>>(new Set());
  const demoKeyTimersRef = useRef<number[]>([]);
  const cleanLoopsRef = useRef<number>(0);
  const loopMistakesRef = useRef<number>(0);
  const playheadRef = useRef({ measure: 0, beat: 0 });
  const hitNoteIdsRef = useRef<Set<string>>(hitNoteIds);
  hitNoteIdsRef.current = hitNoteIds;
  const activeNoteDownRef = useRef<Map<number, { time: number; note: NoteEvent }>>(new Map());
  const wrongHeldTimeRef = useRef<Map<number, number>>(new Map());
  const activeTrillRef = useRef<{
    midi: number;
    note: NoteEvent;
    until: number;
    alternations: number;
    lastPitch: number;
  } | null>(null);

  const beatsPerMeasure = score.timeSignature.beats * (4 / score.timeSignature.beatType);
  const pulseUnitInQuarters = 4 / score.timeSignature.beatType; // 1 for 4/4, 0.5 for 3/8
  const pulsesPerMeasure = score.timeSignature.beats; // 4 for 4/4, 3 for 3/8

  // Click anywhere outside or press Escape to gently dismiss any open popup/menu/drawer
  useEffect(() => {
    const hasOpen = scoreMenuOpen || settingsOpen || activeTheory !== null || midiModalOpen;
    if (!hasOpen) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (!target.closest('[data-popover="score-menu"]')) {
        setScoreMenuOpen(false);
      }
      if (!target.closest('[data-popover="settings"]')) {
        setSettingsOpen(false);
      }
      if (!target.closest('[data-popover="theory"]')) {
        setActiveTheory(null);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setScoreMenuOpen(false);
        setSettingsOpen(false);
        setActiveTheory(null);
        setMidiModalOpen(false);
      }
    };

    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [scoreMenuOpen, settingsOpen, activeTheory, midiModalOpen]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    saveProgress(progress);
  }, [progress]);

  // Persist user-imported / online-fetched scores & last active score across page refresh
  useEffect(() => {
    const userOnly = scores.filter((s) => !BUILTIN_IDS.has(s.id));
    saveUserScores(userOnly);
  }, [scores]);

  useEffect(() => {
    saveLastScoreId(currentScoreId);
  }, [currentScoreId]);

  // Pre-warm Web Audio engine on the very first user gesture so Note #1 never drops
  useEffect(() => {
    const warmUp = () => {
      pianoAudio.ready().catch(() => { });
      window.removeEventListener('pointerdown', warmUp);
      window.removeEventListener('keydown', warmUp);
    };
    window.addEventListener('pointerdown', warmUp, { passive: true });
    window.addEventListener('keydown', warmUp, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', warmUp);
      window.removeEventListener('keydown', warmUp);
    };
  }, []);

  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      setProgress((prev) => ({
        ...prev,
        dailyMinutes: Number((prev.dailyMinutes + 0.5).toFixed(1)),
      }));
    }, 30000);
    return () => window.clearInterval(id);
  }, [isPlaying]);

  useEffect(() => {
    pianoAudio.setMuted(soundMuted);
  }, [soundMuted]);

  useEffect(() => {
    setBpm(score.defaultBpm);
    setLoopRange(null);
    setIsPlaying(false);
    setIsDemoPlaying(false);
    setCountInBeat(null);
    setCurrentStepIdx(0);
    setPlayheadMeasure(0);
    setPlayheadBeat(0);
    setHitNoteIds(new Set());
    setActiveTheory(null);
    playedAccompIdsRef.current.clear();
    demoPlayedIdsRef.current.clear();
  }, [score]);

  const activeSteps: BeatStep[] = useMemo(() => {
    const startM = loopRange ? loopRange[0] : 0;
    const endM = loopRange ? loopRange[1] : score.measureCount - 1;

    const filtered = score.notes.filter((n) => {
      if (n.measureIndex < startM || n.measureIndex > endM) return false;
      // Tied continuation notes (tieStop) are sustained rather than re-struck
      if (n.tieStop) return false;
      if (handMode === 'both') return true;
      return n.hand === handMode;
    });

    const map = new Map<string, BeatStep>();
    filtered.forEach((n) => {
      const key = `${n.measureIndex}:${n.beat.toFixed(3)}`;
      if (!map.has(key)) {
        map.set(key, { measureIndex: n.measureIndex, beat: n.beat, notes: [] });
      }
      map.get(key)!.notes.push(n);
    });

    return Array.from(map.values()).sort((a, b) =>
      a.measureIndex !== b.measureIndex ? a.measureIndex - b.measureIndex : a.beat - b.beat
    );
  }, [score, handMode, loopRange]);

  useEffect(() => {
    setCurrentStepIdx(0);
    setHitNoteIds(new Set());
    const startM = loopRange ? loopRange[0] : 0;
    setPlayheadMeasure(startM);
    setPlayheadBeat(0);
    playheadRef.current = { measure: startM, beat: 0 };
    playedAccompIdsRef.current.clear();
  }, [handMode, loopRange, practiceMode]);

  const activeTargetNotes: NoteEvent[] = useMemo(() => {
    if (practiceMode === 'wait') {
      const step = activeSteps[currentStepIdx];
      return step ? step.notes.filter((n) => !hitNoteIds.has(n.id)) : [];
    }
    const currentTotal = playheadMeasure * beatsPerMeasure + playheadBeat;
    return score.notes.filter((n) => {
      if (handMode !== 'both' && n.hand !== handMode) return false;
      if (hitNoteIds.has(n.id)) return false;
      const noteTotal = n.measureIndex * beatsPerMeasure + n.beat;
      return Math.abs(noteTotal - currentTotal) <= 0.45;
    });
  }, [practiceMode, activeSteps, currentStepIdx, hitNoteIds, playheadMeasure, playheadBeat, beatsPerMeasure, score.notes, handMode]);

  const activeNoteIds = useMemo(() => new Set(activeTargetNotes.map((n) => n.id)), [activeTargetNotes]);
  const targetRightMidis = useMemo(
    () => new Set(activeTargetNotes.filter((n) => n.hand === 'right').map((n) => n.midi)),
    [activeTargetNotes]
  );
  const targetLeftMidis = useMemo(
    () => new Set(activeTargetNotes.filter((n) => n.hand === 'left').map((n) => n.midi)),
    [activeTargetNotes]
  );

  const scoreFingerings = useMemo(() => computeAutoFingerings(score.notes), [score.notes]);

  const targetFingerByMidi = useMemo(() => {
    const map = new Map<number, number>();
    if (sightAid === 'pure') return map;
    activeTargetNotes.forEach((n) => {
      const f = n.fingering ?? scoreFingerings.get(n.id);
      if (f) map.set(n.midi, f);
    });
    return map;
  }, [activeTargetNotes, sightAid, scoreFingerings]);

  useEffect(() => {
    setHesitating(false);
    if (sightAid !== 'smart' || activeTargetNotes.length === 0) return;
    const t = window.setTimeout(() => setHesitating(true), 2200);
    return () => window.clearTimeout(t);
  }, [currentStepIdx, playheadMeasure, sightAid, activeTargetNotes.length]);

  const spawnFlyingNote = useCallback(
    (note: NoteEvent, velocity: number, quality: 'perfect' | 'good') => {
      const coord = getNoteCoordRef.current?.(note.id);
      if (!coord || !flyingRef.current) return;
      flyingRef.current.spawn({
        id: note.id,
        x: coord.x,
        y: coord.y,
        hand: note.hand,
        velocity,
        quality,
      });
    },
    []
  );

  const recordJudgement = useCallback((kind: TimingJudgement['kind'], label: string, deltaMs?: number) => {
    setJudgement({ kind, label, deltaMs, timestamp: Date.now() });
  }, []);

  const handleNoteOn = useCallback(
    (midi: number, velocity = 90) => {
      const inferredHand: 'right' | 'left' = targetLeftMidis.has(midi) && !targetRightMidis.has(midi)
        ? 'left'
        : targetRightMidis.has(midi)
          ? 'right'
          : handMode !== 'both'
            ? handMode
            : midi < 60
              ? 'left'
              : 'right';

      setPressedMidis((prev) => {
        const next = new Map(prev);
        next.set(midi, inferredHand);
        return next;
      });
      setHesitating(false);

      if (practiceMode === 'wait') {
        const step = activeSteps[currentStepIdx];
        if (!step) {
          pianoAudio.playNote(midi, velocity);
          return;
        }

        const matchingNote = step.notes.find(
          (n) => n.midi === midi && !hitNoteIdsRef.current.has(n.id)
        );

        if (matchingNote) {
          pianoAudio.playNote(midi, velocity);
          spawnFlyingNote(matchingNote, velocity, 'perfect');
          activeNoteDownRef.current.set(midi, { time: performance.now(), note: matchingNote });

          if (matchingNote.ornament === 'trill') {
            activeTrillRef.current = {
              midi: matchingNote.midi,
              note: matchingNote,
              until: performance.now() + 1100,
              alternations: 1,
              lastPitch: midi,
            };
          } else {
            activeTrillRef.current = null;
          }

          // Subtle dynamics whisper (p/pp vs f/ff) based on real MIDI velocity
          if (matchingNote.dynamic && (matchingNote.dynamic === 'p' || matchingNote.dynamic === 'pp') && velocity > 106) {
            recordJudgement('early', `此处标记 ${matchingNote.dynamic} · 可更轻柔`);
          } else if (matchingNote.dynamic && (matchingNote.dynamic === 'f' || matchingNote.dynamic === 'ff') && velocity < 42) {
            recordJudgement('late', `此处标记 ${matchingNote.dynamic} · 可更饱满`);
          }

          const nextHit = new Set(hitNoteIdsRef.current);
          nextHit.add(matchingNote.id);
          // Automatically light up any tied continuation note
          if (matchingNote.tieStart) {
            const tied = score.notes.find(
              (n) =>
                n.tieStop &&
                n.midi === matchingNote.midi &&
                n.hand === matchingNote.hand &&
                (n.measureIndex > matchingNote.measureIndex ||
                  (n.measureIndex === matchingNote.measureIndex && n.beat > matchingNote.beat))
            );
            if (tied) nextHit.add(tied.id);
          }
          setHitNoteIds(nextHit);

          setProgress((prev) =>
            updateMeasureMastery(prev, score.id, matchingNote.measureIndex, true, true)
          );

          const stepDone = step.notes.every((n) => nextHit.has(n.id));
          if (stepDone) {
            if (handMode !== 'both' && autoAccompaniment) {
              const otherHandNotes = score.notes.filter(
                (n) =>
                  n.measureIndex === step.measureIndex &&
                  Math.abs(n.beat - step.beat) < 0.05 &&
                  n.hand !== handMode
              );
              otherHandNotes.forEach((an) => {
                pianoAudio.playNote(an.midi, 54, Math.max(240, an.duration * (60000 / bpm)));
              });
            }

            const nextIdx = currentStepIdx + 1;
            if (nextIdx >= activeSteps.length) {
              window.setTimeout(() => {
                setCurrentStepIdx(0);
                setHitNoteIds(new Set());
                const first = activeSteps[0];
                if (first) {
                  setPlayheadMeasure(first.measureIndex);
                  setPlayheadBeat(first.beat);
                }
              }, 280);
            } else {
              setCurrentStepIdx(nextIdx);
              const nextStep = activeSteps[nextIdx];
              setPlayheadMeasure(nextStep.measureIndex);
              setPlayheadBeat(nextStep.beat);
            }
          }
        } else {
          // 1. Allow ongoing trill alternation right after hitting a trill note (e.g. E5-D5-E5-D5)
          const trill = activeTrillRef.current;
          if (
            trill &&
            performance.now() <= trill.until &&
            (midi === trill.midi || midi === trill.midi + 1 || midi === trill.midi + 2)
          ) {
            pianoAudio.playNote(midi, velocity);
            if (midi !== trill.lastPitch) {
              trill.alternations += 1;
              trill.lastPitch = midi;
              trill.until = performance.now() + 550;
              if (trill.alternations === 3) {
                spawnFlyingNote(trill.note, velocity, 'perfect');
                recordJudgement('perfect', '颤音清晰');
              }
            }
            return;
          }

          // 2. Allow auxiliary ornament neighbor notes (trill/mordent) or grace notes before hitting main note
          const isOrnamentAux = step.notes.some(
            (n) =>
              ((n.ornament === 'trill' || n.ornament === 'mordent') &&
                Math.abs(midi - n.midi) >= 1 &&
                Math.abs(midi - n.midi) <= 2) ||
              (n.grace && Math.abs(midi - n.midi) <= 2)
          );
          if (isOrnamentAux) {
            pianoAudio.playNote(midi, velocity);
            return;
          }

          // Clear, unmistakable wrong-note sound + bright red key until released (min 480ms)!
          pianoAudio.playErrorSound();
          recordJudgement('wrong', '按错了');
          const pressedAt = performance.now();
          wrongHeldTimeRef.current.set(midi, pressedAt);
          setWrongMidis((prev) => new Set(prev).add(midi));
          const targetIds = new Set(
            step.notes.filter((n) => !hitNoteIdsRef.current.has(n.id)).map((n) => n.id)
          );
          setWrongFlashNoteIds(targetIds);
          setProgress((prev) =>
            updateMeasureMastery(prev, score.id, step.measureIndex, false, false)
          );
          window.setTimeout(() => {
            if (!wrongHeldTimeRef.current.has(midi)) {
              setWrongMidis((prev) => {
                if (!prev.has(midi)) return prev;
                const next = new Set(prev);
                next.delete(midi);
                return next;
              });
            }
            setWrongFlashNoteIds(new Set());
          }, 480);
        }
      } else if (practiceMode === 'rhythm' && isPlaying && countInBeat === null) {
        const currentTotalBeats = playheadRef.current.measure * beatsPerMeasure + playheadRef.current.beat;
        const msPerBeat = 60000 / bpm;

        const candidates = score.notes.filter((n) => {
          if (handMode !== 'both' && n.hand !== handMode) return false;
          if (n.tieStop) return false;
          if (hitNoteIdsRef.current.has(n.id)) return false;
          if (n.midi !== midi) return false;
          const noteTotalBeats = n.measureIndex * beatsPerMeasure + n.beat;
          const deltaMs = (currentTotalBeats - noteTotalBeats) * msPerBeat;
          // Generous timing window for arpeggios, grace notes, and fermatas
          const maxWindow = n.arpeggio || n.fermata ? 420 : n.grace ? 360 : 290;
          return Math.abs(deltaMs) <= maxWindow;
        });

        if (candidates.length > 0) {
          pianoAudio.playNote(midi, velocity);
          candidates.sort((a, b) => {
            const da = Math.abs(currentTotalBeats - (a.measureIndex * beatsPerMeasure + a.beat));
            const db = Math.abs(currentTotalBeats - (b.measureIndex * beatsPerMeasure + b.beat));
            return da - db;
          });
          const hit = candidates[0];
          const deltaMs = Math.round(
            (currentTotalBeats - (hit.measureIndex * beatsPerMeasure + hit.beat)) * msPerBeat
          );
          const isPerfect = Math.abs(deltaMs) <= 115;

          if (hit.ornament === 'trill') {
            activeTrillRef.current = {
              midi: hit.midi,
              note: hit,
              until: performance.now() + Math.max(600, hit.duration * msPerBeat * 1.15),
              alternations: 1,
              lastPitch: midi,
            };
          }

          spawnFlyingNote(hit, velocity, isPerfect ? 'perfect' : 'good');
          if (!isPerfect) {
            recordJudgement(deltaMs < 0 ? 'early' : 'late', deltaMs < 0 ? '稍早' : '稍晚', deltaMs);
          }

          setHitNoteIds((prev) => {
            const next = new Set(prev);
            next.add(hit.id);
            return next;
          });
          setProgress((prev) =>
            updateMeasureMastery(prev, score.id, hit.measureIndex, true, isPerfect)
          );
        } else {
          // Recognize ongoing trill alternation in rhythm mode
          const trill = activeTrillRef.current;
          if (
            trill &&
            performance.now() <= trill.until &&
            (midi === trill.midi || midi === trill.midi + 1 || midi === trill.midi + 2)
          ) {
            pianoAudio.playNote(midi, velocity);
            if (midi !== trill.lastPitch) {
              trill.alternations += 1;
              trill.lastPitch = midi;
              if (trill.alternations === 3) {
                spawnFlyingNote(trill.note, velocity, 'perfect');
                recordJudgement('perfect', '颤音清晰');
              }
            }
            return;
          }

          // Allow auxiliary ornament notes in rhythm mode without error buzz
          const nearOrnament = score.notes.some((n) => {
            if (handMode !== 'both' && n.hand !== handMode) return false;
            if (n.ornament !== 'trill' && n.ornament !== 'mordent') return false;
            const noteTotalBeats = n.measureIndex * beatsPerMeasure + n.beat;
            const deltaMs = (currentTotalBeats - noteTotalBeats) * msPerBeat;
            return Math.abs(deltaMs) <= 450 && Math.abs(midi - n.midi) >= 1 && Math.abs(midi - n.midi) <= 2;
          });
          if (nearOrnament) {
            pianoAudio.playNote(midi, velocity);
            return;
          }

          // Clear wrong-note sound + bright red key in rhythm mode
          pianoAudio.playErrorSound();
          loopMistakesRef.current += 1;
          recordJudgement('wrong', '音高/节拍偏差');
          wrongHeldTimeRef.current.set(midi, performance.now());
          setWrongMidis((prev) => new Set(prev).add(midi));
          window.setTimeout(() => {
            if (!wrongHeldTimeRef.current.has(midi)) {
              setWrongMidis((prev) => {
                if (!prev.has(midi)) return prev;
                const next = new Set(prev);
                next.delete(midi);
                return next;
              });
            }
          }, 480);
        }
      } else {
        pianoAudio.playNote(midi, velocity);
      }
    },
    [
      practiceMode,
      activeSteps,
      currentStepIdx,
      spawnFlyingNote,
      recordJudgement,
      score.id,
      score.notes,
      handMode,
      autoAccompaniment,
      bpm,
      isPlaying,
      countInBeat,
      beatsPerMeasure,
      targetLeftMidis,
      targetRightMidis,
    ]
  );

  const handleNoteOff = useCallback(
    (midi: number) => {
      pianoAudio.releaseNote(midi);
      const downInfo = activeNoteDownRef.current.get(midi);
      if (downInfo) {
        const holdMs = performance.now() - downInfo.time;
        if (downInfo.note.ornament === 'staccato' && holdMs > 460) {
          recordJudgement('late', '跳音可更轻巧短促');
        } else if (downInfo.note.tenuto && holdMs < 130) {
          recordJudgement('early', '保持音可按满时值');
        }
        activeNoteDownRef.current.delete(midi);
      }
      const wrongSince = wrongHeldTimeRef.current.get(midi);
      if (wrongSince !== undefined) {
        wrongHeldTimeRef.current.delete(midi);
        const remaining = Math.max(0, 480 - (performance.now() - wrongSince));
        if (remaining === 0) {
          setWrongMidis((prev) => {
            if (!prev.has(midi)) return prev;
            const next = new Set(prev);
            next.delete(midi);
            return next;
          });
        } else {
          window.setTimeout(() => {
            if (!wrongHeldTimeRef.current.has(midi)) {
              setWrongMidis((prev) => {
                if (!prev.has(midi)) return prev;
                const next = new Set(prev);
                next.delete(midi);
                return next;
              });
            }
          }, remaining);
        }
      }
      setPressedMidis((prev) => {
        if (!prev.has(midi)) return prev;
        const next = new Map(prev);
        next.delete(midi);
        return next;
      });
    },
    [recordJudgement]
  );

  const midiState = useMidi({
    onNoteOn: handleNoteOn,
    onNoteOff: handleNoteOff,
    onSustainChange: (down) => pianoAudio.setSustain(down),
  });

  useEffect(() => {
    const downKeys = new Set<string>();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const key = e.key.toLowerCase();
      if (key === 'z') {
        setOctaveShift((s) => Math.max(-2, s - 1));
        return;
      }
      if (key === 'x') {
        setOctaveShift((s) => Math.min(2, s + 1));
        return;
      }
      if (key === ' ' && practiceMode === 'rhythm') {
        e.preventDefault();
        setIsPlaying((p) => !p);
        return;
      }
      const baseMidi = KEYBOARD_MIDI_MAP[key];
      if (baseMidi !== undefined && !downKeys.has(key)) {
        downKeys.add(key);
        handleNoteOn(baseMidi + octaveShift * 12, 92);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const baseMidi = KEYBOARD_MIDI_MAP[key];
      if (baseMidi !== undefined && downKeys.has(key)) {
        downKeys.delete(key);
        handleNoteOff(baseMidi + octaveShift * 12);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [handleNoteOn, handleNoteOff, octaveShift, practiceMode]);

  useEffect(() => {
    if (practiceMode !== 'rhythm' || !isPlaying) {
      setCountInBeat(null);
      return;
    }

    const startM = loopRange ? loopRange[0] : 0;
    const endM = loopRange ? loopRange[1] : score.measureCount - 1;
    const totalLoopBeats = (endM - startM + 1) * beatsPerMeasure;
    const msPerPulse = 60000 / bpm;
    const msPerQuarter = msPerPulse / pulseUnitInQuarters;

    rhythmStartPerfRef.current = performance.now();
    lastBeatIndexRef.current = -1;
    playedAccompIdsRef.current.clear();
    loopMistakesRef.current = 0;

    let rafId = 0;

    const tick = (now: number) => {
      const elapsedMs = now - rhythmStartPerfRef.current;
      const elapsedPulses = elapsedMs / msPerPulse;

      // 1-measure count-in matching the true time signature (1-2-3 in 3/8, 1-2-3-4 in 4/4)
      if (elapsedPulses < pulsesPerMeasure) {
        const pulseIdx = Math.floor(elapsedPulses);
        setCountInBeat(pulseIdx + 1);
        if (pulseIdx !== lastBeatIndexRef.current) {
          lastBeatIndexRef.current = pulseIdx;
          if (metronomeOn) pianoAudio.playMetronomeClick(pulseIdx === 0);
        }
        setPlayheadMeasure(startM);
        setPlayheadBeat(0);
        playheadRef.current = { measure: startM, beat: 0 };
        rafId = requestAnimationFrame(tick);
        return;
      }

      setCountInBeat(null);
      const songPulsesRaw = elapsedPulses - pulsesPerMeasure;
      const songBeatsRaw = songPulsesRaw * pulseUnitInQuarters;
      const loopCycle = Math.floor(songBeatsRaw / totalLoopBeats);
      const songBeatsInLoop = songBeatsRaw % totalLoopBeats;

      const absPulseIndex = Math.floor(songPulsesRaw);
      if (absPulseIndex !== lastBeatIndexRef.current) {
        lastBeatIndexRef.current = absPulseIndex;
        const pulseInMeasure = absPulseIndex % pulsesPerMeasure;
        if (metronomeOn) pianoAudio.playMetronomeClick(pulseInMeasure === 0);
      }

      const currentM = startM + Math.floor(songBeatsInLoop / beatsPerMeasure);
      const currentB = songBeatsInLoop % beatsPerMeasure;

      if (currentM < playheadRef.current.measure && loopCycle > 0) {
        setHitNoteIds(new Set());
        playedAccompIdsRef.current.clear();
        if (autoRampBpm && loopMistakesRef.current <= 1 && bpm < Math.round(score.defaultBpm * 1.15)) {
          cleanLoopsRef.current += 1;
          if (cleanLoopsRef.current >= 2) {
            cleanLoopsRef.current = 0;
            setBpm((b) => Math.min(180, b + 4));
          }
        }
        loopMistakesRef.current = 0;
      }

      const prevM = playheadRef.current.measure;
      playheadRef.current = { measure: currentM, beat: currentB };
      // Smooth 60-120fps direct SVG transform — zero React re-render per beat!
      sheetRef.current?.updatePlayhead(currentM, currentB);
      if (currentM !== prevM) {
        setPlayheadMeasure(currentM);
      }

      if (handMode !== 'both' && autoAccompaniment) {
        score.notes.forEach((n) => {
          if (n.hand === handMode) return;
          if (n.measureIndex < startM || n.measureIndex > endM) return;
          const noteOffset = (n.measureIndex - startM) * beatsPerMeasure + n.beat;
          if (
            songBeatsInLoop >= noteOffset &&
            songBeatsInLoop - noteOffset < 0.14 &&
            !playedAccompIdsRef.current.has(n.id)
          ) {
            playedAccompIdsRef.current.add(n.id);
            pianoAudio.playNote(n.midi, 54, Math.max(180, n.duration * msPerQuarter * 0.92));
          }
        });
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    practiceMode,
    isPlaying,
    bpm,
    loopRange,
    beatsPerMeasure,
    pulseUnitInQuarters,
    pulsesPerMeasure,
    metronomeOn,
    handMode,
    autoAccompaniment,
    autoRampBpm,
    score.measureCount,
    score.defaultBpm,
    score.notes,
  ]);

  const handleMeasureClick = useCallback(
    (measureIndex: number, isShift: boolean) => {
      if (isShift) {
        setLoopRange((prev) => {
          if (!prev) {
            const start = Math.min(playheadMeasure, measureIndex);
            const end = Math.max(playheadMeasure, measureIndex);
            return [start, end];
          }
          const start = Math.min(prev[0], measureIndex);
          const end = Math.max(prev[0], measureIndex);
          return [start, end];
        });
        return;
      }

      setPlayheadMeasure(measureIndex);
      setPlayheadBeat(0);
      playheadRef.current = { measure: measureIndex, beat: 0 };
      setHitNoteIds(new Set());
      const stepIdx = activeSteps.findIndex((s) => s.measureIndex >= measureIndex);
      if (stepIdx >= 0) setCurrentStepIdx(stepIdx);
    },
    [playheadMeasure, activeSteps]
  );

  // Auto-Play Demo Listening Engine with Web Audio Lookahead Scheduler
  // Keeps playing seamlessly even when switching browser tabs or minimizing!
  useEffect(() => {
    if (!isDemoPlaying) {
      pianoAudio.cancelAllScheduled();
      demoKeyTimersRef.current.forEach((t) => window.clearTimeout(t));
      demoKeyTimersRef.current = [];
      demoPlayedIdsRef.current.clear();
      return;
    }

    let cancelled = false;
    let rafId = 0;
    let schedulerTimer: number | null = null;

    const startDemo = async () => {
      await pianoAudio.ready();
      if (cancelled) return;
      if (soundMuted) pianoAudio.setMuted(false);

      const startM = loopRange ? loopRange[0] : playheadRef.current.measure;
      const endM = loopRange ? loopRange[1] : score.measureCount - 1;
      const initialBeatOffset = loopRange ? 0 : playheadRef.current.beat;
      const totalSpanBeats = Math.max(beatsPerMeasure, (endM - startM + 1) * beatsPerMeasure);
      const msPerPulse = 60000 / bpm;
      const msPerQuarter = msPerPulse / pulseUnitInQuarters;
      const secPerQuarter = msPerQuarter / 1000;

      const demoStartPerf = performance.now() - initialBeatOffset * msPerQuarter;
      demoPlayedIdsRef.current.clear();
      const visualTriggeredKeys = new Set<string>();
      sheetRef.current?.clearDirectHits();
      setHitNoteIds(new Set());

      // Pre-compute playable notes in span
      const playableNotes = score.notes
        .filter((n) => {
          if (n.tieStop) return false;
          if (handMode !== 'both' && n.hand !== handMode) return false;
          if (n.measureIndex < startM || n.measureIndex > endM) return false;
          return true;
        })
        .map((n) => {
          let totalDurQ = n.duration;
          if (n.tieStart) {
            const nextTied = score.notes.find(
              (t) =>
                t.tieStop &&
                t.midi === n.midi &&
                t.hand === n.hand &&
                (t.measureIndex > n.measureIndex ||
                  (t.measureIndex === n.measureIndex && t.beat > n.beat))
            );
            if (nextTied) totalDurQ += nextTied.duration;
          }
          const offsetQ = (n.measureIndex - startM) * beatsPerMeasure + n.beat;
          return { note: n, offsetQ, totalDurQ };
        });

      // Audio Lookahead Scheduler: schedules notes 1.45s ahead on the hardware Web Audio clock,
      // surviving Chrome's 1000ms background tab timer throttling with zero dropouts!
      const LOOKAHEAD_SEC = 1.45;
      let lastLoopCycle = 0;

      const scheduleAudioWindow = () => {
        if (cancelled) return;
        const nowPerf = performance.now();
        const elapsedSec = (nowPerf - demoStartPerf) / 1000;
        const elapsedQ = elapsedSec / secPerQuarter;
        const windowEndQ = (elapsedSec + LOOKAHEAD_SEC) / secPerQuarter;

        if (!loopRange && elapsedQ >= totalSpanBeats + 0.35) {
          setIsDemoPlaying(false);
          setPlayheadMeasure(0);
          setPlayheadBeat(0);
          playheadRef.current = { measure: 0, beat: 0 };
          setPressedMidis(new Map());
          return;
        }

        const minCycle = loopRange ? Math.max(0, Math.floor(elapsedQ / totalSpanBeats)) : 0;
        const maxCycle = loopRange ? Math.floor(windowEndQ / totalSpanBeats) : 0;

        for (let cycle = minCycle; cycle <= maxCycle; cycle++) {
          for (const item of playableNotes) {
            const absNoteQ = cycle * totalSpanBeats + item.offsetQ;
            if (absNoteQ < elapsedQ - 0.08 || absNoteQ > windowEndQ) continue;

            const schedKey = `${cycle}:${item.note.id}`;
            if (demoPlayedIdsRef.current.has(schedKey)) continue;
            demoPlayedIdsRef.current.add(schedKey);

            const n = item.note;
            let vel = n.hand === 'right' ? 86 : 64;
            if (n.dynamic === 'p' || n.dynamic === 'pp') vel = Math.round(vel * 0.7);
            else if (n.dynamic === 'f' || n.dynamic === 'ff') vel = Math.min(114, Math.round(vel * 1.18));

            const rawDurSec = item.totalDurQ * secPerQuarter;
            const playDurSec =
              n.ornament === 'staccato'
                ? Math.max(0.095, rawDurSec * 0.48)
                : n.grace
                  ? 0.11
                  : Math.max(0.15, rawDurSec * 0.94);

            const delaySec = Math.max(0.005, (absNoteQ - elapsedQ) * secPerQuarter);
            pianoAudio.scheduleNote(n.midi, vel, delaySec, playDurSec);
          }
        }
      };

      scheduleAudioWindow();
      schedulerTimer = window.setInterval(scheduleAudioWindow, 120);

      // Visual Animation Loop (runs smoothly while tab is visible; snaps back cleanly on tab return)
      const tickVisual = (now: number) => {
        if (cancelled) return;
        const elapsedQ = (now - demoStartPerf) / msPerQuarter;
        if (!loopRange && elapsedQ >= totalSpanBeats) {
          return;
        }

        const cycle = loopRange ? Math.floor(elapsedQ / totalSpanBeats) : 0;
        if (cycle !== lastLoopCycle) {
          lastLoopCycle = cycle;
          sheetRef.current?.clearDirectHits();
          visualTriggeredKeys.clear();
        }

        const songBeatsInSpan = loopRange ? elapsedQ % totalSpanBeats : elapsedQ;
        const currentM = startM + Math.floor(songBeatsInSpan / beatsPerMeasure);
        const currentB = songBeatsInSpan % beatsPerMeasure;
        const prevM = playheadRef.current.measure;
        playheadRef.current = { measure: currentM, beat: currentB };
        // Direct-DOM silky 60-120fps playhead glide (zero per-frame React re-render!)
        sheetRef.current?.updatePlayhead(currentM, currentB);
        if (currentM !== prevM) {
          setPlayheadMeasure(currentM);
        }

        if (!document.hidden) {
          const newlyPressed: { midi: number; hand: 'right' | 'left' }[] = [];

          for (const item of playableNotes) {
            const vKey = `${cycle}:${item.note.id}`;
            if (visualTriggeredKeys.has(vKey)) continue;
            // Trigger right when playhead arrives at the notehead (exact pixel sync!)
            if (songBeatsInSpan >= item.offsetQ - 0.03 && songBeatsInSpan - item.offsetQ < 0.28) {
              visualTriggeredKeys.add(vKey);
              const n = item.note;
              const vel = n.hand === 'right' ? 86 : 64;
              // Direct SVG tint (0.01ms, ZERO React SVG re-render!)
              sheetRef.current?.markNoteHit(n.id, n.hand);
              spawnFlyingNote(n, vel, 'perfect');
              newlyPressed.push({ midi: n.midi, hand: n.hand });

              const holdMs = Math.max(120, Math.min(item.totalDurQ * msPerQuarter * 0.85, 1300));
              const offTimer = window.setTimeout(() => {
                setPressedMidis((prev) => {
                  if (!prev.has(n.midi)) return prev;
                  const next = new Map(prev);
                  next.delete(n.midi);
                  return next;
                });
              }, holdMs);
              demoKeyTimersRef.current.push(offTimer);
            }
          }

          if (newlyPressed.length > 0) {
            setPressedMidis((prev) => {
              const next = new Map(prev);
              for (const item of newlyPressed) next.set(item.midi, item.hand);
              return next;
            });
          }
        }

        rafId = requestAnimationFrame(tickVisual);
      };

      rafId = requestAnimationFrame(tickVisual);
    };

    startDemo();

    return () => {
      cancelled = true;
      if (schedulerTimer !== null) window.clearInterval(schedulerTimer);
      cancelAnimationFrame(rafId);
      pianoAudio.cancelAllScheduled();
      demoKeyTimersRef.current.forEach((t) => window.clearTimeout(t));
      demoKeyTimersRef.current = [];
      setPressedMidis(new Map());
      if (soundMuted) pianoAudio.setMuted(true);
    };
  }, [
    isDemoPlaying,
    bpm,
    loopRange,
    beatsPerMeasure,
    pulseUnitInQuarters,
    handMode,
    score.measureCount,
    score.notes,
    soundMuted,
    spawnFlyingNote,
  ]);

  const handleReset = () => {
    setIsPlaying(false);
    setIsDemoPlaying(false);
    setCountInBeat(null);
    sheetRef.current?.clearDirectHits();
    setHitNoteIds(new Set());
    setCurrentStepIdx(0);
    const startM = loopRange ? loopRange[0] : 0;
    setPlayheadMeasure(startM);
    setPlayheadBeat(0);
    playheadRef.current = { measure: startM, beat: 0 };
    sheetRef.current?.updatePlayhead(startM, 0);
    playedAccompIdsRef.current.clear();
    demoPlayedIdsRef.current.clear();
    setPressedMidis(new Map());
  };

  const handleImportFile = useCallback(async (file: File) => {
    setImportError(null);
    try {
      const parsed = await importLocalScoreFile(file);
      setScores((prev) => [parsed, ...prev]);
      setCurrentScoreId(parsed.id);
      setScoreMenuOpen(false);
      setSearchQuery('');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : '导入曲谱失败');
    }
  }, []);

  const handleImportXml = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await handleImportFile(file);
    e.target.value = '';
  };

  const handleSelectCatalogEntry = async (entry: CatalogEntry) => {
    const existingId = `catalog-${entry.id}`;
    if (scores.some((s) => s.id === existingId)) {
      setCurrentScoreId(existingId);
      setScoreMenuOpen(false);
      return;
    }
    setImportError(null);
    setLoadingCatalogId(entry.id);
    try {
      const parsed = await fetchAndImportCatalogEntry(entry);
      setScores((prev) => [parsed, ...prev.filter((s) => s.id !== parsed.id)]);
      setCurrentScoreId(parsed.id);
      setScoreMenuOpen(false);
      setSearchQuery('');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : '在线拉取曲谱失败');
    } finally {
      setLoadingCatalogId(null);
    }
  };

  const catalogResults = useMemo(() => searchOnlineCatalog(searchQuery), [searchQuery]);

  // Clear stale live results when query is cleared
  useEffect(() => {
    if (!searchQuery.trim()) {
      setLiveResults([]);
      setHasSearchedOnline(false);
    } else {
      const direct = parseDirectScoreUrl(searchQuery);
      if (direct) {
        setLiveResults([direct]);
        setHasSearchedOnline(true);
      }
    }
  }, [searchQuery]);

  const handleLiveOnlineSearch = async () => {
    const q = searchQuery.trim();
    if (!q || isSearchingOnline) return;
    setImportError(null);
    setIsSearchingOnline(true);
    setHasSearchedOnline(true);
    try {
      const res = await searchScoresOnline(q);
      setLiveResults(res);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : '联网搜索失败，请稍后重试');
      setLiveResults([]);
    } finally {
      setIsSearchingOnline(false);
    }
  };

  const handleMarkTheoryRead = (id: string) => {
    setProgress((prev) => {
      if (prev.readTheoryIds.includes(id)) return prev;
      return { ...prev, readTheoryIds: [...prev.readTheoryIds, id] };
    });
  };

  // Stabilized callbacks so React.memo on SheetMusicView & PianoKeyboard88 works at 100% hit rate
  const handleTheoryDotClick = useCallback((ann: TheoryAnnotation) => {
    setActiveTheory(ann);
  }, []);

  const handleCoordsReady = useCallback((fn: (noteId: string) => NoteScreenCoord | null) => {
    getNoteCoordRef.current = fn;
  }, []);

  const handleKeyboardDown = useCallback((midi: number) => {
    handleNoteOn(midi, 94);
  }, [handleNoteOn]);

  const scoreMastery = progress.masteryByScore[score.id] ?? EMPTY_MASTERY;
  const masteredCount = Object.values(scoreMastery).filter(
    (m) => m.status === 'gold' || m.status === 'silver'
  ).length;

  const quickLoopPresets: [number, number][] = useMemo(() => {
    const presets: [number, number][] = [];
    for (let i = 0; i < score.measureCount; i += 4) {
      presets.push([i, Math.min(score.measureCount - 1, i + 3)]);
    }
    return presets.slice(0, 4);
  }, [score.measureCount]);

  return (
    <div
      className="relative flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file) handleImportFile(file);
      }}
    >
      {/* Drag-and-drop overlay for instant multi-format import */}
      {isDraggingFile && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-canvas)]/75 backdrop-blur-md">
          <div className="rounded-[10px] border border-[var(--accent-cyan)] bg-[var(--bg-elevated)] px-8 py-5 text-center">
            <div className="font-display text-base font-medium text-[var(--accent-cyan)]">
              松手自动导入曲谱
            </div>
            <div className="mt-1 text-[12px] text-[var(--text-muted)]">
              支持 .musicxml · .mxl · .mid · .krn · .ly
            </div>
          </div>
        </div>
      )}
      {/* Starry Sky + Soft Cyan / Pale-Blue / Pale-Yellow Nebula Veil */}
      <div className="aurora-backdrop">
        <div className="nebula-cloud nebula-1" />
        <div className="nebula-cloud nebula-2" />
        <div className="nebula-cloud nebula-3" />
      </div>
      <StarrySkyCanvas theme={theme} />

      {/* === SERENE MINIMAL HEADER === */}
      <header className="relative z-30 flex h-13 shrink-0 items-center justify-between px-5 md:px-8">
        {/* Left: Score Title & iOS-Style Flat Menu */}
        <div className="relative flex items-center gap-3" data-popover="score-menu">
          <button
            type="button"
            onClick={() => setScoreMenuOpen((o) => !o)}
            className="spring-btn flex items-center gap-2 rounded-[6px] px-2 py-1 text-left hover:bg-[var(--border-subtle)]"
          >
            <span className="font-display text-[15px] font-medium tracking-wide text-[var(--text-primary)]">
              {score.title}
            </span>
            <span className="hidden text-[11px] text-[var(--text-muted)] sm:inline">
              {score.composer} · {keyFifthsToName(score.keyFifths)}
            </span>
            <ChevronDown
              className={`h-3.5 w-3.5 text-[var(--text-muted)] transition-transform duration-200 ${scoreMenuOpen ? 'rotate-180' : ''
                }`}
              strokeWidth={1.5}
            />
          </button>

          {scoreMenuOpen && (
            <div className="popover-spring absolute left-0 top-full z-50 mt-1.5 flex max-h-[74vh] w-[340px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] backdrop-blur-2xl">
              {/* iOS-Style Inline Search Input + Live Online Search */}
              <div className="border-b border-[var(--border-subtle)] px-3 py-2.5">
                <div className="flex items-center gap-2 rounded-[6px] bg-[var(--bg-canvas)]/65 px-2.5 py-1.5">
                  <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.6} />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleLiveOnlineSearch();
                      }
                    }}
                    placeholder="搜任意曲名/作曲家，回车联网搜索，或粘贴链接…"
                    className="w-full bg-transparent text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                    autoFocus
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <X className="h-3.5 w-3.5" strokeWidth={1.6} />
                    </button>
                  )}
                </div>

                {/* Live Online Search Trigger */}
                {searchQuery.trim() && (
                  <button
                    type="button"
                    onClick={handleLiveOnlineSearch}
                    disabled={isSearchingOnline}
                    className="spring-btn mt-2 flex w-full items-center justify-center gap-1.5 rounded-[6px] bg-[var(--accent-cyan-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--accent-cyan)] hover:bg-[var(--accent-cyan)] hover:text-[#060b16] disabled:opacity-60"
                  >
                    {isSearchingOnline ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>正在联网搜索 Mutopia 与 GitHub 曲谱…</span>
                      </>
                    ) : (
                      <>
                        <Globe className="h-3.5 w-3.5" strokeWidth={1.6} />
                        <span>联网搜索「{searchQuery.trim().slice(0, 18)}」</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {/* Scrollable Results Area */}
              <div className="flex-1 overflow-y-auto">
                {/* Live Online Search Results */}
                {hasSearchedOnline && searchQuery.trim() && (
                  <div className="divide-y divide-[var(--border-subtle)] border-b border-[var(--border-subtle)]">
                    <div className="flex items-center justify-between bg-[var(--accent-cyan-soft)]/40 px-3.5 py-1 text-[10px] tracking-wider text-[var(--accent-cyan)]">
                      <span>联网搜索结果（{liveResults.length} 条 · 点击自动导入）</span>
                    </div>

                    {liveResults.map((entry) => {
                      const isLoading = loadingCatalogId === entry.id;
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          disabled={loadingCatalogId !== null}
                          onClick={() => handleSelectCatalogEntry(entry)}
                          className="spring-btn flex w-full items-center justify-between gap-2.5 px-3.5 py-2 text-left hover:bg-[var(--accent-cyan-soft)] disabled:opacity-60"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                              {entry.titleZh}
                            </div>
                            <div className="truncate text-[11px] text-[var(--text-muted)]">
                              {entry.sourceLabel} · {entry.titleEn}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {isLoading ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-cyan)]" />
                            ) : (
                              <span className="font-mono-num rounded-[4px] bg-[var(--bg-canvas)]/60 px-1.5 py-0.5 text-[9.5px] uppercase text-[var(--accent-gold)]">
                                {entry.format}
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}

                    {!isSearchingOnline && liveResults.length === 0 && (
                      <div className="px-3.5 py-2.5 text-[11.5px] text-[var(--text-muted)]">
                        未在公开开源库中找到对应文件，可试换英文曲名，或点下方直接去 MuseScore 下载后拖入。
                      </div>
                    )}
                  </div>
                )}
                {/* Local / Loaded Repertoire (shown when query is empty or matches) */}
                {!searchQuery.trim() && (
                  <div className="divide-y divide-[var(--border-subtle)]">
                    <div className="bg-[var(--bg-canvas)]/30 px-3.5 py-1 text-[10px] tracking-wider text-[var(--text-muted)]">
                      已载入曲目
                    </div>
                    {scores.map((s) => {
                      const selected = s.id === score.id;
                      const isUserScore = !BUILTIN_IDS.has(s.id);
                      return (
                        <div
                          key={s.id}
                          className={`group flex w-full items-center justify-between gap-2 px-3.5 py-2 hover:bg-[var(--accent-cyan-soft)] ${selected ? 'bg-[var(--accent-cyan-soft)]/50' : ''
                            }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setCurrentScoreId(s.id);
                              setScoreMenuOpen(false);
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="font-display truncate text-[13px] font-medium text-[var(--text-primary)]">
                              {s.title}
                            </div>
                            <div className="truncate text-[11px] text-[var(--text-muted)]">
                              {s.subtitle}
                            </div>
                          </button>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {selected && (
                              <Check className="h-3.5 w-3.5 text-[var(--accent-cyan)]" strokeWidth={2} />
                            )}
                            {isUserScore && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setScores((prev) => prev.filter((item) => item.id !== s.id));
                                  if (selected) setCurrentScoreId(BUILTIN_SCORES[0].id);
                                }}
                                className="rounded-[4px] p-1 text-[var(--text-muted)] opacity-0 transition-opacity hover:bg-[var(--accent-error-soft)] hover:text-[var(--accent-error)] group-hover:opacity-100"
                                title="移除这首导入的曲谱"
                              >
                                <X className="h-3 w-3" strokeWidth={1.6} />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Cloud Urtext Search Results (one-click CDN auto-import!) */}
                <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
                  <div className="flex items-center justify-between bg-[var(--bg-canvas)]/30 px-3.5 py-1 text-[10px] tracking-wider text-[var(--text-muted)]">
                    <span>
                      {searchQuery.trim()
                        ? `公版原谱匹配（${catalogResults.length} 首 · 点击自动导入）`
                        : '开源古典原谱直连（点击即弹）'}
                    </span>
                  </div>

                  {catalogResults.slice(0, 24).map((entry) => {
                    const isLoading = loadingCatalogId === entry.id;
                    const alreadyLoaded = scores.some((s) => s.id === `catalog-${entry.id}`);
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        disabled={loadingCatalogId !== null}
                        onClick={() => handleSelectCatalogEntry(entry)}
                        className="spring-btn flex w-full items-center justify-between gap-2.5 px-3.5 py-2 text-left hover:bg-[var(--accent-cyan-soft)] disabled:opacity-60"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                            {entry.titleZh}
                          </div>
                          <div className="truncate text-[11px] text-[var(--text-muted)]">
                            {entry.composerZh} · {entry.levelHint}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {isLoading ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-cyan)]" />
                          ) : alreadyLoaded ? (
                            <span className="text-[10px] text-[var(--accent-success)]">已载入</span>
                          ) : (
                            <span className="font-mono-num rounded-[4px] bg-[var(--bg-canvas)]/60 px-1.5 py-0.5 text-[9.5px] uppercase text-[var(--accent-cyan)]">
                              {entry.format}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}

                  {searchQuery.trim() && catalogResults.length === 0 && (
                    <div className="px-3.5 py-3 text-[12px] text-[var(--text-muted)]">
                      公版古典库暂未收录「{searchQuery}」，可直接前往下方外部曲谱站搜索下载后拖入页面。
                    </div>
                  )}
                </div>
              </div>

              {/* Footer Actions: Multi-Format Local Import + Smart External Search */}
              <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/35">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="spring-btn flex w-full items-center justify-between px-3.5 py-2 text-[12px] text-[var(--accent-cyan)] hover:bg-[var(--accent-cyan-soft)]"
                >
                  <span className="flex items-center gap-2">
                    <Upload className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>导入本地曲谱（支持 XML / MIDI / KRN / LY）</span>
                  </span>
                </button>

                <div className="flex items-center justify-between gap-2 px-3.5 py-2 text-[11.5px]">
                  <a
                    href={
                      searchQuery.trim()
                        ? `https://musescore.com/sheetmusic?instrument=2&text=${encodeURIComponent(searchQuery.trim())}`
                        : 'https://musescore.com/sheetmusic?instrument=2'
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    className="spring-btn flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <span>
                      {searchQuery.trim() ? `去 MuseScore 搜「${searchQuery.trim().slice(0, 10)}」` : 'MuseScore 流行/考级'}
                    </span>
                    <ExternalLink className="h-3 w-3 opacity-70" strokeWidth={1.5} />
                  </a>
                  <a
                    href="https://www.mutopiaproject.org/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="spring-btn flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <span>Mutopia (.ly/.mid)</span>
                    <ExternalLink className="h-3 w-3 opacity-70" strokeWidth={1.5} />
                  </a>
                </div>
              </div>

              {importError && (
                <p className="border-t border-[var(--border-subtle)] bg-[var(--accent-error-soft)] px-3.5 py-2 text-[11px] text-[var(--accent-error)]">
                  {importError}
                </p>
              )}
            </div>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept=".xml,.musicxml,.mxl,.krn,.mid,.midi,.ly"
            className="hidden"
            onChange={handleImportXml}
          />
        </div>

        {/* Right: Auto-Play Listen Icon + Quiet MIDI indicator + Theme Switch */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              pianoAudio.ensureContext();
              setIsPlaying(false);
              setIsDemoPlaying((d) => !d);
            }}
            className={`spring-btn flex h-7 w-7 items-center justify-center rounded-[6px] ${isDemoPlaying
              ? 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold-bright)]'
              : 'text-[var(--text-secondary)] hover:bg-[var(--border-subtle)] hover:text-[var(--text-primary)]'
              }`}
            title={isDemoPlaying ? '暂停听曲' : '试听当前曲谱'}
            aria-label={isDemoPlaying ? '暂停听曲' : '试听当前曲谱'}
          >
            {isDemoPlaying ? (
              <Pause className="h-3.5 w-3.5 fill-current" strokeWidth={1.6} />
            ) : (
              <Play className="ml-0.5 h-3.5 w-3.5 fill-current" strokeWidth={1.6} />
            )}
          </button>

          <button
            type="button"
            onClick={() => setMidiModalOpen(true)}
            className="flex items-center gap-2 px-2 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
            title="电钢琴连接状态与说明"
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{
                backgroundColor: midiState.connected ? 'var(--accent-success)' : 'var(--accent-gold)',
                boxShadow: midiState.connected
                  ? '0 0 8px var(--accent-success)'
                  : '0 0 6px var(--accent-gold)',
              }}
            />
            <span className="hidden max-w-[140px] truncate sm:inline">
              {midiState.connected ? midiState.deviceNames[0] : '连接电钢琴'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            className="flex h-7 w-7 items-center justify-center text-[var(--text-secondary)] transition-colors hover:text-[var(--accent-gold)]"
            title={theme === 'dark' ? '切换浅色星空' : '切换深色星空'}
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4" strokeWidth={1.4} />
            ) : (
              <Moon className="h-4 w-4" strokeWidth={1.4} />
            )}
          </button>
        </div>
      </header>

      {/* === MAIN SCORE STAGE === */}
      <main className="relative z-10 flex min-h-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <SheetMusicView
            ref={sheetRef}
            score={score}
            handMode={handMode}
            sightAid={sightAid}
            showTheoryDots={showTheoryDots}
            isPlaying={isPlaying || isDemoPlaying}
            hesitating={hesitating}
            activeNoteIds={activeNoteIds}
            hitNoteIds={hitNoteIds}
            wrongFlashNoteIds={wrongFlashNoteIds}
            loopRange={loopRange}
            playheadMeasure={playheadMeasure}
            playheadBeat={playheadBeat}
            readTheoryIds={progress.readTheoryIds}
            measureMastery={scoreMastery}
            onMeasureClick={handleMeasureClick}
            onTheoryDotClick={handleTheoryDotClick}
            onCoordsReady={handleCoordsReady}
          />

          {/* Poetic Free-Floating Notes Layer */}
          <FlyingNotesCanvas ref={flyingRef} theme={theme} />

          {/* Count-In Beat Overlay */}
          {countInBeat !== null && (
            <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
              <div className="flex flex-col items-center px-10 py-6">
                <span className="text-[11px] tracking-[0.28em] text-[var(--accent-cyan)] uppercase">
                  预备拍
                </span>
                <span className="font-display mt-1 text-6xl font-light text-[var(--accent-gold-bright)]">
                  {countInBeat}
                </span>
              </div>
            </div>
          )}

          {/* Subtle Whisper Feedback only when off-beat or wrong */}
          {judgement && Date.now() - judgement.timestamp < 1200 && (
            <div
              key={judgement.timestamp}
              className="pointer-events-none absolute bottom-4 right-6 z-30 px-2.5 py-1 text-[11px] tracking-wider"
              style={{
                color:
                  judgement.kind === 'wrong'
                    ? 'var(--accent-error)'
                    : 'var(--accent-lh-bright)',
              }}
            >
              {judgement.label}
              {judgement.deltaMs !== undefined && Math.abs(judgement.deltaMs) > 20 && (
                <span className="font-mono-num ml-1.5 opacity-75">
                  {judgement.deltaMs > 0 ? `+${judgement.deltaMs}ms` : `${judgement.deltaMs}ms`}
                </span>
              )}
            </div>
          )}

          {/* Contextual Theory Micro-Card */}
          {activeTheory && (
            <TheoryPopover
              annotation={activeTheory}
              isRead={progress.readTheoryIds.includes(activeTheory.id)}
              onClose={() => setActiveTheory(null)}
              onMarkRead={handleMarkTheoryRead}
            />
          )}

          {/* iOS-Style Flat Grouped Settings Popover (no nested boxes, instant hover, sleek toggles) */}
          {settingsOpen && (
            <div
              data-popover="settings"
              className="popover-spring absolute bottom-3 right-4 z-40 w-[308px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] backdrop-blur-2xl md:right-8"
            >
              {/* Section 1: Measure Loop (works cleanly for full 74-measure scores too!) */}
              <div className="px-4 py-3">
                <div className="mb-2 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>分节循环（共 {score.measureCount} 小节）</span>
                  <span className="text-[10px]">谱面 Shift+点击可框选</span>
                </div>
                <div className="grid grid-cols-4 gap-[2px] rounded-[7px] bg-[var(--bg-canvas)]/55 p-[2px]">
                  <button
                    type="button"
                    onClick={() => setLoopRange(null)}
                    className={`spring-btn rounded-[5px] py-1 text-[11px] ${loopRange === null
                      ? 'bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-medium'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                  >
                    全曲
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const s = Math.max(0, playheadMeasure);
                      const e = Math.min(score.measureCount - 1, s + 3);
                      setLoopRange([s, e]);
                    }}
                    className="spring-btn rounded-[5px] py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    当前4节
                  </button>
                  {score.measureCount >= 20 ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const mid = score.id === 'scarlatti-k326' ? 37 : Math.floor(score.measureCount / 2) - 1;
                          setLoopRange([0, mid]);
                        }}
                        className={`spring-btn rounded-[5px] py-1 text-[11px] ${loopRange?.[0] === 0 &&
                          loopRange?.[1] === (score.id === 'scarlatti-k326' ? 37 : Math.floor(score.measureCount / 2) - 1)
                          ? 'bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-medium'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                      >
                        A段
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const mid = score.id === 'scarlatti-k326' ? 38 : Math.floor(score.measureCount / 2);
                          setLoopRange([mid, score.measureCount - 1]);
                        }}
                        className={`spring-btn rounded-[5px] py-1 text-[11px] ${loopRange?.[0] === (score.id === 'scarlatti-k326' ? 38 : Math.floor(score.measureCount / 2)) &&
                          loopRange?.[1] === score.measureCount - 1
                          ? 'bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-medium'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                      >
                        B段
                      </button>
                    </>
                  ) : (
                    quickLoopPresets.slice(0, 2).map(([s, e]) => {
                      const active = loopRange?.[0] === s && loopRange?.[1] === e;
                      return (
                        <button
                          key={`${s}-${e}`}
                          type="button"
                          onClick={() => setLoopRange(active ? null : [s, e])}
                          className={`spring-btn font-mono-num rounded-[5px] py-1 text-[11px] ${active
                            ? 'bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-medium'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                        >
                          {s + 1}-{e + 1}
                        </button>
                      );
                    })
                  )}
                </div>

                {/* Fine-grained Start / End measure steppers */}
                <div className="mt-2 flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                  <span>区间微调</span>
                  <div className="font-mono-num flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setLoopRange((prev) => {
                          const [s, e] = prev ?? [0, Math.min(3, score.measureCount - 1)];
                          return [Math.max(0, s - 1), e];
                        })
                      }
                      className="spring-btn rounded-[4px] bg-[var(--bg-canvas)]/55 px-1.5 py-0.5 hover:text-[var(--text-primary)]"
                    >
                      -
                    </button>
                    <span className="min-w-[26px] text-center text-[var(--text-primary)]">
                      {(loopRange ? loopRange[0] : 0) + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setLoopRange((prev) => {
                          const [s, e] = prev ?? [0, Math.min(3, score.measureCount - 1)];
                          return [Math.min(e, s + 1), e];
                        })
                      }
                      className="spring-btn rounded-[4px] bg-[var(--bg-canvas)]/55 px-1.5 py-0.5 hover:text-[var(--text-primary)]"
                    >
                      +
                    </button>
                    <span className="text-[var(--text-muted)]">至</span>
                    <button
                      type="button"
                      onClick={() =>
                        setLoopRange((prev) => {
                          const [s, e] = prev ?? [0, score.measureCount - 1];
                          return [s, Math.max(s, e - 1)];
                        })
                      }
                      className="spring-btn rounded-[4px] bg-[var(--bg-canvas)]/55 px-1.5 py-0.5 hover:text-[var(--text-primary)]"
                    >
                      -
                    </button>
                    <span className="min-w-[26px] text-center text-[var(--text-primary)]">
                      {(loopRange ? loopRange[1] : score.measureCount - 1) + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setLoopRange((prev) => {
                          const [s, e] = prev ?? [0, score.measureCount - 1];
                          return [s, Math.min(score.measureCount - 1, e + 1)];
                        })
                      }
                      className="spring-btn rounded-[4px] bg-[var(--bg-canvas)]/55 px-1.5 py-0.5 hover:text-[var(--text-primary)]"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              {/* Section 2: Tempo Slider */}
              <div className="border-t border-[var(--border-subtle)] px-4 py-3">
                <div className="mb-2 flex items-center justify-between text-[11px]">
                  <span className="text-[var(--text-muted)]">速度</span>
                  <span className="font-mono-num text-[var(--text-primary)]">{bpm} BPM</span>
                </div>
                <input
                  type="range"
                  min={40}
                  max={144}
                  value={bpm}
                  onChange={(e) => setBpm(Number(e.target.value))}
                  className="klavier-range w-full"
                />
              </div>

              {/* Section 3: Sight Aid Segmented */}
              <div className="border-t border-[var(--border-subtle)] px-4 py-3">
                <div className="mb-2 text-[11px] text-[var(--text-muted)]">识谱扶手</div>
                <div className="grid grid-cols-3 gap-[2px] rounded-[7px] bg-[var(--bg-canvas)]/55 p-[2px]">
                  {(
                    [
                      ['full', '全辅助'],
                      ['smart', '智能'],
                      ['pure', '纯净'],
                    ] as const
                  ).map(([lvl, label]) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setSightAid(lvl)}
                      className={`spring-btn rounded-[5px] py-1 text-[11px] ${sightAid === lvl
                        ? 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold-bright)] font-medium'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Section 4: iOS Toggle Rows */}
              <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] text-[12px]">
                {(
                  [
                    ['节拍器声音', metronomeOn, () => setMetronomeOn((v) => !v)],
                    ['连对自动提速', autoRampBpm, () => setAutoRampBpm((v) => !v)],
                    ['单手自动伴奏', autoAccompaniment, () => setAutoAccompaniment((v) => !v)],
                    ['谱面乐理微签', showTheoryDots, () => setShowTheoryDots((v) => !v)],
                    ['网页钢琴发声', !soundMuted, () => setSoundMuted((v) => !v)],
                  ] as const
                ).map(([label, checked, toggle]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={toggle}
                    className="spring-btn flex w-full items-center justify-between px-4 py-2.5 text-left hover:bg-[var(--border-subtle)]"
                  >
                    <span className="text-[var(--text-primary)]">{label}</span>
                    <span className="ios-switch" data-checked={checked ? 'true' : 'false'}>
                      <span className="ios-switch-thumb" />
                    </span>
                  </button>
                ))}
              </div>

              {/* Quiet Progress Footer */}
              <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/35 px-4 py-2 text-[10px] text-[var(--text-muted)]">
                <span>今日 {progress.dailyMinutes.toFixed(0)} 分钟</span>
                <span>
                  熟练 {masteredCount}/{score.measureCount} 节 · 乐理 {progress.readTheoryIds.length}/{score.theoryAnnotations.length}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* === SLEEK iOS-STYLE CONTROL BAR === */}
        <section className="prism-glass relative z-20 flex items-center justify-between border-t border-[var(--border-subtle)] px-5 py-2 md:px-8">
          {/* Left: Mode (识谱 / 节拍) + Play/Reset */}
          <div className="flex items-center gap-2">
            {practiceMode === 'rhythm' && (
              <button
                type="button"
                onClick={() => {
                  pianoAudio.ensureContext();
                  setIsDemoPlaying(false);
                  setIsPlaying((p) => !p);
                }}
                className="spring-btn flex items-center gap-1.5 rounded-[6px] bg-[var(--accent-cyan-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--accent-cyan)] hover:bg-[var(--accent-cyan)] hover:text-[#060b16]"
              >
                {isPlaying ? (
                  <Pause className="h-3.5 w-3.5" strokeWidth={1.7} />
                ) : (
                  <Play className="h-3.5 w-3.5" strokeWidth={1.7} />
                )}
                <span>{isPlaying ? '暂停' : '开始'}</span>
              </button>
            )}

            <div className="flex items-center gap-[2px] rounded-[7px] bg-[var(--bg-canvas)]/55 p-[2px] text-[12px]">
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setIsDemoPlaying(false);
                  setPracticeMode('wait');
                }}
                className={`spring-btn rounded-[5px] px-3 py-1 ${practiceMode === 'wait'
                  ? 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold-bright)] font-medium'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
              >
                识谱
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsDemoPlaying(false);
                  setPracticeMode('rhythm');
                }}
                className={`spring-btn rounded-[5px] px-3 py-1 ${practiceMode === 'rhythm'
                  ? 'bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-medium'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
              >
                节拍
              </button>
            </div>

            <button
              type="button"
              onClick={handleReset}
              className="spring-btn rounded-[6px] p-1.5 text-[var(--text-muted)] hover:bg-[var(--border-subtle)] hover:text-[var(--text-primary)]"
              title="回到起点"
            >
              <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          </div>

          {/* Center: Hands (双手 / 右手 / 左手) */}
          <div className="flex items-center gap-[2px] rounded-[7px] bg-[var(--bg-canvas)]/55 p-[2px] text-[12px]">
            {(
              [
                ['both', '双手'],
                ['right', '右手'],
                ['left', '左手'],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setHandMode(mode)}
                className={`spring-btn rounded-[5px] px-3 py-1 ${handMode === mode
                  ? mode === 'left'
                    ? 'bg-[var(--accent-lh-soft)] text-[var(--accent-lh-bright)] font-medium'
                    : 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold-bright)] font-medium'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Right: Single Clean Settings Trigger */}
          <button
            type="button"
            data-popover="settings"
            onClick={() => setSettingsOpen((o) => !o)}
            className={`spring-btn flex items-center gap-2 rounded-[6px] px-3 py-1.5 text-[11.5px] ${settingsOpen
              ? 'bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]'
              : 'text-[var(--text-secondary)] hover:bg-[var(--border-subtle)] hover:text-[var(--text-primary)]'
              }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span className="font-mono-num">
              {loopRange ? `第 ${loopRange[0] + 1}-${loopRange[1] + 1} 节 · ` : ''}
              {bpm} BPM
            </span>
          </button>
        </section>

        {/* === FULL 88-KEY PIANO KEYBOARD === */}
        <PianoKeyboard88
          pressedMidis={pressedMidis}
          targetRightMidis={isDemoPlaying ? EMPTY_MIDI_SET : targetRightMidis}
          targetLeftMidis={isDemoPlaying ? EMPTY_MIDI_SET : targetLeftMidis}
          wrongMidis={wrongMidis}
          targetFingerByMidi={isDemoPlaying ? EMPTY_FINGER_MAP : targetFingerByMidi}
          onKeyDown={handleKeyboardDown}
          onKeyUp={handleNoteOff}
        />
      </main>

      {/* === MIDI & CROSS-DEVICE GUIDE MODAL === */}
      {midiModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm"
          onClick={() => setMidiModalOpen(false)}
        >
          <div
            className="popover-spring w-full max-w-md rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-5 backdrop-blur-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
              <div className="flex items-center gap-2">
                <Info className="h-4 w-4 text-[var(--accent-cyan)]" strokeWidth={1.5} />
                <h2 className="font-display text-base font-medium tracking-wide">电钢琴连接说明</h2>
              </div>
              <button
                type="button"
                onClick={() => setMidiModalOpen(false)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>

            <div className="space-y-3 text-[13px] leading-relaxed text-[var(--text-secondary)]">
              <div className="border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                <div className="text-[11px] tracking-wider text-[var(--accent-cyan)] uppercase">
                  当前状态
                </div>
                <div className="mt-1 text-[var(--text-primary)]">
                  {midiState.connected
                    ? `已连接：${midiState.deviceNames.join(', ')}`
                    : midiState.error || '未检测到 MIDI 电钢琴。插上 USB 线或配对蓝牙 MIDI 后自动连接。'}
                </div>
              </div>

              <ul className="list-disc space-y-2 pl-4 text-[12px]">
                <li>
                  <strong className="text-[var(--text-primary)]">Mac / Windows / 荣耀安卓：</strong>
                  用 <strong>Chrome / Edge</strong> 打开本页面即可直连。
                </li>
                <li>
                  <strong className="text-[var(--text-primary)]">iPad：</strong>
                  请用 App Store 的 <strong>Web MIDI Browser</strong> 打开同一网址即可直连。
                </li>
                <li>
                  <strong className="text-[var(--text-primary)]">键鼠试弹：</strong>
                  可直接点击下方 88 键，或按电脑键盘 <code className="font-mono-num text-[var(--accent-gold)]">A S D F G H J K</code>（Z/X 移八度）。
                </li>
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
