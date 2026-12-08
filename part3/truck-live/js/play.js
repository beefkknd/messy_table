// The page: the lab truck behind a title card; the first click or key starts the breakout and the drive with sound, and
// the page then plays on its own, starting over each time the song ends (stage.js). Where the browser lets sound start
// without a gesture, it starts at once with no card.
import { createStage } from './stage.js';

const card = document.getElementById('card'), line = card.querySelector('b');
const stage = createStage(document.getElementById('stage'));
let started = false;

function start(e) {
  if (started || (e && navigator.userActivation?.isActive === false)) return; // (a lone Shift is no gesture)
  started = true;
  removeEventListener('pointerdown', start);
  removeEventListener('keydown', start);
  let ctx = null;
  try {
    ctx = new AudioContext(); // inside the gesture, so the sound may start
    ctx.resume();
  } catch (e) {
    console.warn('no sound:', e.message);
  }
  line.textContent = 'Starting…';
  card.classList.add('going');
  stage.ready.then(() => {
    card.remove();
    return stage.play(ctx);
  }).catch(() => (line.textContent = 'The 3D model could not load.'));
}

stage.ready.then(() => {
  if (started) return;
  if (navigator.getAutoplayPolicy?.('audiocontext') === 'allowed') return start();
  line.textContent = 'Click anywhere to start';
  card.classList.add('ready');
}, () => (line.textContent = 'The 3D model could not load.'));
addEventListener('pointerdown', start);
addEventListener('keydown', start);
