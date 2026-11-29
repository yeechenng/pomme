import React, { useMemo } from 'react';
import { isBlackKey } from '../utils/musicTheory';

interface PianoKeyboard88Props {
  pressedMidis: Map<number, 'right' | 'left'>;
  targetRightMidis: Set<number>;
  targetLeftMidis: Set<number>;
  wrongMidis: Set<number>;
  targetFingerByMidi?: Map<number, number>;
  onKeyDown: (midi: number) => void;
  onKeyUp: (midi: number) => void;
}

interface KeyDef {
  midi: number;
  black: boolean;
  whiteIndex: number;
  label?: string;
  isMiddleC?: boolean;
}

const FIRST_MIDI = 21; // A0
const LAST_MIDI = 108; // C8

// Serene palette: Right = soft pale yellow, Left = soft pale blue, Wrong = bright feathered red
const WHITE_KEY_STYLE = {
  right: {
    wash: 'linear-gradient(180deg, rgba(254, 243, 185, 0.42) 0%, rgba(254, 240, 158, 0.86) 56%, rgba(253, 230, 138, 0.82) 100%)',
    shadow: 'inset 0 0 11px 2px rgba(250, 204, 21, 0.24), 0 0 12px rgba(253, 230, 138, 0.36)',
    mist: 'rgba(253, 230, 138, 0.44)',
    ink: '#9a6700',
  },
  left: {
    wash: 'linear-gradient(180deg, rgba(206, 230, 255, 0.42) 0%, rgba(191, 224, 255, 0.88) 56%, rgba(160, 208, 255, 0.82) 100%)',
    shadow: 'inset 0 0 11px 2px rgba(96, 165, 250, 0.26), 0 0 12px rgba(147, 197, 253, 0.38)',
    mist: 'rgba(147, 197, 253, 0.46)',
    ink: '#1e5bb8',
  },
  wrong: {
    wash: 'linear-gradient(180deg, rgba(252, 129, 145, 0.68) 0%, rgba(248, 86, 102, 0.92) 55%, rgba(239, 68, 68, 0.92) 100%)',
    shadow: 'inset 0 0 12px 2px rgba(239, 68, 68, 0.45), 0 0 16px rgba(248, 113, 113, 0.68)',
    mist: 'rgba(248, 113, 113, 0.72)',
    ink: '#fff1f2',
  },
} as const;

const BLACK_KEY_STYLE = {
  right: {
    wash: 'linear-gradient(180deg, rgba(253, 230, 138, 0.54) 0%, rgba(254, 240, 165, 0.92) 100%)',
    shadow: '0 0 12px rgba(253, 230, 138, 0.48)',
    ink: '#78350f',
  },
  left: {
    wash: 'linear-gradient(180deg, rgba(147, 197, 253, 0.54) 0%, rgba(186, 222, 255, 0.92) 100%)',
    shadow: '0 0 12px rgba(147, 197, 253, 0.48)',
    ink: '#1e3a8a',
  },
  wrong: {
    wash: 'linear-gradient(180deg, rgba(248, 113, 113, 0.76) 0%, rgba(239, 68, 68, 0.96) 100%)',
    shadow: '0 0 16px rgba(248, 113, 113, 0.75)',
    ink: '#fff1f2',
  },
} as const;

export const PianoKeyboard88: React.FC<PianoKeyboard88Props> = React.memo(({
  pressedMidis,
  targetRightMidis,
  targetLeftMidis,
  wrongMidis,
  targetFingerByMidi,
  onKeyDown,
  onKeyUp,
}) => {
  const { whiteKeys, blackKeys } = useMemo(() => {
    const whites: KeyDef[] = [];
    const blacks: KeyDef[] = [];
    let wIdx = 0;

    for (let midi = FIRST_MIDI; midi <= LAST_MIDI; midi++) {
      const black = isBlackKey(midi);
      if (!black) {
        const pc = midi % 12;
        const octave = Math.floor(midi / 12) - 1;
        const label = pc === 0 ? `C${octave}` : undefined;
        whites.push({
          midi,
          black: false,
          whiteIndex: wIdx,
          label,
          isMiddleC: midi === 60,
        });
        wIdx += 1;
      } else {
        blacks.push({
          midi,
          black: true,
          whiteIndex: wIdx - 1,
        });
      }
    }
    return { whiteKeys: whites, blackKeys: blacks };
  }, []);

  const whiteCount = whiteKeys.length; // 52

  return (
    <div
      className="prism-glass relative w-full select-none border-t border-[var(--border-subtle)] px-2 pb-1.5 pt-0"
      aria-label="88-key Piano Keyboard"
    >
      <div className="prism-beam mb-1 h-[1.5px] w-full opacity-50" />

      <div className="relative h-[88px] w-full md:h-[100px]">
        {/* 52 White Keys */}
        <div className="flex h-full w-full">
          {whiteKeys.map((k) => {
            const pressedHand = pressedMidis.get(k.midi);
            const targetR = targetRightMidis.has(k.midi);
            const targetL = targetLeftMidis.has(k.midi);
            const wrong = wrongMidis.has(k.midi);
            const finger = targetFingerByMidi?.get(k.midi);

            // Wrong = bright feathered red; otherwise Right = soft pale yellow, Left = soft pale blue
            const stateKey: 'right' | 'left' | 'wrong' | null = wrong
              ? 'wrong'
              : pressedHand ?? (targetR ? 'right' : targetL ? 'left' : null);
            const palette = stateKey ? WHITE_KEY_STYLE[stateKey] : null;
            const lit = palette !== null;

            return (
              <button
                key={k.midi}
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  onKeyDown(k.midi);
                }}
                onPointerUp={() => onKeyUp(k.midi)}
                onPointerLeave={() => {
                  if (pressedHand || wrong) onKeyUp(k.midi);
                }}
                style={{
                  width: `${100 / whiteCount}%`,
                  background: 'var(--key-white-bg)',
                  borderRight: '1px solid var(--key-white-border)',
                  borderBottom: '1px solid var(--key-white-border)',
                }}
                className="relative flex h-full flex-col items-center justify-end rounded-b-[2px] pb-1 focus:outline-none"
                title={k.label || `MIDI ${k.midi}`}
              >
                {/* Feathered radial mist lifting gently above the key */}
                <span
                  className="pointer-events-none absolute -top-3.5 -left-1 -right-1 h-3.5"
                  style={{
                    background: palette
                      ? `radial-gradient(ellipse 85% 100% at 50% 100%, ${palette.mist} 0%, transparent 78%)`
                      : 'none',
                    filter: 'blur(2.5px)',
                    opacity: lit ? 0.85 : 0,
                    transition: lit ? 'opacity 0.08s ease' : 'opacity 0.24s ease',
                  }}
                />

                {/* Borderless feathered glow (no rim, no bounce, no pulse) */}
                <span
                  className="pointer-events-none absolute inset-0 rounded-b-[2px]"
                  style={{
                    background: palette ? palette.wash : 'transparent',
                    boxShadow: palette ? palette.shadow : 'none',
                    opacity: lit ? 1 : 0,
                    transition: lit ? 'opacity 0.08s ease' : 'opacity 0.24s ease',
                  }}
                />

                {/* Fingering numeral for sight-reading target */}
                {(targetR || targetL) && !pressedHand && !wrong && finger && palette && (
                  <span
                    className="font-mono-num pointer-events-none relative z-10 mb-1 text-[10.5px] font-semibold leading-none"
                    style={{ color: palette.ink }}
                  >
                    {finger}
                  </span>
                )}

                {k.label && (
                  <span
                    className="font-mono-num pointer-events-none relative z-10 text-[8px] leading-none tracking-tighter md:text-[9px]"
                    style={{
                      color: palette ? palette.ink : k.isMiddleC ? '#0284c7' : '#5a6a82',
                      fontWeight: lit || k.isMiddleC ? 600 : 400,
                    }}
                  >
                    {k.label}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* 36 Black Keys */}
        {blackKeys.map((k) => {
          const pressedHand = pressedMidis.get(k.midi);
          const targetR = targetRightMidis.has(k.midi);
          const targetL = targetLeftMidis.has(k.midi);
          const wrong = wrongMidis.has(k.midi);
          const finger = targetFingerByMidi?.get(k.midi);

          const stateKey: 'right' | 'left' | 'wrong' | null = wrong
            ? 'wrong'
            : pressedHand ?? (targetR ? 'right' : targetL ? 'left' : null);
          const palette = stateKey ? BLACK_KEY_STYLE[stateKey] : null;
          const lit = palette !== null;

          const whiteW = 100 / whiteCount;
          const blackW = whiteW * 0.64;
          const leftPct = (k.whiteIndex + 1) * whiteW - blackW / 2;

          return (
            <button
              key={k.midi}
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onKeyDown(k.midi);
              }}
              onPointerUp={(e) => {
                e.stopPropagation();
                onKeyUp(k.midi);
              }}
              onPointerLeave={() => {
                if (pressedHand || wrong) onKeyUp(k.midi);
              }}
              style={{
                left: `${leftPct}%`,
                width: `${blackW}%`,
                height: '61%',
                background: 'var(--key-black-bg)',
                border: '1px solid var(--key-black-border)',
                boxShadow: palette ? palette.shadow : '0 3px 6px rgba(0,0,0,0.45)',
              }}
              className="absolute top-0 z-20 flex flex-col items-center justify-end overflow-hidden rounded-b-[2px] pb-1 focus:outline-none"
              title={`MIDI ${k.midi}`}
            >
              <span
                className="pointer-events-none absolute inset-0"
                style={{
                  background: palette ? palette.wash : 'transparent',
                  opacity: lit ? 1 : 0,
                  transition: lit ? 'opacity 0.08s ease' : 'opacity 0.24s ease',
                }}
              />
              {(targetR || targetL) && finger && !pressedHand && !wrong && palette && (
                <span
                  className="font-mono-num pointer-events-none relative z-10 text-[9.5px] font-bold leading-none"
                  style={{ color: palette.ink }}
                >
                  {finger}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
});
