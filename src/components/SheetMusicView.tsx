import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  HandMode,
  MeasureMastery,
  NoteEvent,
  ScoreData,
  SightAidLevel,
  TheoryAnnotation,
} from '../types/music';
import { formatNoteLabel, getDiatonicIndex, needsLedgerLines } from '../utils/musicTheory';
import { computeAutoFingerings } from '../utils/autoFingering';

export interface NoteScreenCoord {
  x: number;
  y: number;
}

export interface SheetMusicHandle {
  updatePlayhead: (measureIndex: number, beat: number) => void;
  markNoteHit: (noteId: string, hand: 'right' | 'left') => void;
  clearDirectHits: () => void;
}

interface SheetMusicViewProps {
  score: ScoreData;
  handMode: HandMode;
  sightAid: SightAidLevel;
  showTheoryDots: boolean;
  isPlaying: boolean;
  hesitating: boolean;
  activeNoteIds: Set<string>;
  hitNoteIds: Set<string>;
  wrongFlashNoteIds: Set<string>;
  loopRange: [number, number] | null;
  playheadMeasure: number;
  playheadBeat: number;
  readTheoryIds: string[];
  measureMastery: Record<number, MeasureMastery>;
  onMeasureClick: (measureIndex: number, isShift: boolean) => void;
  onTheoryDotClick: (annotation: TheoryAnnotation) => void;
  onCoordsReady?: (getCoord: (noteId: string) => NoteScreenCoord | null) => void;
}

const ROW_WIDTH = 1040;
const LEFT_MARGIN = 52;
const CLEF_AREA_WIDTH = 74;
const RIGHT_MARGIN = 24;
const LINE_GAP = 10;
const HALF_STEP = LINE_GAP / 2;
const TREBLE_TOP = 54;
const STAFF_GAP = 64;
const BASS_TOP = TREBLE_TOP + LINE_GAP * 4 + STAFF_GAP; // 158
const ROW_HEIGHT = BASS_TOP + LINE_GAP * 4 + 54; // 252

function getNoteLocalY(note: NoteEvent): number {
  const d = getDiatonicIndex(note.step, note.octave);
  if (note.hand === 'right') {
    const e4Y = TREBLE_TOP + LINE_GAP * 4;
    return e4Y - (d - 2) * HALF_STEP;
  }
  return BASS_TOP - (d - -2) * HALF_STEP;
}

function getLedgerLocalYs(note: NoteEvent): number[] {
  const d = getDiatonicIndex(note.step, note.octave);
  const ys: number[] = [];
  if (note.hand === 'right') {
    if (d <= 0) {
      const e4Y = TREBLE_TOP + LINE_GAP * 4;
      for (let step = 0; step >= d; step -= 2) ys.push(e4Y - (step - 2) * HALF_STEP);
    }
    if (d >= 12) {
      const e4Y = TREBLE_TOP + LINE_GAP * 4;
      for (let step = 12; step <= d; step += 2) ys.push(e4Y - (step - 2) * HALF_STEP);
    }
  } else {
    if (d >= 0) {
      for (let step = 0; step <= d; step += 2) ys.push(BASS_TOP - (step - -2) * HALF_STEP);
    }
    if (d <= -12) {
      for (let step = -12; step >= d; step -= 2) ys.push(BASS_TOP - (step - -2) * HALF_STEP);
    }
  }
  return ys;
}

interface MeasureRect {
  measureIndex: number;
  row: number;
  x: number;
  width: number;
  contentStartX: number;
  contentWidth: number;
}

interface ChordCol {
  key: string;
  measureIndex: number;
  row: number;
  hand: 'right' | 'left';
  beat: number;
  duration: number;
  x: number;
  topY: number;
  bottomY: number;
  stemUp: boolean;
  stemX: number;
  stemStartY: number;
  stemEndY: number;
  notes: NoteEvent[];
  pitchSig: string;
}

interface BeamDef {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  hand: 'right' | 'left';
  measureIndex: number;
  row: number;
}

export const SheetMusicView = React.memo(
  React.forwardRef<SheetMusicHandle, SheetMusicViewProps>(function SheetMusicViewInner(
    {
      score,
      handMode,
      sightAid,
      showTheoryDots,
      isPlaying,
      hesitating,
      activeNoteIds,
      hitNoteIds,
      wrongFlashNoteIds,
      loopRange,
      playheadMeasure,
      playheadBeat,
      readTheoryIds,
      measureMastery,
      onMeasureClick,
      onTheoryDotClick,
      onCoordsReady,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const stageRef = useRef<HTMLDivElement | null>(null);
    const playheadDivRef = useRef<HTMLDivElement | null>(null);
    const directHitsSetRef = useRef<Set<string>>(new Set());
    const [stageWidth, setStageWidth] = useState<number>(1040);
    const [visibleRows, setVisibleRows] = useState<[number, number]>([0, 6]);

    // Adapt measures per row for dense chord/16th-note scores
    const measuresPerRow = useMemo(() => {
      const colSetByMeasure = new Map<number, Set<number>>();
      for (const n of score.notes) {
        if (n.grace) continue;
        if (!colSetByMeasure.has(n.measureIndex)) colSetByMeasure.set(n.measureIndex, new Set());
        colSetByMeasure.get(n.measureIndex)!.add(Math.round(n.beat * 100));
      }
      let totalCols = 0;
      colSetByMeasure.forEach((s) => (totalCols += s.size));
      const avgCols = totalCols / Math.max(1, colSetByMeasure.size);
      return avgCols >= 7.5 ? 3 : 4;
    }, [score.notes]);

    const rowCount = Math.ceil(score.measureCount / measuresPerRow);
    const beatsPerMeasure = score.timeSignature.beats * (4 / score.timeSignature.beatType);
    const scale = stageWidth / ROW_WIDTH;
    const rowPixelHeight = ROW_HEIGHT * scale;

    const autoFingerings = useMemo(() => computeAutoFingerings(score.notes), [score.notes]);

    // Precompute per-row layout so virtualization mounts ONLY ~6 visible rows (instant load even for 300 bars!)
    const layout = useMemo(() => {
      const measureRects: MeasureRect[] = [];
      const notePositions = new Map<
        string,
        { x: number; localY: number; row: number; stemUp: boolean; measureIndex: number }
      >();

      const availableW = ROW_WIDTH - LEFT_MARGIN - RIGHT_MARGIN - CLEF_AREA_WIDTH;
      const measureW = availableW / measuresPerRow;

      for (let r = 0; r < rowCount; r++) {
        const startM = r * measuresPerRow;
        const countInRow = Math.min(measuresPerRow, score.measureCount - startM);
        for (let c = 0; c < countInRow; c++) {
          const mIdx = startM + c;
          const x = LEFT_MARGIN + CLEF_AREA_WIDTH + c * measureW;
          const padLeft = 18;
          const padRight = 18;
          measureRects.push({
            measureIndex: mIdx,
            row: r,
            x,
            width: measureW,
            contentStartX: x + padLeft,
            contentWidth: measureW - padLeft - padRight,
          });
        }
      }

      const chordMap = new Map<string, NoteEvent[]>();
      const notesByRow: NoteEvent[][] = Array.from({ length: rowCount }, () => []);

      score.notes.forEach((note) => {
        const mRect = measureRects[note.measureIndex];
        if (!mRect) return;
        const beatRatio = Math.min(0.94, Math.max(0, note.beat / beatsPerMeasure));
        const x = mRect.contentStartX + beatRatio * mRect.contentWidth;
        const localY = getNoteLocalY(note);
        const d = getDiatonicIndex(note.step, note.octave);
        const stemUp = note.hand === 'right' ? d < 6 : d < -6;
        notePositions.set(note.id, {
          x,
          localY,
          row: mRect.row,
          stemUp,
          measureIndex: note.measureIndex,
        });
        notesByRow[mRect.row].push(note);

        if (!note.grace) {
          const k = `${note.measureIndex}:${note.hand}:${Math.round(note.beat * 100)}`;
          if (!chordMap.has(k)) chordMap.set(k, []);
          chordMap.get(k)!.push(note);
        }
      });

      const chordColsByRow: ChordCol[][] = Array.from({ length: rowCount }, () => []);
      const showFingerNoteIds = new Set<string>();
      const colsByMeasureHand = new Map<string, ChordCol[]>();

      chordMap.forEach((colNotes, key) => {
        const first = colNotes[0];
        const mRect = measureRects[first.measureIndex];
        if (!mRect) return;
        const ys = colNotes.map((n) => notePositions.get(n.id)!.localY);
        const ds = colNotes.map((n) => getDiatonicIndex(n.step, n.octave));
        const topY = Math.min(...ys);
        const bottomY = Math.max(...ys);
        const avgD = ds.reduce((a, b) => a + b, 0) / ds.length;
        const stemUp = first.hand === 'right' ? avgD < 6 : avgD < -6;
        const x = notePositions.get(first.id)!.x;
        const minDur = Math.min(...colNotes.map((n) => n.duration));

        colNotes.forEach((n) => {
          notePositions.get(n.id)!.stemUp = stemUp;
        });

        const stemLen = 28;
        const stemX = stemUp ? x + 5.2 : x - 5.2;
        const stemStartY = stemUp ? bottomY : topY;
        const stemEndY = stemUp ? topY - stemLen : bottomY + stemLen;
        const sortedMidis = colNotes.map((n) => n.midi).sort((a, b) => a - b);

        const col: ChordCol = {
          key,
          measureIndex: first.measureIndex,
          row: mRect.row,
          hand: first.hand,
          beat: first.beat,
          duration: minDur,
          x,
          topY,
          bottomY,
          stemUp,
          stemX,
          stemStartY,
          stemEndY,
          notes: colNotes,
          pitchSig: sortedMidis.join(','),
        };
        chordColsByRow[mRect.row].push(col);

        const mhKey = `${col.measureIndex}:${col.hand}`;
        if (!colsByMeasureHand.has(mhKey)) colsByMeasureHand.set(mhKey, []);
        colsByMeasureHand.get(mhKey)!.push(col);
      });

      const isThreeEight = score.timeSignature.beats === 3 && score.timeSignature.beatType === 8;
      const beamsByRow: BeamDef[][] = Array.from({ length: rowCount }, () => []);

      colsByMeasureHand.forEach((cols) => {
        cols.sort((a, b) => a.beat - b.beat);

        let prevSig = '';
        for (const col of cols) {
          if (col.pitchSig !== prevSig) {
            const anchor = col.notes.reduce((best, n) =>
              col.hand === 'right' ? (n.midi > best.midi ? n : best) : n.midi < best.midi ? n : best
            );
            showFingerNoteIds.add(anchor.id);
          }
          prevSig = col.pitchSig;
        }

        const beamable = cols.filter((c) => c.duration <= 0.5);
        const groups: ChordCol[][] = [];
        for (const col of beamable) {
          const lastGroup = groups[groups.length - 1];
          if (lastGroup) {
            const prev = lastGroup[lastGroup.length - 1];
            const sameBeatGroup = isThreeEight ? true : Math.floor(prev.beat) === Math.floor(col.beat);
            const contiguous = Math.abs(col.beat - (prev.beat + prev.duration)) < 0.08;
            if (sameBeatGroup && contiguous && prev.stemUp === col.stemUp && lastGroup.length < 4) {
              lastGroup.push(col);
              continue;
            }
          }
          groups.push([col]);
        }

        for (const grp of groups) {
          if (grp.length < 2) continue;
          const first = grp[0];
          const last = grp[grp.length - 1];
          const stemUp = first.stemUp;

          let y1: number;
          let y2: number;
          if (stemUp) {
            const minTip = Math.min(...grp.map((c) => c.stemEndY));
            const slope = Math.max(-7, Math.min(7, last.stemEndY - first.stemEndY));
            y1 = minTip - slope / 2;
            y2 = minTip + slope / 2;
            const maxAllowed = Math.min(...grp.map((c) => c.topY)) - 22;
            if (Math.max(y1, y2) > maxAllowed) {
              const shift = Math.max(y1, y2) - maxAllowed;
              y1 -= shift;
              y2 -= shift;
            }
          } else {
            const maxTip = Math.max(...grp.map((c) => c.stemEndY));
            const slope = Math.max(-7, Math.min(7, last.stemEndY - first.stemEndY));
            y1 = maxTip - slope / 2;
            y2 = maxTip + slope / 2;
            const minAllowed = Math.max(...grp.map((c) => c.bottomY)) + 22;
            if (Math.min(y1, y2) < minAllowed) {
              const shift = minAllowed - Math.min(y1, y2);
              y1 += shift;
              y2 += shift;
            }
          }

          const dx = Math.max(1, last.stemX - first.stemX);
          for (const c of grp) {
            const ratio = (c.stemX - first.stemX) / dx;
            c.stemEndY = y1 + (y2 - y1) * ratio;
          }

          beamsByRow[first.row].push({
            x1: first.stemX,
            y1,
            x2: last.stemX,
            y2,
            hand: first.hand,
            measureIndex: first.measureIndex,
            row: first.row,
          });
        }
      });

      // Precompute O(1) tie arcs within same row
      const tieArcByNoteId = new Map<string, string>();
      const tieStopsByKey = new Map<string, NoteEvent[]>();
      for (const n of score.notes) {
        if (!n.tieStop) continue;
        const k = `${n.hand}:${n.midi}`;
        if (!tieStopsByKey.has(k)) tieStopsByKey.set(k, []);
        tieStopsByKey.get(k)!.push(n);
      }
      for (const note of score.notes) {
        if (!note.tieStart) continue;
        const list = tieStopsByKey.get(`${note.hand}:${note.midi}`);
        if (!list) continue;
        const nextTied = list.find(
          (n) =>
            n.measureIndex > note.measureIndex ||
            (n.measureIndex === note.measureIndex && n.beat > note.beat)
        );
        if (!nextTied || nextTied.measureIndex - note.measureIndex > 1) continue;
        const p1 = notePositions.get(note.id);
        const p2 = notePositions.get(nextTied.id);
        if (!p1 || !p2 || p1.row !== p2.row || Math.abs(p2.localY - p1.localY) > 4) continue;
        const midX = (p1.x + p2.x) / 2;
        const dir = p1.stemUp ? 1 : -1;
        tieArcByNoteId.set(
          note.id,
          `M ${p1.x + 5} ${p1.localY + dir * 4} Q ${midX} ${p1.localY + dir * 13}, ${p2.x - 5} ${p2.localY + dir * 4}`
        );
      }

      // Group theory annotations by row
      const theoryByRow: { ann: TheoryAnnotation; idx: number }[][] = Array.from(
        { length: rowCount },
        () => []
      );
      score.theoryAnnotations.forEach((ann, idx) => {
        const mRect = measureRects[ann.measureIndex];
        if (mRect) theoryByRow[mRect.row].push({ ann, idx });
      });

      return {
        measureRects,
        notePositions,
        notesByRow,
        chordColsByRow,
        beamsByRow,
        showFingerNoteIds,
        tieArcByNoteId,
        theoryByRow,
      };
    }, [score, rowCount, measuresPerRow, beatsPerMeasure]);

    // Track stage width cleanly for accurate pixel positioning & virtualization
    useEffect(() => {
      const stage = stageRef.current;
      if (!stage) return;
      const updateWidth = () => {
        const w = stage.clientWidth;
        if (w > 100) setStageWidth(w);
      };
      updateWidth();
      const ro = new ResizeObserver(updateWidth);
      ro.observe(stage);
      return () => ro.disconnect();
    }, []);

    // Track visible row window on scroll (renders ONLY ~6 rows even for 300-measure sonatas!)
    const syncVisibleRows = useCallback(() => {
      const container = containerRef.current;
      if (!container || rowPixelHeight <= 0) return;
      const top = container.scrollTop;
      const viewH = container.clientHeight || 600;
      const startRow = Math.max(0, Math.floor(top / rowPixelHeight) - 2);
      const endRow = Math.min(rowCount - 1, Math.ceil((top + viewH) / rowPixelHeight) + 2);
      setVisibleRows((prev) =>
        prev[0] === startRow && prev[1] === endRow ? prev : [startRow, endRow]
      );
    }, [rowPixelHeight, rowCount]);

    useEffect(() => {
      syncVisibleRows();
    }, [syncVisibleRows, score.id]);

    // GPU-Composited HTML Playhead Overlay: 0.00ms SVG repaint, locked 60-120fps liquid glide!
    const applyPlayheadTransform = useCallback(
      (measureIndex: number, beat: number) => {
        const el = playheadDivRef.current;
        const mRect = layout.measureRects[measureIndex];
        if (!el || !mRect) return;
        const ratio = Math.min(0.94, Math.max(0, beat / beatsPerMeasure));
        const svgX = mRect.contentStartX + ratio * mRect.contentWidth;
        const pxX = svgX * scale;
        const pxY = mRect.row * rowPixelHeight + (TREBLE_TOP - 14) * scale;
        el.style.transform = `translate3d(${pxX.toFixed(1)}px, ${pxY.toFixed(1)}px, 0)`;
      },
      [layout, beatsPerMeasure, scale, rowPixelHeight]
    );

    const clearDirectHits = useCallback(() => {
      directHitsSetRef.current.clear();
      const stage = stageRef.current;
      if (!stage) return;
      stage.querySelectorAll('ellipse[data-dhit="1"]').forEach((node) => {
        const el = node as SVGEllipseElement;
        const origFill = el.getAttribute('data-ofill');
        const origStroke = el.getAttribute('data-ostroke');
        if (origFill !== null) el.setAttribute('fill', origFill);
        if (origStroke !== null) el.setAttribute('stroke', origStroke);
        el.removeAttribute('data-dhit');
      });
    }, []);

    const markNoteHit = useCallback((noteId: string, hand: 'right' | 'left') => {
      directHitsSetRef.current.add(noteId);
      const stage = stageRef.current;
      if (!stage) return;
      const el = stage.querySelector(`ellipse[data-nid="${noteId}"]`) as SVGEllipseElement | null;
      if (!el || el.getAttribute('data-dhit') === '1') return;
      const origFill = el.getAttribute('fill') || '';
      const origStroke = el.getAttribute('stroke') || '';
      el.setAttribute('data-ofill', origFill);
      el.setAttribute('data-ostroke', origStroke);
      el.setAttribute('data-dhit', '1');
      const color = hand === 'right' ? 'var(--accent-gold-bright)' : 'var(--accent-lh-bright)';
      if (origFill !== 'var(--bg-canvas)') el.setAttribute('fill', color);
      el.setAttribute('stroke', color);
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        updatePlayhead: applyPlayheadTransform,
        markNoteHit,
        clearDirectHits,
      }),
      [applyPlayheadTransform, markNoteHit, clearDirectHits]
    );

    useEffect(() => {
      if (!isPlaying) {
        applyPlayheadTransform(playheadMeasure, playheadBeat);
      }
    }, [isPlaying, playheadMeasure, playheadBeat, applyPlayheadTransform]);

    useEffect(() => {
      clearDirectHits();
    }, [score.id, clearDirectHits]);

    // Expose live viewport coordinate lookup for the flying-note canvas overlay
    useEffect(() => {
      if (!onCoordsReady) return;
      onCoordsReady((noteId: string) => {
        const pos = layout.notePositions.get(noteId);
        const stage = stageRef.current;
        const container = containerRef.current;
        if (!pos || !stage || !container) return null;

        const stageRect = stage.getBoundingClientRect();
        const parentRect = container.getBoundingClientRect();
        return {
          x: stageRect.left - parentRect.left + pos.x * scale,
          y: stageRect.top - parentRect.top + pos.row * rowPixelHeight + pos.localY * scale,
        };
      });
    }, [layout, scale, rowPixelHeight, onCoordsReady]);

    // Smooth auto-scroll when active measure moves near bottom/top of viewport
    useEffect(() => {
      const container = containerRef.current;
      const mRect = layout.measureRects[playheadMeasure];
      if (!container || !mRect) return;
      const rowTopPx = mRect.row * rowPixelHeight;
      const curScroll = container.scrollTop;
      const viewH = container.clientHeight;
      if (rowTopPx < curScroll + 16 || rowTopPx + rowPixelHeight > curScroll + viewH - 16) {
        container.scrollTo({ top: Math.max(0, rowTopPx - 24), behavior: 'smooth' });
      }
    }, [playheadMeasure, layout, rowPixelHeight]);

    const isHandInactive = (hand: 'right' | 'left') => {
      if (handMode === 'both') return false;
      return handMode !== hand;
    };

    const totalStageHeight = rowCount * rowPixelHeight + 24;
    const playheadPixelHeight = (BASS_TOP + LINE_GAP * 4 + 14 - (TREBLE_TOP - 14)) * scale;

    const rowsToRender: number[] = [];
    for (let r = visibleRows[0]; r <= Math.min(rowCount - 1, visibleRows[1]); r++) {
      rowsToRender.push(r);
    }

    return (
      <div
        ref={containerRef}
        onScroll={syncVisibleRows}
        className="relative h-full w-full overflow-y-auto overflow-x-hidden px-4 py-3 md:px-8"
      >
        <div
          ref={stageRef}
          className="relative mx-auto max-w-[1120px] select-none"
          style={{ height: `${totalStageHeight}px` }}
        >
          {/* Virtualized Staff Rows — only mounts ~6 visible SVGs even on 300-bar sonatas! */}
          {rowsToRender.map((r) => {
            const startM = r * measuresPerRow;
            const countInRow = Math.min(measuresPerRow, score.measureCount - startM);
            const availableW = ROW_WIDTH - LEFT_MARGIN - RIGHT_MARGIN - CLEF_AREA_WIDTH;
            const rowEndX = LEFT_MARGIN + CLEF_AREA_WIDTH + (countInRow / measuresPerRow) * availableW;
            const rowMeasures = layout.measureRects.slice(startM, startM + countInRow);
            const rowNotes = layout.notesByRow[r] || [];
            const rowCols = layout.chordColsByRow[r] || [];
            const rowBeams = layout.beamsByRow[r] || [];
            const rowTheories = layout.theoryByRow[r] || [];

            return (
              <svg
                key={`row-${score.id}-${r}`}
                viewBox={`0 0 ${ROW_WIDTH} ${ROW_HEIGHT}`}
                style={{
                  position: 'absolute',
                  top: `${r * rowPixelHeight}px`,
                  left: 0,
                  width: '100%',
                  height: `${rowPixelHeight}px`,
                }}
                className="block overflow-visible"
              >
                {/* Left System Brace & Vertical Bar */}
                <line
                  x1={LEFT_MARGIN}
                  y1={TREBLE_TOP}
                  x2={LEFT_MARGIN}
                  y2={BASS_TOP + LINE_GAP * 4}
                  stroke="var(--barline)"
                  strokeWidth="1.4"
                />
                <path
                  d={`M ${LEFT_MARGIN - 5} ${TREBLE_TOP}
                      C ${LEFT_MARGIN - 17} ${TREBLE_TOP + 26},
                        ${LEFT_MARGIN - 8} ${TREBLE_TOP + 54},
                        ${LEFT_MARGIN - 18} ${TREBLE_TOP + 72}
                      C ${LEFT_MARGIN - 8} ${TREBLE_TOP + 90},
                        ${LEFT_MARGIN - 17} ${BASS_TOP + 18},
                        ${LEFT_MARGIN - 5} ${BASS_TOP + LINE_GAP * 4}`}
                  fill="none"
                  stroke="var(--accent-cyan)"
                  strokeOpacity="0.6"
                  strokeWidth="1.5"
                />

                {/* Treble 5 lines */}
                {[0, 1, 2, 3, 4].map((l) => (
                  <line
                    key={`t-${l}`}
                    x1={LEFT_MARGIN}
                    y1={TREBLE_TOP + l * LINE_GAP}
                    x2={rowEndX}
                    y2={TREBLE_TOP + l * LINE_GAP}
                    stroke="var(--staff-line)"
                    strokeWidth="0.95"
                  />
                ))}

                {/* Bass 5 lines */}
                {[0, 1, 2, 3, 4].map((l) => (
                  <line
                    key={`b-${l}`}
                    x1={LEFT_MARGIN}
                    y1={BASS_TOP + l * LINE_GAP}
                    x2={rowEndX}
                    y2={BASS_TOP + l * LINE_GAP}
                    stroke="var(--staff-line)"
                    strokeWidth="0.95"
                  />
                ))}

                {/* Treble & Bass Clef Glyphs */}
                <text
                  x={LEFT_MARGIN + 10}
                  y={TREBLE_TOP + 34}
                  fontSize="54"
                  fill="var(--note-default)"
                  opacity="0.88"
                  fontFamily="serif"
                >
                  𝄞
                </text>
                <text
                  x={LEFT_MARGIN + 11}
                  y={BASS_TOP + 34}
                  fontSize="40"
                  fill="var(--note-default)"
                  opacity="0.88"
                  fontFamily="serif"
                >
                  𝄢
                </text>

                {/* Time Signature on first row */}
                {r === 0 && (
                  <g fill="var(--text-secondary)" fontFamily="Georgia, serif" fontWeight="600">
                    <text x={LEFT_MARGIN + 46} y={TREBLE_TOP + 18} fontSize="20">
                      {score.timeSignature.beats}
                    </text>
                    <text x={LEFT_MARGIN + 46} y={TREBLE_TOP + 38} fontSize="20">
                      {score.timeSignature.beatType}
                    </text>
                    <text x={LEFT_MARGIN + 46} y={BASS_TOP + 18} fontSize="20">
                      {score.timeSignature.beats}
                    </text>
                    <text x={LEFT_MARGIN + 46} y={BASS_TOP + 38} fontSize="20">
                      {score.timeSignature.beatType}
                    </text>
                  </g>
                )}

                {/* Measures, Click Zones, Loop Brackets & Barlines */}
                {rowMeasures.map((m) => {
                  const inLoop =
                    loopRange !== null &&
                    m.measureIndex >= loopRange[0] &&
                    m.measureIndex <= loopRange[1];
                  const isCurrent = m.measureIndex === playheadMeasure;
                  const mastery = measureMastery[m.measureIndex];
                  const isFinal =
                    m.measureIndex === score.measureCount - 1 ||
                    (score.id === 'scarlatti-k326' && m.measureIndex === 37);

                  return (
                    <g key={`m-${m.measureIndex}`}>
                      <rect
                        x={m.x}
                        y={18}
                        width={m.width}
                        height={ROW_HEIGHT - 36}
                        rx={4}
                        fill={
                          inLoop
                            ? 'var(--accent-gold-soft)'
                            : isCurrent
                              ? 'rgba(147, 197, 253, 0.05)'
                              : 'transparent'
                        }
                        className="cursor-pointer transition-colors duration-75 hover:fill-[rgba(147,197,253,0.07)]"
                        onClick={(e) => onMeasureClick(m.measureIndex, e.shiftKey)}
                      />

                      {inLoop && (
                        <>
                          <line
                            x1={m.x}
                            y1={20}
                            x2={m.x + m.width}
                            y2={20}
                            stroke="var(--accent-gold)"
                            strokeWidth="1.5"
                          />
                          {m.measureIndex === loopRange?.[0] && (
                            <line x1={m.x} y1={20} x2={m.x} y2={30} stroke="var(--accent-gold)" strokeWidth="1.5" />
                          )}
                          {m.measureIndex === loopRange?.[1] && (
                            <line
                              x1={m.x + m.width}
                              y1={20}
                              x2={m.x + m.width}
                              y2={30}
                              stroke="var(--accent-gold)"
                              strokeWidth="1.5"
                            />
                          )}
                        </>
                      )}

                      <text
                        x={m.x + 6}
                        y={34}
                        fontSize="10"
                        fill={inLoop || isCurrent ? 'var(--accent-gold)' : 'var(--text-muted)'}
                        className="font-mono-num pointer-events-none"
                      >
                        {m.measureIndex + 1}
                      </text>

                      {mastery && mastery.status !== 'unplayed' && (
                        <line
                          x1={m.x + 24}
                          y1={31}
                          x2={m.x + 48}
                          y2={31}
                          stroke={
                            mastery.status === 'gold'
                              ? 'var(--accent-gold-bright)'
                              : mastery.status === 'silver'
                                ? 'var(--accent-lh)'
                                : 'var(--text-muted)'
                          }
                          strokeWidth="2"
                          strokeOpacity="0.8"
                        />
                      )}

                      <line
                        x1={m.x + m.width}
                        y1={TREBLE_TOP}
                        x2={m.x + m.width}
                        y2={BASS_TOP + LINE_GAP * 4}
                        stroke="var(--barline)"
                        strokeWidth={isFinal ? '2.4' : '0.95'}
                      />
                      {isFinal && (
                        <line
                          x1={m.x + m.width - 5}
                          y1={TREBLE_TOP}
                          x2={m.x + m.width - 5}
                          y2={BASS_TOP + LINE_GAP * 4}
                          stroke="var(--barline)"
                          strokeWidth="1"
                        />
                      )}
                    </g>
                  );
                })}

                {/* Shared Chord Stems */}
                {rowCols.map((col) => {
                  if (col.duration >= 4) return null;
                  const dimmed = isHandInactive(col.hand);
                  const anyActive = col.notes.some((n) => activeNoteIds.has(n.id));
                  const allHit = col.notes.every((n) => hitNoteIds.has(n.id));
                  const anyWrong = col.notes.some((n) => wrongFlashNoteIds.has(n.id));
                  const stemColor = anyWrong
                    ? 'var(--accent-error)'
                    : allHit || anyActive
                      ? col.hand === 'right'
                        ? 'var(--accent-gold)'
                        : 'var(--accent-lh)'
                      : dimmed
                        ? 'var(--note-dimmed)'
                        : 'var(--note-default)';
                  return (
                    <line
                      key={`stem-${col.key}`}
                      x1={col.stemX}
                      y1={col.stemStartY}
                      x2={col.stemX}
                      y2={col.stemEndY}
                      stroke={stemColor}
                      strokeWidth="1.15"
                      opacity={dimmed ? 0.32 : 0.92}
                    />
                  );
                })}

                {/* Clean Horizontal Beams */}
                {rowBeams.map((b, i) => (
                  <line
                    key={`beam-${i}`}
                    x1={b.x1}
                    y1={b.y1}
                    x2={b.x2}
                    y2={b.y2}
                    stroke={isHandInactive(b.hand) ? 'var(--note-dimmed)' : 'var(--note-default)'}
                    strokeWidth="3"
                    strokeLinecap="butt"
                    opacity={isHandInactive(b.hand) ? 0.32 : 0.92}
                  />
                ))}

                {/* Notes in this visible row */}
                {rowNotes.map((note) => {
                  const pos = layout.notePositions.get(note.id);
                  if (!pos) return null;
                  const dimmed = isHandInactive(note.hand);
                  const isActive = activeNoteIds.has(note.id);
                  const isHit = hitNoteIds.has(note.id) || directHitsSetRef.current.has(note.id);
                  const isWrong = wrongFlashNoteIds.has(note.id);
                  const isOpenHead = note.duration >= 2;
                  const hasStem = note.duration < 4;
                  const isLedger = needsLedgerLines(note.step, note.octave, note.hand);
                  const ledgerYs = getLedgerLocalYs(note);

                  const noteColor = isWrong
                    ? 'var(--accent-error)'
                    : isHit
                      ? note.hand === 'right'
                        ? 'var(--accent-gold-bright)'
                        : 'var(--accent-lh-bright)'
                      : isActive
                        ? note.hand === 'right'
                          ? 'var(--accent-gold)'
                          : 'var(--accent-lh)'
                        : dimmed
                          ? 'var(--note-dimmed)'
                          : 'var(--note-default)';

                  const showNoteName =
                    !dimmed &&
                    (sightAid === 'full' ||
                      (sightAid === 'smart' &&
                        ((isActive && hesitating) || isWrong || (isLedger && isActive))));

                  const showAccidentalGlow =
                    !dimmed && sightAid !== 'pure' && note.accidentalVisible && !isHit;

                  const y = pos.localY;

                  return (
                    <g key={note.id} opacity={dimmed ? 0.35 : 1}>
                      {ledgerYs.map((ly, li) => (
                        <line
                          key={`ll-${li}`}
                          x1={pos.x - 10}
                          y1={ly}
                          x2={pos.x + 10}
                          y2={ly}
                          stroke={
                            isActive || (sightAid === 'smart' && isLedger)
                              ? 'var(--accent-gold)'
                              : 'var(--staff-line)'
                          }
                          strokeOpacity={isActive ? 0.9 : 0.65}
                          strokeWidth="1.05"
                        />
                      ))}

                      {isActive && !dimmed && (
                        <ellipse
                          cx={pos.x}
                          cy={y}
                          rx={9.2}
                          ry={6.8}
                          transform={`rotate(-18 ${pos.x} ${y})`}
                          fill={note.hand === 'right' ? 'var(--accent-gold-soft)' : 'var(--accent-lh-soft)'}
                          stroke={note.hand === 'right' ? 'var(--accent-gold)' : 'var(--accent-lh)'}
                          strokeWidth="0.9"
                        />
                      )}

                      {note.accidentalVisible && (
                        <text
                          x={pos.x - 14}
                          y={y + 4}
                          fontSize="13"
                          fill={showAccidentalGlow ? 'var(--accent-gold-bright)' : noteColor}
                          fontWeight={showAccidentalGlow ? '600' : '400'}
                        >
                          {note.alter === 1 ? '♯' : note.alter === -1 ? '♭' : '♮'}
                        </text>
                      )}

                      <ellipse
                        data-nid={note.id}
                        cx={pos.x}
                        cy={y}
                        rx={note.grace ? 3.8 : 5.4}
                        ry={note.grace ? 2.8 : 3.9}
                        transform={`rotate(-18 ${pos.x} ${y})`}
                        fill={isOpenHead && !note.grace ? 'var(--bg-canvas)' : noteColor}
                        stroke={noteColor}
                        strokeWidth={isOpenHead && !note.grace ? '1.65' : '0.75'}
                      />

                      {note.grace && hasStem && (
                        <>
                          <line
                            x1={pos.stemUp ? pos.x + 3.4 : pos.x - 3.4}
                            y1={y}
                            x2={pos.stemUp ? pos.x + 3.4 : pos.x - 3.4}
                            y2={pos.stemUp ? y - 20 : y + 20}
                            stroke={noteColor}
                            strokeWidth="0.95"
                          />
                          <line x1={pos.x} y1={y - 10} x2={pos.x + 8} y2={y - 18} stroke={noteColor} strokeWidth="0.95" />
                        </>
                      )}

                      {note.arpeggio && (
                        <path
                          d={`M ${pos.x - 11} ${y + 6} q -2 -2, 0 -4 q 2 -2, 0 -4 q -2 -2, 0 -4`}
                          fill="none"
                          stroke="var(--accent-cyan)"
                          strokeWidth="1.25"
                          strokeLinecap="round"
                        />
                      )}

                      {note.tieStart && layout.tieArcByNoteId.has(note.id) && (
                        <path
                          d={layout.tieArcByNoteId.get(note.id)}
                          fill="none"
                          stroke={noteColor}
                          strokeWidth="1.2"
                          opacity="0.85"
                        />
                      )}

                      {note.ornament === 'staccato' && (
                        <circle cx={pos.x} cy={pos.stemUp ? y + 9.5 : y - 9.5} r="1.8" fill={noteColor} />
                      )}
                      {note.tenuto && (
                        <line
                          x1={pos.x - 5}
                          y1={pos.stemUp ? y + 9.5 : y - 9.5}
                          x2={pos.x + 5}
                          y2={pos.stemUp ? y + 9.5 : y - 9.5}
                          stroke={noteColor}
                          strokeWidth="1.6"
                        />
                      )}
                      {note.fermata && (
                        <g>
                          <path
                            d={`M ${pos.x - 7} ${y - 16} A 7 6 0 0 1 ${pos.x + 7} ${y - 16}`}
                            fill="none"
                            stroke="var(--accent-gold)"
                            strokeWidth="1.3"
                          />
                          <circle cx={pos.x} cy={y - 17} r="1.3" fill="var(--accent-gold)" />
                        </g>
                      )}
                      {note.tuplet && (
                        <text
                          x={pos.x}
                          y={pos.stemUp ? y - 34 : y + 38}
                          textAnchor="middle"
                          fontSize="9.5"
                          fontStyle="italic"
                          fill="var(--accent-cyan)"
                        >
                          {note.tuplet.actual}
                        </text>
                      )}
                      {note.octaveShift && (
                        <text
                          x={pos.x}
                          y={note.octaveShift === 1 ? TREBLE_TOP - 10 : BASS_TOP + LINE_GAP * 4 + 16}
                          textAnchor="middle"
                          fontSize="9.5"
                          fontStyle="italic"
                          fill="var(--accent-cyan)"
                        >
                          {note.octaveShift === 1 ? '8va' : '8vb'}
                        </text>
                      )}
                      {note.ornament === 'trill' && (() => {
                        const oy = Math.min(
                          note.hand === 'right' ? TREBLE_TOP - 6 : BASS_TOP - 6,
                          pos.stemUp ? y - 36 : y - 24
                        );
                        return (
                          <text
                            x={pos.x}
                            y={oy}
                            textAnchor="middle"
                            fontSize="13"
                            fontStyle="italic"
                            fontFamily="Georgia, serif"
                            fontWeight="600"
                            fill="var(--accent-gold-bright)"
                          >
                            tr
                          </text>
                        );
                      })()}
                      {note.ornament === 'mordent' && (() => {
                        const oy = Math.min(
                          note.hand === 'right' ? TREBLE_TOP - 9 : BASS_TOP - 9,
                          pos.stemUp ? y - 38 : y - 26
                        );
                        return (
                          <g>
                            <path
                              d={`M ${pos.x - 5.5} ${oy + 1.5} C ${pos.x - 5.5} ${oy - 2.6}, ${pos.x - 1.4} ${oy - 2.6}, ${pos.x} ${oy} C ${pos.x + 1.4} ${oy + 2.6}, ${pos.x + 5.5} ${oy + 2.6}, ${pos.x + 5.5} ${oy - 1.5}`}
                              fill="none"
                              stroke="var(--accent-gold-bright)"
                              strokeWidth="1.4"
                              strokeLinecap="round"
                            />
                            <circle cx={pos.x - 5.2} cy={oy + 1.5} r="0.95" fill="var(--accent-gold-bright)" />
                            <circle cx={pos.x + 5.2} cy={oy - 1.5} r="0.95" fill="var(--accent-gold-bright)" />
                          </g>
                        );
                      })()}

                      {layout.showFingerNoteIds.has(note.id) &&
                        !dimmed &&
                        sightAid !== 'pure' &&
                        !note.tieStop &&
                        !note.grace &&
                        (() => {
                          const finger = note.fingering ?? autoFingerings.get(note.id);
                          if (!finger) return null;
                          const isNearActive =
                            isActive ||
                            note.measureIndex === playheadMeasure ||
                            note.measureIndex === playheadMeasure + 1;
                          const fingerY =
                            note.hand === 'right'
                              ? Math.min(TREBLE_TOP - 8, y - 14)
                              : Math.max(BASS_TOP + LINE_GAP * 4 + 16, y + 18);
                          return (
                            <text
                              x={pos.x}
                              y={fingerY}
                              textAnchor="middle"
                              fontSize={isActive ? '10.5' : '9'}
                              fontWeight={isActive ? '600' : '400'}
                              fill={
                                isActive
                                  ? note.hand === 'right'
                                    ? 'var(--accent-gold-bright)'
                                    : 'var(--accent-lh-bright)'
                                  : 'var(--text-secondary)'
                              }
                              opacity={sightAid === 'full' || isNearActive ? 0.88 : 0.42}
                              className="font-mono-num pointer-events-none"
                            >
                              {finger}
                            </text>
                          );
                        })()}

                      {note.dynamic && (
                        <text
                          x={pos.x - 4}
                          y={TREBLE_TOP + LINE_GAP * 4 + 34}
                          fontSize="12"
                          fontStyle="italic"
                          fontFamily="Georgia, serif"
                          fontWeight="600"
                          fill="var(--accent-gold)"
                          opacity="0.82"
                        >
                          {note.dynamic}
                        </text>
                      )}

                      {showNoteName && (
                        <text
                          x={pos.x}
                          y={note.hand === 'right' ? y + 16 : y - 12}
                          textAnchor="middle"
                          fontSize="9.5"
                          fontWeight="500"
                          fill={
                            isWrong
                              ? 'var(--accent-error)'
                              : note.hand === 'right'
                                ? 'var(--accent-gold-bright)'
                                : 'var(--accent-lh-bright)'
                          }
                          className="font-mono-num pointer-events-none"
                        >
                          {formatNoteLabel(note.step, note.octave, note.alter)}
                        </text>
                      )}
                    </g>
                  );
                })}

                {/* Contextual Theory Whisper Tags in this row */}
                {showTheoryDots &&
                  rowTheories.map(({ ann, idx }) => {
                    const mRect = layout.measureRects[ann.measureIndex];
                    if (!mRect) return null;
                    const isRead = readTheoryIds.includes(ann.id);
                    const label = ann.shortLabel || ann.badge.slice(0, 4);
                    const beatPos = ann.anchorBeat ?? ((idx * 1.37 + 0.8) % Math.max(1, beatsPerMeasure - 0.6));
                    const beatRatio = Math.min(0.8, Math.max(0.18, beatPos / beatsPerMeasure));
                    const cx = mRect.contentStartX + beatRatio * mRect.contentWidth;

                    const placement = ann.placement ?? (idx % 3 === 0 ? 'above' : idx % 3 === 1 ? 'between' : 'below');
                    const cy =
                      placement === 'above'
                        ? 20 + ((idx % 2) * 5 - 2)
                        : placement === 'between'
                          ? TREBLE_TOP + LINE_GAP * 4 + STAFF_GAP / 2 + ((idx % 3) - 1) * 4
                          : BASS_TOP + LINE_GAP * 4 + 26 + ((idx % 2) * 4);

                    const accent =
                      idx % 3 === 0
                        ? 'var(--accent-gold)'
                        : idx % 3 === 1
                          ? 'var(--accent-cyan)'
                          : 'var(--accent-lh)';

                    const tagW = Math.max(54, label.length * 11 + 22);
                    const tagH = 19;

                    return (
                      <g
                        key={ann.id}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onTheoryDotClick(ann);
                        }}
                        className="cursor-pointer transition-opacity duration-200 hover:opacity-100"
                        opacity={isPlaying ? 0.14 : isRead ? 0.52 : 0.94}
                      >
                        <g className="theory-star-float" style={{ animationDelay: `${-idx * 1.9}s` }}>
                          <rect
                            x={cx - tagW / 2}
                            y={cy - tagH / 2}
                            width={tagW}
                            height={tagH}
                            rx={4}
                            fill="var(--bg-elevated)"
                            fillOpacity={0.88}
                            stroke={accent}
                            strokeOpacity={isRead ? 0.25 : 0.48}
                            strokeWidth="0.8"
                          />
                          <circle
                            cx={cx - tagW / 2 + 8}
                            cy={cy}
                            r={2.2}
                            fill={accent}
                            opacity={isRead ? 0.45 : 0.95}
                          />
                          <text
                            x={cx + 4}
                            y={cy + 3.2}
                            textAnchor="middle"
                            fontSize="9.5"
                            fontWeight="500"
                            letterSpacing="0.03em"
                            fill={accent}
                          >
                            {label}
                          </text>
                        </g>
                        <title>{`乐理批注：${ann.title}`}</title>
                      </g>
                    );
                  })}
              </svg>
            );
          })}

          {/* Standalone GPU-Composited Dreamy Blurred Playhead + Trailing Light-Curtain */}
          <div
            ref={playheadDivRef}
            className="pointer-events-none absolute left-0 top-0 z-20"
            style={{
              height: `${playheadPixelHeight}px`,
              width: '1px',
              willChange: 'transform',
              contain: 'layout style',
            }}
          >
            {/* Wide soft trailing gradient light-curtain ("小尾巴渐变光幕") with feathered top/bottom */}
            <div
              className="absolute -right-[4px] top-0 h-full w-[48px]"
              style={{
                background:
                  'linear-gradient(to right, transparent 0%, var(--playhead-tail-mid) 34%, var(--playhead-tail-head) 82%, transparent 100%)',
                filter: 'blur(4px)',
                maskImage:
                  'linear-gradient(to bottom, transparent 0%, black 14%, black 86%, transparent 100%)',
                WebkitMaskImage:
                  'linear-gradient(to bottom, transparent 0%, black 14%, black 86%, transparent 100%)',
              }}
            />
            {/* Secondary inner warm mist ribbon right behind the beat */}
            <div
              className="absolute -right-[1px] top-0 h-full w-[22px]"
              style={{
                background:
                  'linear-gradient(to right, transparent 0%, var(--playhead-tail-head) 78%, transparent 100%)',
                filter: 'blur(2.5px)',
                maskImage:
                  'linear-gradient(to bottom, transparent 0%, black 10%, black 90%, transparent 100%)',
                WebkitMaskImage:
                  'linear-gradient(to bottom, transparent 0%, black 10%, black 90%, transparent 100%)',
              }}
            />
            {/* Softly blurred misty beam (zero sharp/crisp edge!) */}
            <div
              className="absolute -left-[4px] top-0 h-full w-[8px]"
              style={{
                background:
                  'linear-gradient(to bottom, transparent 0%, var(--playhead-core-top) 32%, var(--playhead-core-bot) 70%, transparent 100%)',
                filter: 'blur(3px)',
                opacity: 0.82,
              }}
            />
            {/* Soft misty starlight diamond halo + diffused core */}
            <div
              className="absolute -left-[8px] -top-[8px] h-[16px] w-[16px] rounded-full"
              style={{
                background:
                  'radial-gradient(circle, var(--playhead-halo) 0%, transparent 72%)',
                filter: 'blur(2px)',
              }}
            />
            <div
              className="absolute -left-[3.5px] -top-[3.5px] h-[7px] w-[7px] rotate-45"
              style={{
                backgroundColor: 'var(--accent-gold-bright)',
                filter: 'blur(0.7px)',
                opacity: 0.9,
              }}
            />
          </div>
        </div>
      </div>
    );
  })
);
