const MUTE_STORAGE_KEY = 'wizard_sfx_muted_v1';

let audioCtx = null;
let muted = false;

try {
  if (typeof globalThis.localStorage !== 'undefined') {
    muted = globalThis.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
  }
} catch {
  muted = false;
}

function getContext() {
  if (muted) return null;
  if (typeof globalThis.window === 'undefined') return null;
  const Ctx = globalThis.window.AudioContext || globalThis.window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume?.().catch(() => {});
  }
  return audioCtx;
}

function playTone(freq, { type = 'sine', duration = 0.14, delay = 0, gain = 0.08, endFreq = null } = {}) {
  const ctx = getContext();
  if (!ctx) return;
  try {
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), start + duration);
    }
    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.linearRampToValueAtTime(gain, start + 0.012);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(amp);
    amp.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  } catch {
    // Silent fallback when audio cannot play
  }
}

function playNoiseBurst({ duration = 0.06, delay = 0, gain = 0.08, filterFreq = 1800 } = {}) {
  const ctx = getContext();
  if (!ctx) return;
  try {
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i += 1) {
      const env = 1 - i / sampleCount;
      data[i] = (Math.random() * 2 - 1) * env * env;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = filterFreq;
    filter.Q.value = 1.1;

    const amp = ctx.createGain();
    const start = ctx.currentTime + delay;
    amp.gain.setValueAtTime(gain, start);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    source.connect(filter);
    filter.connect(amp);
    amp.connect(ctx.destination);
    source.start(start);
  } catch {
    // Silent fallback
  }
}

export function vibrate(pattern = 12) {
  try {
    if (typeof globalThis.navigator?.vibrate === 'function') {
      globalThis.navigator.vibrate(pattern);
    }
  } catch {
    // Silent fallback
  }
}

export function isSfxMuted() {
  return muted;
}

export function setSfxMuted(nextMuted) {
  muted = Boolean(nextMuted);
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0');
    }
  } catch {
    // Ignore storage errors
  }
  return muted;
}

export function toggleSfxMuted() {
  return setSfxMuted(!muted);
}

export function unlockSfx() {
  getContext();
}

export function playSelectCard() {
  vibrate(8);
  playTone(520, { type: 'triangle', duration: 0.055, gain: 0.045, endFreq: 640 });
}

export function playCardSnap(cardType = 'NUMBER') {
  vibrate(14);
  playNoiseBurst({ duration: 0.065, gain: 0.09, filterFreq: 1900 });
  if (cardType === 'WIZARD') {
    playTone(523.25, { type: 'triangle', duration: 0.24, delay: 0.02, gain: 0.07 });
    playTone(659.25, { type: 'triangle', duration: 0.24, delay: 0.08, gain: 0.065 });
    playTone(783.99, { type: 'sine', duration: 0.3, delay: 0.14, gain: 0.065 });
    playTone(1046.5, { type: 'sine', duration: 0.42, delay: 0.2, gain: 0.06 });
  } else if (cardType === 'JESTER') {
    playTone(740, { type: 'triangle', duration: 0.09, delay: 0.03, gain: 0.055, endFreq: 520 });
    playTone(660, { type: 'triangle', duration: 0.11, delay: 0.12, gain: 0.05, endFreq: 480 });
  } else {
    playTone(190, { type: 'sine', duration: 0.06, gain: 0.05, endFreq: 95 });
  }
}

export function playBidSound() {
  vibrate(10);
  playTone(440, { type: 'triangle', duration: 0.09, gain: 0.05, endFreq: 554 });
}

export function playTrumpChosen() {
  vibrate([12, 30, 18]);
  playTone(392, { type: 'triangle', duration: 0.16, gain: 0.065 });
  playTone(587.33, { type: 'sine', duration: 0.26, delay: 0.08, gain: 0.065 });
}

export function playTrickWon(isMe) {
  if (isMe) {
    vibrate([18, 40, 26]);
    playTone(523.25, { type: 'triangle', duration: 0.16, delay: 0.02, gain: 0.075 });
    playTone(659.25, { type: 'triangle', duration: 0.16, delay: 0.11, gain: 0.075 });
    playTone(783.99, { type: 'sine', duration: 0.34, delay: 0.2, gain: 0.08 });
  } else {
    playTone(330, { type: 'sine', duration: 0.14, delay: 0.02, gain: 0.04, endFreq: 262 });
  }
}

export function playRoundSummary(hitTarget) {
  if (hitTarget) {
    vibrate([20, 35, 20, 35, 35]);
    playTone(440, { type: 'triangle', duration: 0.16, delay: 0.0, gain: 0.07 });
    playTone(554.37, { type: 'triangle', duration: 0.16, delay: 0.09, gain: 0.07 });
    playTone(659.25, { type: 'triangle', duration: 0.18, delay: 0.18, gain: 0.07 });
    playTone(880, { type: 'sine', duration: 0.42, delay: 0.28, gain: 0.08 });
  } else {
    playTone(293.66, { type: 'sawtooth', duration: 0.16, delay: 0.0, gain: 0.028, endFreq: 246.94 });
    playTone(233.08, { type: 'triangle', duration: 0.28, delay: 0.16, gain: 0.05, endFreq: 196 });
  }
}

export function playGameOverFanfare() {
  vibrate([30, 50, 30, 50, 60]);
  const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5];
  const delays = [0, 0.1, 0.2, 0.32, 0.5, 0.62];
  const durs = [0.14, 0.14, 0.16, 0.22, 0.14, 0.55];
  for (let i = 0; i < notes.length; i += 1) {
    playTone(notes[i], { type: 'triangle', duration: durs[i], delay: delays[i], gain: 0.075 });
  }
}

export function playEmotePop() {
  playTone(620, { type: 'sine', duration: 0.08, gain: 0.045, endFreq: 930 });
}
