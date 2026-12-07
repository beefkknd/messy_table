// Boot: load the site's data and models, build the scene, run the simulation and the render loop.
import * as THREE from 'three';
import { loadSite, loadManifest, DEFAULT_SITE, SiteNotFound } from './data.js';
import { makeProjection, DEG } from './geo.js';
import { createStage } from './stage.js';
import { createDaylight } from './daylight.js';
import { buildGround } from './ground.js';
import { buildBuildings } from './buildings.js';
import { buildBorder } from './border.js';
import { loadKit, windowMaterials } from './kit.js';
import { buildPlaza } from './plaza.js';
import { createLights } from './lights.js';
import { loadFleet, createFleetView } from './fleet.js';
import { createTraffic } from './traffic.js';
import { createLabelStore } from './labels.js';
import { createLabel3D } from './label3d.js';
import { createPlaces3D } from './places3d.js';
import { createMapView } from './mapview.js';
import { createLive } from './live.js';
import { renderLive, createSimStats } from './dashboard.js';
import { localDay } from './solar.js';
import { createRadar } from './radar.js';
import { darkBackdrop, setMapTheme } from './mapdraw.js';
import { savedViews, createCameraMover } from './views.js';
import { createFollowPath } from './follow-path.js';
import { createLabelPanel } from './label-panel.js';
import { createPlacesPanel } from './places-panel.js';
import { createUi } from './ui.js';
import { createPicker } from './picker.js';
import { buildTrees } from './trees.js';
import { buildSigns } from './signs.js';
import { buildPlazaDetail } from './plaza-detail.js';
import { buildGroundDetail } from './ground-detail.js';
import { buildJunctions } from './junctions.js';
import { buildBuildingDetail } from './building-detail.js';
import { createFly } from './fly.js';
import { createVehicleCard } from './vehicle-card.js';
import { createWorldTags } from './places3d.js';
import { windowGlassExtra } from './buildings.js';
import { loadPublic, createPublicMarks } from './public3d.js';
import { disclaimerHtml, wireDisclaimers } from '../journal/disclaimer.js';

// the Unofficial demo chip beside the simulated-traffic tag, there from the first paint
document.querySelector('.topbar .chip.sim')?.insertAdjacentHTML('afterend', disclaimerHtml());
wireDisclaimers();

const KIT = ['booth-island', 'booth-cabin', 'signal-stop-go', 'barrier-gate', 'lane-signal-arrow', 'lane-signal-x', 'bollard', 'canopy-bay', 'canopy-end', 'light-mast', 'concrete-barrier', 'island-nose', 'sign-diamond', 'water-barrier', 'fence-panel', 'cone', 'flagpole'];
const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'motorway_link', 'trunk_link', 'primary_link']);

function loadImage(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

// A plain sky-and-ground gradient for reflections on paint, glass and chrome.
function skyEnvironment() {
  const s = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 d; void main(){ float h = d.y;
      vec3 sky = mix(vec3(0.86, 0.9, 0.95), vec3(0.42, 0.6, 0.85), smoothstep(0.0, 0.7, h));
      vec3 ground = mix(vec3(0.55, 0.55, 0.53), vec3(0.3, 0.3, 0.3), smoothstep(0.0, -0.6, h));
      gl_FragColor = vec4(h > 0.0 ? sky : ground, 1.0); }`,
  });
  s.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), mat));
  return s;
}

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

async function boot() {
  const siteId = new URLSearchParams(location.search).get('site') || DEFAULT_SITE;
  const [data, kitManifest, fleetManifest] = await Promise.all([loadSite(siteId), loadManifest('../../model/glb/manifest.json'), loadManifest('../../vehicles/glb/manifest.json')]);
  const { site, places } = data;
  // The sample truck journal and the pole cameras exist only where the site asks for them; otherwise their code,
  // stills and footage are never loaded.
  const { features, cbp_port: cbpPort } = site.meta;
  // the shared statement speaks of the sample truck and footage; a site without them gets its own
  if (!features.journal && !features.cameras) {
    const text = 'Unofficial demo. Not affiliated with, approved by or connected to any government agency or the crossing\'s owners or operators. '
      + `The site layout comes from public map data.${site.routes.length ? ' Traffic is simulated.' : ''}`;
    for (const p of document.querySelectorAll('.topbar .dsc-pop')) p.textContent = text;
  }
  const extras = Promise.all([
    features.journal ? import('./journal-mock.js') : null,
    features.journal ? import('./detail-layer.js') : null,
    features.cameras ? import('./cameras.js') : null,
  ]);
  const dataBase = data.stub ? './dev-stub/' : `../data/${siteId}/`;
  const projection = makeProjection(site.meta);

  const stage = createStage(document.getElementById('viewport'));
  const { scene, renderer } = stage;
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(skyEnvironment(), 0.02).texture;
  const daylight = createDaylight(stage, site);

  const [kit, fleet, backdropImg] = await Promise.all([
    loadKit('../../model/glb/', kitManifest, KIT),
    loadFleet('../../vehicles/glb/', fleetManifest),
    site.meta.backdrop?.file ? loadImage(dataBase + site.meta.backdrop.file) : Promise.resolve(null),
  ]);
  buildGround(scene, site, dataBase);
  const border = buildBorder(scene, site);
  buildTrees(scene, site);
  const buildings = buildBuildings(scene, site);
  const plaza = buildPlaza(scene, site, kit);
  const lights = createLights(scene, plaza);
  await Promise.all(['700 40px "IBM Plex Sans"', '600 40px "IBM Plex Sans"', '600 20px "IBM Plex Mono"'].map((f) => document.fonts.load(f).catch(() => null)));
  const signs = buildSigns(scene, site, plaza);
  const plazaDetail = buildPlazaDetail(scene, site, plaza, kit);
  buildGroundDetail(scene, site, plaza);
  buildJunctions(scene, site);
  buildBuildingDetail(scene, site, kit);
  const fleetView = createFleetView(scene, fleet, stage.camera, (meshes) => flatList.push(...meshes)); // detailed models arrive later; the map view flattens them too
  const traffic = createTraffic({ site, plaza, dims: fleet.dims });
  traffic.on('booth', (i, phase) => {
    plaza.setSignal(i, phase === 'open');
    plaza.setBarrier(i, phase === 'open');
  });
  const labels = createLabelStore(siteId, projection);
  const label3d = createLabel3D(scene, kit);
  const followPath = createFollowPath(scene);
  const mover = createCameraMover(stage);

  let selectedId = null, followed = null, cameraFollow = true, inspected = null;
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }));
  ring.visible = false;
  scene.add(ring);
  const userPoles = () => labels.items.filter((i) => i.kind === 'light-pole' && !i.target).map((i) => ({ id: i.id, labelId: i.id, x: i.x, y: i.y, height_m: i.z || 12, source: 'user', name: i.label }));
  const mapData = {
    site, plaza, places, labels, vehicles: traffic.vehicles, version: 0,
    roads: site.roads.filter((r) => r.in_plaza || MAJOR.has(r.kind)),
    areas: site.areas.filter((a) => a.kind === 'water' || a.kind === 'green'),
    grass: site.grass || [],
    buildings: site.buildings.filter((b) => b.in_plaza),
    backdrop: null,
    followed: () => followed,
    selected: () => selectedId,
    inspected: () => inspected,
    poles: () => [...plaza.poles, ...userPoles()],
  };

  const tagLayer = document.getElementById('tags');
  const root = document.getElementById('app');
  const app = {
    labels, plaza, projection,
    selected: () => selectedId,
    select(id) {
      selectedId = id;
      label3d.rebuild(labels.items, selectedId);
      labelPanel.refresh();
      placesPanel.render();
    },
    canvasCursor(c) {
      stage.canvas.style.cursor = c;
    },
    flyTo(x, y, dist = 160) {
      if (mapView.mode === '2d') mapView.centreOn(x, y);
      else mover.flyToPoint(x, y, dist);
    },
    goToPlace(p) {
      if (!p) return;
      app.select(p.id);
      places3d.link(p);
      if (mapView.mode === '2d') return mapView.centreOn(p.x / 2, p.y / 2, Math.max(2000, Math.hypot(p.x, p.y) * 9));
      mover.flyToPoint(p.x * 0.55, p.y * 0.55, Math.max(480, Math.hypot(p.x, p.y) * 1.25));
    },
    lookThrough(it) {
      if (!it?.camera) return;
      ui.setMode('3d');
      const c = it.camera, h = c.heading_deg * DEG, t = c.tilt_deg * DEG;
      const pos = [it.x, c.height_m, -it.y];
      const dir = [Math.cos(t) * Math.cos(h), -Math.sin(t), -Math.cos(t) * Math.sin(h)];
      const vfov = (2 * Math.atan(Math.tan((c.fov_deg * DEG) / 2) / stage.camera.aspect)) / DEG;
      app.unfollow();
      mover.fly(pos, pos.map((v, i) => v + dir[i] * 40), Math.max(8, Math.min(100, vfov)));
      app.toast('Viewing through the camera. Drag to leave.');
    },
    // First click on a vehicle shows its card; a second click on the same one follows it.
    inspectVehicle(v) {
      if (inspected === v) return app.follow(v);
      inspected = v;
      card.show(v);
    },
    follow(v) {
      if (fly.active) fly.setActive(false);
      followed = v;
      fleetView.setFollowed(v);
      followPath.set(v);
      if (cameraFollow && ui.mode === '3d') mover.follow(() => (followed && !followed.dead ? followed.pose : null));
      ui.showFollow(!!v, cameraFollow);
    },
    unfollow() {
      followed = null;
      fleetView.setFollowed(null);
      followPath.set(null);
      mover.stopFollow();
      ui.showFollow(false, cameraFollow);
    },
    toggleCameraFollow() {
      cameraFollow = !cameraFollow;
      if (cameraFollow && followed) app.follow(followed);
      else mover.stopFollow();
      ui.showFollow(!!followed, cameraFollow);
    },
    followKind(group) {
      const pool = traffic.vehicles.filter((v) => v.group === group && v.pose);
      const fresh = pool.filter((v) => v.s < v.route.boothAt - 120);
      const list = fresh.length ? fresh : pool;
      if (list.length) app.follow(list[Math.floor(Math.random() * list.length)]);
    },
    toast(msg, err = false) {
      const el = document.getElementById('toast');
      el.textContent = msg;
      el.classList.toggle('err', err);
      el.hidden = false;
      clearTimeout(app._t);
      app._t = setTimeout(() => (el.hidden = true), 3800);
    },
  };
  traffic.on('remove', (v) => {
    if (v === inspected) inspected = null;
    if (v === followed) {
      app.unfollow();
      app.toast('The followed vehicle has left the port.');
    }
  });

  const side = document.getElementById('side');
  const labelPanel = createLabelPanel(side, app);
  const placesPanel = createPlacesPanel(side, places, app);
  const places3d = createPlaces3D(scene, tagLayer, places, stage, (p) => app.goToPlace(p));
  const flatList = [];
  const mapView = createMapView({
    stage, scene, data: mapData, overlay: document.getElementById('overlay'), flatten: () => flatList,
    onBlend: (t, f) => {
      plaza.setCanopyOpacity(1 - f);
      document.getElementById('radar').style.opacity = String(1 - smoothstep(0.1, 0.5, t));
      tagLayer.style.opacity = String(1 - smoothstep(0.2, 0.6, t));
      tagLayer.style.visibility = t > 0.6 ? 'hidden' : '';
    },
  });
  const radar = createRadar(document.getElementById('radar'), mapData, stage, { goTo: (x, y) => mover.flyToPoint(x, y, stage.camera.position.distanceTo(stage.controls.target)) });
  const views = savedViews(plaza, site.meta);
  const card = createVehicleCard(document.getElementById('vcard'), { traffic, site, onFollow: Object.assign((v) => app.follow(v), { following: () => followed }), onClose: () => (inspected = null) });
  const fly = createFly(stage, (on, speed) => ui.showFly(on, speed));
  const buildingTags = createWorldTags(tagLayer, buildings.named.map(({ b, at, h }) => ({ id: b.id, name: b.name, x: at[0], y: at[1], z: h + 3 })), stage, 'bld-tag');
  const roadTags = createWorldTags(tagLayer, signs.roadNames, stage, 'road-tag', 4000);
  const ui = createUi({ app, views, mover, traffic, daylight, mapView, labelPanel, site, data, fly });
  const [journalMod, detailMod, camerasMod] = await extras;
  // The dossier slides in over the page (detail-layer.js); while it covers the scene, the scene, traffic and videos rest.
  let covered = false;
  const restingVideos = new Set();
  const detail = detailMod?.createDetailLayer({
    onCover: (on) => {
      covered = on;
      cams?.setCovered(on);
      if (on) {
        for (const v of document.querySelectorAll('#jm-cards video')) if (!v.paused) (restingVideos.add(v), v.pause());
      } else {
        for (const v of restingVideos) v.isConnected && v.play?.().catch(() => {});
        restingVideos.clear();
      }
    },
  });
  const journalMock = journalMod?.createJournalMock({ stage, scene, mover, mapView, ui, fleet, site, root, panelEl: document.getElementById('jpanel'), layer: document.getElementById('jm-layer'), cardLayer: document.getElementById('jm-cards'),
    openDetail: (i) => detail.open(i),
    onFold: () => requestAnimationFrame(() => {
      measureInsets();
      journalMock.relayout();
    }) });
  if (journalMock) {
    ui.onLayout(() => journalMock.sync());
    ui.onLayout(() => requestAnimationFrame(() => journalMock.relayout()));
  }
  const cams = camerasMod?.createCameras({ scene, stage, mapView, root, layer: document.getElementById('cam-layer'), panelEl: document.getElementById('cam-panel') });
  if (cams) ui.onLayout(() => cams.sync());
  const publicMarks = createPublicMarks({ layer: document.getElementById('pub-layer'), stage, mapView, list: data.stub ? [] : await loadPublic(`${dataBase}public.json`) });
  // markers and cards over the scene pass the wheel through, so zooming works with the pointer on them
  for (const id of ['jm-layer', 'jm-cards', 'cam-layer', 'pub-layer', 'tags']) {
    document.getElementById(id).addEventListener('wheel', (e) => {
      e.preventDefault();
      stage.canvas.dispatchEvent(new WheelEvent('wheel', e));
    }, { passive: false });
  }
  const picker = createPicker({ site, mapView, stage, app, ui, labels, plaza, fleetView, label3d, places3d, buildings, labelPanel });
  labels.onChange(() => {
    label3d.rebuild(labels.items, selectedId);
    mapData.version++;
  });
  label3d.rebuild(labels.items, selectedId);

  const backdrops = backdropImg ? { day: backdropImg, night: darkBackdrop(backdropImg) } : null;
  daylight.onChange((s) => {
    const l = s.lampLevel;
    setMapTheme(s.dark);
    border?.setDark(s.dark);
    document.getElementById('app').dataset.theme = s.dark > 0.75 ? 'night' : s.dark > 0.35 ? 'dusk' : 'day';
    if (backdrops) mapData.backdrop = s.dark > 0.5 ? backdrops.night : backdrops.day;
    plaza.setLampLevel(l);
    lights.setLevel(l);
    buildings.setNight(l);
    fleetView.setLevel(l);
    label3d.setLevel(l);
    for (const m of windowMaterials) m.emissiveIntensity = 1.4 * l;
    for (const m of windowGlassExtra) m.emissiveIntensity = 1.2 * l;
    signs.setLevel(l);
    scene.environmentIntensity = 0.32 - 0.24 * s.amount;
  });
  daylight.apply(true);

  const hasTraffic = site.routes.length > 0;
  const laneCount = (g) => site.lanes.filter((l) => l.group === g).length;
  const drawLive = () => renderLive(document.getElementById('live'), liveState, {
    port: cbpPort, sim: hasTraffic, lanes: { passenger: laneCount('passenger'), commercial: laneCount('commercial') },
    nowHour: Math.floor(localDay(site.meta.timezone || 'America/Detroit').nowMinutes / 60), linked: ui.linked && !!openCounts(),
  });
  const live = createLive({
    port: cbpPort, snapshotUrl: `${dataBase}waits-snapshot.json`, dayIso: () => localDay(site.meta.timezone || 'America/Detroit').iso,
    onUpdate: (state) => {
      liveState = state;
      applyLink();
      drawLive();
    },
  });
  let liveState = null;
  const simStats = createSimStats(document.getElementById('simstats'), traffic, site);
  // Open as many booths per group as CBP reports open (the middle lanes of each line); otherwise all open.
  function openCounts() {
    const c = cbpPort ? liveState?.crossings.get(cbpPort) : null;
    if (!c || c.cars.open == null || c.trucks.open == null) return null;
    return { passenger: c.cars.open, commercial: c.trucks.open };
  }
  const closedLanes = new Set();
  function applyLink() {
    const counts = ui.linked ? openCounts() : null;
    traffic.cfg.closed.clear();
    closedLanes.clear();
    for (const group of ['passenger', 'commercial']) {
      const list = plaza.booths.filter((b) => b.group === group).sort((a, b) => (a.lane?.number ?? 0) - (b.lane?.number ?? 0));
      const open = counts ? Math.min(list.length, counts[group]) : list.length;
      const start = Math.floor((list.length - open) / 2);
      list.forEach((b, k) => {
        const isOpen = k >= start && k < start + open;
        plaza.setLaneOpen(b.index, isOpen);
        plazaDetail.setClosed(b.index, !isOpen);
        if (!isOpen) {
          traffic.cfg.closed.add(b.index);
          if (b.lane) closedLanes.add(b.lane.id);
        }
      });
      traffic.cfg.groupShare = traffic.cfg.groupShare || {};
      traffic.cfg.groupShare[group] = list.length ? Math.max(0.15, open / list.length) : 1;
    }
  }
  ui.onLink(() => {
    applyLink();
    if (liveState) drawLive();
  });

  for (const o of scene.children) if ((o.isMesh || o.isLineSegments || o.isGroup) && o.renderOrder > -50 && o !== ring) flatList.push(o);
  traffic.warm(150);
  const jump = (v) => {
    stage.camera.position.set(...v.pos);
    stage.controls.target.set(...v.target);
  };
  jump(views[0]);
  ui.applyParams(new URLSearchParams(location.search), jump);
  journalMock?.sync();
  cams?.sync();
  document.getElementById('loading').remove();

  const clock = new THREE.Clock();
  let statsT = 0, frame = 0;
  let failures = 0;
  function loop() {
    requestAnimationFrame(loop);
    try {
      frameStep();
    } catch (e) {
      if (failures++ < 3) console.error('frame failed', e);
    }
  }
  // Panels float over the full-window view; the projection centre moves into the uncovered middle so saved views,
  // fly-to and the map keep their subject visible. Measured on layout changes, eased per frame.
  const insets = { dx: 0, dy: 0 }, shown = { dx: 0, dy: 0, w: 0, h: 0 };
  function measureInsets() {
    const W = window.innerWidth, H = window.innerHeight;
    const vis = (el) => (el && getComputedStyle(el).display !== 'none' ? el.getBoundingClientRect() : null);
    // the mock-truck journal does not shift the view: opening it leaves him looking exactly where he was
    const l = vis(document.getElementById('live')), r = vis(document.getElementById('side')), b = vis(document.getElementById('simstats'));
    const top = document.querySelector('.topbar').getBoundingClientRect().bottom;
    const L = l ? l.right : 0, R = r ? W - r.left : 0, B = b ? H - b.top : 0;
    insets.dx = (L - R) / 2;
    insets.dy = (top - B) / 2;
  }
  ui.onLayout(() => requestAnimationFrame(measureInsets));
  measureInsets();
  function fitViewOffset(dt) {
    const W = stage.canvas.clientWidth, H = stage.canvas.clientHeight;
    const k = 1 - Math.exp(-dt * 8);
    const nx = shown.dx + (insets.dx - shown.dx) * k, ny = shown.dy + (insets.dy - shown.dy) * k;
    if (Math.abs(nx - shown.dx) < 0.05 && Math.abs(ny - shown.dy) < 0.05 && W === shown.w && H === shown.h) return;
    Object.assign(shown, { dx: nx, dy: ny, w: W, h: H });
    stage.camera.setViewOffset(W, H, -nx, -ny, W, H);
  }

  // Near and far planes follow the camera height so far vehicles keep their depth precision against the road.
  function fitDepthRange() {
    const cam = stage.camera, h = Math.max(1, cam.position.y);
    const near = Math.min(60, Math.max(0.15, h * 0.03)), far = Math.min(80000, Math.max(2500, h * 40));
    if (Math.abs(cam.near - near) > 0.01 || Math.abs(cam.far - far) > 1) {
      cam.near = near;
      cam.far = far;
      cam.updateProjectionMatrix();
    }
  }
  const fwd = new THREE.Vector3();
  function flyFocus() {
    fwd.set(0, 0, -1).applyQuaternion(stage.camera.quaternion);
    const t = fwd.y < -0.05 ? Math.min(300, stage.camera.position.y / -fwd.y) : 150;
    return stage.camera.position.clone().addScaledVector(fwd, t);
  }
  function frameStep() {
    const dt = Math.min(0.1, clock.getDelta());
    if (covered) return; // the dossier layer covers everything
    const simDt = ui.paused ? 0 : dt * ui.speed;
    if (simDt) traffic.step(simDt);
    plaza.tick(simDt);
    plaza.viewFrom(stage.camera);
    fleetView.update(traffic.vehicles);
    followPath.update(followed);
    daylight.tick(dt);
    mapView.tick(dt);
    if (mapView.t === 0) mover.tick(dt); // in the map the mover would pull the fov back to its 3D value
    fly.tick(dt);
    if (!fly.active && stage.controls.enabled) stage.controls.update();
    fitViewOffset(dt);
    fitDepthRange();
    const focus = fly.active ? flyFocus() : stage.controls.target;
    daylight.track(focus.x, focus.z);
    if (inspected?.pose && !inspected.dead) {
      ring.visible = true;
      const r = (inspected.front + inspected.rear) * 0.65 + 1.5;
      ring.position.set(inspected.pose.x, 0.08, -inspected.pose.y);
      ring.scale.setScalar(r * (1 + 0.06 * Math.sin(performance.now() / 220)));
    } else ring.visible = false;
    places3d.update(selectedId, true);
    buildingTags.update();
    roadTags.update();
    journalMock?.update(dt);
    cams?.update();
    publicMarks.update();
    stage.composer.render();
    mapView.draw();
    if (mapView.t < 0.5 && frame++ % 2 === 0) radar.draw();
    statsT += dt;
    if (statsT > 0.5) {
      statsT = 0;
      simStats.render(closedLanes);
    }
  }
  // ?fps: a small frame-rate readout for checking load (for example the camera wall) on the real machine
  if (new URLSearchParams(location.search).has('fps')) {
    const meter = Object.assign(document.createElement('div'), { className: 'fps-meter' });
    document.body.append(meter);
    let n = 0, worst = 0, last = performance.now(), t0 = last;
    const tick = (now) => {
      n++;
      worst = Math.max(worst, now - last);
      last = now;
      if (now - t0 >= 1000) {
        meter.textContent = `${Math.round((n * 1000) / (now - t0))} fps · worst ${Math.round(worst)} ms · ${__port.cams?.playing ?? 0} playing`;
        n = worst = 0;
        t0 = now;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  loop();
  setTimeout(() => fleetView.preload(), 2500);
  window.__port = { stage, traffic, labels, plaza, app, ui, fleet, fleetView, data, picker, mapView, daylight, live, cams };
}

boot().catch((e) => {
  const el = document.getElementById('loading');
  if (e instanceof SiteNotFound) {
    console.warn(e.message);
    document.title = 'Site data not found · Port viewer · unofficial demo';
    document.getElementById('site-sub').textContent = 'site data not found';
  } else console.error(e);
  if (!el) return;
  el.innerHTML = `<div class="fail"><b>${e instanceof SiteNotFound ? 'Site data not found.' : 'The page could not load the site.'}</b><span></span>`
    + '<a class="fail-link" href="../../index.html">All sites</a></div>';
  el.querySelector('span').textContent = String(e.message || e);
});
