import * as THREE from 'three';

// Data coordinates are (x = east, y = north) in metres; three.js uses y up, so north is -z.

const AREA_STYLE = {
  residential: { color: '#e4dfd3', y: 1 },
  commercial: { color: '#e6dcd6', y: 1 },
  industrial: { color: '#dad8d6', y: 1 },
  farm: { color: '#e3dcb0', y: 2 },
  grass: { color: '#b9cf95', y: 3 },
  park: { color: '#a9c98a', y: 3 },
  scrub: { color: '#a3bb87', y: 3 },
  wetland: { color: '#a8c2a6', y: 3 },
  bare: { color: '#d7d0c2', y: 3 },
  wood: { color: '#87a873', y: 4 },
  pitch: { color: '#9fc98c', y: 5 },
  parking: { color: '#cfcdc8', y: 5 },
  water: { color: '#86b6d6', y: 6 },
};

export const ROAD_STYLE = {
  path: { width: 2, color: '#d9cdb4', order: 0 },
  service: { width: 4, color: '#f4f2ee', order: 1 },
  minor: { width: 7, color: '#f7f6f2', order: 2 },
  major: { width: 12, color: '#f6dc96', order: 3 },
};

const WINTER = {
  residential: '#eef1f4', commercial: '#eceff2', industrial: '#e6e8eb', farm: '#f3f5f8',
  grass: '#eef2f5', park: '#eaf0f3', scrub: '#dfe7e4', wetland: '#e3eaea', bare: '#eceef0',
  wood: '#c9d6cd', pitch: '#eef2f5', parking: '#dcdee1', water: '#c9dbe8',
};

const BUILDING_COLORS = {
  residential: ['#f3eee6', '#c9bfb2'],
  industrial: ['#e3e6ea', '#aeb4bb'],
  commercial: ['#eef0f3', '#b8c0c9'],
  public: ['#f1e9d8', '#c7b493'],
  church: ['#fbfaf7', '#9a8f86'],
  small: ['#ddd5ca', '#a39888'],
};

function buildingGroup(t) {
  if (['industrial', 'warehouse', 'manufacture', 'service', 'transformer_tower', 'storage_tank'].includes(t)) return 'industrial';
  if (['retail', 'commercial', 'supermarket', 'office', 'hotel', 'train_station', 'transportation', 'parking'].includes(t)) return 'commercial';
  if (['school', 'kindergarten', 'public', 'civic', 'hospital', 'university', 'college', 'government', 'sports_hall', 'sports_centre'].includes(t)) return 'public';
  if (['church', 'chapel', 'cathedral'].includes(t)) return 'church';
  if (['garage', 'garages', 'shed', 'carport', 'hut', 'cabin', 'sauna', 'kiosk', 'roof', 'greenhouse', 'barn', 'farm_auxiliary'].includes(t)) return 'small';
  return 'residential';
}

function ringPoints(flat) {
  const pts = [];
  for (let i = 0; i < flat.length; i += 2) pts.push(new THREE.Vector2(flat[i], flat[i + 1]));
  if (pts.length > 1 && pts[0].equals(pts[pts.length - 1])) pts.pop();
  return pts;
}

function signedArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  return a / 2;
}

function orient(pts, ccw) {
  if ((signedArea(pts) > 0) !== ccw) pts.reverse();
  return pts;
}

class GeoBuffer {
  constructor() { this.pos = []; this.nrm = []; this.col = []; }
  get triangles() { return this.pos.length / 9; }
  vertex(x, y, z, nx, ny, nz, c) {
    this.pos.push(x, y, z); this.nrm.push(nx, ny, nz); this.col.push(c.r, c.g, c.b);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeBoundingSphere();
    return g;
  }
}

// Adds flat triangles (upward normal) for a polygon at height y; returns the 2D triangles.
function addFlatPolygon(buf, outer, holes, y, color) {
  const contour = orient(outer, true);
  const hs = holes.map((h) => orient(h, false));
  const all = contour.concat(...hs);
  const tris = THREE.ShapeUtils.triangulateShape(contour, hs);
  const out = [];
  for (let [a, b, c] of tris) {
    const A = all[a], B = all[b], C = all[c];
    if ((B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x) < 0) [b, c] = [c, b];
    for (const i of [a, b, c]) buf.vertex(all[i].x, y, -all[i].y, 0, 1, 0, color);
    out.push([all[a], all[b], all[c]]);
  }
  return out;
}

function addRibbon(buf, flat, width, y, color) {
  const pts = ringPoints(flat);
  if (pts.length < 2) return;
  const half = width / 2;
  const left = [], right = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
    const d1 = new THREE.Vector2().subVectors(p, prev), d2 = new THREE.Vector2().subVectors(next, p);
    if (d1.lengthSq() === 0) d1.copy(d2);
    if (d2.lengthSq() === 0) d2.copy(d1);
    d1.normalize(); d2.normalize();
    const n1 = new THREE.Vector2(-d1.y, d1.x), n2 = new THREE.Vector2(-d2.y, d2.x);
    const m = n1.clone().add(n2);
    if (m.lengthSq() < 1e-6) m.copy(n1); else m.normalize();
    const scale = Math.min(half / Math.max(m.dot(n1), 0.35), half * 2.5);
    left.push(new THREE.Vector2(p.x + m.x * scale, p.y + m.y * scale));
    right.push(new THREE.Vector2(p.x - m.x * scale, p.y - m.y * scale));
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const a = left[i], b = right[i], c = right[i + 1], d = left[i + 1];
    // Counter-clockwise seen from above (in x/north space), so normals face up.
    for (const v of [a, b, c, a, c, d]) buf.vertex(v.x, y, -v.y, 0, 1, 0, color);
  }
}

function flatMaterial() {
  // Ground layers never write depth, so they are stacked by draw order instead of
  // fighting over depth precision at city scale.
  return new THREE.MeshLambertMaterial({ vertexColors: true, depthWrite: false });
}

function flatMesh(buf, order) {
  const mesh = new THREE.Mesh(buf.geometry(), flatMaterial());
  mesh.renderOrder = order;
  mesh.receiveShadow = true;
  return mesh;
}

function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildCity(data) {
  const groups = {};
  const stats = {};
  const tmp = new THREE.Color();

  // Ground: wide surroundings plus the Kerava area itself.
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(60000, 60000).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: '#cbc6b8', depthWrite: false }),
  );
  ground.renderOrder = -30;
  ground.receiveShadow = true;
  ground.name = 'ground';

  const cityBuf = new GeoBuffer();
  for (const ring of data.boundary) addFlatPolygon(cityBuf, ringPoints(ring), [], 0, tmp.set('#dfdace'));
  const cityFloor = flatMesh(cityBuf, -29);

  const boundaryLines = new THREE.Group();
  for (const ring of data.boundary) {
    const pts = ringPoints(ring).map((p) => new THREE.Vector3(p.x, 0.5, -p.y));
    pts.push(pts[0].clone());
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineDashedMaterial({ color: '#7a6f9b', dashSize: 30, gapSize: 18, depthWrite: false }));
    line.computeLineDistances();
    line.renderOrder = -5;
    boundaryLines.add(line);
  }

  // Land use, parks, forest, water.
  const areaBufs = {};
  const forestTris = { wood: [], scrub: [], park: [] };
  let greenArea = 0, waterArea = 0;
  const areaOf = (tris) => tris.reduce((s, [a, b, c]) => s + Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2, 0);
  for (const a of data.areas) {
    const style = AREA_STYLE[a.k];
    if (!style) continue;
    const buf = (areaBufs[style.y] ??= new GeoBuffer());
    let tris;
    try {
      tris = addFlatPolygon(buf, ringPoints(a.o), (a.i ?? []).map(ringPoints), 0, tmp.set(style.color));
    } catch { continue; }
    // Kind is kept per vertex so seasons can recolour without rebuilding.
    (buf.kinds ??= []).push(...new Array(tris.length * 3).fill(a.k));
    const area = areaOf(tris);
    if (['wood', 'scrub', 'park', 'grass', 'wetland', 'pitch'].includes(a.k)) greenArea += area;
    if (a.k === 'water') waterArea += area;
    if (forestTris[a.k]) forestTris[a.k].push(...tris);
  }
  const areas = new THREE.Group();
  for (const [y, buf] of Object.entries(areaBufs)) {
    const mesh = flatMesh(buf, -28 + Number(y));
    mesh.userData.kinds = buf.kinds;
    areas.add(mesh);
  }

  // Waterways.
  const wwBuf = new GeoBuffer();
  let waterwayLen = 0;
  for (const w of data.waterways) {
    addRibbon(wwBuf, w.p, w.w ?? 2, 0, tmp.set(AREA_STYLE.water.color));
    waterwayLen += polylineLength(w.p);
  }
  const waterways = flatMesh(wwBuf, -21);
  waterways.userData.kinds = new Array(wwBuf.pos.length / 3).fill('water');
  areas.add(waterways);

  // Streets and paths, drawn minor-to-major so major roads sit on top.
  const roads = new THREE.Group();
  let roadLen = 0;
  for (const [cls, style] of Object.entries(ROAD_STYLE)) {
    const buf = new GeoBuffer();
    for (const r of data.roads) {
      if (r.c !== cls || r.u) continue;
      addRibbon(buf, r.p, style.width, 0, tmp.set(style.color));
      roadLen += polylineLength(r.p);
    }
    const mesh = flatMesh(buf, -15 + style.order);
    mesh.name = `roads-${cls}`;
    roads.add(mesh);
  }

  // Railways.
  const railBuf = new GeoBuffer();
  let railLen = 0;
  for (const r of data.rails) {
    addRibbon(railBuf, r.p, r.s ? 2.2 : 3.2, 0, tmp.set(r.s ? '#8c8279' : '#6a6058'));
    if (!r.s) railLen += polylineLength(r.p);
  }
  const rails = flatMesh(railBuf, -9);

  // Buildings: one merged mesh, with triangle ranges kept for picking.
  const bBuf = new GeoBuffer();
  const triStart = new Uint32Array(data.buildings.length + 1);
  let heightSum = 0, floorArea = 0, tallest = null;
  const rand = mulberry32(245);
  data.buildings.forEach((b, idx) => {
    triStart[idx] = bBuf.triangles;
    const [wallHex, roofHex] = BUILDING_COLORS[buildingGroup(b.t)];
    const shade = 0.94 + rand() * 0.08;
    const wall = new THREE.Color(wallHex).multiplyScalar(shade);
    const roof = new THREE.Color(roofHex).multiplyScalar(shade);
    const outer = ringPoints(b.o);
    if (outer.length < 3) return;
    const holes = (b.i ?? []).map(ringPoints).filter((h) => h.length >= 3);
    const h0 = b.m ?? 0, h1 = b.h;
    try {
      addFlatPolygon(bBuf, outer, holes, h1, roof);
    } catch { /* degenerate footprint: walls only */ }
    for (const ring of [orient(outer, true), ...holes.map((h) => orient(h, false))]) {
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i], q = ring[(i + 1) % ring.length];
        const dx = q.x - p.x, dn = q.y - p.y;
        const len = Math.hypot(dx, dn);
        if (len < 1e-3) continue;
        const nx = dn / len, nz = dx / len;
        const a = [p.x, h0, -p.y], bb = [q.x, h0, -q.y], c = [q.x, h1, -q.y], d = [p.x, h1, -p.y];
        for (const v of [a, bb, c, a, c, d]) bBuf.vertex(v[0], v[1], v[2], nx, 0, nz, wall);
      }
    }
    const fp = Math.abs(signedArea(outer)) - holes.reduce((s, h) => s + Math.abs(signedArea(h)), 0);
    heightSum += h1;
    floorArea += fp * Math.max(1, Math.round((h1 - h0) / 3.2));
    if (!tallest || h1 > tallest.h) tallest = b;
  });
  triStart[data.buildings.length] = bBuf.triangles;
  const buildings = new THREE.Mesh(bBuf.geometry(), new THREE.MeshLambertMaterial({ vertexColors: true }));
  buildings.castShadow = true;
  buildings.receiveShadow = true;
  buildings.userData.triStart = triStart;

  // Trees: mapped single trees plus a seeded scatter inside forest, scrub and parks.
  const treePts = [];
  for (let i = 0; i < data.trees.length; i += 2) treePts.push([data.trees[i], data.trees[i + 1], 1]);
  const density = { wood: 1 / 110, scrub: 1 / 280, park: 1 / 650 };
  const rng = mulberry32(2021);
  for (const [kind, tris] of Object.entries(forestTris)) {
    for (const [a, b, c] of tris) {
      const area = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2;
      let n = area * density[kind];
      n = Math.floor(n) + (rng() < n % 1 ? 1 : 0);
      for (let k = 0; k < n; k++) {
        let u = rng(), v = rng();
        if (u + v > 1) { u = 1 - u; v = 1 - v; }
        treePts.push([a.x + u * (b.x - a.x) + v * (c.x - a.x), a.y + u * (b.y - a.y) + v * (c.y - a.y), kind === 'wood' ? 0.65 : 0.25]);
      }
    }
  }
  const trees = buildTrees(treePts, rng);

  groups.ground = ground;
  groups.cityFloor = cityFloor;
  groups.boundary = boundaryLines;
  groups.areas = areas;
  groups.roads = roads;
  groups.rails = rails;
  groups.buildings = buildings;
  groups.trees = trees;

  stats.buildings = data.buildings.length;
  stats.avgHeight = heightSum / Math.max(1, data.buildings.length);
  stats.floorArea = floorArea;
  stats.roadKm = roadLen / 1000;
  stats.railKm = railLen / 1000;
  stats.greenKm2 = greenArea / 1e6;
  stats.waterKm2 = waterArea / 1e6;
  stats.waterwayKm = waterwayLen / 1000;
  stats.trees = treePts.length;
  stats.tallest = tallest;
  return { groups, stats };
}

function buildTrees(points, rng) {
  const group = new THREE.Group();
  const conifer = new THREE.ConeGeometry(2.4, 9, 6).translate(0, 6, 0);
  const leafy = new THREE.IcosahedronGeometry(3.2, 0).scale(1, 1.15, 1).translate(0, 6, 0);
  const coniferPts = [], leafyPts = [];
  for (const p of points) (rng() < p[2] ? coniferPts : leafyPts).push(p);
  const specs = [
    [conifer, coniferPts, ['#3f6a43', '#4b7a4c', '#35603b']],
    [leafy, leafyPts, ['#6f9a4f', '#7fa65a', '#5e8a47']],
  ];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), pos = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const c = new THREE.Color();
  for (const [geo, pts, colors] of specs) {
    if (!pts.length) continue;
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial(), pts.length);
    pts.forEach(([x, y], i) => {
      const k = 0.7 + rng() * 0.7;
      q.setFromAxisAngle(up, rng() * Math.PI * 2);
      m.compose(pos.set(x, 0, -y), q, s.set(k, k * (0.85 + rng() * 0.4), k));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, c.set(colors[Math.floor(rng() * colors.length)]));
    });
    mesh.userData.baseColors = mesh.instanceColor.array.slice();
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

export function polylineLength(flat) {
  let len = 0;
  for (let i = 2; i < flat.length; i += 2) len += Math.hypot(flat[i] - flat[i - 2], flat[i + 1] - flat[i - 1]);
  return len;
}

// Snow cover recolours ground layers and dusts trees without rebuilding geometry.
export function applySeason(groups, snowy) {
  const c = new THREE.Color();
  for (const mesh of groups.areas.children) {
    const kinds = mesh.userData.kinds;
    if (!kinds) continue;
    const col = mesh.geometry.attributes.color;
    for (let i = 0; i < kinds.length; i++) {
      c.set(snowy ? WINTER[kinds[i]] : AREA_STYLE[kinds[i]].color);
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
  }
  groups.ground.material.color.set(snowy ? '#e6e9ec' : '#cbc6b8');
  const floorCol = groups.cityFloor.geometry.attributes.color;
  c.set(snowy ? '#f1f3f5' : '#dfdace');
  for (let i = 0; i < floorCol.count; i++) floorCol.setXYZ(i, c.r, c.g, c.b);
  floorCol.needsUpdate = true;
  for (const mesh of groups.trees.children) {
    const base = mesh.userData.baseColors;
    const arr = mesh.instanceColor.array;
    for (let i = 0; i < base.length; i++) arr[i] = snowy ? base[i] * 0.55 + 0.42 : base[i];
    mesh.instanceColor.needsUpdate = true;
  }
}

export function buildingIndexForFace(mesh, faceIndex) {
  const starts = mesh.userData.triStart;
  let lo = 0, hi = starts.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= faceIndex) lo = mid; else hi = mid - 1;
  }
  return lo;
}
