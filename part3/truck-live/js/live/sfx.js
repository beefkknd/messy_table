// The breakout's sounds, made in the browser from code (no files): each is rendered once, offline, into a buffer that
// audio.js plays from the score. The engine and the lights' hum are two-second loops whose pitch and level follow curves.
const SR = 44100;

function rnd(seed) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
}
function noiseBuffer(ctx, secs, seed = 7) {
  const b = ctx.createBuffer(1, Math.ceil(secs * SR), SR), d = b.getChannelData(0), r = rnd(seed);
  for (let i = 0; i < d.length; i++) d[i] = r() * 2 - 1;
  return b;
}
// a periodic wave: harmonics k of the base frequency with amplitude amp(k) and random phase (k from k0 to k1)
function wave(ctx, k1, amp, seed = 3, k0 = 1) {
  const re = new Float32Array(k1 + 1), im = new Float32Array(k1 + 1), r = rnd(seed);
  for (let k = k0; k <= k1; k++) { const a = amp(k), ph = r() * 6.2832; re[k] = a * Math.cos(ph); im[k] = a * Math.sin(ph); }
  return ctx.createPeriodicWave(re, im, { disableNormalization: false });
}
const env = (param, t0, pts) => { param.setValueAtTime(pts[0][1], t0 + pts[0][0]); for (const [t, v] of pts.slice(1)) param.linearRampToValueAtTime(v, t0 + t); };

async function render(secs, build, channels = 1) {
  const ctx = new OfflineAudioContext(channels, Math.ceil(secs * SR), SR);
  build(ctx, ctx.destination);
  return ctx.startRendering();
}
function noise(ctx, out, t0, dur, { type = 'lowpass', f = 1000, q = 0.7, f1, gain = 1, attack = 0.002, seed = 7 } = {}) {
  const src = ctx.createBufferSource(), flt = ctx.createBiquadFilter(), g = ctx.createGain();
  src.buffer = noiseBuffer(ctx, dur + 0.05, seed);
  flt.type = type;
  flt.frequency.setValueAtTime(f, t0);
  if (f1) flt.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
  flt.Q.value = q;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(flt).connect(g).connect(out);
  src.start(t0);
}
function tone(ctx, out, t0, dur, { f, f1, type = 'sine', gain = 1, attack = 0.003 }) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t0);
  if (f1) o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(out);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

export const IDLE_RPM = 700;
const F0 = 36; // firing frequency at idle (Hz): six cylinders, four strokes, ~700 rpm; 72 cycles in the 2 s loop

// the truck's engine at idle, a seamless 2 s loop: a low firing note rich in harmonics, an uneven half-order beat, and
// a band of periodic hiss (harmonics of 0.5 Hz, so the loop closes)
function engineLoop() {
  return render(2, (ctx, out) => {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 1400; lp.Q.value = 0.8;
    lp.connect(out);
    const add = (f, w, gain) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.setPeriodicWave(w); o.frequency.value = f; g.gain.value = gain;
      o.connect(g).connect(lp); o.start(0);
    };
    add(F0, wave(ctx, 40, (k) => 1 / Math.pow(k, 0.85) * (k % 3 === 0 ? 1.4 : 1)), 0.5);
    add(F0 / 2, wave(ctx, 20, (k) => (k % 2 ? 0.35 : 0) / k, 5), 0.25);
    add(0.5, wave(ctx, 5000, (k) => (k > 500 ? 1 / Math.sqrt(k) : 0), 9, 500), 0.4);
  });
}

// the lights' hum while they are on (a seamless 2 s loop: 120 Hz mains and its harmonics, a fluorescent buzz)
function humLoop() {
  return render(2, (ctx, out) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.setPeriodicWave(wave(ctx, 24, (k) => (k % 2 ? 1 / k : 0.25 / k), 17));
    o.frequency.value = 120; g.gain.value = 0.25;
    o.connect(g).connect(out); o.start(0);
  });
}

// one-shots
const SOUNDS = {
  // a bank of lights going out: the contactor opening (a heavy thump and a clack), the ballasts' hum dying away
  clunkOff: () => render(0.9, (ctx, out) => {
    tone(ctx, out, 0, 0.4, { f: 58, f1: 36, gain: 1.0 });
    noise(ctx, out, 0, 0.07, { f: 1100, gain: 0.55 });
    noise(ctx, out, 0.003, 0.05, { type: 'bandpass', f: 2400, q: 4, gain: 0.35, seed: 13 });
    tone(ctx, out, 0.002, 0.06, { f: 3300, gain: 0.07 });
    tone(ctx, out, 0, 0.55, { f: 120, f1: 104, gain: 0.07, attack: 0.001 });
    tone(ctx, out, 0, 0.35, { f: 240, f1: 205, gain: 0.03, attack: 0.001 });
  }),
  // the starter motor turning the engine over, compression stroke by stroke, until it catches
  starter: () => render(1.0, (ctx, out) => {
    const o = ctx.createOscillator(), g = ctx.createGain(), lfo = ctx.createOscillator(), lg = ctx.createGain(), lp = ctx.createBiquadFilter();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(80, 0); o.frequency.linearRampToValueAtTime(102, 0.9);
    lfo.frequency.setValueAtTime(5, 0); lfo.frequency.linearRampToValueAtTime(7, 0.9); lg.gain.value = 0.4;
    lp.type = 'lowpass'; lp.frequency.value = 650;
    env(g.gain, 0, [[0, 0], [0.04, 0.5], [0.85, 0.48], [0.98, 0]]);
    lfo.connect(lg).connect(g.gain);
    o.connect(lp).connect(g).connect(out);
    o.start(0); lfo.start(0); o.stop(1.0); lfo.stop(1.0);
    noise(ctx, out, 0, 0.95, { type: 'bandpass', f: 1800, q: 2, gain: 0.08 });
    for (let k = 0; k < 5; k++) tone(ctx, out, 0.08 + k * 0.17, 0.12, { f: 55, f1: 40, gain: 0.35 });
  }),
  catch: () => render(1.0, (ctx, out) => {
    tone(ctx, out, 0, 0.5, { f: 48, f1: 36, gain: 1.0 });
    noise(ctx, out, 0, 0.45, { f: 500, f1: 180, gain: 0.7 });
    noise(ctx, out, 0.03, 0.3, { type: 'bandpass', f: 220, q: 1.5, gain: 0.5 });
  }),
  // the throttle opening: a deep roar with the turbo spooling
  roar: () => render(2.2, (ctx, out) => {
    noise(ctx, out, 0, 2.0, { f: 300, f1: 1200, gain: 0.45, attack: 0.08 });
    tone(ctx, out, 0.3, 1.8, { f: 1400, f1: 3600, gain: 0.03, attack: 0.6 });
  }),
  // the door going: a boom, the crash, metal ringing, shards
  impact: () => render(2.6, (ctx, out) => {
    tone(ctx, out, 0, 0.9, { f: 75, f1: 28, gain: 1.0, attack: 0.002 });
    noise(ctx, out, 0, 0.9, { f: 5000, f1: 700, gain: 0.9 });
    noise(ctx, out, 0, 1.6, { type: 'bandpass', f: 380, q: 0.9, gain: 0.5, seed: 11 });
    for (const [f, d, a] of [[410, 1.6, 0.12], [873, 1.2, 0.09], [1433, 0.9, 0.07], [2212, 0.7, 0.05], [3170, 0.5, 0.04]]) tone(ctx, out, 0.01, d, { f, gain: a, type: 'triangle' });
    const r = rnd(21);
    for (let i = 0; i < 40; i++) { const t = 0.05 + Math.pow(r(), 1.8) * 1.6; tone(ctx, out, t, 0.06 + r() * 0.08, { f: 2500 + r() * 4500, gain: 0.02 + r() * 0.04 }); }
  }),
  // the lab coming down: thuds, panels slapping, rattling bits, a low rumble
  debris: () => render(4.0, (ctx, out) => {
    noise(ctx, out, 0, 3.6, { f: 160, gain: 0.35, attack: 0.3 });
    const r = rnd(33);
    for (let i = 0; i < 70; i++) {
      const t = Math.pow(r(), 1.5) * 3.4, big = r() < 0.3;
      if (big) { tone(ctx, out, t, 0.25, { f: 70 + r() * 50, f1: 40, gain: 0.25 + r() * 0.3 }); noise(ctx, out, t, 0.18, { f: 1200, gain: 0.25 }); }
      else noise(ctx, out, t, 0.05 + r() * 0.12, { type: 'bandpass', f: 400 + r() * 3000, q: 2 + r() * 6, gain: 0.08 + r() * 0.2, seed: 40 + i });
    }
  }),
  // the camera whipping round
  whoosh: () => render(0.9, (ctx, out) => {
    const src = ctx.createBufferSource(), flt = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = noiseBuffer(ctx, 0.95, 5);
    flt.type = 'bandpass'; flt.Q.value = 1.2;
    env(flt.frequency, 0, [[0, 300], [0.35, 2200], [0.85, 500]]);
    env(g.gain, 0, [[0, 0], [0.3, 0.35], [0.85, 0]]);
    src.connect(flt).connect(g).connect(out);
    src.start(0);
  }),
};

export async function makeSounds() {
  const names = Object.keys(SOUNDS);
  const bufs = await Promise.all([engineLoop(), humLoop(), ...names.map((n) => SOUNDS[n]())]);
  return Object.fromEntries([['engine', bufs[0]], ['hum', bufs[1]], ...names.map((n, i) => [n, bufs[i + 2]])]);
}

// engine revs for a road speed (m/s): first gear from idle, then up through the box between 1100 and 1800 rpm
const GEARS = [0, 3.5, 7.5, 12, 17, 22.5, 29, 37];
export function revs(v) {
  if (v < 0.05) return IDLE_RPM;
  for (let g = 1; g < GEARS.length; g++) {
    if (v < GEARS[g]) { const u = (v - GEARS[g - 1]) / (GEARS[g] - GEARS[g - 1]); return (g === 1 ? 900 : 1100) + 700 * u; }
  }
  return 1800;
}

// a buffer as a 16-bit WAV, all its channels (for the harness to mux into the film)
export function toWav(buffer) {
  const ch = buffer.numberOfChannels, d = [...Array(ch)].map((_, c) => buffer.getChannelData(c)), n = d[0].length, sr = buffer.sampleRate;
  const out = new DataView(new ArrayBuffer(44 + n * 2 * ch));
  const str = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); out.setUint32(4, 36 + n * 2 * ch, true); str(8, 'WAVE'); str(12, 'fmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true); out.setUint32(24, sr, true);
  out.setUint32(28, sr * 2 * ch, true); out.setUint16(32, 2 * ch, true); out.setUint16(34, 16, true); str(36, 'data'); out.setUint32(40, n * 2 * ch, true);
  for (let i = 0, o = 44; i < n; i++) for (let c = 0; c < ch; c++, o += 2) out.setInt16(o, Math.max(-1, Math.min(1, d[c][i])) * 32767, true);
  return out.buffer;
}
