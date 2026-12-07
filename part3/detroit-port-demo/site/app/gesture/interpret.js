// Hand landmarks in, a plain description of what the hands are doing out. No page, no camera.
// A hand is { id, lm: 21 points {x, y} in camera picture units 0..1, gesture: the model's own label }.

const PINCH_ON = 0.3, PINCH_OFF = 0.45;
// The part of the camera picture that maps to the whole window, so nobody has to reach for the corners.
const REACH = { x0: 0.18, x1: 0.82, y0: 0.15, y1: 0.75 };

const dist = (a, b, aspect) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
const clamp01 = (v) => Math.min(1, Math.max(0, v));

// Smooths a still hand hard and a moving hand lightly.
function smoother() {
  let last = null;
  return (p, dt) => {
    if (!last) return (last = { ...p });
    const speed = Math.hypot(p.x - last.x, p.y - last.y) / Math.max(dt, 1e-3);
    const k = clamp01(0.12 + speed * 0.9);
    last = { x: last.x + (p.x - last.x) * k, y: last.y + (p.y - last.y) * k };
    return last;
  };
}

function readHand(hand, memory, aspect, dt) {
  const { lm } = hand;
  const size = dist(lm[0], lm[9], aspect) || 1e-6;
  const index = dist(lm[4], lm[8], aspect) / size, middle = dist(lm[4], lm[12], aspect) / size;
  const was = memory.pinch;
  let pinch = null;
  if (index < (was === 'index' ? PINCH_OFF : PINCH_ON)) pinch = 'index';
  else if (middle < (was === 'middle' ? PINCH_OFF : PINCH_ON) && index > 0.5) pinch = 'middle';
  memory.pinch = pinch;
  // The palm, not a fingertip: it stays put while the fingers pinch.
  const palm = { x: (lm[0].x + lm[5].x + lm[17].x) / 3, y: (lm[0].y + lm[5].y + lm[17].y) / 3 };
  const raw = {
    x: clamp01((1 - palm.x - REACH.x0) / (REACH.x1 - REACH.x0)),
    y: clamp01((palm.y - REACH.y0) / (REACH.y1 - REACH.y0)),
  };
  const p = memory.smooth(raw, dt);
  return {
    id: hand.id, x: p.x, y: p.y, pinch, ratio: index,
    fist: !pinch && hand.gesture === 'Closed_Fist',
    pointing: !pinch && hand.gesture === 'Pointing_Up',
    thumbDown: !pinch && hand.gesture === 'Thumb_Down',
  };
}

export function createInterpreter() {
  const memory = new Map();
  let primaryId = null;
  return (hands, dt, aspect = 16 / 9) => {
    for (const id of [...memory.keys()]) if (!hands.some((h) => h.id === id)) memory.delete(id);
    const read = hands.slice(0, 2).map((h) => {
      if (!memory.has(h.id)) memory.set(h.id, { pinch: null, smooth: smoother() });
      return readHand(h, memory.get(h.id), aspect, dt);
    });
    if (!read.some((h) => h.id === primaryId)) primaryId = read[0]?.id ?? null;
    const primary = read.find((h) => h.id === primaryId) ?? null;
    const second = read.find((h) => h.id !== primaryId) ?? null;
    const span = primary && second ? Math.hypot(primary.x - second.x, primary.y - second.y) : null;
    return { primary, second, span };
  };
}
