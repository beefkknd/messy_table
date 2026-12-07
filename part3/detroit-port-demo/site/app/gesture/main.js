// The hand-gesture page: the existing site in a frame, driven by hands instead of the mouse.
import { createInterpreter } from './interpret.js';
import { createActor } from './act.js';
import { createPainter } from './draw.js';
import { loadModel, startCamera } from './tracker.js';

const PAGES = { port: 'index.html', truck: 'truck-inspection.html' };
const $ = (id) => document.getElementById(id);
const frame = $('g-frame'), statusEl = $('g-status'), startCard = $('g-start'), startBtn = $('g-go'), startNote = $('g-note');

function open(page) {
  frame.src = PAGES[page] ?? PAGES.port;
  for (const b of document.querySelectorAll('[data-page]')) b.classList.toggle('on', b.dataset.page === page);
}
for (const b of document.querySelectorAll('[data-page]')) b.onclick = () => open(b.dataset.page);
open(new URLSearchParams(location.search).get('page') === 'truck' ? 'truck' : 'port');
$('g-help-btn').onclick = () => { $('g-help').hidden = !$('g-help').hidden; };

const interpret = createInterpreter(), act = createActor(), paint = createPainter($('g-pointer'), $('g-hands'));
let lastAt = performance.now(), frames = 0, fps = 0, fpsAt = lastAt, delegate = '';

function onHands(hands, aspect) {
  const now = performance.now(), dt = Math.min(0.1, (now - lastAt) / 1000);
  lastAt = now;
  frames += 1;
  if (now - fpsAt > 1000) { fps = Math.round((frames * 1000) / (now - fpsAt)); frames = 0; fpsAt = now; }
  const state = interpret(hands, dt, aspect);
  let view = null;
  try { view = act(state, dt); } catch (error) { console.error('gesture action failed', error); }
  paint.hands(hands);
  paint.pointer(view);
  const p = state.primary;
  statusEl.textContent = `${fps} fps ${delegate} · ${hands.length} hand${hands.length === 1 ? '' : 's'}`
    + (p ? ` · ${hands.map((h) => h.gesture).join(' + ')} · pinch ${p.ratio.toFixed(2)} · ${view?.mode ?? '-'}` : ' · show a hand to the camera');
}
// For checking the page without a camera: feed it hands by hand.
window.gestureTest = { feed: (hands) => onHands(hands, 16 / 9) };

let model = null;
const modelReady = loadModel().then((m) => {
  model = m;
  delegate = m.delegate;
  statusEl.textContent = 'hand model ready · camera off';
}).catch((error) => {
  console.error(error);
  statusEl.textContent = `hand model failed to load: ${error.message}`;
  startNote.textContent = `The hand model did not load: ${error.message}`;
});

startBtn.onclick = async () => {
  startBtn.disabled = true;
  startNote.textContent = 'Starting…';
  try {
    await modelReady;
    if (!model) return;
    await startCamera($('g-video'), model.recognizer, onHands);
    startCard.hidden = true;
    $('g-hands').hidden = false;
  } catch (error) {
    console.error(error);
    const why = error.name === 'NotAllowedError' ? 'Camera permission was refused. Allow the camera for this page and try again.'
      : error.name === 'NotFoundError' ? 'No camera was found on this computer.' : `The camera did not start: ${error.message}`;
    startNote.textContent = why;
    statusEl.textContent = why;
    startBtn.disabled = false;
  }
};
