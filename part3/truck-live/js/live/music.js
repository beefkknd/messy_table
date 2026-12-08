// "Run the Coast", drums B (truck-lab/music): where it is and the moments the cut scene is cut to. On this page the song
// plays once, from its first sound at the beams to the end of the file; the page then starts over (play.js).
// Times are seconds into the decoded track (117.81 BPM, bar 2.0372 s; downbeat of bar n near 0.523 + (n - 1) x 2.0372,
// onsets checked on the waveform). The song has no fade-out: a hard stop at bar 96 (194.035 s), then about 2 s of tail.
export const SONG = {
  url: new URL('../../audio/run-the-coast-drums-b.mp3', import.meta.url).href,
  rate: 48000,
  start: 0.519, // where playback starts: 14 ms before bar 1's first hit, faded in
  beams: 0.533, // bar 1: steady eighth notes, no kick, quiet and rising; the high beams strike on it
  revs: [2.565, 4.605], // bars 2 and 3: the truck revs on them (the launch falls on bar 4, 6.639)
  drums: 8.676, // bar 5: the kick and bass come in; the bumper meets the door
  out: 10.713, // bar 6: cut outside
  whip: 16.809, // bar 9: the full groove at full level; the chase camera arrives
};
// decoded once into a buffer usable by any context (an offline one: no autoplay warning, no user gesture needed)
export function decodeSong(bytes) {
  return new OfflineAudioContext(2, 1, SONG.rate).decodeAudioData(bytes.slice(0));
}

// where song time p (seconds of playback since SONG.start, unwrapped) is in the file
export function songAt(p) {
  return SONG.start + p;
}

// Plays the song from file position `pos` at context time `when` to the end of the file. out: the node it plays into.
export function createSongPlayer(ctx, out, buffer) {
  let src = null;
  return {
    start(when, pos) {
      const g = ctx.createGain();
      src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(g).connect(out);
      g.gain.setValueAtTime(0, when);
      g.gain.linearRampToValueAtTime(1, when + 0.006);
      src.start(when, pos);
    },
    update() {},
    stop(at) { try { src?.stop(at); } catch { /* already stopped */ } },
  };
}
