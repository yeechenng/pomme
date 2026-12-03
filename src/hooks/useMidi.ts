import { useEffect, useRef, useState } from 'react';

export interface MidiState {
  supported: boolean;
  connected: boolean;
  deviceNames: string[];
  error: string | null;
  isIPadWebKit: boolean;
}

interface UseMidiOptions {
  onNoteOn: (midi: number, velocity: number) => void;
  onNoteOff: (midi: number) => void;
  onSustainChange?: (down: boolean) => void;
}

export function useMidi({ onNoteOn, onNoteOff, onSustainChange }: UseMidiOptions): MidiState {
  const onNoteOnRef = useRef(onNoteOn);
  const onNoteOffRef = useRef(onNoteOff);
  const onSustainRef = useRef(onSustainChange);

  onNoteOnRef.current = onNoteOn;
  onNoteOffRef.current = onNoteOff;
  onSustainRef.current = onSustainChange;

  const isIPadWebKit =
    typeof navigator !== 'undefined' &&
    (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

  const [state, setState] = useState<MidiState>({
    supported: typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator,
    connected: false,
    deviceNames: [],
    error: null,
    isIPadWebKit,
  });

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('requestMIDIAccess' in navigator)) {
      setState({
        supported: false,
        connected: false,
        deviceNames: [],
        error: isIPadWebKit
          ? 'iPad Safari / Chrome 内核限制了 Web MIDI，请使用 Web MIDI Browser 打开本页，或使用电脑 / 荣耀安卓 Chrome 直连。'
          : '当前浏览器不支持 Web MIDI，请使用 Chrome 或 Edge 浏览器连接电钢琴。',
        isIPadWebKit,
      });
      return;
    }

    let midiAccess: MIDIAccess | null = null;
    let active = true;

    const handleMidiMessage = (event: MIDIMessageEvent) => {
      const data = event.data;
      if (!data || data.length < 2) return;
      const status = data[0] & 0xf0;
      const d1 = data[1];
      const d2 = data.length > 2 ? data[2] : 0;

      if (status === 0x90 && d2 > 0) {
        onNoteOnRef.current(d1, d2);
      } else if (status === 0x80 || (status === 0x90 && d2 === 0)) {
        onNoteOffRef.current(d1);
      } else if (status === 0xb0 && d1 === 64) {
        onSustainRef.current?.(d2 >= 64);
      }
    };

    const getInputs = (access: MIDIAccess): MIDIInput[] => {
      const rawInputs = (access as unknown as { inputs?: unknown }).inputs;
      if (!rawInputs) return [];
      // Compatibility with older Web MIDI shims (e.g. iOS Web MIDI Browser)
      if (typeof rawInputs === 'function') {
        const res = (rawInputs as () => unknown)();
        return Array.isArray(res) ? (res as MIDIInput[]) : [];
      }
      if (Array.isArray(rawInputs)) {
        return rawInputs as MIDIInput[];
      }
      const list: MIDIInput[] = [];
      if (typeof (rawInputs as MIDIInputMap).forEach === 'function') {
        (rawInputs as MIDIInputMap).forEach((input) => {
          if (input) list.push(input);
        });
      } else if (typeof (rawInputs as Iterable<MIDIInput>)[Symbol.iterator] === 'function') {
        for (const item of rawInputs as Iterable<MIDIInput | [string, MIDIInput]>) {
          const input = Array.isArray(item) ? item[1] : item;
          if (input) list.push(input);
        }
      }
      return list;
    };

    const syncInputs = () => {
      if (!midiAccess || !active) return;
      const names: string[] = [];
      getInputs(midiAccess).forEach((input) => {
        if (input.state !== 'disconnected') {
          names.push(input.name || 'MIDI Piano');
          input.onmidimessage = handleMidiMessage;
        }
      });
      setState({
        supported: true,
        connected: names.length > 0,
        deviceNames: names,
        error: null,
        isIPadWebKit,
      });
    };

    const onSuccess = (access: MIDIAccess) => {
      if (!active) return;
      midiAccess = access;
      syncInputs();
      access.onstatechange = syncInputs;
    };

    const onError = () => {
      if (!active) return;
      setState({
        supported: true,
        connected: false,
        deviceNames: [],
        error: '未能获取 MIDI 权限，请检查浏览器地址栏权限设置。',
        isIPadWebKit,
      });
    };

    try {
      const req = navigator.requestMIDIAccess({ sysex: false });
      // Use two-arg .then(onSuccess, onError) instead of .then().catch()
      // because iOS Web MIDI Browser's non-standard thenable returns undefined from .then()
      if (req && typeof req.then === 'function') {
        req.then(onSuccess, onError);
      } else {
        onError();
      }
    } catch {
      onError();
    }

    return () => {
      active = false;
      if (midiAccess) {
        getInputs(midiAccess).forEach((input) => {
          input.onmidimessage = null;
        });
        midiAccess.onstatechange = null;
      }
    };
  }, [isIPadWebKit]);

  return state;
}
