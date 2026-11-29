import { Hand, NoteEvent, ScoreData, TheoryAnnotation } from '../types/music';
import { midiToPitch } from './musicTheory';

/**
 * Zero-dependency Standard MIDI File (.mid / .midi) parser for piano practice.
 * Parses tracks, tempo, time signature, key signature, noteOn/noteOff durations,
 * quantizes cleanly into measures, and separates left/right hands.
 */

interface RawMidiNote {
  midi: number;
  startTick: number;
  endTick: number;
  trackIndex: number;
}

class ByteReader {
  private view: DataView;
  public pos = 0;

  constructor(buffer: ArrayBuffer) {
    this.view = new DataView(buffer);
  }

  get length(): number {
    return this.view.byteLength;
  }

  readUint8(): number {
    return this.view.getUint8(this.pos++);
  }

  readUint16(): number {
    const v = this.view.getUint16(this.pos);
    this.pos += 2;
    return v;
  }

  readUint32(): number {
    const v = this.view.getUint32(this.pos);
    this.pos += 4;
    return v;
  }

  readString(len: number): string {
    let out = '';
    for (let i = 0; i < len && this.pos < this.view.byteLength; i++) {
      out += String.fromCharCode(this.readUint8());
    }
    return out;
  }

  readVarLen(): number {
    let val = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.readUint8();
      val = (val << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) break;
    }
    return val;
  }
}

export function parseMidiBuffer(
  buffer: ArrayBuffer,
  fallbackMeta?: { title?: string; composer?: string; subtitle?: string }
): ScoreData {
  const reader = new ByteReader(buffer);
  const headerId = reader.readString(4);
  if (headerId !== 'MThd') {
    throw new Error('不是有效的标准 MIDI 文件（缺少 MThd 文件头）');
  }
  const headerLen = reader.readUint32();
  const format = reader.readUint16();
  const numTracks = reader.readUint16();
  const division = reader.readUint16();
  if (headerLen > 6) reader.pos += headerLen - 6;

  if (division & 0x8000) {
    throw new Error('暂不支持 SMPTE 时间码格式的 MIDI 文件');
  }
  const ppq = division || 480;

  let beats = 4;
  let beatType = 4;
  let keyFifths = 0;
  let defaultBpm = 96;
  let trackNameTitle = '';
  const rawNotes: RawMidiNote[] = [];
  const noteTracks = new Set<number>();

  for (let t = 0; t < numTracks && reader.pos < reader.length; t++) {
    const chunkId = reader.readString(4);
    const chunkLen = reader.readUint32();
    const chunkEnd = Math.min(reader.length, reader.pos + chunkLen);

    if (chunkId !== 'MTrk') {
      reader.pos = chunkEnd;
      continue;
    }

    let absTick = 0;
    let runningStatus = 0;
    const openNotes = new Map<number, { startTick: number }[]>();

    while (reader.pos < chunkEnd) {
      const delta = reader.readVarLen();
      absTick += delta;
      if (reader.pos >= chunkEnd) break;

      let status = reader.readUint8();
      if (status < 0x80) {
        reader.pos--;
        status = runningStatus;
      } else if (status < 0xf0) {
        runningStatus = status;
      }

      if (status === 0xff) {
        // Meta event
        const metaType = reader.readUint8();
        const metaLen = reader.readVarLen();
        const metaEnd = Math.min(chunkEnd, reader.pos + metaLen);
        if (metaType === 0x51 && metaLen === 3) {
          const usPerQuarter =
            (reader.readUint8() << 16) | (reader.readUint8() << 8) | reader.readUint8();
          if (usPerQuarter > 0) {
            defaultBpm = Math.max(40, Math.min(180, Math.round(60000000 / usPerQuarter)));
          }
        } else if (metaType === 0x58 && metaLen >= 2) {
          beats = reader.readUint8() || 4;
          beatType = Math.pow(2, reader.readUint8()) || 4;
        } else if (metaType === 0x59 && metaLen >= 1) {
          const sf = reader.readUint8();
          keyFifths = sf > 127 ? sf - 256 : sf;
        } else if (metaType === 0x03 && !trackNameTitle && metaLen > 0 && metaLen < 80) {
          trackNameTitle = reader.readString(metaLen).trim();
        }
        reader.pos = metaEnd;
      } else if (status === 0xf0 || status === 0xf7) {
        const sysexLen = reader.readVarLen();
        reader.pos = Math.min(chunkEnd, reader.pos + sysexLen);
      } else {
        const cmd = status & 0xf0;
        const ch = status & 0x0f;
        if (cmd === 0xc0 || cmd === 0xd0) {
          reader.readUint8(); // 1 data byte
        } else {
          const d1 = reader.readUint8();
          const d2 = reader.readUint8();
          if (ch === 9) continue; // skip percussion channel

          if (cmd === 0x90 && d2 > 0) {
            if (d1 >= 21 && d1 <= 108) {
              const stack = openNotes.get(d1) ?? [];
              stack.push({ startTick: absTick });
              openNotes.set(d1, stack);
              noteTracks.add(t);
            }
          } else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) {
            const stack = openNotes.get(d1);
            if (stack && stack.length > 0) {
              const first = stack.shift()!;
              rawNotes.push({
                midi: d1,
                startTick: first.startTick,
                endTick: Math.max(first.startTick + ppq / 4, absTick),
                trackIndex: t,
              });
            }
          }
        }
      }
    }

    reader.pos = chunkEnd;
  }

  if (rawNotes.length === 0) {
    throw new Error('未能从 MIDI 文件中解析出有效钢琴音符');
  }

  // Decide hand assignment: if exactly 2 melodic tracks exist (standard Format 1 piano MIDI),
  // compute average pitch per track: higher = right, lower = left. Otherwise split at Middle C (60).
  const activeTrackList = Array.from(noteTracks);
  const trackHandMap = new Map<number, Hand>();
  if (format === 1 && activeTrackList.length === 2) {
    const avg = (tr: number) => {
      const list = rawNotes.filter((n) => n.trackIndex === tr);
      return list.reduce((s, n) => s + n.midi, 0) / Math.max(1, list.length);
    };
    const [t0, t1] = activeTrackList;
    if (avg(t0) >= avg(t1)) {
      trackHandMap.set(t0, 'right');
      trackHandMap.set(t1, 'left');
    } else {
      trackHandMap.set(t0, 'left');
      trackHandMap.set(t1, 'right');
    }
  }

  const beatsPerMeasure = beats * (4 / beatType);
  // Quantize to 16th-note grid (0.25 quarter beats)
  const quantize = (q: number) => Math.round(q * 4) / 4;

  const seen = new Set<string>();
  const notes: NoteEvent[] = [];
  let counter = 0;

  rawNotes
    .sort((a, b) => a.startTick - b.startTick)
    .forEach((rn) => {
      const startQ = quantize(rn.startTick / ppq);
      const rawDurQ = quantize((rn.endTick - rn.startTick) / ppq);
      const durQ = Math.max(0.25, Math.min(4, rawDurQ || 0.5));
      const measureIndex = Math.floor(startQ / beatsPerMeasure + 1e-6);
      const beat = Number((startQ - measureIndex * beatsPerMeasure).toFixed(3));
      const hand: Hand = trackHandMap.get(rn.trackIndex) ?? (rn.midi >= 60 ? 'right' : 'left');

      const dedupKey = `${hand}:${measureIndex}:${beat}:${rn.midi}`;
      if (seen.has(dedupKey)) return;
      seen.add(dedupKey);

      const { step, octave, alter } = midiToPitch(rn.midi);
      notes.push({
        id: `mid-${counter++}`,
        midi: rn.midi,
        step,
        alter,
        octave,
        hand,
        measureIndex,
        beat,
        duration: durQ,
        accidentalVisible: alter !== 0 || undefined,
      });
    });

  const maxMeasure = notes.reduce((acc, n) => Math.max(acc, n.measureIndex), 0);
  const measureCount = maxMeasure + 1;
  const title = fallbackMeta?.title || trackNameTitle || '导入 MIDI 钢琴曲';
  const composer = fallbackMeta?.composer || 'MIDI 导入';

  const theoryAnnotations: TheoryAnnotation[] = [
    {
      id: `mid-theory-intro`,
      measureIndex: 0,
      anchorBeat: 1.0,
      placement: 'above',
      shortLabel: 'MIDI 提示',
      category: 'form',
      badge: 'MIDI 自动分谱',
      title: `${title}（共 ${measureCount} 小节）`,
      summary: `已从 MIDI 文件自动解析 ${measureCount} 小节、${notes.length} 个音符并完成左右手分配。MIDI 音高与节奏精确，可直接用于识谱、分手与节拍练习。`,
      practiceTip: '如果曲速偏快，可在右下角「练琴调节」调低 BPM 并选定 4 小节循环精练。',
    },
  ];

  return {
    id: `mid-${Date.now()}`,
    title,
    subtitle: fallbackMeta?.subtitle || `${measureCount} 小节 · MIDI 导入`,
    composer,
    levelTag: 'MIDI 乐谱',
    keyFifths,
    timeSignature: { beats, beatType },
    defaultBpm,
    measureCount,
    notes,
    theoryAnnotations,
  };
}
