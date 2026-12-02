import * as THREE from 'three';

// Data coordinates are (x = east, y = north) in metres; three.js uses y up, so north is -z.

export function ringPoints(flat) {
  const pts = [];
  for (let i = 0; i < flat.length; i += 2) pts.push(new THREE.Vector2(flat[i], flat[i + 1]));
  if (pts.length > 1 && pts[0].equals(pts[pts.length - 1])) pts.pop();
  return pts;
}

export function signedArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  return a / 2;
}

export function orient(pts, ccw) {
  if ((signedArea(pts) > 0) !== ccw) pts.reverse();
  return pts;
}

export class GeoBuffer {
  constructor({ facade = false, compact = false } = {}) {
    this.pos = []; this.nrm = []; this.col = [];
    this.fac = facade ? [] : null;
    this.compact = compact;
  }
  get triangles() { return this.pos.length / 9; }
  vertex(x, y, z, nx, ny, nz, c, f = 0) {
    this.pos.push(x, y, z); this.nrm.push(nx, ny, nz); this.col.push(c.r, c.g, c.b);
    this.fac?.push(f);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    if (this.compact) {
      // Flat-shaded faces and per-building colours lose nothing visible at 8 bits.
      const nrm = new Int8Array(this.nrm.length), col = new Uint8Array(this.col.length);
      for (let i = 0; i < nrm.length; i++) { nrm[i] = Math.round(this.nrm[i] * 127); col[i] = Math.round(this.col[i] * 255); }
      g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3, true));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
    } else {
      g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    }
    if (this.fac) g.setAttribute('aFacade', new THREE.Float32BufferAttribute(this.fac, 1));
    g.computeBoundingSphere();
    return g;
  }
}

// Adds flat triangles (upward normal) for a polygon at height y; returns the 2D triangles.
export function addFlatPolygon(buf, outer, holes, y, color) {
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

export function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
