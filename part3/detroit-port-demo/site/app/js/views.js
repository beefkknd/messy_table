// Camera moves: saved views, fly-to and follow, eased by a critically damped spring so moves settle naturally.
import * as THREE from 'three';
import { DEG } from './geo.js';

function spring(cur, vel, goal, dt, omega) {
  const x = cur.clone().sub(goal);
  const exp = Math.exp(-omega * dt);
  const tmp = vel.clone().addScaledVector(x, omega).multiplyScalar(dt);
  vel.sub(tmp.clone().multiplyScalar(omega)).multiplyScalar(exp);
  cur.copy(goal).add(x.add(tmp).multiplyScalar(exp));
}

// Gordie Howe's whole-site view was framed by hand; other sites fit theirs to meta.plaza_bounds_m.
const FRAMED = { 'gordie-howe': { pos: [-430, 400, 250], target: [-70, 0, 120] } };

// Looks at the bounds' centre from the west-south-west, 46 degrees down as the framed view does, far enough back
// for the longer side to fill about three quarters of the 42 degree view.
function fitBounds(b) {
  if (!Array.isArray(b) || b.length !== 4) return FRAMED['gordie-howe'];
  const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, span = Math.max(b[2] - b[0], b[3] - b[1], 200);
  const dist = Math.min(2600, (0.75 * span) / 2 / Math.tan(21 * DEG));
  const pitch = 46 * DEG, yaw = Math.atan2(130, -360);
  const hz = dist * Math.cos(pitch);
  return { pos: [cx + hz * Math.cos(yaw), dist * Math.sin(pitch), -cy + hz * Math.sin(yaw)], target: [cx, 0, -cy] };
}

export function savedViews(plaza, meta = {}) {
  const whole = FRAMED[meta.id] || fitBounds(meta.plaza_bounds_m);
  const views = [{ id: 'site', name: 'Whole site', key: '1', ...whole }];
  plaza.rows.forEach((row, i) => {
    const [cx, cy] = row.centre;
    const back = 95, side = 50, h = row.h * DEG;
    const fx = Math.cos(h), fy = Math.sin(h);
    const px = cx - fx * back + fy * side, py = cy - fy * back - fx * side;
    views.push({ id: row.line.id, name: `${row.line.group === 'commercial' ? 'Commercial' : 'Passenger'} booths${plaza.rows.filter((r) => r.line.group === row.line.group).length > 1 ? ` ${i + 1}` : ''}`, key: String(views.length + 1), pos: [px, 48, -py], target: [cx + fx * 8, 0, -(cy + fy * 8)] });
  });
  const row = plaza.rows.find((r) => r.line.group === 'commercial') || plaza.rows[0];
  if (row) {
    const h = row.h * DEG, fx = Math.cos(h), fy = Math.sin(h), rx = fy, ry = -fx;
    const px = row.centre[0] - fx * 48 + rx * (row.L / 2 + 6), py = row.centre[1] - fy * 48 + ry * (row.L / 2 + 6);
    views.push({ id: 'pole', name: 'Pole camera (low)', key: String(views.length + 1), pos: [px, 11, -py], target: [row.centre[0] - rx * 6 + fx * 4, 1, -(row.centre[1] - ry * 6 + fy * 4)] });
  }
  return views;
}

export function createCameraMover(stage) {
  const { camera, controls } = stage;
  const goal = { pos: null, target: null };
  const vel = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
  let follow = null, fov = null;
  controls.addEventListener('start', () => {
    goal.pos = goal.target = null;
    fov = 42;
  });
  return {
    fly(pos, target, fovDeg = 42) {
      goal.pos = new THREE.Vector3(...pos);
      goal.target = new THREE.Vector3(...target);
      fov = fovDeg;
      follow = null;
    },
    flyToPoint(x, y, dist = 160) {
      const off = camera.position.clone().sub(controls.target).setLength(dist);
      off.y = Math.max(off.y, dist * 0.55);
      off.setLength(dist);
      this.fly([x + off.x, off.y, -y + off.z], [x, 0, -y]);
    },
    follow(getPose) {
      follow = getPose;
      goal.pos = goal.target = null;
    },
    get following() {
      return !!follow;
    },
    // metres still to travel on the current flight (0 when none)
    get remaining() {
      return goal.pos ? camera.position.distanceTo(goal.pos) + controls.target.distanceTo(goal.target) : 0;
    },
    stopFollow() {
      follow = null;
    },
    tick(dt) {
      if (fov && Math.abs(camera.fov - fov) > 0.05) {
        camera.fov += (fov - camera.fov) * Math.min(1, dt * 4);
        camera.updateProjectionMatrix();
      }
      if (follow) {
        const p = follow();
        if (!p) {
          follow = null;
        } else {
          const t = new THREE.Vector3(p.x, 2, -p.y);
          const off = camera.position.clone().sub(controls.target);
          const behind = new THREE.Vector3(-Math.cos(p.h), 0, Math.sin(p.h)).multiplyScalar(34);
          const want = t.clone().add(behind).setY(16);
          const wantOff = want.sub(t);
          off.lerp(wantOff, Math.min(1, dt * 0.8));
          spring(controls.target, vel.target, t, dt, 6);
          camera.position.copy(controls.target).add(off);
          return;
        }
      }
      if (goal.pos) {
        spring(camera.position, vel.pos, goal.pos, dt, 3.2);
        spring(controls.target, vel.target, goal.target, dt, 3.2);
        if (camera.position.distanceTo(goal.pos) < 0.2 && controls.target.distanceTo(goal.target) < 0.2) goal.pos = goal.target = null;
      }
    },
  };
}
