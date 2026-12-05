// Clicks in the 3D view (and hits handed over from the 2D map): what was clicked, and what that means in the current mode.
import * as THREE from 'three';

export function createPicker({ site, stage, app, ui, labels, mapView, plaza, fleetView, label3d, places3d, buildings, labelPanel }) {
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const boothById = new Map(plaza.booths.map((b) => [b.id, b]));
  const poleById = new Map(plaza.poles.map((p) => [p.id, p]));
  const buildingById = new Map(site.buildings.map((b) => [b.id, b]));
  const laneById = new Map(site.lanes.map((l) => [l.id, { ...l, name: `${l.group === 'commercial' ? 'Commercial' : 'Passenger'} lane ${l.number ?? l.id}` }]));
  let down = null;

  function hitAt(clientX, clientY) {
    const r = stage.canvas.getBoundingClientRect();
    const flat = mapView?.hit(clientX - r.left, clientY - r.top);
    if (flat && !(ui.labelling && labelPanel.tool !== 'select')) return flat;
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, stage.camera);
    const gp = ray.ray.intersectPlane(ground, new THREE.Vector3());
    const base = gp ? { x: gp.x, y: -gp.z } : { x: 0, y: 0 };
    const meshes = [...label3d.pickMeshes(), ...places3d.pickMeshes(), ...(ui.labelling ? [] : fleetView.pickMeshes()), ...plaza.pickMeshes, ...buildings.meshes];
    const hits = ray.intersectObjects(meshes, false);
    const pole = nearPole(clientX - r.left, clientY - r.top, r, hits[0]?.distance ?? Infinity);
    if (pole) return pole;
    for (const h of hits) {
      const o = h.object, at = { x: h.point.x, y: -h.point.z, z: h.point.y };
      if (o.userData.labelId) return { type: 'label', item: labels.get(o.userData.labelId), ...base };
      if (o.userData.place) return { type: 'place', item: o.userData.place, x: o.userData.place.x, y: o.userData.place.y };
      if (o.userData.vehicleType) {
        const v = fleetView.vehicleAt(o, h.instanceId);
        if (v) return { type: 'vehicle', item: v, ...base };
        continue;
      }
      const pick = o.userData.pick;
      if (!pick) continue;
      if (pick.kind === 'booth') {
        const b = boothById.get(pick.ids[h.instanceId]);
        return { type: 'booth', item: b, x: b.x, y: b.y, z: 3.4 };
      }
      if (pick.kind === 'pole') {
        const p = poleById.get(pick.ids[h.instanceId]);
        return { type: 'pole', item: p, x: p.x, y: p.y, z: p.height_m || 12 };
      }
      if (pick.kind === 'label') return { type: 'label', item: labels.get(pick.ids[h.instanceId]), ...base };
      const owner = o.userData.triOwner?.[h.faceIndex];
      if (owner && pick.kind === 'lane') {
        const lane = laneById.get(owner) || { id: owner, name: owner };
        return { type: 'lane', item: lane, ...at, z: 0 };
      }
      if (owner && pick.kind === 'building') {
        const b = buildingById.get(owner) || { id: owner };
        return { type: 'building', item: { ...b, name: b.name || owner }, ...at };
      }
    }
    return { type: 'ground', ...base };
  }

  // Masts are thin: a click within a few pixels of one, and in front of whatever else was hit, picks it.
  function nearPole(X, Y, rect, maxDist) {
    const v = new THREE.Vector3();
    let best = null, bestD = 16;
    const user = labels.items.filter((i) => i.kind === 'light-pole' && !i.target);
    const all = [...plaza.poles.map((p) => ({ p, h: p.height_m || 12 })), ...user.map((i) => ({ label: i, p: i, h: i.z || 12 }))];
    for (const { p, h, label } of all) {
      for (const f of [0.35, 0.65, 0.95]) {
        v.set(p.x, h * f, -p.y);
        const dist = v.distanceTo(stage.camera.position);
        v.project(stage.camera);
        if (v.z > 1) continue;
        const d = Math.hypot(((v.x + 1) / 2) * rect.width - X, ((1 - v.y) / 2) * rect.height - Y);
        if (d < bestD && dist < maxDist + 2) {
          bestD = d;
          best = label ? { type: 'label', item: label, x: p.x, y: p.y } : { type: 'pole', item: p, x: p.x, y: p.y, z: h };
        }
      }
    }
    return best;
  }

  function handle(hit) {
    if (ui.labelling) return labelPanel.click(hit);
    if (hit.type === 'vehicle') return app.inspectVehicle(hit.item);
    if (hit.type === 'place') return app.goToPlace(hit.item);
    if (hit.type === 'label') {
      document.querySelector('#side .tabs [data-tab="labels"]').click();
      return app.select(hit.item.id);
    }
  }

  stage.canvas.addEventListener('pointerdown', (e) => {
    down = e.fromBoard ? null : { x: e.clientX, y: e.clientY }; // a press passed on from a spread board is not a pick
  });
  stage.canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4 || e.button !== 0) return;
    down = null;
    handle(hitAt(e.clientX, e.clientY));
  });
  return { handle, hitAt };
}
