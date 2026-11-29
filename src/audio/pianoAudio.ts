/**
 * Concert-grade Web Audio Piano & Wooden Metronome Engine
 * Zero external audio asset dependencies; ultra-low latency; supports 88-key stereo pan & CC64 sustain pedal.
 */

interface ActiveVoice {
  stop: (releaseTime?: number) => void;
  sustained: boolean;
}

class PianoAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private voices = new Map<number, ActiveVoice>();
  private scheduledStops: (() => void)[] = [];
  private sustainPedal = false;
  private muted = false;
  private warmedUp = false;

  public ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -16;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.15;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.72;

      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /**
   * Ensures the AudioContext is fully resumed and the OS audio output pipeline
   * is awake before scheduling the first notes (prevents dropped opening notes).
   */
  public async ready(): Promise<void> {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Ignore autoplay rejection
      }
    }
    if (!this.warmedUp) {
      this.warmedUp = true;
      try {
        // Silent 1-sample unlock buffer wakes up Windows/iPadOS audio hardware
        const buf = ctx.createBuffer(1, 1, ctx.sampleRate);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        src.start(0);
      } catch {
        // Ignore
      }
      await new Promise((resolve) => window.setTimeout(resolve, 90));
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
  }

  public setSustain(down: boolean): void {
    this.sustainPedal = down;
    if (!down) {
      for (const [midi, voice] of this.voices.entries()) {
        if (voice.sustained) {
          voice.stop(0.22);
          this.voices.delete(midi);
        }
      }
    }
  }

  public playNote(midi: number, velocity = 88, autoDurationMs?: number): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    // If AudioContext is still resuming from cold start, wait for resume before triggering
    if (ctx.state === 'suspended') {
      ctx
        .resume()
        .then(() => {
          this.warmedUp = true;
          this.playNote(midi, velocity, autoDurationMs);
        })
        .catch(() => {});
      return;
    }
    this.warmedUp = true;

    // Retrigger cleanly if already sounding
    const existing = this.voices.get(midi);
    if (existing) {
      existing.stop(0.05);
      this.voices.delete(midi);
    }

    const now = ctx.currentTime;
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const velNorm = Math.max(0.12, Math.min(1, velocity / 127));

    // Slight stereo spread across the 88 keys (A0 = -0.35, C8 = +0.35)
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pan) {
      pan.pan.value = ((midi - 21) / 87 - 0.5) * 0.7;
      pan.connect(this.masterGain);
    }
    const dest = pan ?? this.masterGain;

    const noteGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    // Brighter on higher velocity and higher register, warm mellow decay
    const startCutoff = Math.min(9500, freq * (3.2 + velNorm * 5.0));
    filter.frequency.setValueAtTime(startCutoff, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(400, freq * 1.6), now + 1.8);
    filter.Q.value = 0.7;

    noteGain.connect(filter);
    filter.connect(dest);

    // Rich harmonic blend resembling a warm concert piano / crisp baroque harpsichord-piano hybrid
    const osc1 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, now);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2, now);
    const g2 = ctx.createGain();
    g2.gain.value = 0.28 * velNorm;

    const osc3 = ctx.createOscillator();
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(freq * 3, now);
    const g3 = ctx.createGain();
    g3.gain.value = 0.1 * velNorm;

    // Subtle hammer transient
    const oscHammer = ctx.createOscillator();
    oscHammer.type = 'sine';
    oscHammer.frequency.setValueAtTime(freq * 4.02, now);
    const gHammer = ctx.createGain();
    gHammer.gain.setValueAtTime(0.12 * velNorm, now);
    gHammer.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);

    osc1.connect(noteGain);
    osc2.connect(g2);
    g2.connect(noteGain);
    osc3.connect(g3);
    g3.connect(noteGain);
    oscHammer.connect(gHammer);
    gHammer.connect(noteGain);

    const peakGain = 0.22 * velNorm;
    const decayTime = midi < 48 ? 3.2 : midi < 72 ? 2.2 : 1.4;

    noteGain.gain.setValueAtTime(0.0001, now);
    noteGain.gain.linearRampToValueAtTime(peakGain, now + 0.007);
    noteGain.gain.exponentialRampToValueAtTime(peakGain * 0.42, now + 0.22);
    noteGain.gain.exponentialRampToValueAtTime(0.0008, now + decayTime);

    osc1.start(now);
    osc2.start(now);
    osc3.start(now);
    oscHammer.start(now);

    let stopped = false;
    const stop = (release = 0.25) => {
      if (stopped) return;
      stopped = true;
      const t = ctx.currentTime;
      try {
        noteGain.gain.cancelScheduledValues(t);
        noteGain.gain.setValueAtTime(Math.max(0.0001, noteGain.gain.value), t);
        noteGain.gain.exponentialRampToValueAtTime(0.0001, t + release);
        const end = t + release + 0.04;
        osc1.stop(end);
        osc2.stop(end);
        osc3.stop(end);
        oscHammer.stop(end);
      } catch {
        // Ignore already stopped oscillators
      }
    };

    const voice: ActiveVoice = { stop, sustained: false };
    this.voices.set(midi, voice);

    if (autoDurationMs) {
      window.setTimeout(() => {
        if (this.voices.get(midi) === voice) {
          this.releaseNote(midi);
        }
      }, autoDurationMs);
    }
  }

  public releaseNote(midi: number): void {
    const voice = this.voices.get(midi);
    if (!voice) return;
    if (this.sustainPedal) {
      voice.sustained = true;
      return;
    }
    voice.stop(0.22);
    this.voices.delete(midi);
  }

  public playMetronomeClick(isDownbeat: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isDownbeat ? 1180 : 780, now);
    osc.frequency.exponentialRampToValueAtTime(isDownbeat ? 520 : 360, now + 0.032);

    gain.gain.setValueAtTime(isDownbeat ? 0.26 : 0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.042);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  /**
   * Schedules a piano note at an exact Web Audio hardware clock offset (delaySec >= 0).
   * Because Web Audio runs on the audio hardware thread, scheduled notes keep playing
   * seamlessly with zero jitter even when the browser tab is in the background!
   */
  public scheduleNote(midi: number, velocity = 84, delaySec = 0, durationSec = 0.4): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const startTime = ctx.currentTime + Math.max(0.005, delaySec);
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const velNorm = Math.max(0.12, Math.min(1, velocity / 127));

    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pan) {
      pan.pan.setValueAtTime(((midi - 21) / 87 - 0.5) * 0.7, startTime);
      pan.connect(this.masterGain);
    }
    const dest = pan ?? this.masterGain;

    const noteGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const startCutoff = Math.min(9500, freq * (3.2 + velNorm * 5.0));
    filter.frequency.setValueAtTime(startCutoff, startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(400, freq * 1.6), startTime + Math.max(0.25, durationSec));
    filter.Q.value = 0.7;

    noteGain.connect(filter);
    filter.connect(dest);

    const osc1 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, startTime);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2, startTime);
    const g2 = ctx.createGain();
    g2.gain.value = 0.28 * velNorm;

    const osc3 = ctx.createOscillator();
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(freq * 3, startTime);
    const g3 = ctx.createGain();
    g3.gain.value = 0.1 * velNorm;

    const oscHammer = ctx.createOscillator();
    oscHammer.type = 'sine';
    oscHammer.frequency.setValueAtTime(freq * 4.02, startTime);
    const gHammer = ctx.createGain();
    gHammer.gain.setValueAtTime(0.11 * velNorm, startTime);
    gHammer.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.045);

    osc1.connect(noteGain);
    osc2.connect(g2);
    g2.connect(noteGain);
    osc3.connect(g3);
    g3.connect(noteGain);
    oscHammer.connect(gHammer);
    gHammer.connect(noteGain);

    const peakGain = 0.21 * velNorm;
    const releaseSec = 0.2;
    const holdEnd = startTime + Math.max(0.08, durationSec);
    const stopTime = holdEnd + releaseSec + 0.04;

    noteGain.gain.setValueAtTime(0.0001, startTime);
    noteGain.gain.linearRampToValueAtTime(peakGain, startTime + 0.007);
    noteGain.gain.exponentialRampToValueAtTime(Math.max(0.001, peakGain * 0.45), holdEnd);
    noteGain.gain.exponentialRampToValueAtTime(0.0001, holdEnd + releaseSec);

    osc1.start(startTime);
    osc2.start(startTime);
    osc3.start(startTime);
    oscHammer.start(startTime);

    osc1.stop(stopTime);
    osc2.stop(stopTime);
    osc3.stop(stopTime);
    oscHammer.stop(stopTime);

    const cancel = () => {
      const now = ctx.currentTime;
      try {
        noteGain.gain.cancelScheduledValues(now);
        noteGain.gain.setValueAtTime(Math.max(0.0001, noteGain.gain.value), now);
        noteGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
        const end = now + 0.08;
        osc1.stop(end);
        osc2.stop(end);
        osc3.stop(end);
        oscHammer.stop(end);
      } catch {
        // Ignore already finished oscillators
      }
    };
    this.scheduledStops.push(cancel);
    if (this.scheduledStops.length > 240) {
      this.scheduledStops.splice(0, 80);
    }
  }

  public cancelAllScheduled(): void {
    const list = this.scheduledStops;
    this.scheduledStops = [];
    for (const stop of list) {
      stop();
    }
  }

  /**
   * Clear, unmistakable wrong-note acoustic cue (short dissonant dampened double-tone)
   * Always audible even if piano synth is muted so the player immediately hears mistakes.
   */
  public playErrorSound(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.32, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1100, now);
    filter.frequency.exponentialRampToValueAtTime(280, now + 0.22);

    // Distinct minor-second dissonant buzz (clearly recognizable as wrong note)
    const o1 = ctx.createOscillator();
    o1.type = 'sawtooth';
    o1.frequency.setValueAtTime(168, now);
    o1.frequency.exponentialRampToValueAtTime(132, now + 0.22);

    const o2 = ctx.createOscillator();
    o2.type = 'triangle';
    o2.frequency.setValueAtTime(179, now);
    o2.frequency.exponentialRampToValueAtTime(138, now + 0.22);

    o1.connect(filter);
    o2.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);

    o1.start(now);
    o2.start(now);
    o1.stop(now + 0.26);
    o2.stop(now + 0.26);
  }
}

export const pianoAudio = new PianoAudioEngine();
