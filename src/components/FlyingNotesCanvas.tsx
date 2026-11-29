import React, { useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import { FlyingNoteRequest, ThemeMode } from '../types/music';

export interface FlyingNotesHandle {
  spawn: (req: FlyingNoteRequest) => void;
}

interface FloatingNote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  kind: 'ink-note' | 'mote';
  rotation: number;
  vRot: number;
  swayAmp: number;
  swayFreq: number;
  swayPhase: number;
}

interface Props {
  theme: ThemeMode;
}

/**
 * On-demand 60fps Flying-Note Canvas:
 * Automatically sleeps (0% CPU/GPU) when no notes are flying, wakes instantly on spawn(),
 * and avoids GPU-heavy shadowBlur so dense passages stay locked at silky 60-120fps.
 */
export const FlyingNotesCanvas = React.memo(
  React.forwardRef<FlyingNotesHandle, Props>(({ theme }, ref) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const itemsRef = useRef<FloatingNote[]>([]);
    const lastSpawnRef = useRef<Record<string, { time: number; x: number }>>({});
    const rafRef = useRef<number | null>(null);
    const lastTimeRef = useRef<number>(0);
    const sizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
    const themeRef = useRef(theme);
    themeRef.current = theme;

    const tick = useCallback((now: number) => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) {
        rafRef.current = null;
        return;
      }

      const dt = Math.min(0.05, (now - lastTimeRef.current) / 1000);
      lastTimeRef.current = now;

      const { w, h } = sizeRef.current;
      ctx.clearRect(0, 0, w, h);

      const list = itemsRef.current;
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        p.life += dt;
        if (p.life >= p.maxLife) {
          list.splice(i, 1);
          continue;
        }

        const t = p.life / p.maxLife;
        const swayVelocity = Math.cos(p.life * p.swayFreq + p.swayPhase) * p.swayAmp;
        p.x += (p.vx + swayVelocity) * dt;
        p.y += p.vy * dt;
        p.vy *= 0.992;
        p.rotation += p.vRot * dt;

        if (p.kind === 'ink-note') {
          const fadeIn = Math.min(1, t / 0.14);
          const fadeOut = t > 0.35 ? Math.pow(1 - (t - 0.35) / 0.65, 1.6) : 1;
          const alpha = Math.max(0, fadeIn * fadeOut * 0.68);
          const scale = 0.95 + Math.sin(t * Math.PI * 0.6) * 0.14;

          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rotation);
          ctx.scale(scale, scale);
          ctx.globalAlpha = alpha;
          ctx.fillStyle = p.color;
          ctx.strokeStyle = p.color;

          const s = p.size;
          ctx.beginPath();
          ctx.ellipse(0, 0, s * 0.54, s * 0.37, -0.32, 0, Math.PI * 2);
          ctx.fill();

          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(s * 0.46, -s * 0.05);
          ctx.lineTo(s * 0.46, -s * 2.45);
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(s * 0.46, -s * 2.45);
          ctx.bezierCurveTo(s * 1.3, -s * 2.0, s * 1.4, -s * 1.3, s * 0.82, -s * 0.88);
          ctx.lineWidth = 1.05;
          ctx.stroke();
          ctx.restore();
        } else {
          const alpha = Math.sin(t * Math.PI) * 0.52;
          ctx.globalAlpha = Math.max(0, alpha);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;

      if (list.length > 0) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
      }
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        spawn(req: FlyingNoteRequest) {
          const now = performance.now();
          const last = lastSpawnRef.current[req.hand];
          if (last && now - last.time < 75 && Math.abs(last.x - req.x) < 18) {
            return;
          }
          lastSpawnRef.current[req.hand] = { time: now, x: req.x };

          const activeNotes = itemsRef.current.filter((p) => p.kind === 'ink-note');
          if (activeNotes.length >= 14) {
            const oldestIdx = itemsRef.current.findIndex((p) => p.kind === 'ink-note');
            if (oldestIdx >= 0) itemsRef.current.splice(oldestIdx, 1);
          }

          const isDark = themeRef.current === 'dark';
          const velFactor = 0.85 + (req.velocity / 127) * 0.22;

          const noteColor =
            req.hand === 'right'
              ? isDark
                ? '#FEF3C7'
                : '#0E7490'
              : isDark
                ? '#BAE6FD'
                : '#2563EB';

          const breezeDir = (Math.random() - 0.35) * 16;
          itemsRef.current.push({
            x: req.x,
            y: req.y - 4,
            vx: breezeDir,
            vy: -(44 + Math.random() * 14) * velFactor,
            life: 0,
            maxLife: 1.5 + Math.random() * 0.35,
            size: 8.8 * velFactor,
            color: noteColor,
            kind: 'ink-note',
            rotation: (Math.random() - 0.5) * 0.08,
            vRot: (Math.random() - 0.5) * 0.18,
            swayAmp: 8 + Math.random() * 10,
            swayFreq: 1.6 + Math.random() * 0.8,
            swayPhase: Math.random() * Math.PI * 2,
          });

          const moteColors = isDark ? ['#67E8F9', '#FDE68A'] : ['#0891B2', '#60A5FA'];
          for (let i = 0; i < 2; i++) {
            itemsRef.current.push({
              x: req.x + (Math.random() - 0.5) * 6,
              y: req.y - 4,
              vx: breezeDir * 0.5 + (Math.random() - 0.5) * 8,
              vy: -(24 + Math.random() * 18),
              life: 0,
              maxLife: 1.0 + Math.random() * 0.4,
              size: 0.95 + Math.random() * 0.75,
              color: moteColors[i % moteColors.length],
              kind: 'mote',
              rotation: 0,
              vRot: 0,
              swayAmp: 5 + Math.random() * 6,
              swayFreq: 1.8,
              swayPhase: Math.random() * Math.PI * 2,
            });
          }

          // Wake RAF loop only when particles are active
          if (rafRef.current === null) {
            lastTimeRef.current = now;
            rafRef.current = requestAnimationFrame(tick);
          }
        },
      }),
      [tick]
    );

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const resize = () => {
        const parent = canvas.parentElement;
        if (!parent) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const rect = parent.getBoundingClientRect();
        sizeRef.current = { w: rect.width, h: rect.height };
        canvas.width = Math.max(1, Math.floor(rect.width * dpr));
        canvas.height = Math.max(1, Math.floor(rect.height * dpr));
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      };

      resize();
      window.addEventListener('resize', resize);

      return () => {
        window.removeEventListener('resize', resize);
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      };
    }, []);

    return (
      <canvas
        ref={canvasRef}
        className="pointer-events-none absolute inset-0 z-30 h-full w-full"
      />
    );
  })
);

FlyingNotesCanvas.displayName = 'FlyingNotesCanvas';
