// The 2D map is the same scene seen from straight above. Switching flies the camera: it rises and tilts to
// top-down while the field of view narrows (perspective flattens), tall things sink to their footprints, the
// canopies fade to outlines, and the map layer (markers, names, wedges, exits) fades in on an overlay canvas.
// Interruptible: the blend `t` simply turns around.
import * as THREE from 'three';
import { drawLive, MAP } from './mapdraw.js';

const MAP_FOV = 12, DURATION = 1.5, TOP = 0.0015;
const ease = (x) => x * x * (3 - 2 * x);
const smooth = (a, b, x) => ease(Math.min(1, Math.max(0, (x - a) / (b - a))));

function spherical(camera, target) {
  const off = camera.position.clone().sub(target);
  const s = new THREE.Spherical().setFromVector3(off);
  return { target: target.clone(), radius: s.radius, phi: s.phi, theta: s.theta, fov: camera.fov };
}

export function createMapView({ stage, scene, data, overlay, flatten, onBlend }) {
  const { camera, controls } = stage;
  const g = overlay.getContext('2d');
  let t = 0, goal = 0, from = null, to = null, dpr = 1;
  // the map's narrow fov needs a longer reach to show as much as the 3D view does
  const limits = { min: controls.minPolarAngle, max: controls.maxPolarAngle, dist: controls.maxDistance };

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    overlay.width = Math.round(overlay.clientWidth * dpr);
    overlay.height = Math.round(overlay.clientHeight * dpr);
  }
  new ResizeObserver(resize).observe(overlay);
  resize();

  function mapPoseFrom(p) {
    const half = p.radius * Math.tan((p.fov * Math.PI) / 360) * 1.25;
    return { target: p.target.clone().setY(0), radius: half / Math.tan((MAP_FOV * Math.PI) / 360), phi: TOP, theta: p.theta, fov: MAP_FOV };
  }

  function place(a, b, e) {
    const halfA = a.radius * Math.tan((a.fov * Math.PI) / 360), halfB = b.radius * Math.tan((b.fov * Math.PI) / 360);
    const fov = a.fov + (b.fov - a.fov) * e;
    const half = halfA + (halfB - halfA) * e;
    const radius = half / Math.tan((fov * Math.PI) / 360);
    let dTheta = b.theta - a.theta;
    if (dTheta > Math.PI) dTheta -= 2 * Math.PI;
    if (dTheta < -Math.PI) dTheta += 2 * Math.PI;
    const target = a.target.clone().lerp(b.target, e);
    const s = new THREE.Spherical(radius, a.phi + (b.phi - a.phi) * e, a.theta + dTheta * e);
    controls.target.copy(target);
    camera.position.copy(target).add(new THREE.Vector3().setFromSpherical(s));
    camera.fov = fov;
    camera.updateProjectionMatrix();
    camera.lookAt(target);
  }

  function applyBlend() {
    const f = smooth(0.12, 0.85, t);
    for (const o of flatten()) o.scale.y = 1 - 0.985 * f;
    scene.fog.near = 2200 + f * 40000;
    scene.fog.far = 9000 + f * 60000;
    onBlend(t, f);
  }

  // A transform for drawLive built from the camera, valid whenever the camera looks straight down.
  function transform() {
    const w = overlay.clientWidth, h = overlay.clientHeight;
    const v = new THREE.Vector3();
    const toScreen = (x, y) => {
      v.set(x, 0, -y).project(camera);
      return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h];
    };
    const c = controls.target;
    const [x0, y0] = toScreen(c.x, -c.z), [x1, y1] = toScreen(c.x + 10, -c.z);
    const scale = Math.hypot(x1 - x0, y1 - y0) / 10;
    return { t: { toScreen }, view: { scale, rot: Math.atan2(y1 - y0, x1 - x0), cx: c.x, cy: -c.z } };
  }

  return {
    get t() {
      return t;
    },
    get mode() {
      return goal ? '2d' : '3d';
    },
    set(mode) {
      const want = mode === '2d' ? 1 : 0;
      if (want === goal) return;
      goal = want;
      controls.enabled = false;
      if (want === 1) {
        if (t === 0) from = spherical(camera, controls.target);
        to = mapPoseFrom(from);
      } else if (t === 1) {
        to = spherical(camera, controls.target);
      }
    },
    // azimuth of the map's top-down pose (the map keeps the 3D view's heading)
    get theta() {
      return (to || spherical(camera, controls.target)).theta;
    },
    centreOn(x, y, radius) {
      if (!to) return;
      to.target.set(x, 0, -y);
      if (radius) to.radius = radius;
      if (t === 1) place(from, to, 1);
    },
    tick(dt) {
      if (t !== goal) {
        t = goal > t ? Math.min(1, t + dt / DURATION) : Math.max(0, t - dt / DURATION);
        place(from, to, ease(t));
        applyBlend();
        if (t === goal) {
          controls.enabled = true;
          controls.minPolarAngle = t === 1 ? TOP : limits.min;
          controls.maxPolarAngle = t === 1 ? TOP : limits.max;
          controls.enableRotate = t !== 1;
          controls.maxDistance = t === 1 ? limits.dist * 3.6 : limits.dist;
          controls.update();
        }
      } else if (t === 1) {
        to = spherical(camera, controls.target);
      }
    },
    draw(extra) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, overlay.width, overlay.height);
      const a = smooth(0.35, 0.95, t);
      if (a <= 0) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.globalAlpha = a;
      const { t: tr, view } = transform();
      drawLive(g, tr, view, { ...data, labels: data.labels.items, followed: data.followed(), selected: data.selected() }, { text: true, port: true, poles: data.poles(), exits: true, ...extra });
      g.globalAlpha = 1;
    },
    // Map-layer hits (place badges, label dots) checked before the 3D raycast.
    hit(X, Y) {
      if (t < 0.6) return null;
      const { t: tr } = transform();
      const near = (x, y, r) => {
        const [sx, sy] = tr.toScreen(x, y);
        return Math.hypot(sx - X, sy - Y) < r;
      };
      const place = data.places.find((p) => near(p.x, p.y, 13));
      if (place) return { type: 'place', item: place, x: place.x, y: place.y };
      const label = data.labels.items.find((i) => near(i.x, i.y, 9));
      if (label) return { type: 'label', item: label, x: label.x, y: label.y };
      const vehicle = data.vehicles.find((v) => v.pose && near(v.pose.x, v.pose.y, 10));
      if (vehicle) return { type: 'vehicle', item: vehicle, x: vehicle.pose.x, y: vehicle.pose.y };
      return null;
    },
    get mapColours() {
      return MAP;
    },
  };
}
