import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { buildCity, applySeason, buildingIndexForFace } from './city.js';
import { makeProjection, sunPosition } from './geo.js';
import { buildStreetLights, setStreetLightNight } from './streetlights.js';
import { startWeather } from './live/weather.js';
import { startTrains } from './live/trains.js';
import './style.css';

const $ = (id) => document.getElementById(id);
const fmt = new Intl.NumberFormat('en-GB');
const RAD = Math.PI / 180;
const state = { lighting: 'auto', weatherFx: 'auto', weather: null, snowy: false, layers: {} };

// ---------- Renderer, camera, lights ----------
const container = $('scene');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
container.appendChild(renderer.domElement);

const labelRenderer = new CSS2DRenderer();
labelRenderer.setSize(innerWidth, innerHeight);
labelRenderer.domElement.className = 'labels';
Object.assign(labelRenderer.domElement.style, { position: 'absolute', top: '0', left: '0' });
container.appendChild(labelRenderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#bcd2e6');
scene.fog = new THREE.Fog('#bcd2e6', 7000, 32000);
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 2, 60000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.46;
controls.minDistance = 25;
controls.maxDistance = 20000;
controls.screenSpacePanning = false;
controls.zoomToCursor = true;

const hemi = new THREE.HemisphereLight('#e3ecf7', '#b9ae96', 2);
const sun = new THREE.DirectionalLight('#fff6e8', 2.6);
const sunDir = new THREE.Vector3(0.4, 0.6, 0.5).normalize();
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.8;
const shadowCam = sun.shadow.camera;
shadowCam.near = 10;
shadowCam.far = 9000;
scene.add(hemi, sun, sun.target);

let data, groups, stats, project, origin;
const labels = [];

// ---------- Startup ----------
init().catch((e) => {
  console.error(e);
  $('loading').classList.add('error');
  $('loading-text').textContent = `Could not load the city: ${e.message}`;
});

async function init() {
  const res = await fetch(`${import.meta.env.BASE_URL}data/kerava.json`);
  if (!res.ok) throw new Error(`data/kerava.json ${res.status}. Run "npm run data" first.`);
  data = await res.json();
  origin = data.meta.origin;
  project = makeProjection(origin);

  $('loading-text').textContent = 'Generating 3D city…';
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  ({ groups, stats } = buildCity(data));
  groups.streetLights = buildStreetLights(data);
  groups.streetLights.userData.uniforms.uViewport.value = renderer.domElement.height;
  for (const g of Object.values(groups)) scene.add(g);

  setupLabels();
  setupLayers();
  setupPresets();
  setupSearch();
  setupToggles();
  setupPicking();
  setupPanels();
  renderStats();
  $('about-meta').textContent = data.meta.osmBase ? `Map data snapshot: ${new Date(data.meta.osmBase).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}.` : '';

  const station = data.landmarks.find((l) => l.k === 'station' && l.n === 'Kerava') ?? { x: 0, y: 0 };
  controls.target.set(station.x, 0, -station.y);
  camera.position.set(station.x - 420, 520, -station.y + 760);
  controls.update();

  startLive();
  updateLighting(new Date());
  renderer.setAnimationLoop(animate);
  $('loading').classList.add('done');
}

// ---------- Lighting and sky ----------
const smooth = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);
const C = (hex) => new THREE.Color(hex);
const SKY = { night: C('#0c1322'), day: C('#a9cbe9'), overcast: C('#c4cbd3'), golden: C('#efc49e') };

function updateLighting(now) {
  let alt, az;
  if (state.lighting === 'day') [alt, az] = [38 * RAD, 205 * RAD];
  else if (state.lighting === 'night') [alt, az] = [-25 * RAD, 0];
  else ({ altitude: alt, azimuth: az } = sunPosition(now, origin.lat, origin.lon));
  const cloud = state.lighting === 'auto' ? state.weather?.cloud ?? 0.3 : 0.15;
  const day = smooth(-0.12, 0.1, alt);
  const golden = day * (1 - smooth(0.04, 0.3, alt));

  const daySky = SKY.day.clone().lerp(SKY.overcast, cloud).lerp(SKY.golden, golden * (1 - cloud) * 0.7);
  const sky = SKY.night.clone().lerp(daySky, day);
  scene.background.copy(sky);
  scene.fog.color.copy(sky);

  const fog = state.weather?.fog && state.lighting === 'auto';
  scene.fog.near = fog ? 250 : 7000;
  scene.fog.far = fog ? 3000 : 32000;

  // Below the horizon a dim moon-like light keeps the city readable.
  const lightAlt = alt > 0.05 ? alt : day > 0.02 ? 0.05 : 0.6;
  const lightAz = alt > -0.05 ? az : az + Math.PI;
  sunDir.set(Math.cos(lightAlt) * Math.sin(lightAz), Math.sin(lightAlt), -Math.cos(lightAlt) * Math.cos(lightAz));
  sun.intensity = Math.max(day * 2.8 * (1 - 0.7 * cloud), 0.35 * (1 - day));
  sun.color.copy(day > 0.05 ? C('#ffb47a').lerp(C('#fff6e8'), smooth(0.05, 0.45, alt)) : C('#9fb4ff'));
  hemi.intensity = 0.45 + 1.65 * day;
  hemi.color.copy(C('#41507a').lerp(C('#e3ecf7'), day));
  hemi.groundColor.copy(C('#1a1e2b').lerp(C('#b9ae96'), day));

  const night = 1 - day;
  for (const m of groups.roads.children) m.material.emissive.set('#ffc477').multiplyScalar(night * 0.14);
  groups.buildings.material.emissive.set('#ffd49a').multiplyScalar(night * 0.03);
  groups.buildings.userData.uniforms.uNight.value = night;
  setStreetLightNight(groups.streetLights, night);
  document.body.classList.toggle('night', day < 0.35);
}

function followShadow() {
  const t = controls.target;
  const half = THREE.MathUtils.clamp(camera.position.distanceTo(t) * 0.8, 250, 2600);
  if (Math.abs(shadowCam.right - half) > half * 0.1) {
    Object.assign(shadowCam, { left: -half, right: half, top: half, bottom: -half });
    shadowCam.updateProjectionMatrix();
  }
  sun.target.position.copy(t);
  sun.position.copy(t).addScaledVector(sunDir, 4500);
}

// ---------- Weather effects ----------
const FX_COUNT = 9000, FX_W = 1400, FX_H = 650;
const fxPos = new Float32Array(FX_COUNT * 3);
for (let i = 0; i < FX_COUNT; i++) {
  fxPos[i * 3] = (Math.random() - 0.5) * FX_W;
  fxPos[i * 3 + 1] = Math.random() * FX_H;
  fxPos[i * 3 + 2] = (Math.random() - 0.5) * FX_W;
}
const fxGeo = new THREE.BufferGeometry();
fxGeo.setAttribute('position', new THREE.BufferAttribute(fxPos, 3));
const flake = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
})();
const fxMat = new THREE.PointsMaterial({ size: 2.4, map: flake, transparent: true, depthWrite: false, color: '#ffffff' });
const fx = new THREE.Points(fxGeo, fxMat);
fx.frustumCulled = false;
fx.visible = false;
scene.add(fx);

function fxMode() {
  if (state.weatherFx === 'off') return null;
  if (state.weatherFx === 'snow') return 'snow';
  return state.weather?.fx ?? null;
}

function updateFx(dt) {
  const mode = fxMode();
  fx.visible = Boolean(mode) && camera.position.distanceTo(controls.target) < 4500;
  if (!fx.visible) return;
  const snow = mode === 'snow';
  fxMat.size = snow ? 2.4 : 1.1;
  fxMat.color.set(snow ? '#ffffff' : '#b7cbe0');
  fxMat.opacity = snow ? 0.95 : 0.7;
  const fall = (snow ? 1.4 : 9) * dt;
  const w = (state.weather?.wind ?? 2) * (snow ? 0.6 : 0.25) * dt;
  const wd = (state.weather?.windDir ?? 200) * RAD;
  // Wind direction is where the wind comes from, so particles drift the opposite way.
  const wx = -Math.sin(wd) * w, wz = Math.cos(wd) * w;
  for (let i = 0; i < FX_COUNT; i++) {
    const k = i * 3;
    const jitter = 0.7 + (i % 7) * 0.08;
    fxPos[k] += wx + (snow ? Math.sin((fxPos[k + 1] + i) * 0.05) * 0.15 * dt * 10 : 0);
    fxPos[k + 1] -= fall * jitter;
    fxPos[k + 2] += wz;
    if (fxPos[k + 1] < 0) fxPos[k + 1] += FX_H;
    if (fxPos[k] > FX_W / 2) fxPos[k] -= FX_W; else if (fxPos[k] < -FX_W / 2) fxPos[k] += FX_W;
    if (fxPos[k + 2] > FX_W / 2) fxPos[k + 2] -= FX_W; else if (fxPos[k + 2] < -FX_W / 2) fxPos[k + 2] += FX_W;
  }
  fxGeo.attributes.position.needsUpdate = true;
  fx.position.set(controls.target.x, 0, controls.target.z);
}

function updateSeason() {
  const snowy = state.weatherFx === 'snow' || (state.weatherFx !== 'off' && (state.weather?.snowDepth ?? 0) >= 0.03);
  if (snowy !== state.snowy) {
    state.snowy = snowy;
    applySeason(groups, snowy);
  }
}

// ---------- Labels ----------
const ICONS = {
  station: '🚉', museum: '🏛️', library: '📚', theatre: '🎭', arts_centre: '🎭', place_of_worship: '⛪',
  hospital: '✚', sports_centre: '🏟️', stadium: '🏟️', ice_rink: '⛸️', swimming_pool: '🏊', attraction: '★',
  artwork: '🎨', gallery: '🖼️', mall: '🛍️', townhall: '🏛️',
};
const LABEL_RANGE = { place: [0, 9000], station: [0, 9000], landmark: [0, 2400], artwork: [0, 500] };

function addLabel(text, cls, x, y, h, kind) {
  const el = document.createElement('div');
  el.className = `label ${cls}`;
  el.textContent = text;
  const obj = new CSS2DObject(el);
  obj.position.set(x, h, -y);
  scene.add(obj);
  labels.push({ obj, kind });
}

function setupLabels() {
  for (const p of data.places) addLabel(p.n, 'place', p.x, p.y, 30, 'place');
  for (const l of data.landmarks) {
    const kind = l.k === 'station' ? 'station' : l.k === 'artwork' ? 'artwork' : 'landmark';
    addLabel(`${ICONS[l.k] ?? '•'} ${l.n}`, `landmark ${kind}`, l.x, l.y, kind === 'station' ? 22 : 14, kind);
  }
}

function updateLabels() {
  const on = state.layers.labels;
  for (const l of labels) {
    const d = camera.position.distanceTo(l.obj.position);
    const [min, max] = LABEL_RANGE[l.kind];
    l.obj.visible = on && d >= min && d <= max;
  }
}

// ---------- Live trains and buses ----------
const trainGroup = new THREE.Group();
const busGroup = new THREE.Group();
scene.add(trainGroup, busGroup);
const trains = new Map(), buses = new Map();
const TRAIN_STYLE = {
  Commuter: { len: 75, color: '#8c4799' },
  'Long-distance': { len: 130, color: '#2f8f3a' },
  Cargo: { len: 180, color: '#7a6a58' },
  Other: { len: 40, color: '#555b66' },
};
const busGeo = new THREE.BoxGeometry(3, 3.2, 12).translate(0, 1.9, 0);
const busMat = new THREE.MeshLambertMaterial({ color: '#007ac9', emissive: '#002a55' });
let railSegments = [];

function nearestRail(x, y) {
  let best = null, bestD = 80 * 80;
  for (const [ax, ay, bx, by] of railSegments) {
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
    const px = ax + t * dx, py = ay + t * dy;
    const d = (px - x) ** 2 + (py - y) ** 2;
    if (d < bestD) { bestD = d; best = { x: px, y: py, angle: -Math.atan2(dx, dy) }; }
  }
  return best;
}

function vehicleLabel(text, color, h) {
  const el = document.createElement('div');
  el.className = 'label vehicle';
  el.textContent = text;
  el.style.background = color;
  const obj = new CSS2DObject(el);
  obj.position.y = h;
  return obj;
}

function upsert(map, group, v, make, angle, dur) {
  let it = map.get(v.id);
  if (!it) {
    it = make(v);
    it.from = new THREE.Vector3(v.x, 0, -v.y);
    it.to = it.from.clone();
    it.mesh.position.copy(it.from);
    it.mesh.rotation.y = angle ?? 0;
    it.t = 1;
    map.set(v.id, it);
    group.add(it.mesh);
  } else {
    it.from.copy(it.mesh.position);
    it.to.set(v.x, 0, -v.y);
    it.t = 0;
  }
  if (angle != null) it.angle = angle;
  it.dur = dur;
  it.data = v;
  it.seen = performance.now();
  return it;
}

function removeVehicle(map, group, id) {
  const it = map.get(id);
  if (!it) return;
  it.mesh.remove(it.label);
  group.remove(it.mesh);
  if (it.mesh.geometry !== busGeo) {
    it.mesh.geometry.dispose();
    it.mesh.material.dispose();
  }
  map.delete(id);
}

function onTrains(list) {
  const ids = new Set();
  for (const v of list) {
    const snap = nearestRail(v.x, v.y);
    if (snap) { v.x = snap.x; v.y = snap.y; }
    const style = TRAIN_STYLE[v.category] ?? TRAIN_STYLE.Other;
    upsert(trains, trainGroup, v, () => {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(3.3, 4.3, style.len).translate(0, 2.4, 0),
        new THREE.MeshLambertMaterial({ color: style.color, emissive: style.color, emissiveIntensity: 0.15 }),
      );
      mesh.castShadow = true;
      const label = vehicleLabel(v.label, style.color, 12);
      mesh.add(label);
      mesh.userData.vehicle = 'train';
      return { mesh, label };
    }, snap?.angle, 10);
    ids.add(v.id);
  }
  for (const id of [...trains.keys()]) if (!ids.has(id)) removeVehicle(trains, trainGroup, id);
  setPill('pill-trains', 'ok', `Trains ${trains.size}`);
}

function onBus(v) {
  upsert(buses, busGroup, v, () => {
    const mesh = new THREE.Mesh(busGeo, busMat);
    mesh.castShadow = true;
    const label = vehicleLabel(v.route, '#007ac9', 9);
    mesh.add(label);
    mesh.userData.vehicle = 'bus';
    return { mesh, label };
  }, v.hdg != null ? -v.hdg * RAD : null, 1.2);
}

function updateVehicles(dt) {
  const now = performance.now();
  const camPos = camera.position;
  for (const [map, group, maxLabel, stale] of [[trains, trainGroup, 7000, Infinity], [buses, busGroup, 2800, 90_000]]) {
    group.visible = map === trains ? state.layers.trains : state.layers.buses;
    for (const [id, it] of map) {
      if (now - it.seen > stale) { removeVehicle(map, group, id); continue; }
      it.t = Math.min(1, it.t + dt / it.dur);
      it.mesh.position.lerpVectors(it.from, it.to, it.t);
      let da = (it.angle ?? 0) - it.mesh.rotation.y;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      it.mesh.rotation.y += da * Math.min(1, dt * 4);
      it.label.visible = group.visible && it.mesh.position.distanceTo(camPos) < maxLabel;
    }
  }
  if (state.layers.buses) setPill('pill-buses', busStatus, `Buses ${buses.size}`);
}

let busStatus = 'pending';
let stopBuses = null;
function startLive() {
  railSegments = [];
  for (const r of data.rails) {
    if (r.s) continue;
    for (let i = 2; i < r.p.length; i += 2) railSegments.push([r.p[i - 2], r.p[i - 1], r.p[i], r.p[i + 1]]);
  }

  startWeather({
    lat: origin.lat, lon: origin.lon,
    onWeather: (w) => { state.weather = w; renderWeather(); updateLighting(new Date()); updateSeason(); },
    onStatus: (s) => { if (s === 'error') setPill('pill-weather', 'error', 'Weather'); },
  });

  startTrains({
    project,
    onTrains,
    onBoard: renderBoard,
    onStatus: (s) => { if (s === 'error') setPill('pill-trains', 'error', 'Trains'); },
  });

  connectBuses();
}

// MQTT is the largest dependency, so it loads only when the bus layer is on.
async function connectBuses() {
  stopBuses = () => {};
  const { startBuses } = await import('./live/buses.js');
  if (!state.layers.buses) { stopBuses = null; return; }
  const xs = data.boundary.flatMap((r) => r.filter((_, i) => i % 2 === 0));
  const ys = data.boundary.flatMap((r) => r.filter((_, i) => i % 2 === 1));
  const m = 1500;
  stopBuses = startBuses({
    project,
    bounds: { minX: Math.min(...xs) - m, maxX: Math.max(...xs) + m, minY: Math.min(...ys) - m, maxY: Math.max(...ys) + m },
    onUpdate: onBus,
    onStatus: (s) => { busStatus = s; setPill('pill-buses', s, `Buses ${buses.size}`); },
  });
}

// ---------- Panels ----------
function setPill(id, status, text) {
  const el = $(id);
  el.classList.toggle('ok', status === 'ok');
  el.classList.toggle('error', status === 'error');
  el.querySelector('span').textContent = text;
}

const timeFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Helsinki' });

function renderBoard(list) {
  const board = $('board');
  if (!list.length) { board.innerHTML = '<li class="muted">No departures in the next while.</li>'; return; }
  board.replaceChildren(...list.map((d) => {
    const li = document.createElement('li');
    const late = !d.cancelled && d.time - d.scheduled >= 60_000 ? `<span class="late">+${Math.round((d.time - d.scheduled) / 60_000)} min</span>` : '';
    li.innerHTML = `
      <span class="time ${d.cancelled ? 'cancelled' : ''}">${timeFmt.format(d.scheduled)}${late}</span>
      <span><span class="badge ${d.commuter ? 'commuter' : ''}"></span></span>
      <span class="dest ${d.cancelled ? 'cancelled' : ''}"></span>
      <span class="track">${d.track ? `track ${d.track}` : ''}</span>`;
    li.querySelector('.badge').textContent = d.line;
    li.querySelector('.dest').textContent = d.cancelled ? `${d.to} (cancelled)` : d.to;
    return li;
  }));
}

function renderWeather() {
  const w = state.weather;
  setPill('pill-weather', 'ok', `${w.icon} ${Math.round(w.temp)}°C`);
  $('weather').innerHTML = `
    <span class="big">${w.icon}</span><span class="temp">${w.temp.toFixed(1)} °C</span>
    <span>${w.text} · feels like ${Math.round(w.feels)}°</span>
    <div class="rows">
      <span>Wind <b>${w.wind.toFixed(1)} m/s</b></span>
      <span>Clouds <b>${Math.round(w.cloud * 100)} %</b></span>
      <span>Snow depth <b>${Math.round(w.snowDepth * 100)} cm</b></span>
      <span>Precip. <b>${w.precip.toFixed(1)} mm</b></span>
      <span>Sunrise <b>${w.sunrise ?? '–'}</b></span>
      <span>Sunset <b>${w.sunset ?? '–'}</b></span>
    </div>`;
}

function renderStats() {
  const t = stats.tallest;
  const items = [
    [fmt.format(stats.buildings), 'buildings'],
    [`${stats.avgHeight.toFixed(1)} m`, 'avg. height'],
    [`${(stats.floorArea / 1e6).toFixed(1)} M m²`, 'est. floor area'],
    [`${fmt.format(Math.round(stats.roadKm))} km`, 'streets & paths'],
    [`${Math.round(stats.railKm)} km`, 'rail track'],
    [`${stats.greenKm2.toFixed(1)} km²`, 'green area'],
    [fmt.format(stats.trees), 'trees drawn'],
    [t ? `${Math.round(t.h)} m` : '–', t ? `tallest · ${t.n ?? t.a ?? ''}` : 'tallest'],
  ];
  $('stats').replaceChildren(...items.map(([v, l]) => {
    const d = document.createElement('div');
    d.className = 'stat';
    d.innerHTML = '<b></b><span></span>';
    d.querySelector('b').textContent = v;
    d.querySelector('span').textContent = l;
    return d;
  }));
}

const LAYERS = [
  ['buildings', 'Buildings', '#efe9df', () => [groups.buildings]],
  ['roads', 'Streets & paths', '#f6dc96', () => [groups.roads]],
  ['streetlights', 'Street lights', '#ffb866', () => [groups.streetLights]],
  ['rails', 'Railways', '#6a6058', () => [groups.rails]],
  ['areas', 'Parks, forest & water', '#87a873', () => [groups.areas]],
  ['trees', 'Trees', '#3f6a43', () => [groups.trees]],
  ['boundary', 'Kerava boundary', '#7a6f9b', () => [groups.boundary]],
  ['labels', 'Labels', '#3a3550', () => []],
  ['trains', 'Live trains', '#8c4799', () => [trainGroup]],
  ['buses', 'Live buses', '#007ac9', () => [busGroup]],
];

function setupLayers() {
  const root = $('layers');
  for (const [key, name, color, objs] of LAYERS) {
    state.layers[key] = true;
    const label = document.createElement('label');
    label.innerHTML = `<input type="checkbox" checked> <span></span><i class="swatch" style="background:${color}"></i>`;
    label.querySelector('span').textContent = name;
    label.querySelector('input').addEventListener('change', (e) => {
      state.layers[key] = e.target.checked;
      for (const o of objs()) o.visible = e.target.checked;
      if (key === 'buses') {
        if (e.target.checked && !stopBuses) connectBuses();
        if (!e.target.checked && stopBuses) {
          stopBuses();
          stopBuses = null;
          for (const id of [...buses.keys()]) removeVehicle(buses, busGroup, id);
          setPill('pill-buses', 'pending', 'Buses off');
        }
      }
    });
    root.appendChild(label);
  }
}

function setupToggles() {
  for (const [id, key] of [['lighting', 'lighting'], ['weatherfx', 'weatherFx']]) {
    const root = $(id);
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      root.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      state[key] = b.dataset.v;
      updateLighting(new Date());
      updateSeason();
    });
  }
  $('about-btn').addEventListener('click', () => $('about').showModal());
}

function setupPanels() {
  document.querySelectorAll('.panel-toggle').forEach((b) => b.addEventListener('click', () => {
    const p = $(b.dataset.target);
    const open = !p.classList.contains('open');
    document.querySelectorAll('.panel').forEach((x) => x.classList.remove('open'));
    p.classList.toggle('open', open);
  }));
}

// ---------- Camera flights and presets ----------
let flight = null;
function flyTo(x, y, distance, polar = 0.95) {
  const target = new THREE.Vector3(x, 0, -y);
  const offset = new THREE.Vector3().subVectors(camera.position, controls.target);
  const sph = new THREE.Spherical().setFromVector3(offset);
  sph.radius = distance;
  sph.phi = polar;
  flight = {
    t: 0,
    fromPos: camera.position.clone(), fromTarget: controls.target.clone(),
    toPos: target.clone().add(new THREE.Vector3().setFromSpherical(sph)), toTarget: target,
  };
}

function updateFlight(dt) {
  if (!flight) return;
  flight.t = Math.min(1, flight.t + dt / 1.6);
  const k = flight.t < 0.5 ? 4 * flight.t ** 3 : 1 - (-2 * flight.t + 2) ** 3 / 2;
  camera.position.lerpVectors(flight.fromPos, flight.toPos, k);
  controls.target.lerpVectors(flight.fromTarget, flight.toTarget, k);
  if (flight.t >= 1) flight = null;
}

function setupPresets() {
  const root = $('presets');
  const xs = data.boundary[0].filter((_, i) => i % 2 === 0), ys = data.boundary[0].filter((_, i) => i % 2 === 1);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const add = (name, fn, primary) => {
    const b = document.createElement('button');
    b.textContent = name;
    if (primary) b.className = 'primary';
    b.addEventListener('click', fn);
    root.appendChild(b);
  };
  add('Overview', () => flyTo(cx, cy, 10500, 0.55), true);
  for (const s of data.landmarks.filter((l) => l.k === 'station')) add(`${s.n} station`, () => flyTo(s.x, s.y, 650), true);
  const places = [...data.places].sort((a, b) => a.n.localeCompare(b.n, 'fi'));
  for (const p of places) add(p.n, () => flyTo(p.x, p.y, 950));
}

// ---------- Search ----------
const BUILDING_TYPES = {
  yes: 'Building', residential: 'Residential building', apartments: 'Apartment building', house: 'House',
  detached: 'Detached house', semidetached_house: 'Semi-detached house', terrace: 'Terraced house',
  industrial: 'Industrial building', warehouse: 'Warehouse', retail: 'Retail', commercial: 'Commercial building',
  school: 'School', kindergarten: 'Kindergarten', church: 'Church', garage: 'Garage', garages: 'Garages', shed: 'Shed',
  office: 'Office building', public: 'Public building', train_station: 'Train station', sports_hall: 'Sports hall',
};
const typeLabel = (t) => BUILDING_TYPES[t] ?? (t ? t.charAt(0).toUpperCase() + t.slice(1).replace(/_/g, ' ') : 'Building');

function centroid(flat) {
  let x = 0, y = 0;
  const n = flat.length / 2;
  for (let i = 0; i < flat.length; i += 2) { x += flat[i]; y += flat[i + 1]; }
  return [x / n, y / n];
}

function setupSearch() {
  const index = [];
  const seen = new Set();
  const push = (e) => { const key = e.name.toLowerCase(); if (seen.has(key)) return; seen.add(key); index.push(e); };
  for (const p of data.places) push({ name: p.n, sub: 'District', x: p.x, y: p.y, dist: 950 });
  for (const l of data.landmarks) push({ name: l.n, sub: l.k === 'station' ? 'Train station' : l.k.replace(/_/g, ' '), x: l.x, y: l.y, dist: 420 });
  data.buildings.forEach((b, i) => {
    if (!b.n && !b.a) return;
    const [x, y] = centroid(b.o);
    push({ name: b.n ?? b.a, sub: b.n && b.a ? b.a : typeLabel(b.t), x, y, dist: 320, building: i });
  });

  const input = $('search'), list = $('search-results');
  let results = [], active = 0;
  const choose = (r) => {
    if (!r) return;
    flyTo(r.x, r.y, r.dist);
    if (r.building != null) selectBuilding(r.building);
    list.hidden = true;
    input.blur();
  };
  const render = () => {
    list.replaceChildren(...results.map((r, i) => {
      const li = document.createElement('li');
      li.innerHTML = '<span></span><small></small>';
      li.querySelector('span').textContent = r.name;
      li.querySelector('small').textContent = r.sub;
      li.classList.toggle('active', i === active);
      li.addEventListener('mousedown', (e) => { e.preventDefault(); choose(r); });
      return li;
    }));
    list.hidden = !results.length;
  };
  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    if (q.length < 2) { results = []; render(); return; }
    results = index
      .map((e) => ({ e, s: e.name.toLowerCase().startsWith(q) ? 0 : e.name.toLowerCase().includes(q) ? 1 : 9 }))
      .filter((r) => r.s < 9)
      .sort((a, b) => a.s - b.s || a.e.name.localeCompare(b.e.name, 'fi', { numeric: true }))
      .slice(0, 8)
      .map((r) => r.e);
    active = 0;
    render();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { active = Math.min(results.length - 1, active + 1); render(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); render(); e.preventDefault(); }
    if (e.key === 'Enter') choose(results[active]);
    if (e.key === 'Escape') { list.hidden = true; input.blur(); }
  });
  input.addEventListener('blur', () => setTimeout(() => { list.hidden = true; }, 100));
  input.addEventListener('focus', () => { if (results.length) list.hidden = false; });
}

// ---------- Picking and selection ----------
const raycaster = new THREE.Raycaster();
let highlight = null;

function setupPicking() {
  let down = null;
  renderer.domElement.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    const ndc = new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const targets = [];
    if (state.layers.trains) targets.push(...trainGroup.children);
    if (state.layers.buses) targets.push(...busGroup.children);
    if (state.layers.buildings) targets.push(groups.buildings);
    const hit = raycaster.intersectObjects(targets, false)[0];
    if (!hit) { clearSelection(); return; }
    if (hit.object === groups.buildings) selectBuilding(buildingIndexForFace(groups.buildings, hit.faceIndex));
    else selectVehicle(hit.object);
  });
}

function showCard(html) {
  const card = $('selection');
  card.innerHTML = `<button class="close" aria-label="Close">×</button>${html}`;
  card.querySelector('.close').addEventListener('click', clearSelection);
  card.hidden = false;
  if (innerWidth <= 820) $('panel-right').classList.add('open');
}

function clearSelection() {
  $('selection').hidden = true;
  setHighlight(null);
}

function setHighlight(idx) {
  if (highlight) { scene.remove(highlight); highlight.geometry.dispose(); highlight = null; }
  if (idx == null) return;
  const mesh = groups.buildings;
  const st = mesh.userData.triStart;
  const a = st[idx] * 9, b = st[idx + 1] * 9;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(mesh.geometry.attributes.position.array.slice(a, b), 3));
  const normal = mesh.geometry.attributes.normal;
  g.setAttribute('normal', new THREE.BufferAttribute(normal.array.slice(a, b), 3, normal.normalized));
  highlight = new THREE.Mesh(g, new THREE.MeshLambertMaterial({
    color: '#ffb547', emissive: '#6b3d00', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  }));
  scene.add(highlight);
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function selectBuilding(idx) {
  const b = data.buildings[idx];
  if (!b) return;
  setHighlight(idx);
  const title = b.n ?? b.a ?? typeLabel(b.t);
  const rows = [
    ['Type', esc(typeLabel(b.t))],
    ['Height', `${b.h.toFixed(1)} m ${b.e ? '<span class="est">estimated</span>' : ''}`],
    b.l ? ['Floors', esc(b.l)] : null,
    b.y ? ['Built', esc(b.y)] : null,
    b.a && b.n ? ['Address', esc(b.a)] : null,
  ].filter(Boolean);
  showCard(`
    <h2>Building</h2><h3>${esc(title)}</h3>
    <div class="sub">${b.n || b.a ? esc(typeLabel(b.t)) : 'No name or address in OpenStreetMap'}</div>
    <dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    <a href="https://www.openstreetmap.org/${esc(b.id)}" target="_blank" rel="noopener">View or improve on OpenStreetMap ↗</a>`);
}

function selectVehicle(mesh) {
  setHighlight(null);
  const map = mesh.userData.vehicle === 'train' ? trains : buses;
  const it = [...map.values()].find((v) => v.mesh === mesh);
  if (!it) return;
  const v = it.data;
  if (mesh.userData.vehicle === 'bus') {
    const delay = v.delay == null ? '–' : v.delay < -60 ? `${Math.round(-v.delay / 60)} min late` : v.delay > 60 ? `${Math.round(v.delay / 60)} min early` : 'on time';
    showCard(`
      <h2>HSL bus · live</h2><h3><span class="badge bus">${esc(v.route)}</span> → ${esc(v.headsign)}</h3>
      <dl><dt>Speed</dt><dd>${Math.round((v.speed ?? 0) * 3.6)} km/h</dd><dt>Schedule</dt><dd>${delay}</dd></dl>`);
  } else {
    showCard(`
      <h2>Train · live</h2><h3><span class="badge ${v.category === 'Commuter' ? 'commuter' : ''}">${esc(v.label)}</span> ${esc(v.from ?? '')} → ${esc(v.to ?? '')}</h3>
      <dl><dt>Category</dt><dd>${esc(v.category ?? '–')}</dd><dt>Speed</dt><dd>${Math.round(v.speed ?? 0)} km/h</dd><dt>Train number</dt><dd>${esc(v.number)}</dd></dl>`);
  }
}

// ---------- Keyboard flying ----------
const keys = new Set();
addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, textarea, dialog')) return;
  keys.add(e.code);
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

function flyKeys(dt) {
  const k = (...codes) => (codes.some((c) => keys.has(c)) ? 1 : 0);
  const f = k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown');
  const r = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft');
  const u = k('KeyE') - k('KeyQ');
  if (!f && !r && !u) return;
  flight = null;
  const dist = camera.position.distanceTo(controls.target);
  const speed = Math.max(60, dist * 0.9) * (k('ShiftLeft', 'ShiftRight') ? 4 : 1) * dt;
  const fwd = new THREE.Vector3().subVectors(controls.target, camera.position).setY(0).normalize();
  const right = new THREE.Vector3().crossVectors(fwd, camera.up).normalize();
  const move = fwd.multiplyScalar(f * speed).add(right.multiplyScalar(r * speed));
  move.y = u * speed * 0.6;
  if (controls.target.y + move.y < 0) move.y = -controls.target.y;
  camera.position.add(move);
  controls.target.add(move);
}

// ---------- Main loop ----------
const timer = new THREE.Timer();
let lastLight = 0;
function animate(time) {
  timer.update(time);
  const dt = Math.min(timer.getDelta(), 0.1);
  flyKeys(dt);
  updateFlight(dt);
  controls.update();
  const now = performance.now();
  if (now - lastLight > 3000) { updateLighting(new Date()); lastLight = now; }
  followShadow();
  updateVehicles(dt);
  updateLabels();
  updateFx(dt);
  renderer.render(scene, camera);
  labelRenderer.render(scene, camera);
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  labelRenderer.setSize(innerWidth, innerHeight);
  if (groups) groups.streetLights.userData.uniforms.uViewport.value = renderer.domElement.height;
});
