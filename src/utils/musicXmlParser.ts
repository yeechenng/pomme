import { Hand, NoteEvent, PitchStep, ScoreData, TheoryAnnotation } from '../types/music';
import { pitchToMidi } from './musicTheory';

/**
 * Parses a standard .musicxml / .xml or compressed .mxl file into ScoreData,
 * lazy-loading JSZip only when a compressed .mxl archive is actually imported.
 */
export async function parseMusicXmlFile(file: File): Promise<ScoreData> {
  let xmlText = '';
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith('.mxl')) {
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(file);
    let rootFilePath: string | null = null;
    const containerFile = zip.file('META-INF/container.xml');
    if (containerFile) {
      const containerXml = await containerFile.async('text');
      const parser = new DOMParser();
      const doc = parser.parseFromString(containerXml, 'application/xml');
      const rootfile = doc.querySelector('rootfile');
      rootFilePath = rootfile?.getAttribute('full-path') ?? null;
    }
    if (!rootFilePath) {
      const candidate = Object.keys(zip.files).find(
        (name) => (name.endsWith('.xml') || name.endsWith('.musicxml')) && !name.startsWith('META-INF/')
      );
      rootFilePath = candidate ?? null;
    }
    if (!rootFilePath || !zip.file(rootFilePath)) {
      throw new Error('压缩乐谱 (.mxl) 中未找到有效的 MusicXML 文件');
    }
    xmlText = await zip.file(rootFilePath)!.async('text');
  } else {
    xmlText = await file.text();
  }

  return parseMusicXmlString(xmlText, file.name.replace(/\.(musicxml|xml|mxl)$/i, ''));
}

export function parseMusicXmlString(xmlText: string, fallbackTitle = '导入曲谱'): ScoreData {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    throw new Error('MusicXML 文件格式解析失败，请确认文件完整。');
  }

  const title =
    doc.querySelector('work > work-title')?.textContent?.trim() ||
    doc.querySelector('movement-title')?.textContent?.trim() ||
    fallbackTitle;
  const composer =
    doc.querySelector('identification > creator[type="composer"]')?.textContent?.trim() ||
    '自定义导入乐谱';

  const parts = Array.from(doc.querySelectorAll('part'));
  if (parts.length === 0) {
    throw new Error('乐谱中未找到声部数据');
  }

  const firstPart = parts[0];
  const measures = Array.from(firstPart.querySelectorAll('measure'));
  let divisions = 1;
  let keyFifths = 0;
  let beats = 4;
  let beatType = 4;
  let defaultBpm = 92;

  const soundTempo = doc.querySelector('sound[tempo]')?.getAttribute('tempo');
  if (soundTempo && !Number.isNaN(Number(soundTempo))) {
    defaultBpm = Math.max(40, Math.min(200, Math.round(Number(soundTempo))));
  }

  const notes: NoteEvent[] = [];
  let noteCounter = 0;
  let pendingDynamic: string | undefined;
  const activeOctaveShift: Record<Hand, 1 | -1 | undefined> = {
    right: undefined,
    left: undefined,
  };

  measures.forEach((measureEl, measureIndex) => {
    const attrEl = measureEl.querySelector('attributes');
    if (attrEl) {
      const divText = attrEl.querySelector('divisions')?.textContent;
      if (divText) divisions = Math.max(1, parseInt(divText, 10));

      const fifthsText = attrEl.querySelector('key > fifths')?.textContent;
      if (fifthsText !== undefined && fifthsText !== null) {
        keyFifths = parseInt(fifthsText, 10) || 0;
      }

      const beatsText = attrEl.querySelector('time > beats')?.textContent;
      const beatTypeText = attrEl.querySelector('time > beat-type')?.textContent;
      if (beatsText && beatTypeText) {
        beats = parseInt(beatsText, 10) || 4;
        beatType = parseInt(beatTypeText, 10) || 4;
      }
    }

    let cursorDiv = 0;
    let lastNoteStartDiv = 0;

    Array.from(measureEl.children).forEach((child) => {
      const tag = child.tagName.toLowerCase();

      if (tag === 'direction') {
        const dynEl = child.querySelector('direction-type > dynamics');
        if (dynEl && dynEl.firstElementChild) {
          pendingDynamic = dynEl.firstElementChild.tagName.toLowerCase();
        }
        const octShiftEl = child.querySelector('direction-type > octave-shift');
        if (octShiftEl) {
          const shiftType = octShiftEl.getAttribute('type');
          const staffText = child.querySelector('staff')?.textContent?.trim();
          const targetHand: Hand = staffText === '2' ? 'left' : 'right';
          if (shiftType === 'down') {
            // MusicXML "down" means written an octave lower -> sounding 8va (up)
            activeOctaveShift[targetHand] = 1;
          } else if (shiftType === 'up') {
            // MusicXML "up" means written an octave higher -> sounding 8vb (down)
            activeOctaveShift[targetHand] = -1;
          } else if (shiftType === 'stop') {
            activeOctaveShift[targetHand] = undefined;
          }
        }
        return;
      }

      if (tag === 'backup') {
        const dur = parseInt(child.querySelector('duration')?.textContent || '0', 10);
        cursorDiv = Math.max(0, cursorDiv - dur);
        return;
      }
      if (tag === 'forward') {
        const dur = parseInt(child.querySelector('duration')?.textContent || '0', 10);
        cursorDiv += dur;
        return;
      }
      if (tag !== 'note') return;

      const isChord = child.querySelector('chord') !== null;
      const isRest = child.querySelector('rest') !== null;
      const isGrace = child.querySelector('grace') !== null;
      const durDiv = parseInt(child.querySelector('duration')?.textContent || '0', 10);

      const startDiv = isChord ? lastNoteStartDiv : cursorDiv;
      if (!isChord && !isGrace) {
        lastNoteStartDiv = cursorDiv;
        cursorDiv += durDiv;
      }

      if (isRest || (!isGrace && durDiv <= 0)) return;

      const pitchEl = child.querySelector('pitch');
      if (!pitchEl) return;

      const step = (pitchEl.querySelector('step')?.textContent?.trim() || 'C') as PitchStep;
      const alterVal = parseInt(pitchEl.querySelector('alter')?.textContent || '0', 10);
      const alter: -1 | 0 | 1 = alterVal > 0 ? 1 : alterVal < 0 ? -1 : 0;
      const octave = parseInt(pitchEl.querySelector('octave')?.textContent || '4', 10);
      const staffText = child.querySelector('staff')?.textContent?.trim();
      const midi = pitchToMidi(step, octave, alter);

      const hand: Hand =
        staffText === '2' ? 'left' : staffText === '1' ? 'right' : midi < 60 ? 'left' : 'right';

      const fingeringText = child.querySelector('notations > technical > fingering')?.textContent?.trim();
      const fingering = fingeringText ? parseInt(fingeringText, 10) : undefined;
      const accidentalEl = child.querySelector('accidental');

      // Ties
      const tieEls = Array.from(child.querySelectorAll('tie'));
      const tieStart = tieEls.some((t) => t.getAttribute('type') === 'start');
      const tieStop = tieEls.some((t) => t.getAttribute('type') === 'stop');

      // Articulations & Ornaments
      const hasStaccato = child.querySelector('notations > articulations > staccato') !== null;
      const hasTenuto = child.querySelector('notations > articulations > tenuto') !== null;
      const hasTrill = child.querySelector('notations > ornaments > trill-mark') !== null;
      const hasMordent =
        child.querySelector('notations > ornaments > turn') !== null ||
        child.querySelector('notations > ornaments > mordent') !== null ||
        child.querySelector('notations > ornaments > inverted-mordent') !== null;
      const hasArpeggio = child.querySelector('notations > arpeggiate') !== null;
      const hasFermata = child.querySelector('notations > fermata') !== null;

      let ornament: NoteEvent['ornament'];
      if (hasTrill) ornament = 'trill';
      else if (hasMordent) ornament = 'mordent';
      else if (hasStaccato) ornament = 'staccato';

      // Tuplets
      let tuplet: NoteEvent['tuplet'];
      const tmEl = child.querySelector('time-modification');
      if (tmEl) {
        const actual = parseInt(tmEl.querySelector('actual-notes')?.textContent || '0', 10);
        const normal = parseInt(tmEl.querySelector('normal-notes')?.textContent || '0', 10);
        if (actual > 0 && normal > 0) {
          tuplet = { actual, normal };
        }
      }

      const rawBeat = Number((startDiv / divisions).toFixed(3));
      const beat = isGrace ? Math.max(0, Number((rawBeat - 0.14).toFixed(3))) : rawBeat;
      const duration = isGrace
        ? 0.25
        : Math.max(0.125, Number((durDiv / divisions).toFixed(3)));

      const dynamic = pendingDynamic;
      if (!isChord && pendingDynamic) pendingDynamic = undefined;

      notes.push({
        id: `imp-${noteCounter++}`,
        midi,
        step,
        alter,
        octave,
        hand,
        measureIndex,
        beat,
        duration,
        fingering: fingering && fingering >= 1 && fingering <= 5 ? fingering : undefined,
        ornament,
        accidentalVisible: Boolean(accidentalEl),
        dynamic,
        grace: isGrace || undefined,
        tieStart: tieStart || undefined,
        tieStop: tieStop || undefined,
        arpeggio: hasArpeggio || undefined,
        tenuto: hasTenuto || undefined,
        fermata: hasFermata || undefined,
        tuplet,
        octaveShift: activeOctaveShift[hand],
      });
    });
  });

  if (notes.length === 0) {
    throw new Error('未能从该 MusicXML 文件中提取到有效音符');
  }

  const theoryAnnotations: TheoryAnnotation[] = [
    {
      id: `imp-theory-start`,
      measureIndex: 0,
      anchorBeat: 1.5,
      placement: 'above',
      shortLabel: '练琴建议',
      category: 'form',
      badge: '导入曲谱 · 练习建议',
      title: '先分节慢练，再合手提速',
      summary: `已成功解析共 ${measures.length} 小节、${notes.length} 个音符（完整支持延音线、倚音、装饰音、琶音、连音、强弱与高低八度记号）。`,
      practiceTip: '建议先点右下角“练琴调节”框选前 4 小节，单手慢练熟悉后再合手跟节拍器。',
    },
  ];

  return {
    id: `imported-${Date.now()}`,
    title,
    subtitle: `${measures.length} 小节 · MusicXML 自定义导入`,
    composer,
    levelTag: '自定义曲库',
    keyFifths,
    timeSignature: { beats, beatType },
    defaultBpm,
    measureCount: measures.length,
    notes,
    theoryAnnotations,
  };
}
