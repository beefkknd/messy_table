// Corner radar in the 3D view: the 2D map around the camera's target, turned so the camera looks up the radar.
import { viewTransform, drawBase, drawLive, drawCompass, MAP } from './mapdraw.js';

export function createRadar(canvas, data, stage, handlers) {
  const g = canvas.getContext('2d');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const size = canvas.clientWidth || 196;
  canvas.width = canvas.height = Math.round(size * dpr);
  const view = { cx: 0, cy: 0, scale: 1, rot: 0 };

  canvas.addEventListener('click', (e) => {
    const r = canvas.getBoundingClientRect();
    const [x, y] = viewTransform(view, size, size).toSite(e.clientX - r.left, e.clientY - r.top);
    handlers.goTo(x, y);
  });

  return {
    draw() {
      const { camera, controls } = stage;
      const tx = controls.target.x, ty = -controls.target.z;
      const fx = tx - camera.position.x, fy = ty + camera.position.z;
      const range = Math.min(1500, Math.max(160, Math.hypot(fx, fy, camera.position.y) * 0.9));
      Object.assign(view, { cx: tx, cy: ty, scale: size / 2 / range, rot: Math.atan2(fy, fx) - Math.PI / 2 });
      const t = viewTransform(view, size, size);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, size, size);
      g.save();
      g.beginPath();
      g.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
      g.clip();
      g.fillStyle = MAP.bg;
      g.fillRect(0, 0, size, size);
      drawBase(g, { ...t, m: t.m.map((v) => v * dpr) }, view, data, { detail: true });
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawLive(g, t, view, { ...data, labels: data.labels.items, followed: data.followed(), selected: data.selected() }, { port: true });
      const [cx, cy] = t.toScreen(camera.position.x, -camera.position.z);
      const half = ((camera.fov * camera.aspect) / 2) * (Math.PI / 180) * 0.8;
      g.beginPath();
      g.moveTo(cx, cy);
      g.arc(cx, cy, size, -Math.PI / 2 - half, -Math.PI / 2 + half);
      g.closePath();
      g.fillStyle = 'rgba(255,255,255,0.08)';
      g.fill();
      g.restore();
      g.beginPath();
      g.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
      g.strokeStyle = 'rgba(143,217,246,0.9)';
      g.lineWidth = 2;
      g.stroke();
      const nr = size / 2 - 14, na = view.rot - Math.PI / 2;
      drawCompass(g, size / 2 + Math.cos(na) * nr, size / 2 + Math.sin(na) * nr, view.rot);
    },
  };
}
