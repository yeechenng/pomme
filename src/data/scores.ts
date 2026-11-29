import { Hand, NoteEvent, PitchStep, ScoreData } from '../types/music';
import { pitchToMidi } from '../utils/musicTheory';
import { SCARLATTI_K326_URTEXT_NOTES } from './scarlattiK326Urtext';

type RawNote = [
  hand: Hand,
  measure: number,
  beat: number,
  pitch: string,
  duration: number,
  fingering?: number,
  ornament?: 'trill' | 'mordent' | 'staccato',
  dynamic?: string
];

function parsePitch(p: string): { step: PitchStep; alter: -1 | 0 | 1; octave: number; midi: number } {
  const m = p.match(/^([A-G])([#b]?)(\d)$/);
  if (!m) {
    throw new Error(`Invalid pitch: ${p}`);
  }
  const step = m[1] as PitchStep;
  const alter: -1 | 0 | 1 = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  const octave = parseInt(m[3], 10);
  return { step, alter, octave, midi: pitchToMidi(step, octave, alter) };
}

function buildNotes(raw: RawNote[], prefix: string): NoteEvent[] {
  return raw.map((item, idx) => {
    const [hand, measure, beat, pitch, duration, fingering, ornament, dynamic] = item;
    const { step, alter, octave, midi } = parsePitch(pitch);
    return {
      id: `${prefix}-${idx}`,
      midi,
      step,
      alter,
      octave,
      hand,
      measureIndex: measure - 1,
      beat,
      duration,
      fingering,
      ornament,
      accidentalVisible: alter !== 0,
      dynamic,
    };
  });
}

/**
 * Domenico Scarlatti — Sonata in C Major, K. 326 (L. 201)
 * Authentic Urtext 74-measure score (2/2 Alla Breve, IMSLP Longo Ricordi edition)
 */
export const SCARLATTI_K326: ScoreData = {
  id: 'scarlatti-k326',
  title: 'C 大调奏鸣曲',
  subtitle: 'Sonata in C Major, K. 326 (L. 201) · 原版全曲 74 小节',
  composer: 'Domenico Scarlatti',
  levelTag: '中国音协 9 级 · IMSLP 原版全曲',
  keyFifths: 0,
  timeSignature: { beats: 2, beatType: 2 },
  defaultBpm: 72, // half-note BPM (Urtext Allegro = 104, 72 is comfortable rebuilding tempo)
  measureCount: 74,
  notes: SCARLATTI_K326_URTEXT_NOTES,
  theoryAnnotations: [
    {
      id: 'sc-urtext-1',
      measureIndex: 0,
      endMeasureIndex: 3,
      anchorBeat: 2.0,
      placement: 'above',
      shortLabel: '模仿对位',
      category: 'form',
      badge: '巴洛克复调 · 3级衔接',
      title: '两声部“一问一答”的模仿开篇',
      summary:
        '前 3 小节右手独奏明亮的 C6–G5 号角与两八度下行音阶，第 4 小节左手立刻模仿同样的 C3–G2 主题进入，右手同时跃上 G5 接颤音。这种像对话一样的写法叫“模仿对位”，是斯卡拉蒂最迷人的灵气所在。',
      practiceTip: '先单独用“右手模式”把第 1–4 小节两八度下行音阶的穿指练顺，第 4 小节从 E3 跳到 G5 时视线提前落到高音 G5。',
      demoNotes: [
        { midi: 84, delayMs: 0, durationMs: 320 },
        { midi: 79, delayMs: 360, durationMs: 320 },
        { midi: 76, delayMs: 720, durationMs: 260 },
        { midi: 74, delayMs: 1000, durationMs: 120 },
        { midi: 72, delayMs: 1140, durationMs: 120 },
        { midi: 71, delayMs: 1280, durationMs: 120 },
      ],
    },
    {
      id: 'sc-urtext-2',
      measureIndex: 11,
      endMeasureIndex: 13,
      anchorBeat: 1.6,
      placement: 'between',
      shortLabel: '延音与双音',
      category: 'rhythm',
      badge: '延音线识别',
      title: '第 12、14 小节的延音线与双手交错',
      summary:
        '第 12 小节右手三度双音 <C5 E5> 通过延音线连到后半拍，不需要重新敲击 E5，直接顺着 D5–C5–B4 接下去；同时左手在下方呼应旋律，形成丰满的织体。',
      practiceTip: '锁定第 11–14 小节循环，先分手听清左右手各自的旋律线条，再慢速合手。',
    },
    {
      id: 'sc-urtext-3',
      measureIndex: 14,
      endMeasureIndex: 16,
      anchorBeat: 2.4,
      placement: 'above',
      shortLabel: '转 G 大调',
      category: 'harmony',
      badge: '和声转调 · 轻松懂',
      title: '第 15 小节 ♯F 登场：走向属调 G 大调',
      summary:
        '全曲原本是无升降号的 C 大调，第 15 小节右手出现 F#5，第 16 小节通过优雅的前倚音加颤音（D5→C5 tr）稳稳落进第 17 小节的 G 大调，为前半段拉开更明亮的色彩。',
      practiceTip: '注意第 16 小节有小倚音 D5 接颤音 C5，我们的引擎已支持自然弹奏倚音与颤音。',
      demoNotes: [
        { midi: 72, delayMs: 0, durationMs: 150 },
        { midi: 76, delayMs: 160, durationMs: 150 },
        { midi: 78, delayMs: 320, durationMs: 170 },
        { midi: 79, delayMs: 500, durationMs: 320 },
      ],
    },
    {
      id: 'sc-urtext-4',
      measureIndex: 18,
      endMeasureIndex: 21,
      anchorBeat: 2.2,
      placement: 'above',
      shortLabel: '长颤音织体',
      category: 'ornament',
      badge: '9 级核心亮点',
      title: '第 19–20 小节：两小节长颤音配左手灵动跑动',
      summary:
        '第 19–20 小节（以及第 26–27 小节再现）是这首奏鸣曲最经典的高光：右手在高音 G5 上保持明亮轻巧的长颤音，左手在下方弹奏灵动的八分音符分解音型，随后双手一起下行收束。',
      practiceTip: '复建初期可以先把右手 G5 当长音按稳，专心练熟左手第 19–23 小节的跳进与音程，熟练后再把右手颤音加上去！',
    },
    {
      id: 'sc-urtext-5',
      measureIndex: 30,
      endMeasureIndex: 37,
      anchorBeat: 2.1,
      placement: 'above',
      shortLabel: '阶梯上行',
      category: 'form',
      badge: 'A 段尾声结构',
      title: '三次阶梯跃升（G5 → B5 → D6）与 A 段收束',
      summary:
        '第 31、33、35 小节三次推进，高音像爬台阶一样逐级跃升到 G5、B5、D6（上加二线之上），配以清脆波音，最后在第 38 小节稳稳收束于 G 大调，完成整首二段体的 A 段。',
      practiceTip: '记住“G5 → B5 → D6”这三个落点音（恰好组成一个 G 大三和弦），这一长段背谱效率会立刻翻倍。',
      demoNotes: [
        { midi: 79, delayMs: 0, durationMs: 260 },
        { midi: 83, delayMs: 320, durationMs: 260 },
        { midi: 86, delayMs: 640, durationMs: 380 },
      ],
    },
    {
      id: 'sc-urtext-6',
      measureIndex: 38,
      endMeasureIndex: 43,
      anchorBeat: 2.2,
      placement: 'between',
      shortLabel: 'B 段半音色彩',
      category: 'harmony',
      badge: '情绪转折 · 多声部',
      title: '第 39–43 小节：接连出现的临时升号与声部对位',
      summary:
        'B 段一开始（第 39 小节）就用 C#5、G#4、D#5 等临时升号制造紧凑的半音推动力，经过 d 小调、a 小调与 e 小调的细腻游走，色彩比 A 段丰富得多。',
      practiceTip: '开启“智能扶手”，遇到陌生黑键和双声部时放慢速度，把第 39–44 小节单独循环吃透。',
    },
    {
      id: 'sc-urtext-7',
      measureIndex: 51,
      endMeasureIndex: 55,
      anchorBeat: 2.0,
      placement: 'above',
      shortLabel: 'a 小调呼应',
      category: 'form',
      badge: '曲式对称之美',
      title: '第 52–56 小节：a 小调长颤音与回归 C 大调',
      summary:
        '这里与 A 段第 19 小节遥相呼应，只是换到了略带银蓝忧郁的 a 小调（A5 长颤音），随后第 56 小节右手用一条顺畅的八分音符下行音阶，把音乐自然引回熟悉的 C 大调。',
      practiceTip: '注意第 56 小节全白键下行，一口气连贯流向第 57 小节的新乐句。',
    },
    {
      id: 'sc-urtext-8',
      measureIndex: 65,
      endMeasureIndex: 73,
      anchorBeat: 2.0,
      placement: 'between',
      shortLabel: '终曲华彩',
      category: 'ornament',
      badge: '9 级辉煌收尾',
      title: '第 66–74 小节：C6 长颤音与终曲双颤音收尾',
      summary:
        '第 66–67 小节在明亮的 C6 上奏响最后一次长颤音，紧接着第 71–72 小节两次重复的“琶音 + 倚音颤音”把欢快气氛推至顶点，第 74 小节双手干脆落回 C5/C2 完美收官。',
      practiceTip: '第 71–74 小节可以设成最后 4 小节循环，把速度逐步推到原速感受音乐会级的痛快收尾。',
      demoNotes: [
        { midi: 72, delayMs: 0, durationMs: 140 },
        { midi: 79, delayMs: 150, durationMs: 140 },
        { midi: 76, delayMs: 300, durationMs: 140 },
        { midi: 72, delayMs: 450, durationMs: 140 },
        { midi: 81, delayMs: 600, durationMs: 220 },
        { midi: 83, delayMs: 850, durationMs: 180 },
        { midi: 84, delayMs: 1060, durationMs: 420 },
      ],
    },
  ],
};

/**
 * Secondary built-in piece: 3-Grade Warmup Etude for daily rebuilding
 */
const warmupRaw: RawNote[] = [
  ['right', 1, 0, 'C4', 0.5, 1, undefined, 'mp'],
  ['right', 1, 0.5, 'D4', 0.5, 2],
  ['right', 1, 1, 'E4', 0.5, 3],
  ['right', 1, 1.5, 'F4', 0.5, 1],
  ['right', 1, 2, 'G4', 0.5, 2],
  ['right', 1, 2.5, 'A4', 0.5, 3],
  ['right', 1, 3, 'B4', 0.5, 4],
  ['right', 1, 3.5, 'C5', 0.5, 5],
  ['left', 1, 0, 'C3', 2, 5],
  ['left', 1, 2, 'G3', 2, 1],

  ['right', 2, 0, 'C5', 0.5, 5],
  ['right', 2, 0.5, 'B4', 0.5, 4],
  ['right', 2, 1, 'A4', 0.5, 3],
  ['right', 2, 1.5, 'G4', 0.5, 2],
  ['right', 2, 2, 'F4', 0.5, 1],
  ['right', 2, 2.5, 'E4', 0.5, 3],
  ['right', 2, 3, 'D4', 0.5, 2],
  ['right', 2, 3.5, 'C4', 0.5, 1],
  ['left', 2, 0, 'F3', 2, 2],
  ['left', 2, 2, 'G3', 2, 1],

  ['right', 3, 0, 'E4', 1, 1],
  ['right', 3, 1, 'G4', 1, 2],
  ['right', 3, 2, 'C5', 1, 4],
  ['right', 3, 3, 'E5', 1, 5],
  ['left', 3, 0, 'C3', 1, 5],
  ['left', 3, 1, 'G3', 1, 2],
  ['left', 3, 2, 'E3', 1, 3],
  ['left', 3, 3, 'G3', 1, 1],

  ['right', 4, 0, 'D5', 1, 4],
  ['right', 4, 1, 'B4', 1, 2],
  ['right', 4, 2, 'G4', 1, 1],
  ['right', 4, 3, 'C5', 1, 3],
  ['left', 4, 0, 'G2', 1, 5],
  ['left', 4, 1, 'D3', 1, 2],
  ['left', 4, 2, 'G3', 1, 1],
  ['left', 4, 3, 'C3', 1, 5],
];

export const WARMUP_ETUDE: ScoreData = {
  id: 'rebuilding-warmup-c',
  title: '每日复建热身 · C 大调音阶与琶音',
  subtitle: 'Daily Rebuilding Study · 手指唤醒与双手配合',
  composer: 'Lumina Studio',
  levelTag: '3 级热身 · 1 分钟唤醒手感',
  keyFifths: 0,
  timeSignature: { beats: 4, beatType: 4 },
  defaultBpm: 80,
  measureCount: 4,
  notes: buildNotes(warmupRaw, 'warm'),
  theoryAnnotations: [
    {
      id: 'warm-1',
      measureIndex: 0,
      anchorBeat: 1.5,
      placement: 'above',
      shortLabel: '穿指法',
      category: 'technique',
      badge: '复建基础 · 穿指法',
      title: '右手上行穿指（3 指后转 1 指）',
      summary:
        '弹 C-D-E-F 时，大拇指（1 指）在 3 指弹 E4 的瞬间就提前轻柔地向掌心下准备，过渡到 F4 时手腕保持水平不耸肩，这是所有快速音阶流畅的基础。',
      practiceTip: '先用“识谱”模式慢弹一遍找回键距，再切到“节拍”模式配合节拍器均匀推速。',
      demoNotes: [
        { midi: 60, delayMs: 0, durationMs: 200 },
        { midi: 62, delayMs: 220, durationMs: 200 },
        { midi: 64, delayMs: 440, durationMs: 200 },
        { midi: 65, delayMs: 660, durationMs: 260 },
      ],
    },
  ],
};

export const BUILTIN_SCORES: ScoreData[] = [SCARLATTI_K326, WARMUP_ETUDE];
