// The one place where sound starts. The cut scene's sound is a score (made by breakout.js): one-shots at moments, loops
// whose pitch and level follow curves (the engine, the lights' hum), the song from the beams, and the effects bus ducked
// under it. play() schedules the whole score ahead on the AudioContext's clock; mixScore() renders the same score
// offline for the film, so the two cannot differ. While a score plays the picture follows this clock (storyNow), so a
// stalled tab or a slow first press cannot pull the music off the picture.
// A context can only start inside a click or key (browser rule): the Live button makes one in its handler; without one
// everything stays silent and the first click or key starts the sound where the story is (unlock + play(score, t)).
import { SONG, decodeSong, songAt, createSongPlayer } from './music.js';

const LEAD = 0.05; // s: the score is anchored this far ahead, so its first sounds are not already late

// master -> limiter -> out; the effects bus (ducked under the music), the punch bus (the impact: never ducked), music
export function createBus(ctx, out = ctx.destination) {
  const master = ctx.createGain(), fx = ctx.createGain(), punch = ctx.createGain(), music = ctx.createGain();
  master.gain.value = MIX.master;
  music.gain.value = MIX.music;
  const lim = ctx.createDynamicsCompressor(); // a fast limiter: the impact's layers and the song together never clip
  lim.threshold.value = -9; lim.knee.value = 3; lim.ratio.value = 16; lim.attack.value = 0.002; lim.release.value = 0.15;
  for (const g of [fx, punch, music]) g.connect(master);
  master.connect(lim).connect(out);
  return { master, fx, punch, music, out: lim };
}
// levels (linear gain): the song sits just under the limiter; effects full in the dark, then ducked under the song
export const MIX = { master: 0.5, music: 1.0, duck: 0.3 };

// Schedule `score` on ctx: story time t plays at context time a0 + t; everything before story time `from` is skipped
// (or joined part way through). Returns the sources and players it made.
export function schedule(ctx, bus, buffers, score, a0, from = 0, song = null) {
  const made = { sources: [], loops: new Map(), song: null };
  const when = (t) => a0 + Math.max(t, from);
  for (const c of score.cues) {
    const b = buffers[c.buf];
    if (!b || c.at + b.duration <= from) continue;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = b;
    g.gain.value = c.gain ?? 1;
    src.connect(g).connect(bus[c.bus || 'fx']);
    src.start(when(c.at), Math.max(0, from - c.at));
    made.sources.push(src);
  }
  for (const l of score.loops) {
    if (l.until <= from) continue;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = buffers[l.buf];
    src.loop = true;
    src.connect(g).connect(bus.fx);
    const t0 = Math.max(l.at, from);
    const [r0, g0] = l.curve(t0);
    src.playbackRate.setValueAtTime(r0, when(t0));
    g.gain.setValueAtTime(g0, when(t0));
    for (let t = t0 + 1 / 60; t <= l.until; t += 1 / 60) {
      const [r, v] = l.curve(t);
      src.playbackRate.linearRampToValueAtTime(r, a0 + t);
      g.gain.linearRampToValueAtTime(v, a0 + t);
    }
    src.start(when(t0), (Math.max(0, from - l.at) * r0) % src.buffer.duration);
    made.sources.push(src);
    made.loops.set(l.name, { src, g });
  }
  const d = bus.fx.gain;
  d.setValueAtTime(score.duck[0][1], when(0));
  for (const [t, v] of score.duck) if (t >= from) d.linearRampToValueAtTime(v, a0 + t);
  if (song && score.music) made.song = startSong(ctx, bus, song, score.music, a0, from);
  return made;
}
// the song from its cue (or, if the story is past it, from where it would be now)
function startSong(ctx, bus, buffer, cue, a0, from) {
  const player = createSongPlayer(ctx, bus.music, buffer);
  const p = Math.max(0, from - cue.at);
  player.start(a0 + cue.at + p, songAt(p));
  player.anchor = a0 + cue.at; // context time of song time 0 (SONG.start), for songPos
  return player;
}

// the whole score offline (the film): channels 2 at SONG.rate
export async function mixScore(buffers, score, secs, song) {
  const ctx = new OfflineAudioContext(2, Math.ceil(secs * SONG.rate), SONG.rate);
  const bus = createBus(ctx);
  const made = schedule(ctx, bus, buffers, score, 0, 0, song);
  made.song?.update(0, secs + 1);
  return ctx.startRendering();
}

export function createAudio(timeline) {
  let ctx = null, bus = null, playing = null, a0 = null, score = null, buffers = null;
  let song = null, songBytes = null, songJob = null;
  const log = [];

  function heard() {
    const ts = ctx.getOutputTimestamp?.();
    if (ts && ts.performanceTime > 0) return ts.contextTime + (performance.now() - ts.performanceTime) / 1000;
    return ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0);
  }
  function stopNow() {
    if (!playing) return;
    const { bus: b, made } = playing, t = ctx.currentTime;
    b.master.gain.cancelScheduledValues(t);
    b.master.gain.setValueAtTime(b.master.gain.value, t);
    b.master.gain.linearRampToValueAtTime(0, t + 0.08); // no click
    for (const s of made.sources) try { s.stop(t + 0.1); } catch { /* not started */ }
    made.song?.stop(t + 0.1);
    setTimeout(() => b.out.disconnect(), 300);
    playing = null;
  }
  // the song: fetched bytes in, decoded off the main thread; a score already playing picks it up late, in place
  function loadSong(bytes) {
    songJob ??= Promise.resolve(bytes || fetch(SONG.url).then((r) => r.arrayBuffer()))
      .then(decodeSong)
      .then((b) => {
        song = b;
        if (playing && !playing.made.song && score?.music) playing.made.song = startSong(ctx, playing.bus, song, score.music, a0, ctx.currentTime + 0.02 - a0);
        return b;
      })
      .catch((e) => { console.warn('the music could not load:', e.message); songJob = null; });
    return songJob;
  }

  return {
    log,
    get context() { return ctx; },
    get running() { return ctx?.state === 'running'; },
    get anchored() { return a0 != null && ctx?.state === 'running'; },
    get song() { return song; },
    // given: a context made inside the click (the Live button makes one), else a new one (only inside a gesture)
    unlock(given) {
      ctx ??= given || new AudioContext();
      return ctx.resume();
    },
    // the song's bytes, fetched ahead by the lab page (a promise); decoded on the first press
    setSongBytes(p) { songBytes = p; },
    loadSong: () => loadSong(songBytes),
    // play `sc` with story time `from` now; buffers: the score's sound buffers
    play(sc, bufs, from = 0) {
      stopNow();
      score = sc; buffers = bufs;
      if (!ctx || ctx.state !== 'running') { a0 = null; return false; }
      // scheduled on the context clock and read on the heard one (behind it by the output latency): story time t is
      // heard at context time a0 + t, so the picture waits for the sound
      a0 = ctx.currentTime + LEAD - from;
      bus = createBus(ctx);
      playing = { bus, made: schedule(ctx, bus, buffers, score, a0, from, song) };
      if (!song && score.music) loadSong(songBytes);
      return true;
    },
    // story time by the audio clock (seconds since the score's t = 0 was heard)
    storyNow() { return a0 == null ? null : heard() - a0; },
    // the file position of the song being heard now (null if it is not playing)
    songPos() {
      const p = playing?.made.song;
      if (!p) return null;
      const u = heard() - p.anchor;
      return u < 0 ? null : songAt(u);
    },
    // once a frame: queue the song's next loop when it is near
    update() { playing?.made.song?.update(ctx.currentTime); },
    stop() { stopNow(); a0 = null; },
    // a named cue from code (the drive calls cue('drive') when it starts); recorded so a check can read the order
    cue(name) { log.push({ name, t: +timeline.t.toFixed(3) }); },
    // follow the picture: playback rate and gain of a playing loop (the engine's revs), eased over `tau` seconds
    param(name, { rate, gain }, tau = 0.06) {
      const p = playing?.made.loops.get(name);
      if (!p) return;
      const t = ctx.currentTime;
      if (rate != null) { p.src.playbackRate.cancelScheduledValues(t); p.src.playbackRate.setTargetAtTime(rate, t, tau); }
      if (gain != null) { p.g.gain.cancelScheduledValues(t); p.g.gain.setTargetAtTime(gain, t, tau); }
    },
  };
}
