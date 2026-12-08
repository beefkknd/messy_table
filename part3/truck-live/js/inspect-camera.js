// Where the inspection camera wants to be while it follows the action (until he moves it himself): the whole truck
// when closed, behind the trailer framing the doors and every row unloaded so far while cargo comes out, the front of
// the tractor for the cab checks, and the whole truck for the X-ray scan.
import * as THREE from 'three';
import { stepAt } from './inspect-data.js';

export const HOME = { pos: new THREE.Vector3(11, 11, 24.5), target: new THREE.Vector3(-6.9, 1.6, 0.6) };
const REAR = new THREE.Vector3(-0.75, 0.62, 0.9).normalize(), FRONT = new THREE.Vector3(0.85, 0.55, 0.95).normalize();
const DOORS = new THREE.Vector3(-17.9, 1.6, 0), BODY = new THREE.Vector3(-9, 3.5, 0); // keep the trailer's rear half in frame
const box = new THREE.Box3(), c = new THREE.Vector3(), w = new THREE.Vector3();

function place(goal, target, dir, dist) {
  goal.target.copy(target);
  goal.pos.copy(target).addScaledVector(dir, dist);
}

export function followGoal(truck, state, scanning, goal) {
  const k = stepAt(truck, state.T);
  if (!k || scanning || state.scanWanted) return place(goal, HOME.target, w.copy(HOME.pos).sub(HOME.target).normalize(), HOME.pos.distanceTo(HOME.target));
  const step = truck.steps[k - 1];
  if (step.moves.some((m) => m.node.startsWith('tractor'))) return place(goal, c.set(1.2, 1.5, 0), FRONT, 13);
  box.makeEmpty().expandByPoint(DOORS).expandByPoint(BODY);
  for (const n of truck.nodes.values()) {
    if (n.group !== 'cargo') continue;
    n.node.getWorldPosition(w);
    if (w.distanceTo(n.restPos) > 0.5 || step.moves.some((m) => m.node === n.name)) box.expandByPoint(w);
  }
  const r = box.getSize(w).length() / 2;
  return place(goal, box.getCenter(c).setY(1.2), REAR, Math.max(16, r * 2.9 + 10));
}
