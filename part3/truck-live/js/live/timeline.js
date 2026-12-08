// The live clock and its named moments (breakout.js names its beats; 'drive' is the hand-over to the drive). It is
// ticked by live.js, from the audio clock while the sound plays; listeners fire once as the clock passes each moment, in
// order, at any frame rate.
export function createTimeline() {
  const moments = new Map([['drive', 0]]);
  const listeners = new Map();
  const fired = new Set();
  let t = 0;
  const fire = (name) => {
    fired.add(name);
    for (const fn of listeners.get(name) || []) fn(t);
  };
  return {
    get t() { return t; },
    moments,
    // name a moment (seconds on this clock)
    set(name, at) { moments.set(name, at); fired.delete(name); },
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(fn);
    },
    tick(dt) {
      t += dt;
      const due = [...moments].filter(([n, at]) => at <= t && !fired.has(n)).sort((a, b) => a[1] - b[1]);
      for (const [n] of due) fire(n);
    },
    // jump (stills, checks): moments before `to` count as passed without firing
    seek(to) {
      t = to;
      fired.clear();
      for (const [n, at] of moments) if (at <= to) fired.add(n);
    },
  };
}
