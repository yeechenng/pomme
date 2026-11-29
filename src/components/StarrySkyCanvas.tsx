import React, { useEffect, useRef } from 'react';
import { ThemeMode } from '../types/music';

interface Star {
  x: number;
  y: number;
  r: number;
  baseAlpha: number;
  twinkleSpeed: number;
  phase: number;
  vx: number;
  vy: number;
  color: string;
  cross: boolean;
}

interface Props {
  theme: ThemeMode;
}

const DARK_STAR_COLORS = ['#FEF3C7', '#E0F2FE', '#A5F3FC', '#BAE6FD', '#FDE68A', '#FFFFFF'];
const LIGHT_STAR_COLORS = ['#0891B2', '#3B82F6', '#D97706', '#0284C7', '#0D9488'];

/**
 * Ultra-lightweight Starry Sky Canvas:
 * Throttled to 24fps (imperceptible for slow star drift) & zero expensive shadowBlur,
 * pausing automatically when the tab is hidden to save battery & GPU.
 */
export const StarrySkyCanvas: React.FC<Props> = React.memo(({ theme }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const themeRef = useRef(theme);
  themeRef.current = theme;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let stars: Star[] = [];

    const createStars = () => {
      const count = Math.min(130, Math.max(70, Math.floor((width * height) / 14500)));
      const palette = themeRef.current === 'dark' ? DARK_STAR_COLORS : LIGHT_STAR_COLORS;
      stars = Array.from({ length: count }, (_, i) => {
        const isBright = i % 12 === 0;
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          r: isBright ? 1.35 + Math.random() * 0.9 : 0.45 + Math.random() * 0.85,
          baseAlpha:
            themeRef.current === 'dark'
              ? isBright
                ? 0.82
                : 0.24 + Math.random() * 0.46
              : isBright
                ? 0.32
                : 0.12 + Math.random() * 0.18,
          twinkleSpeed: 0.45 + Math.random() * 1.2,
          phase: Math.random() * Math.PI * 2,
          vx: (Math.random() - 0.5) * 3.0,
          vy: -(1.0 + Math.random() * 2.2),
          color: palette[i % palette.length],
          cross: isBright,
        };
      });
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      createStars();
    };

    resize();
    window.addEventListener('resize', resize);

    let rafId = 0;
    let lastDraw = performance.now();
    const FRAME_INTERVAL = 1000 / 24; // 24fps serene drift

    const draw = (now: number) => {
      rafId = requestAnimationFrame(draw);
      if (document.hidden || now - lastDraw < FRAME_INTERVAL) return;

      const dt = Math.min(0.1, (now - lastDraw) / 1000);
      lastDraw = now;
      const tSec = now / 1000;

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < stars.length; i++) {
        const s = stars[i];
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        if (s.y < -6) {
          s.y = height + 6;
          s.x = Math.random() * width;
        }
        if (s.x < -6) s.x = width + 6;
        if (s.x > width + 6) s.x = -6;

        const twinkle = 0.58 + 0.42 * Math.sin(tSec * s.twinkleSpeed + s.phase);
        const alpha = s.baseAlpha * twinkle;

        ctx.globalAlpha = alpha;
        ctx.fillStyle = s.color;

        if (s.cross) {
          // Soft cheap outer halo circle instead of GPU-stalling shadowBlur
          ctx.globalAlpha = alpha * 0.25;
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.r * 3.2, 0, Math.PI * 2);
          ctx.fill();

          ctx.globalAlpha = alpha;
          const len = s.r * 3.2;
          ctx.beginPath();
          ctx.moveTo(s.x, s.y - len);
          ctx.quadraticCurveTo(s.x, s.y, s.x + len, s.y);
          ctx.quadraticCurveTo(s.x, s.y, s.x, s.y + len);
          ctx.quadraticCurveTo(s.x, s.y, s.x - len, s.y);
          ctx.quadraticCurveTo(s.x, s.y, s.x, s.y - len);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      window.removeEventListener('resize', resize);
      cancelAnimationFrame(rafId);
    };
  }, [theme]);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none fixed inset-0 z-0 h-full w-full"
    />
  );
});

StarrySkyCanvas.displayName = 'StarrySkyCanvas';
