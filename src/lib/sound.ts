let audioCtx: AudioContext | null = null;
let mutedState = false;

export function setSoundMuted(muted: boolean) {
  mutedState = muted;
}

export function isSoundMuted(): boolean {
  return mutedState;
}

function getCtx(): AudioContext | null {
  if (mutedState) return null;
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctor =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor) audioCtx = new Ctor();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(freq: number, durationMs: number, type: OscillatorType = 'sine', gainLevel = 0.06, delayMs = 0) {
  const ctx = getCtx();
  if (!ctx) return;
  try {
    const start = ctx.currentTime + delayMs / 1000;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(gainLevel, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + durationMs / 1000);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + durationMs / 1000 + 0.02);
  } catch {
    // Audio playback optional
  }
}

export const soundFx = {
  ballDraw() {
    playTone(540, 80, 'triangle', 0.045);
    playTone(720, 90, 'sine', 0.04, 55);
  },
  diceRoll() {
    playTone(280, 55, 'square', 0.03);
    playTone(360, 55, 'square', 0.03, 60);
    playTone(440, 70, 'triangle', 0.04, 120);
  },
  tokenMove() {
    playTone(480, 75, 'sine', 0.05);
  },
  capture() {
    playTone(620, 90, 'sawtooth', 0.04);
    playTone(310, 140, 'triangle', 0.05, 80);
  },
  win() {
    playTone(523.25, 130, 'triangle', 0.06, 0);
    playTone(659.25, 130, 'triangle', 0.06, 110);
    playTone(783.99, 150, 'triangle', 0.07, 220);
    playTone(1046.5, 280, 'sine', 0.08, 340);
  },
};
