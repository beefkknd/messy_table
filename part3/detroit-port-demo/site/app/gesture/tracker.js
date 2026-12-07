// Camera and Google's MediaPipe gesture model, both run in the browser. Nothing leaves the page.
import { FilesetResolver, GestureRecognizer } from '../vendor/node_modules/@mediapipe/tasks-vision/vision_bundle.mjs';

const WASM = new URL('../vendor/node_modules/@mediapipe/tasks-vision/wasm', import.meta.url).href;
const MODEL = new URL('../vendor/mediapipe-models/gesture_recognizer.task', import.meta.url).href;

export async function loadModel() {
  const files = await FilesetResolver.forVisionTasks(WASM);
  const options = (delegate) => ({ baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: 'VIDEO', numHands: 2 });
  try {
    return { recognizer: await GestureRecognizer.createFromOptions(files, options('GPU')), delegate: 'GPU' };
  } catch (gpuError) {
    console.warn('gesture model: GPU start failed, using CPU', gpuError);
    return { recognizer: await GestureRecognizer.createFromOptions(files, options('CPU')), delegate: 'CPU' };
  }
}

// Calls onHands(hands, aspect) for every new camera frame. Returns a stop function.
export async function startCamera(video, recognizer, onHands) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser gives the page no camera access (the page must be on https or localhost).');
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false });
  video.srcObject = stream;
  await video.play();
  let running = true, lastTime = -1;
  const tick = () => {
    if (!running) return;
    if (video.readyState >= 2 && video.currentTime !== lastTime) {
      lastTime = video.currentTime;
      const result = recognizer.recognizeForVideo(video, performance.now());
      const hands = (result.landmarks ?? []).map((lm, i) => ({
        id: result.handedness?.[i]?.[0]?.categoryName ?? `hand${i}`,
        gesture: result.gestures?.[i]?.[0]?.categoryName ?? 'None',
        lm,
      }));
      onHands(hands, video.videoWidth / video.videoHeight || 16 / 9);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return () => {
    running = false;
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  };
}
