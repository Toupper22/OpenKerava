import * as THREE from 'three';
import { GeoBuffer, ringPoints, signedArea, orient, addFlatPolygon, mulberry32 } from './geometry.js';

// Facade kinds read by the building shader; 0 is a plain wall or roof.
const FACADE = { house: 1, apartment: 2, commercial: 3, public: 3, industrial: 4 };
const WINDOW_SPACING = [0, 3.4, 3.0, 2.4, 6.0];

// Repeated entries weight the pick.
const PALETTE = {
  house: {
    wall: ['#f1eee7', '#f1eee7', '#ece2c0', '#e9dcae', '#e3d3b9', '#dcdcd8', '#b0624e', '#cdd7dc', '#c7a77f'],
    roof: ['#4f5257', '#4f5257', '#36393d', '#8f4535', '#8f4535', '#6b4a3a', '#7a7d80', '#4c5e4b'],
  },
  shed: { wall: ['#a85a45', '#a85a45', '#bdb8b0', '#9c7b5c', '#e8e4dc'], roof: ['#4f5257', '#36393d', '#7a5040', '#7a7d80'] },
  apartment: { wall: ['#efede8', '#efede8', '#e7dcc8', '#d9d9d6', '#ece0b8', '#b77a5e'], roof: ['#8e9196', '#7f8388', '#9a9a95'] },
  commercial: { wall: ['#e9ecef', '#d5d9de', '#c9cfd6', '#e6e0d6'], roof: ['#9aa0a6', '#8d9399'] },
  industrial: { wall: ['#dfe2e5', '#c8ccd0', '#b9c2c9', '#c9b9a3'], roof: ['#a3a8ad', '#959aa0'] },
  public: { wall: ['#efe4cf', '#d9c3a0', '#c98e6b', '#e8e2d6'], roof: ['#7d7f82', '#8a8c8f'] },
  church: { wall: ['#f5f3ee'], roof: ['#5a5d61'] },
};

// Mapped colours are often pure CSS names; these read better next to the palette.
const OSM_COLOURS = {
  red: '#a24a3c', brown: '#7a5a45', grey: '#8a8d91', gray: '#8a8d91', black: '#3e4146', white: '#efede8',
  yellow: '#e3cf8a', green: '#5f7d5a', blue: '#6f8aa6', beige: '#ddd0b5', tan: '#cdb38f', salmon: '#d29a84',
};
const NEUTRAL = new THREE.Color('#b8b4ac');

const PITCH = { house: 0.6, shed: 0.4, church: 1.1 };
const HOUSE_TYPES = new Set(['house', 'detached', 'semidetached_house', 'semi', 'terrace', 'bungalow', 'duplex', 'farm', 'cabin']);
const OPEN_TYPES = new Set(['roof', 'carport']);

export function buildingGroup(t) {
  if (['industrial', 'warehouse', 'manufacture', 'service', 'transformer_tower', 'storage_tank'].includes(t)) return 'industrial';
  if (['retail', 'commercial', 'supermarket', 'office', 'hotel', 'train_station', 'transportation', 'parking'].includes(t)) return 'commercial';
  if (['school', 'kindergarten', 'public', 'civic', 'hospital', 'university', 'college', 'government', 'sports_hall', 'sports_centre'].includes(t)) return 'public';
  if (['church', 'chapel', 'cathedral'].includes(t)) return 'church';
  if (['garage', 'garages', 'shed', 'carport', 'hut', 'cabin', 'sauna', 'kiosk', 'roof', 'greenhouse', 'barn', 'farm_auxiliary'].includes(t)) return 'small';
  return 'residential';
}

function styleOf(b, fp) {
  const group = buildingGroup(b.t);
  const tall = b.h - (b.m ?? 0);
  if (group === 'small' || (b.t === 'yes' && fp < 60 && tall <= 4)) return 'shed';
  if (group !== 'residential') return group;
  if (b.t !== 'apartments' && tall <= 7.5 && (HOUSE_TYPES.has(b.t) || fp < 320)) return 'house';
  return 'apartment';
}

function roofShape(b, style, rand) {
  if (b.r) return b.r;
  if (style === 'house') return rand() < 0.22 ? 'h' : 'g';
  if (style === 'church' || (style === 'shed' && !OPEN_TYPES.has(b.t))) return 'g';
  return 'f';
}

function osmColour(v) {
  if (!v) return null;
  if (OSM_COLOURS[v]) return new THREE.Color(OSM_COLOURS[v]);
  if (v[0] !== '#' && !(v in THREE.Color.NAMES)) return null;
  return new THREE.Color(v).lerp(NEUTRAL, 0.35);
}

const pick = (list, rand) => list[Math.floor(rand() * list.length)];
const V = (p, h) => [p.x, h, -p.y];

// Adds a triangle whose normal points into the hemisphere of `dir`; f holds per-vertex facade values.
function face(buf, A, B, C, color, dir, f = [0, 0, 0]) {
  const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
  const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-6) return;
  let fb = f[1], fc = f[2];
  if (nx * dir[0] + ny * dir[1] + nz * dir[2] < 0) {
    [B, C, fb, fc] = [C, B, fc, fb];
    nx = -nx; ny = -ny; nz = -nz;
  }
  nx /= len; ny /= len; nz /= len;
  buf.vertex(A[0], A[1], A[2], nx, ny, nz, color, f[0]);
  buf.vertex(B[0], B[1], B[2], nx, ny, nz, color, fb);
  buf.vertex(C[0], C[1], C[2], nx, ny, nz, color, fc);
}

const UP = [0, 1, 0];
const outward = (p, q) => { const len = p.distanceTo(q) || 1; return [(q.y - p.y) / len, 0, (q.x - p.x) / len]; };

// Walls between h0 and h1. Facade u runs in whole windows per wall, so each wall's windows sit centred.
function addWalls(buf, ring, h0, h1, color, kind, cursor) {
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    const len = p.distanceTo(q);
    if (len < 1e-3) continue;
    let fa = 0, fb = 0;
    const n = kind ? Math.round(len / WINDOW_SPACING[kind]) : 0;
    if (n >= 1 && h1 - h0 > 2) {
      if (cursor.u + n > 990) cursor.u = 1;
      fa = kind * 1000 + cursor.u;
      fb = fa + n;
      cursor.u += n;
    }
    const a = V(p, h0), b = V(q, h0), c = V(q, h1), d = V(p, h1);
    const dir = outward(p, q);
    face(buf, a, b, c, color, dir, [fa, fb, fb]);
    face(buf, a, c, d, color, dir, [fa, fb, fa]);
  }
}

function segmentsCross(a, b, c, d) {
  const o = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

// Shrinks a CCW ring inward by d, or returns null once an edge would collapse or flip.
function insetRing(ring, d) {
  const n = ring.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = ring[i];
    const e1 = p.clone().sub(ring[(i + n - 1) % n]).normalize();
    const e2 = ring[(i + 1) % n].clone().sub(p).normalize();
    const n1 = new THREE.Vector2(-e1.y, e1.x), n2 = new THREE.Vector2(-e2.y, e2.x);
    const m = n1.clone().add(n2);
    if (m.lengthSq() < 1e-6) return null;
    m.normalize();
    const cos = m.dot(n1);
    if (cos < 0.35) return null;
    out.push(p.clone().addScaledVector(m, d / cos));
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const o = ring[j].clone().sub(ring[i]), q = out[j].clone().sub(out[i]);
    if (o.dot(q) < 0.05 * o.lengthSq()) return null;
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsCross(out[i], out[(i + 1) % n], out[j], out[(j + 1) % n])) return null;
    }
  }
  return out;
}

// Plans a pitched roof: returns the eave height and a function that emits the roof faces.
function planRoof(ring, shape, top, maxRise, pitch) {
  if (ring.length === 4) {
    let [a, b, c, d] = ring;
    if (a.distanceTo(b) + c.distanceTo(d) > b.distanceTo(c) + d.distanceTo(a)) [a, b, c, d] = [b, c, d, a];
    const halfWidth = (a.distanceTo(b) + c.distanceTo(d)) / 4;
    const rise = Math.min(halfWidth * pitch, maxRise);
    const eave = top - rise;
    return {
      eave,
      emit(buf, wall, roof) {
        const m1 = a.clone().add(b).multiplyScalar(0.5), m2 = c.clone().add(d).multiplyScalar(0.5);
        let r1 = m1, r2 = m2;
        if (shape !== 'g') {
          const t = shape === 'p' ? 0.5 : Math.min(0.5, halfWidth / Math.max(m1.distanceTo(m2), 1e-6));
          r1 = m1.clone().lerp(m2, t);
          r2 = m2.clone().lerp(m1, t);
        }
        const A = V(a, eave), B = V(b, eave), C = V(c, eave), D = V(d, eave), R1 = V(r1, top), R2 = V(r2, top);
        face(buf, B, C, R2, roof, UP); face(buf, B, R2, R1, roof, UP);
        face(buf, D, A, R1, roof, UP); face(buf, D, R1, R2, roof, UP);
        if (shape === 'g') {
          face(buf, A, B, R1, wall, outward(a, b));
          face(buf, C, D, R2, wall, outward(c, d));
        } else {
          face(buf, A, B, R1, roof, UP);
          face(buf, C, D, R2, roof, UP);
        }
      },
    };
  }
  if (ring.length > 14) return null;
  // Other footprints get a hip roof that rises to a ridge-like flat top.
  const fp = signedArea(ring);
  for (let run = Math.min(4.5, Math.max(1.2, 0.3 * Math.sqrt(fp))), k = 0; k < 3; k++, run *= 0.6) {
    const inner = insetRing(ring, run);
    if (!inner) continue;
    const eave = top - Math.min(run * pitch, maxRise);
    return {
      eave,
      emit(buf, wall, roof) {
        for (let i = 0; i < ring.length; i++) {
          const j = (i + 1) % ring.length;
          const P = V(ring[i], eave), Q = V(ring[j], eave), Qi = V(inner[j], top), Pi = V(inner[i], top);
          face(buf, P, Q, Qi, roof, UP);
          face(buf, P, Qi, Pi, roof, UP);
        }
        try { addFlatPolygon(buf, inner, [], top, roof); } catch { /* sliver top */ }
      },
    };
  }
  return null;
}

export function buildBuildings(data) {
  const buf = new GeoBuffer({ facade: true, compact: true });
  const triStart = new Uint32Array(data.buildings.length + 1);
  let heightSum = 0, floorArea = 0, tallest = null;
  const rand = mulberry32(245);
  const cursor = { u: 1 };

  data.buildings.forEach((b, idx) => {
    triStart[idx] = buf.triangles;
    const outer = ringPoints(b.o);
    if (outer.length < 3) return;
    orient(outer, true);
    const holes = (b.i ?? []).map(ringPoints).filter((h) => h.length >= 3).map((h) => orient(h, false));
    const fp = Math.abs(signedArea(outer)) - holes.reduce((s, h) => s + Math.abs(signedArea(h)), 0);
    const style = styleOf(b, fp);
    const palette = PALETTE[style];
    const shade = 0.95 + rand() * 0.07;
    const wall = (osmColour(b.wc) ?? new THREE.Color(pick(palette.wall, rand))).multiplyScalar(shade);
    const roof = (osmColour(b.rc) ?? new THREE.Color(pick(palette.roof, rand))).multiplyScalar(shade);
    const kind = FACADE[style] ?? 0;
    cursor.u = 1 + Math.floor(rand() * 400);

    let h0 = b.m ?? 0;
    const h1 = b.h;
    const shape = holes.length ? 'f' : roofShape(b, style, rand);
    const plan = shape === 'f' ? null
      : planRoof(outer, shape, h1, Math.min(0.45 * (h1 - h0), style === 'church' ? 12 : 6), PITCH[style] ?? 0.4);
    const eave = plan ? plan.eave : h1;
    // Canopies and carports are open underneath: draw only the roof and a fascia.
    if (OPEN_TYPES.has(b.t)) h0 = Math.max(h0, eave - 0.4);

    if (plan) plan.emit(buf, wall, roof);
    else {
      try { addFlatPolygon(buf, outer, holes, h1, roof); } catch { /* degenerate footprint: walls only */ }
    }
    for (const ring of [outer, ...holes]) addWalls(buf, ring, h0, eave, wall, kind, cursor);

    heightSum += h1;
    floorArea += fp * Math.max(1, Math.round((h1 - (b.m ?? 0)) / 3.2));
    if (!tallest || h1 > tallest.h) tallest = b;
  });
  triStart[data.buildings.length] = buf.triangles;

  const uniforms = { uNight: { value: 0 }, uSnow: { value: 0 } };
  const mesh = new THREE.Mesh(buf.geometry(), buildingMaterial(uniforms));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.triStart = triStart;
  mesh.userData.uniforms = uniforms;
  return { mesh, heightSum, floorArea, tallest };
}

// Windows, contact shading at the wall base, snow on roofs and lit windows at night, all
// computed per pixel so the geometry stays plain boxes and roofs.
const FRAG_PARS = /* glsl */`
uniform float uNight;
uniform float uSnow;
varying float vFacade;
varying vec3 vLocal;
varying float vUp;
float winHash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}
`;

const FRAG_COLOR = /* glsl */`
float wallness = 1.0 - smoothstep(0.15, 0.4, abs(vUp));
diffuseColor.rgb *= mix(1.0, 0.7 + 0.3 * smoothstep(0.0, 3.5, vLocal.y), wallness);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.89, 0.93), uSnow * smoothstep(0.5, 0.85, vUp));

float kind = floor(vFacade / 1000.0);
// x: floor height, y: half window width, z/w: window bottom/top as a fraction of the floor.
vec4 win = kind < 1.5 ? vec4(2.9, 0.19, 0.33, 0.72)
         : kind < 2.5 ? vec4(3.1, 0.24, 0.33, 0.80)
         : kind < 3.5 ? vec4(3.6, 0.40, 0.26, 0.86)
         : vec4(4.5, 0.32, 0.62, 0.86);
vec2 cell = vec2(vFacade - kind * 1000.0, vLocal.y / win.x);
vec2 fw = fwidth(cell);
vec2 f = fract(cell);
float mx = smoothstep(0.5 - win.y - fw.x, 0.5 - win.y + fw.x, f.x) - smoothstep(0.5 + win.y - fw.x, 0.5 + win.y + fw.x, f.x);
float my = smoothstep(win.z - fw.y, win.z + fw.y, f.y) - smoothstep(win.w - fw.y, win.w + fw.y, f.y);
// Once a window is only a pixel or two, blend to the average so distant facades don't shimmer.
float detail = 1.0 - smoothstep(0.2, 0.5, max(fw.x, fw.y));
float glass = mix(2.0 * win.y * (win.w - win.z), mx * my, detail) * wallness * step(0.5, kind);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.09, 0.12, 0.16), glass * 0.85);
float winLit = glass * mix(0.4, step(0.6, winHash(floor(cell))), detail);
`;

function buildingMaterial(uniforms) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aFacade;\nvarying float vFacade;\nvarying vec3 vLocal;\nvarying float vUp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacade = aFacade;\nvLocal = position;\nvUp = normal.y;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAG_COLOR}`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.7, 0.36) * winLit * uNight;');
  };
  return mat;
}
