export function playAlertChime(stage: 'heads-up' | 'takeover'): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes =
      stage === 'heads-up'
        ? [
            { freq: 587.33, start: 0, dur: 0.16, gain: 0.08 },
            { freq: 880.0, start: 0.13, dur: 0.28, gain: 0.09 }
          ]
        : [
            { freq: 659.25, start: 0, dur: 0.14, gain: 0.12 },
            { freq: 880.0, start: 0.14, dur: 0.16, gain: 0.14 },
            { freq: 1046.5, start: 0.3, dur: 0.22, gain: 0.14 },
            { freq: 880.0, start: 0.56, dur: 0.14, gain: 0.11 },
            { freq: 1046.5, start: 0.72, dur: 0.3, gain: 0.15 }
          ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = stage === 'heads-up' ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(n.freq, now + n.start);

      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(n.gain, now + n.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }

    setTimeout(() => {
      void ctx.close();
    }, 1500);
  } catch {
    // Ignore audio errors if blocked
  }
}
