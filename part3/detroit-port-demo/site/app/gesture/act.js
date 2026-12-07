// Turns what the hands are doing into the mouse, wheel and key events the pages already understand.
// Works from the top document down through same-origin frames, so the pages themselves are not changed.

const CLICK_SLOP = 16;      // px a pinch may wander and still count as a click
const ZOOM_GAIN = 1100;     // wheel units per doubling of the distance between two pinched hands
const SCROLL_GAIN = 2.2;
const SPREAD_GAIN = 1.6;    // slider travel per window-diagonal of palm movement
const SPREAD_DEAD = 0.025;
const BACK_HOLD = 0.6;      // seconds a V sign is held before it counts
const CLICKABLE = 'button, a, input, select, label, summary, [role=button], [data-id], [data-row], [data-item], [data-v], [data-tab]';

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

// The innermost element at a window position, with that position in its own frame's coordinates.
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

function findSlider(doc = document) {
  const here = [...doc.querySelectorAll('.i-scrub')].find((s) => s.getClientRects().length);
  if (here) return here;
  for (const frame of doc.querySelectorAll('iframe')) {
    let inner = null;
    try { inner = frame.contentDocument; } catch { inner = null; }
    const found = inner && frame.getClientRects().length && findSlider(inner);
    if (found) return found;
  }
  return null;
}

export function createActor() {
  let drag = null;       // { target, x0, y0, button, moved }
  let two = null;        // { kind: 'zoom' | 'spread', span, slider, value0 }
  let waitRelease = false;
  let lastY = null;
  let backHeld = 0, backFired = false;

  const endDrag = (x, y, cancelled) => {
    if (!drag) return;
    const { target, x0, y0, button, moved } = drag;
    const [ux, uy] = moved ? [x, y] : [x0, y0];
    drag = null;
    if (cancelled) return fire(target, 'pointercancel', ux, uy, { button });
    fire(target, 'pointerup', ux, uy, { button });
    fire(target, 'mouseup', ux, uy, { button });
    if (!moved && button === 0) fire(target, 'click', ux, uy);
  };

  // state: what interpret.js returns. Returns what to draw: { x, y, mode, box }.
  return (state, dt) => {
    const { primary: p, second: s, span } = state;
    if (!p) {
      endDrag(0, 0, true);
      two = null; lastY = null; backHeld = 0;
      return null;
    }
    const x = p.x * innerWidth, y = p.y * innerHeight;
    const target = resolve(x, y);
    if (!target) return { x, y, mode: 'point', box: null };
    let mode = 'point';

    const bothPinch = s && p.pinch === 'index' && s.pinch === 'index';
    const bothOpen = s && p.open && s.open;
    if (bothPinch || (bothOpen && two?.kind !== 'zoom')) {
      endDrag(x, y, true);
      waitRelease = true;
      const kind = bothPinch ? 'zoom' : 'spread';
      if (two?.kind !== kind) {
        const slider = kind === 'spread' ? findSlider() : null;
        two = { kind, span, slider, value0: slider ? +slider.value : 0 };
      }
      if (kind === 'zoom') {
        const deltaY = -Math.log(span / two.span) * ZOOM_GAIN;
        two.span = span;
        if (Math.abs(deltaY) > 0.5) fire(target, 'wheel', x, y, { deltaY });
      } else if (two.slider) {
        const change = span - two.span;
        const travel = Math.abs(change) < SPREAD_DEAD ? 0 : (change - Math.sign(change) * SPREAD_DEAD) * SPREAD_GAIN;
        const { slider } = two, min = +slider.min || 0, max = +slider.max || 100;
        const value = Math.round(Math.min(max, Math.max(min, two.value0 + travel * (max - min))));
        if (value !== +slider.value) {
          slider.value = value;
          slider.dispatchEvent(new slider.ownerDocument.defaultView.Event('input', { bubbles: true }));
        }
      }
      return { x, y, mode: kind === 'spread' && !two.slider ? 'point' : kind, box: null };
    }
    two = null;
    if (waitRelease) {
      if (p.pinch || s?.pinch) return { x, y, mode: 'point', box: null };
      waitRelease = false;
    }

    if (p.pinch) {
      const button = p.pinch === 'middle' ? 2 : 0, buttons = button === 2 ? 2 : 1;
      if (!drag) {
        drag = { target, x0: x, y0: y, button, moved: false };
        fire(target, 'pointerdown', x, y, { button, buttons });
        fire(target, 'mousedown', x, y, { button, buttons });
      } else {
        if (!drag.moved && Math.hypot(x - drag.x0, y - drag.y0) > CLICK_SLOP) drag.moved = true;
        if (drag.moved) {
          fire(drag.target, 'pointermove', x, y, { button: -1, buttons });
          fire(drag.target, 'mousemove', x, y, { buttons });
        }
      }
      mode = drag.moved ? 'drag' : 'press';
    } else {
      endDrag(x, y, false);
      fire(target, 'pointermove', x, y);
      fire(target, 'mousemove', x, y);
    }

    if (p.fist) {
      if (lastY !== null) scrollBox(target).scrollBy(0, (lastY - y) * SCROLL_GAIN);
      lastY = y;
      mode = 'scroll';
    } else lastY = null;

    if (p.victory) {
      backHeld += dt;
      mode = 'back';
      if (backHeld > BACK_HOLD && !backFired) {
        backFired = true;
        for (const type of ['keydown', 'keyup']) {
          target.win.dispatchEvent(new target.win.KeyboardEvent(type, { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
        }
      }
    } else { backHeld = 0; backFired = false; }

    let box = null;
    const hit = mode === 'point' || mode === 'press' ? target.el.closest?.(CLICKABLE) : null;
    if (hit) {
      const r = hit.getBoundingClientRect();
      box = { x: r.left + target.ox, y: r.top + target.oy, w: r.width, h: r.height };
    }
    return { x, y, mode, box, progress: mode === 'back' ? Math.min(1, backHeld / BACK_HOLD) : 0 };
  };
}
