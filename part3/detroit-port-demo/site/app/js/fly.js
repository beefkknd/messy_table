// Game-style fly camera: W/S forward and back, A/D strafe, Q/E down and up, Shift faster, drag to look,
// wheel to change speed. Movement eases in and out (velocity follows the keys with a short time constant).
import * as THREE from 'three';

const KEYS = { w: [0, 0, -1], s: [0, 0, 1], a: [-1, 0, 0], d: [1, 0, 0], q: [0, -1, 0], e: [0, 1, 0] };

export function createFly(stage, onChange) {
  const { camera, controls, canvas } = stage;
  const held = new Set();
  const vel = new THREE.Vector3();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  let active = false, speed = 30, drag = null, shift = false;

  function setActive(on) {
    if (on === active) return;
    active = on;
    controls.enabled = !on;
    vel.set(0, 0, 0);
    if (on) {
      euler.setFromQuaternion(camera.quaternion, 'YXZ');
    } else {
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      const t = fwd.y < -0.05 ? camera.position.y / -fwd.y : 120;
      controls.target.copy(camera.position).addScaledVector(fwd, Math.min(600, t));
    }
    onChange(on);
  }

  const typing = (e) => e.target.closest?.('input, textarea, select');
  window.addEventListener('keydown', (e) => {
    shift = e.shiftKey;
    const k = e.key.toLowerCase();
    if (typing(e) || e.metaKey || e.ctrlKey || !(k in KEYS)) return;
    held.add(k);
    if (!active && document.getElementById('app').dataset.mode === '3d') setActive(true);
  });
  window.addEventListener('keyup', (e) => {
    shift = e.shiftKey;
    held.delete(e.key.toLowerCase());
  });
  window.addEventListener('blur', () => {
    held.clear();
    shift = false;
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (active && e.button === 0) drag = { x: e.clientX, y: e.clientY };
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    euler.y -= (e.clientX - drag.x) * 0.0032;
    euler.x = Math.max(-1.5, Math.min(1.5, euler.x - (e.clientY - drag.y) * 0.0032));
    drag = { x: e.clientX, y: e.clientY };
  });
  window.addEventListener('pointerup', () => (drag = null));
  canvas.addEventListener('wheel', (e) => {
    if (!active) return;
    e.preventDefault();
    speed = Math.min(400, Math.max(3, speed * Math.exp(-e.deltaY * 0.0015)));
    onChange(true, speed);
  }, { passive: false });

  const want = new THREE.Vector3();
  return {
    get active() {
      return active;
    },
    get speed() {
      return speed;
    },
    setActive,
    tick(dt) {
      if (!active) return;
      camera.quaternion.setFromEuler(euler);
      want.set(0, 0, 0);
      for (const k of held) want.add(new THREE.Vector3(...KEYS[k]));
      if (want.lengthSq()) want.normalize();
      const fast = shift ? 4 : 1;
      const lift = want.y;
      want.y = 0;
      want.applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, euler.y, 0, 'YXZ'))).multiplyScalar(speed * fast);
      want.y = lift * speed * fast * 0.7;
      vel.lerp(want, 1 - Math.exp(-dt * 7));
      camera.position.addScaledVector(vel, dt);
      camera.position.y = Math.max(1.6, Math.min(2500, camera.position.y));
    },
  };
}
