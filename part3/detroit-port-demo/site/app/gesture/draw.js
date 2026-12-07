// Draws the hands as a plain outline in a corner box, and the pointer over the page. The camera picture itself is never drawn.

const FINGERS = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];
const PALM = [0, 1, 5, 9, 13, 17];
const LABEL = { press: 'click', drag: 'drag', zoom: 'zoom', tilt: 'turn / tilt', two: 'two hands', scroll: 'scroll', menu: 'menu', back: 'back' };
const GOLD = '#d8a02a';

export function createPainter(pointerCanvas, handCanvas) {
  const pg = pointerCanvas.getContext('2d'), hg = handCanvas.getContext('2d');

  function fit(canvas) {
    const ratio = Math.min(devicePixelRatio || 1, 2), w = Math.round(canvas.clientWidth * ratio), h = Math.round(canvas.clientHeight * ratio);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    return ratio;
  }

  function hands(list) {
    fit(handCanvas);
    const w = handCanvas.width, h = handCanvas.height;
    hg.clearRect(0, 0, w, h);
    hg.lineCap = hg.lineJoin = 'round';
    hg.fillStyle = hg.strokeStyle = '#e9eef8';
    for (const { lm } of list) {
      const at = (i) => [(1 - lm[i].x) * w, lm[i].y * h];
      const size = Math.hypot((lm[0].x - lm[9].x) * w, (lm[0].y - lm[9].y) * h);
      hg.lineWidth = Math.max(3, size * 0.22);
      hg.beginPath();
      PALM.forEach((i, n) => (n ? hg.lineTo(...at(i)) : hg.moveTo(...at(i))));
      hg.closePath();
      hg.fill();
      hg.stroke();
      for (const finger of FINGERS) {
        hg.beginPath();
        hg.moveTo(...at(finger[0] === 1 ? 0 : finger[0]));
        for (const i of finger) hg.lineTo(...at(i));
        hg.stroke();
      }
    }
  }

  function pointer(view) {
    const ratio = fit(pointerCanvas);
    pg.setTransform(ratio, 0, 0, ratio, 0, 0);
    pg.clearRect(0, 0, pointerCanvas.clientWidth, pointerCanvas.clientHeight);
    if (!view) return;
    const { x, y, mode, box, progress } = view;
    if (box) {
      pg.fillStyle = 'rgba(216, 160, 42, .22)';
      pg.fillRect(box.x - 4, box.y - 4, box.w + 8, box.h + 8);
      pg.strokeStyle = GOLD;
      pg.lineWidth = 3;
      pg.strokeRect(box.x - 4, box.y - 4, box.w + 8, box.h + 8);
    }
    const active = mode !== 'point';
    pg.beginPath();
    pg.arc(x, y, active ? 9 : 14, 0, Math.PI * 2);
    pg.fillStyle = active ? GOLD : 'rgba(216, 160, 42, .18)';
    pg.fill();
    pg.lineWidth = 3;
    pg.strokeStyle = '#12203f';
    pg.stroke();
    pg.lineWidth = 1.5;
    pg.strokeStyle = '#fff';
    pg.stroke();
    if (progress > 0) {
      pg.beginPath();
      pg.arc(x, y, 22, -Math.PI / 2, -Math.PI / 2 + progress * Math.PI * 2);
      pg.strokeStyle = GOLD;
      pg.lineWidth = 4;
      pg.stroke();
    }
    if (LABEL[mode]) {
      pg.font = '600 12px ui-sans-serif, system-ui, sans-serif';
      const text = LABEL[mode], tw = pg.measureText(text).width;
      pg.fillStyle = '#12203f';
      pg.fillRect(x + 18, y - 10, tw + 12, 20);
      pg.fillStyle = '#fff';
      pg.fillText(text, x + 24, y + 4);
    }
  }

  return { hands, pointer };
}
