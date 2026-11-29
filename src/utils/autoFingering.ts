import { Hand, NoteEvent } from '../types/music';
import { isBlackKey } from './musicTheory';

/**
 * Ergonomic automatic piano fingering generator (1–5) for scores without explicit fingerings.
 * Applies classical hand-position principles:
 * - Preserves any explicit fingering already in the score.
 * - Handles chords by span (RH low->high: 1..5; LH high->low: 1..5).
 * - Handles stepwise scales with thumb-under / cross-over, avoiding thumb (1) on black keys.
 * - Alternates fingers gently on repeated notes.
 */

function assignChordFingerings(notes: NoteEvent[], hand: Hand): Map<string, number> {
  const result = new Map<string, number>();
  const sorted = [...notes].sort((a, b) => a.midi - b.midi);
  const n = sorted.length;
  if (n === 0) return result;

  if (n === 2) {
    const span = sorted[1].midi - sorted[0].midi;
    if (hand === 'right') {
      if (span <= 2) {
        result.set(sorted[0].id, 1);
        result.set(sorted[1].id, 2);
      } else if (span <= 4) {
        result.set(sorted[0].id, isBlackKey(sorted[0].midi) ? 2 : 1);
        result.set(sorted[1].id, isBlackKey(sorted[0].midi) ? 4 : 3);
      } else if (span <= 7) {
        result.set(sorted[0].id, 1);
        result.set(sorted[1].id, 4);
      } else {
        result.set(sorted[0].id, 1);
        result.set(sorted[1].id, 5);
      }
    } else {
      if (span <= 2) {
        result.set(sorted[0].id, 2);
        result.set(sorted[1].id, 1);
      } else if (span <= 4) {
        result.set(sorted[0].id, isBlackKey(sorted[1].midi) ? 4 : 3);
        result.set(sorted[1].id, isBlackKey(sorted[1].midi) ? 2 : 1);
      } else if (span <= 7) {
        result.set(sorted[0].id, 4);
        result.set(sorted[1].id, 1);
      } else {
        result.set(sorted[0].id, 5);
        result.set(sorted[1].id, 1);
      }
    }
    return result;
  }

  if (n === 3) {
    const fingers = hand === 'right' ? [1, 3, 5] : [5, 3, 1];
    sorted.forEach((note, idx) => result.set(note.id, fingers[idx]));
    return result;
  }

  // 4+ note chords: spread 1..5 proportionally
  const rhPool = n === 4 ? [1, 2, 3, 5] : [1, 2, 3, 4, 5];
  const lhPool = n === 4 ? [5, 3, 2, 1] : [5, 4, 3, 2, 1];
  const pool = hand === 'right' ? rhPool : lhPool;
  sorted.forEach((note, idx) => {
    const f = pool[Math.min(pool.length - 1, idx)];
    result.set(note.id, f);
  });
  return result;
}

export function computeAutoFingerings(notes: NoteEvent[]): Map<string, number> {
  const map = new Map<string, number>();

  (['right', 'left'] as const).forEach((hand) => {
    const handNotes = notes
      .filter((n) => n.hand === hand && !n.tieStop)
      .sort((a, b) =>
        a.measureIndex !== b.measureIndex
          ? a.measureIndex - b.measureIndex
          : a.beat !== b.beat
            ? a.beat - b.beat
            : a.midi - b.midi
      );

    // Group simultaneous notes at the same measure+beat
    const groups: NoteEvent[][] = [];
    for (const note of handNotes) {
      const last = groups[groups.length - 1];
      if (
        last &&
        last[0].measureIndex === note.measureIndex &&
        Math.abs(last[0].beat - note.beat) < 0.03
      ) {
        last.push(note);
      } else {
        groups.push([note]);
      }
    }

    let prevMidi: number | null = null;
    let prevFinger = hand === 'right' ? 3 : 3;

    for (let gIdx = 0; gIdx < groups.length; gIdx++) {
      const group = groups[gIdx];
      const nextGroup = groups[gIdx + 1];
      const nextMidi = nextGroup ? nextGroup[0].midi : null;

      if (group.length > 1) {
        const chordF = assignChordFingerings(group, hand);
        group.forEach((n) => {
          const f = n.fingering ?? chordF.get(n.id) ?? 3;
          map.set(n.id, f);
        });
        const anchor = hand === 'right' ? group[group.length - 1] : group[0];
        prevMidi = anchor.midi;
        prevFinger = map.get(anchor.id) ?? 3;
        continue;
      }

      const note = group[0];
      if (note.fingering) {
        map.set(note.id, note.fingering);
        prevMidi = note.midi;
        prevFinger = note.fingering;
        continue;
      }

      const black = isBlackKey(note.midi);
      let finger = 3;

      if (prevMidi === null) {
        // Opening note: look ahead to pick comfortable starting finger
        if (nextMidi !== null) {
          const diff = nextMidi - note.midi;
          if (hand === 'right') {
            finger = diff > 4 ? 1 : diff < -4 ? 5 : diff > 0 ? (black ? 2 : 1) : diff < 0 ? 4 : 3;
          } else {
            finger = diff < -4 ? 1 : diff > 4 ? 5 : diff < 0 ? (black ? 2 : 1) : diff > 0 ? 4 : 3;
          }
        } else {
          finger = 3;
        }
      } else {
        const delta = note.midi - prevMidi;
        // For RH, moving UP increases finger (1->5); for LH, moving DOWN increases finger (1->5)
        const dirDelta = hand === 'right' ? delta : -delta;

        if (delta === 0) {
          // Repeated note: gentle Baroque finger alternation (3->2->1)
          finger = prevFinger === 3 ? 2 : prevFinger === 2 ? 1 : 3;
          if (black && finger === 1) finger = 2;
        } else if (dirDelta > 0) {
          // Moving toward pinky (ascending RH / descending LH)
          if (dirDelta <= 2) {
            // Stepwise
            if (prevFinger < 5) {
              // Check if we're in a longer run -> thumb under after 3rd finger!
              const continues =
                nextMidi !== null && (hand === 'right' ? nextMidi > note.midi : nextMidi < note.midi);
              if (prevFinger === 3 && continues && !black) {
                finger = 1;
              } else {
                finger = prevFinger + 1;
              }
            } else {
              finger = black ? 2 : 1;
            }
          } else if (dirDelta <= 4) {
            // Third
            finger = Math.min(5, prevFinger + 2);
            if (prevFinger >= 4) finger = black ? 3 : 2;
          } else if (dirDelta <= 7) {
            // Fourth/Fifth
            finger = Math.min(5, prevFinger + 3);
            if (prevFinger >= 3) finger = 5;
          } else {
            // Large leap toward pinky
            finger = 5;
          }
        } else {
          // Moving toward thumb (descending RH / ascending LH)
          const absD = Math.abs(dirDelta);
          if (absD <= 2) {
            if (prevFinger > 1) {
              const cand = prevFinger - 1;
              finger = cand === 1 && black ? 2 : cand;
            } else {
              // Cross 3 over thumb
              finger = 3;
            }
          } else if (absD <= 4) {
            finger = Math.max(black ? 2 : 1, prevFinger - 2);
            if (prevFinger <= 2) finger = 3;
          } else if (absD <= 7) {
            finger = black ? 2 : 1;
          } else {
            // Large leap toward thumb
            finger = black ? 2 : 1;
          }
        }
      }

      finger = Math.max(1, Math.min(5, finger));
      map.set(note.id, finger);
      prevMidi = note.midi;
      prevFinger = finger;
    }
  });

  return map;
}
