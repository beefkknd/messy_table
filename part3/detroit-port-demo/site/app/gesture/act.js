// Turns what the hands are doing into the mouse, wheel and key events the pages already understand.
// Works from the top document down through same-origin frames, so the pages themselves are not changed.

const DRAG_SLOP = 22;       // px a held pinch may wander and still count as a click
const DRAG_SOON = 0.25;     // seconds: a pinch shorter than this is a click unless it travels DRAG_FAR
const DRAG_FAR = 70;
const DRAG_OFF_TARGET = 130; // px before a pinch that began on a button turns into a drag
const REWIND_MS = 130;      // a click lands where the pointer was this long before the pinch closed: the hand shifts as it pinches
const SNAP = 56;            // px: the pointer takes the nearest clickable thing within this distance
const ZOOM_GAIN = 1100;     // wheel units per doubling of the distance between two pinched hands
const ZOOM_START = 0.07;    // change in that distance (log) before a two-hand move counts as zoom
const TILT_START = 28;      // px both hands move together before it counts as turn / tilt
const SCROLL_GAIN = 3;
const HOLD = 0.5;           // seconds a pose is held before it counts
const CLICKABLE = 'button, a[href], input:not([type=range]), select, label, summary, [role=button], [data-id], [data-row], [data-item], [data-v], [data-tab], .jm-mk';

function allowSyntheticCapture(win) {
  if (win.__gestureCapture) return;
  win.__gestureCapture = true;
  for (const name of ['setPointerCapture', 'releasePointerCapture']) {
    const original = win.Element.prototype[name];
    win.Element.prototype[name] = function (id) {
      try { return original.call(this, id); } catch { return undefined; } // no real pointer is down during a hand drag
    };
  }
}

// The innermost element at a window position, with the offset of its frame from the window.
function resolve(x, y) {
  let doc = document, el = doc.elementFromPoint(x, y), ox = 0, oy = 0;
  while (el && el.tagName === 'IFRAME') {
    let inner = null;
    try { inner = el.contentDocument; } catch { inner = null; }
    if (!inner) break;
    const r = el.getBoundingClientRect();
    ox += r.left; oy += r.top;
    doc = inner;
    allowSyntheticCapture(doc.defaultView);
    el = doc.elementFromPoint(x - ox, y - oy);
  }
  return el ? { el, win: doc.defaultView, ox, oy } : null;
}

// The nearest clickable thing to the pointer in the document it is over, or null. Returns the point to press, in window coordinates.
function snap(target, x, y) {
  const doc = target.win.document, px = x - target.ox, py = y - target.oy;
  let best = null;
  for (const el of doc.querySelectorAll(CLICKABLE)) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || el.disabled) continue;
    const cx = Math.min(r.right - 3, Math.max(r.left + 3, px)), cy = Math.min(r.bottom - 3, Math.max(r.top + 3, py));
    const d = Math.hypot(cx - px, cy - py);
    if (d > SNAP) continue;
    const score = d > 0 ? d : -1 / (r.width * r.height); // inside several: the smallest wins
    if (best && score >= best.score) continue;
    const top = doc.elementFromPoint(cx, cy);
    if (!top || !el.contains(top)) continue;
    best = { score, el, x: cx + target.ox, y: cy + target.oy, box: { x: r.left + target.ox, y: r.top + target.oy, w: r.width, h: r.height } };
  }
  return best;
}

function fire(target, type, x, y, { button = 0, buttons = 0, deltaY = 0 } = {}) {
  const { el, win, ox, oy } = target;
  const init = { bubbles: true, cancelable: true, composed: true, view: win, clientX: x - ox, clientY: y - oy, screenX: x, screenY: y, button, buttons };
  let event;
  if (type === 'wheel') event = new win.WheelEvent(type, { ...init, deltaY, deltaMode: 0 });
  else if (type.startsWith('pointer')) event = new win.PointerEvent(type, { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true });
  else event = new win.MouseEvent(type, init);
  el.dispatchEvent(event);
}

function scrollBox(target) {
  for (let el = target.el; el && el.nodeType === 1; el = el.parentElement) {
    const flow = target.win.getComputedStyle(el).overflowY;
    if ((flow === 'auto' || flow === 'scroll') && el.scrollHeight > el.clientHeight + 4) return el;
  }
  return target.win.document.scrollingElement;
}

// Escape, sent to the innermost page showing in the middle of the frame.
export function back(frame) {
  const r = frame.getBoundingClientRect(), target = resolve(r.left + r.width / 2, r.top + r.height / 2);
  const win = target?.win ?? frame.contentWindow;
  for (const type of ['keydown', 'keyup']) {
    win.dispatchEvent(new win.KeyboardEvent(type, { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
  }
}

// hooks: { menu(), back() } are called when their pose has been held.
export function createActor(hooks) {
  let drag = null;       // { target, x0, y0, sx, sy, button, moved }
  let two = null;        // both hands pinched: { kind: null | 'zoom' | 'tilt', span, mx, my, target }
  let waitRelease = false;
  let lastY = null;
  const trail = [];      // recent { at, x, y, target, near } while the hand is open
  const held = { menu: 0, back: 0 }, fired = { menu: false, back: false };

  const endTwo = () => {
    if (two?.kind === 'tilt') fire(two.target, 'pointerup', two.lx, two.ly, { button: 2 });
    two = null;
  };
  const endDrag = (x, y, cancelled) => {
    if (!drag) return;
    const { target, x0, y0, sx, sy, button, moved } = drag;
    const [ux, uy] = moved ? [x - sx + x0, y - sy + y0] : [x0, y0];
    drag = null;
    if (cancelled) return fire(target, 'pointercancel', ux, uy, { button });
    fire(target, 'pointerup', ux, uy, { button });
    fire(target, 'mouseup', ux, uy, { button });
    if (!moved && button === 0) fire(target, 'click', ux, uy);
  };

  // A pose counts once it has been held; a flicker of the label does not reset it at once.
  const hold = (name, on, dt) => {
    held[name] = on ? held[name] + dt : Math.max(0, held[name] - dt * 2);
    if (held[name] === 0) fired[name] = false;
    if (held[name] >= HOLD && !fired[name]) { fired[name] = true; hooks[name]?.(); }
    return on ? Math.min(1, held[name] / HOLD) : 0;
  };

  // state: what interpret.js returns. Returns what to draw: { x, y, mode, box, progress }.
  return (state, dt) => {
    const { primary: p, second: s, span } = state;
    if (!p) {
      endDrag(0, 0, true);
      endTwo(); lastY = null; trail.length = 0;
      hold('menu', false, dt); hold('back', false, dt);
      return null;
    }
    const x = p.x * innerWidth, y = p.y * innerHeight, now = performance.now();
    const target = resolve(x, y);
    if (!target) return { x, y, mode: 'point', box: null };

    if (s && p.pinch === 'index' && s.pinch === 'index') {
      endDrag(x, y, true);
      waitRelease = true;
      const mx = ((p.x + s.x) / 2) * innerWidth, my = ((p.y + s.y) / 2) * innerHeight;
      if (!two) two = { kind: null, span, mx, my, target: resolve(mx, my) ?? target };
      // Hands apart or together zooms; both hands moved the same way turns and tilts. Whichever starts first holds until release.
      if (!two.kind) {
        if (Math.abs(Math.log(span / two.span)) > ZOOM_START) two.kind = 'zoom';
        else if (Math.hypot(mx - two.mx, my - two.my) > TILT_START) {
          two.kind = 'tilt';
          fire(two.target, 'pointerdown', two.mx, two.my, { button: 2, buttons: 2 });
        }
      }
      if (two.kind === 'zoom') {
        const deltaY = -Math.log(span / two.span) * ZOOM_GAIN;
        two.span = span;
        if (Math.abs(deltaY) > 0.5) fire(two.target, 'wheel', mx, my, { deltaY });
      } else if (two.kind === 'tilt') fire(two.target, 'pointermove', mx, my, { button: -1, buttons: 2 });
      two.lx = mx; two.ly = my;
      return { x: mx, y: my, mode: two.kind ?? 'two', box: null };
    }
    endTwo();
    if (waitRelease) {
      if (p.pinch || s?.pinch) return { x, y, mode: 'point', box: null };
      waitRelease = false;
    }

    let mode = 'point', box = null;
    if (p.pinch) {
      const button = p.pinch === 'middle' ? 2 : 0, buttons = button === 2 ? 2 : 1;
      if (!drag) {
        const before = trail.find((t) => now - t.at <= REWIND_MS) ?? { x, y, target, near: snap(target, x, y) };
        const press = before.near ? { target: { ...before.target, el: before.near.el }, x: before.near.x, y: before.near.y } : before;
        drag = { target: press.target, x0: press.x, y0: press.y, sx: x, sy: y, button, moved: false, age: 0, box: before.near?.box ?? null };
        fire(drag.target, 'pointerdown', drag.x0, drag.y0, { button, buttons });
        fire(drag.target, 'mousedown', drag.x0, drag.y0, { button, buttons });
      } else {
        drag.age += dt;
        const far = Math.hypot(x - drag.sx, y - drag.sy);
        if (!drag.moved && far > (drag.box ? DRAG_OFF_TARGET : drag.age < DRAG_SOON ? DRAG_FAR : DRAG_SLOP)) drag.moved = true;
        if (drag.moved) {
          const mx = x - drag.sx + drag.x0, my = y - drag.sy + drag.y0;
          fire(drag.target, 'pointermove', mx, my, { button: -1, buttons });
          fire(drag.target, 'mousemove', mx, my, { buttons });
        }
      }
      mode = drag.moved ? 'drag' : 'press';
      box = drag.moved ? null : drag.box;
    } else {
      endDrag(x, y, false);
      const near = snap(target, x, y);
      trail.push({ at: now, x, y, target, near });
      while (trail.length && now - trail[0].at > 400) trail.shift();
      fire(target, 'pointermove', x, y);
      fire(target, 'mousemove', x, y);
      box = near?.box ?? null;
    }

    if (p.fist) {
      if (lastY !== null) scrollBox(target).scrollBy(0, (lastY - y) * SCROLL_GAIN);
      lastY = y;
      mode = 'scroll';
    } else lastY = null;

    const menu = hold('menu', p.pointing, dt), goBack = hold('back', p.thumbDown, dt);
    if (p.pointing) mode = 'menu';
    if (p.thumbDown) mode = 'back';
    return { x, y, mode, box, progress: Math.max(menu, goBack) };
  };
}
