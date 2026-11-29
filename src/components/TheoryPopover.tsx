import React, { useState } from 'react';
import { Volume2, X, Sparkles, Check } from 'lucide-react';
import { TheoryAnnotation } from '../types/music';
import { pianoAudio } from '../audio/pianoAudio';

interface TheoryPopoverProps {
  annotation: TheoryAnnotation;
  isRead: boolean;
  onClose: () => void;
  onMarkRead: (id: string) => void;
}

export const TheoryPopover: React.FC<TheoryPopoverProps> = ({
  annotation,
  isRead,
  onClose,
  onMarkRead,
}) => {
  const [playingDemo, setPlayingDemo] = useState(false);

  const playDemo = () => {
    if (!annotation.demoNotes || annotation.demoNotes.length === 0 || playingDemo) return;
    setPlayingDemo(true);
    pianoAudio.ensureContext();
    let maxEnd = 0;
    annotation.demoNotes.forEach((n) => {
      window.setTimeout(() => {
        pianoAudio.playNote(n.midi, n.velocity ?? 84, n.durationMs);
      }, n.delayMs);
      maxEnd = Math.max(maxEnd, n.delayMs + n.durationMs);
    });
    window.setTimeout(() => setPlayingDemo(false), maxEnd + 180);
  };

  return (
    <div
      data-popover="theory"
      className="popover-spring fixed right-5 top-16 z-40 w-[340px] max-w-[calc(100vw-2.5rem)] overflow-hidden rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] backdrop-blur-2xl md:right-8"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="p-4">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--accent-gold)]" />
            <span className="text-[11px] font-medium text-[var(--accent-gold)]">
              {annotation.badge}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="spring-btn rounded-[6px] p-1 text-[var(--text-muted)] hover:bg-[var(--border-subtle)] hover:text-[var(--text-primary)]"
            aria-label="关闭乐理卡片"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
        </div>

        <h3 className="font-display mb-2 text-[15px] font-medium leading-snug text-[var(--text-primary)]">
          {annotation.title}
        </h3>

        <p className="mb-3 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
          {annotation.summary}
        </p>

        <p className="mb-3.5 border-l-2 border-[var(--accent-cyan)] pl-2.5 text-[12px] leading-relaxed text-[var(--text-primary)] opacity-85">
          {annotation.practiceTip}
        </p>

        <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
          {annotation.demoNotes && annotation.demoNotes.length > 0 ? (
            <button
              type="button"
              onClick={playDemo}
              disabled={playingDemo}
              className="spring-btn flex items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-[12px] text-[var(--accent-cyan)] hover:bg-[var(--accent-cyan-soft)] disabled:opacity-50"
            >
              <Volume2 className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>{playingDemo ? '示范中…' : '试听示例'}</span>
            </button>
          ) : (
            <span />
          )}

          <button
            type="button"
            onClick={() => {
              onMarkRead(annotation.id);
              onClose();
            }}
            className="spring-btn flex items-center gap-1.5 rounded-[6px] bg-[var(--accent-gold-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--accent-gold-bright)] hover:bg-[var(--accent-gold)] hover:text-[#060b16]"
          >
            {isRead ? (
              <>
                <Check className="h-3.5 w-3.5" strokeWidth={1.7} />
                <span>已收录</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>懂了</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
