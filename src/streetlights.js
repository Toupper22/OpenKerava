import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROAD_STYLE } from './city.js';

// Real lights would cost a draw per lamp, so each lamp is a post, a glow sprite and an
// additive pool of light on the ground, all instanced and faded in by the night factor.

const SPACING = { major: 34, minor: 42 };
const MIN_GAP = 16;
const ARM = 1.6, HEAD_Y = 7.8;
const CLEARANCE = 1;
const SEG_CELL = 50;
const WARM = new THREE.Color('#ffb866');

// Every street segment, bucketed by cell, so a post can be kept off the carriageway. Footpaths
// are left out: they are often mapped sidewalks, which is just where lamp posts stand.
function roadIndex(roads) {
  const grid = new Map();
  for (const r of roads) {
    if (r.u || r.c === 'path') continue;
    const half = ROAD_STYLE[r.c]?.width / 2;
    if (!half) continue;
    for (let i = 2; i < r.p.length; i += 2) {
      const seg = [r.p[i - 2], r.p[i - 1], r.p[i], r.p[i + 1], half];
      // Padded by the road's reach, so a post near a cell edge still sees the road next door.
      const m = half + CLEARANCE;
      const x0 = Math.floor((Math.min(seg[0], seg[2]) - m) / SEG_CELL), x1 = Math.floor((Math.max(seg[0], seg[2]) + m) / SEG_CELL);
      const y0 = Math.floor((Math.min(seg[1], seg[3]) - m) / SEG_CELL), y1 = Math.floor((Math.max(seg[1], seg[3]) + m) / SEG_CELL);
      for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
        const k = `${cx},${cy}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(seg);
      }
    }
  }
  return (x, y) => {
    for (const [ax, ay, bx, by, half] of grid.get(`${Math.floor(x / SEG_CELL)},${Math.floor(y / SEG_CELL)}`) ?? []) {
      const dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      if ((ax + t * dx - x) ** 2 + (ay + t * dy - y) ** 2 < (half + CLEARANCE) ** 2) return true;
    }
    return false;
  };
}

export function placeLamps(roads) {
  const onRoad = roadIndex(roads);
  const lamps = [];
  const grid = new Map();
  const cell = (x, y) => `${Math.floor(x / MIN_GAP)},${Math.floor(y / MIN_GAP)}`;
  const crowded = (x, y) => {
    const cx = Math.floor(x / MIN_GAP), cy = Math.floor(y / MIN_GAP);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const [lx, ly] of grid.get(`${cx + i},${cy + j}`) ?? []) if ((lx - x) ** 2 + (ly - y) ** 2 < MIN_GAP ** 2) return true;
    }
    return false;
  };

  // Major roads first, so they keep their lamps where a side street joins.
  for (const cls of ['major', 'minor']) {
    const offset = ROAD_STYLE[cls].width / 2 + 1.2;
    for (const r of roads) {
      if (r.c !== cls || r.u) continue;
      const p = r.p;
      let next = SPACING[cls] / 2, walked = 0, n = 0;
      for (let i = 2; i < p.length; i += 2) {
        const ax = p[i - 2], ay = p[i - 1], dx = p[i] - ax, dy = p[i + 1] - ay;
        const len = Math.hypot(dx, dy);
        if (!len) continue;
        while (next <= walked + len) {
          // Major roads are lit from both sides in a staggered row, minor roads from one side.
          const preferred = cls === 'major' && n % 2 ? -1 : 1;
          // Near a junction the sideways offset can land on the crossing street, so try the
          // other side and a few metres either way before giving up on this lamp.
          for (const [shift, side] of [[0, preferred], [0, -preferred], [6, preferred], [-6, preferred], [6, -preferred], [-6, -preferred]]) {
            const t = Math.max(0, Math.min(1, (next + shift - walked) / len));
            const nx = (-dy / len) * side, ny = (dx / len) * side;
            const x = ax + dx * t + nx * offset, y = ay + dy * t + ny * offset;
            if (crowded(x, y)) break;
            if (onRoad(x, y)) continue;
            lamps.push({ x, y, fx: -nx, fy: -ny });
            const k = cell(x, y);
            if (!grid.has(k)) grid.set(k, []);
            grid.get(k).push([x, y]);
            break;
          }
          n++;
          next += SPACING[cls];
        }
        walked += len;
      }
    }
  }
  return lamps;
}

function gradientTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

const GLOW_VERT = /* glsl */`
uniform float uSize;
uniform float uViewport;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  // Never smaller than a couple of pixels, so the street grid still sparkles from far away.
  gl_PointSize = max(uSize * projectionMatrix[1][1] * uViewport * 0.5 / -mv.z, 2.5);
}`;

const GLOW_FRAG = /* glsl */`
uniform vec3 uColor;
uniform float uNight;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = pow(max(0.0, 1.0 - d), 2.2) + 0.6 * smoothstep(0.25, 0.0, d);
  gl_FragColor = vec4(uColor * a * uNight, 1.0);
}`;

export function buildStreetLights(data) {
  const lamps = placeLamps(data.roads);
  const group = new THREE.Group();
  group.name = 'streetlights';
  const count = lamps.length;

  const post = mergeGeometries([
    new THREE.CylinderGeometry(0.1, 0.16, HEAD_Y + 0.2, 5).translate(0, (HEAD_Y + 0.2) / 2, 0),
    new THREE.BoxGeometry(0.12, 0.12, ARM).translate(0, HEAD_Y + 0.15, ARM / 2),
  ]);
  const head = new THREE.BoxGeometry(0.45, 0.22, 0.8).translate(0, HEAD_Y, ARM);
  const pool = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

  const postMesh = new THREE.InstancedMesh(post, new THREE.MeshLambertMaterial({ color: '#5d6268' }), count);
  const headMat = new THREE.MeshLambertMaterial({ color: '#8a8f96', emissive: '#000000' });
  const headMesh = new THREE.InstancedMesh(head, headMat, count);
  const poolMat = new THREE.MeshBasicMaterial({
    map: gradientTexture(), color: WARM, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
    depthWrite: false, fog: false,
  });
  const poolMesh = new THREE.InstancedMesh(pool, poolMat, count);
  poolMesh.renderOrder = -8;

  const glowPos = new Float32Array(count * 3);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), pos = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  lamps.forEach(({ x, y, fx, fy }, i) => {
    // Local +z is the arm; turn it to face the road (data north is three.js -z).
    q.setFromAxisAngle(up, Math.atan2(fx, -fy));
    m.compose(pos.set(x, 0, -y), q, s.set(1, 1, 1));
    postMesh.setMatrixAt(i, m);
    headMesh.setMatrixAt(i, m);
    const hx = x + fx * ARM, hy = y + fy * ARM;
    glowPos.set([hx, HEAD_Y - 0.2, -hy], i * 3);
    m.compose(pos.set(x + fx * (ARM + 1), 0.05, -(y + fy * (ARM + 1))), q, s.set(26, 1, 26));
    poolMesh.setMatrixAt(i, m);
  });
  postMesh.castShadow = true;

  const glowGeo = new THREE.BufferGeometry();
  glowGeo.setAttribute('position', new THREE.BufferAttribute(glowPos, 3));
  const uniforms = {
    uSize: { value: 7 }, uViewport: { value: innerHeight }, uNight: { value: 0 }, uColor: { value: new THREE.Color('#ffd9a0') },
  };
  const glow = new THREE.Points(glowGeo, new THREE.ShaderMaterial({
    uniforms, vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));

  group.add(postMesh, headMesh, poolMesh, glow);
  group.userData = { uniforms, poolMat, headMat, glow, poolMesh, count };
  return group;
}

export function setStreetLightNight(group, night) {
  const { uniforms, poolMat, headMat, glow, poolMesh } = group.userData;
  // Lamps switch on around dusk rather than fading over the whole twilight.
  const on = THREE.MathUtils.smoothstep(night, 0.35, 0.75);
  uniforms.uNight.value = on;
  poolMat.opacity = on * 0.7;
  headMat.emissive.copy(WARM).multiplyScalar(on * 1.4);
  glow.visible = poolMesh.visible = on > 0.01;
}
