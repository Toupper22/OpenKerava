// Downloads Kerava from OpenStreetMap (Overpass API) and writes public/data/kerava.json
// in local metre coordinates: x = east, y = north, origin at ORIGIN.
import { writeFile, mkdir } from 'node:fs/promises';
import osmtogeojson from 'osmtogeojson';

const AREA_ID = 3600000000 + 35157; // OSM relation "Kerava" (admin_level 8)
const ORIGIN = { lon: 25.105, lat: 60.404 }; // roughly Kerava station
const OVERPASS = process.env.OVERPASS_URL ?? 'https://overpass-api.de/api/interpreter';
const OUT = new URL('../public/data/kerava.json', import.meta.url);

const query = `
[out:json][timeout:300];
area(${AREA_ID})->.k;
(
  relation(35157);
  way["building"](area.k);
  relation["building"](area.k);
  way["highway"](area.k);
  way["railway"~"^(rail|light_rail|platform)$"](area.k);
  way["waterway"~"^(river|stream|canal|ditch|drain)$"](area.k);
  way["natural"~"^(water|wood|scrub|heath|grassland|wetland|sand|bare_rock)$"](area.k);
  relation["natural"~"^(water|wood|scrub|wetland)$"](area.k);
  way["landuse"](area.k);
  relation["landuse"](area.k);
  way["leisure"~"^(park|garden|pitch|playground|golf_course|track|dog_park|nature_reserve)$"](area.k);
  relation["leisure"~"^(park|nature_reserve)$"](area.k);
  way["amenity"="parking"](area.k);
  node["place"~"^(suburb|neighbourhood|quarter)$"](area.k);
  node["railway"="station"](area.k);
  node["natural"="tree"](area.k);
  nwr["tourism"~"^(museum|attraction|artwork|gallery)$"]["name"](area.k);
  nwr["amenity"~"^(townhall|library|place_of_worship|theatre|arts_centre|hospital)$"]["name"](area.k);
  nwr["shop"="mall"]["name"](area.k);
  nwr["leisure"~"^(stadium|sports_centre|ice_rink|swimming_pool)$"]["name"](area.k);
);
out body;
>;
out skel qt;`;

const kx = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180);
const ky = 110574;
const r1 = (v) => Math.round(v * 10) / 10;
const project = ([lon, lat]) => [r1((lon - ORIGIN.lon) * kx), r1((lat - ORIGIN.lat) * ky)];
const flat = (coords) => coords.flatMap(project);

function ringArea(r) {
  let a = 0;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += (r[j] - r[i]) * (r[j + 1] + r[i + 1]);
  return a / 2;
}

function polygons(geom) {
  if (geom.type === 'Polygon') return [geom.coordinates];
  if (geom.type === 'MultiPolygon') return geom.coordinates;
  return [];
}

const ROAD_CLASS = {
  motorway: 'major', trunk: 'major', primary: 'major', secondary: 'major',
  motorway_link: 'major', trunk_link: 'major', primary_link: 'major', secondary_link: 'major',
  tertiary: 'minor', tertiary_link: 'minor', unclassified: 'minor', residential: 'minor',
  living_street: 'minor', service: 'service', pedestrian: 'path', footway: 'path',
  cycleway: 'path', path: 'path', track: 'path', bridleway: 'path', steps: 'path',
};

function areaKind(t) {
  if (t.natural === 'water' || t.landuse === 'reservoir' || t.landuse === 'basin') return 'water';
  if (t.natural === 'wood' || t.landuse === 'forest') return 'wood';
  if (t.natural === 'scrub' || t.natural === 'heath') return 'scrub';
  if (t.natural === 'wetland') return 'wetland';
  if (t.natural === 'sand' || t.natural === 'bare_rock') return 'bare';
  if (['park', 'garden', 'playground', 'dog_park', 'nature_reserve'].includes(t.leisure)) return 'park';
  if (['pitch', 'track', 'golf_course'].includes(t.leisure)) return 'pitch';
  if (t.amenity === 'parking') return 'parking';
  if (['grass', 'meadow', 'village_green', 'recreation_ground', 'cemetery', 'greenfield'].includes(t.landuse) || t.natural === 'grassland') return 'grass';
  if (['farmland', 'farmyard', 'allotments', 'orchard', 'plant_nursery'].includes(t.landuse)) return 'farm';
  if (['industrial', 'railway', 'construction', 'brownfield', 'quarry'].includes(t.landuse)) return 'industrial';
  if (['commercial', 'retail'].includes(t.landuse)) return 'commercial';
  if (t.landuse === 'residential') return 'residential';
  return null;
}

function num(v) {
  if (v == null) return null;
  const n = parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

const LOW_TYPES = new Set(['garage', 'garages', 'shed', 'carport', 'hut', 'cabin', 'sauna', 'kiosk', 'roof', 'greenhouse', 'barn', 'farm_auxiliary', 'storage_tank', 'service', 'transformer_tower']);
const HOUSE_TYPES = new Set(['house', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'farm', 'residential']);
const ROOF_SHAPE = {
  flat: 'f', gabled: 'g', gambrel: 'g', saltbox: 'g', skillion: 'g', round: 'g',
  hipped: 'h', 'half-hipped': 'h', mansard: 'h', pyramidal: 'p',
};
const colour = (v) => (v && /^(#[0-9a-f]{3}|#[0-9a-f]{6}|[a-z]+)$/i.test(v.trim()) ? v.trim().toLowerCase() : undefined);

// Returns [height in m, estimated?]
function buildingHeight(t, footprint) {
  const h = num(t.height);
  if (h && h > 1 && h < 200) return [h, false];
  const lv = num(t['building:levels']);
  const roof = num(t['roof:levels']) ?? 0;
  if (lv && lv > 0 && lv < 60) return [lv * 3.1 + roof * 1.8 + 1, false];
  const type = t.building;
  if (LOW_TYPES.has(type)) return [3, true];
  if (type === 'apartments') return [footprint > 900 ? 16 : 13, true];
  // building=residential in Kerava is often an untagged apartment block, so size decides.
  if (HOUSE_TYPES.has(type)) return [footprint > 700 ? 12 : footprint > 400 ? 7 : 5.5, true];
  if (type === 'church') return [16, true];
  if (['industrial', 'warehouse', 'retail', 'commercial', 'supermarket'].includes(type)) return [footprint > 3000 ? 10 : 7, true];
  if (['school', 'kindergarten', 'public', 'civic', 'office', 'hospital', 'university'].includes(type)) return [footprint > 2000 ? 11 : 8, true];
  if (footprint < 60) return [3, true];
  if (footprint < 250) return [5.5, true];
  if (footprint < 1200) return [8, true];
  return [11, true];
}

function address(t) {
  const street = t['addr:street'];
  if (!street) return undefined;
  return [street, t['addr:housenumber']].filter(Boolean).join(' ');
}

async function main() {
  console.log('Querying Overpass…');
  const res = await fetch(OVERPASS, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'OpenKerava data script' },
    body: new URLSearchParams({ data: query }),
  });
  if (!res.ok) throw new Error(`Overpass ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const osm = await res.json();
  console.log(`Got ${osm.elements.length} elements, converting…`);
  const gj = osmtogeojson(osm, { flatProperties: false });

  const out = {
    meta: {
      origin: ORIGIN,
      osmBase: osm.osm3s?.timestamp_osm_base,
      generated: new Date().toISOString(),
      attribution: '© OpenStreetMap contributors, ODbL',
    },
    boundary: [], buildings: [], roads: [], rails: [], waterways: [], areas: [], places: [], landmarks: [], trees: [],
  };

  for (const f of gj.features) {
    const t = f.properties.tags ?? {};
    const g = f.geometry;
    if (!g) continue;
    const id = f.properties.id ?? f.id;

    if (t.boundary === 'administrative' && t.name === 'Kerava') {
      for (const poly of polygons(g)) out.boundary.push(flat(poly[0]));
      continue;
    }

    if (t.building && t.building !== 'no' && (g.type === 'Polygon' || g.type === 'MultiPolygon')) {
      for (const poly of polygons(g)) {
        const outer = flat(poly[0]);
        const fp = Math.abs(ringArea(outer));
        if (fp < 4) continue;
        const [h, est] = buildingHeight(t, fp);
        const minH = num(t.min_height) ?? (num(t['building:min_level']) ?? 0) * 3.1;
        const b = { o: outer, h: r1(h), t: t.building };
        if (poly.length > 1) b.i = poly.slice(1).map(flat);
        if (est) b.e = 1;
        if (minH > 0 && minH < h) b.m = r1(minH);
        if (t.name) b.n = t.name;
        const a = address(t);
        if (a) b.a = a;
        if (t['building:levels']) b.l = t['building:levels'];
        if (t['start_date']) b.y = t['start_date'];
        if (ROOF_SHAPE[t['roof:shape']]) b.r = ROOF_SHAPE[t['roof:shape']];
        if (colour(t['roof:colour'])) b.rc = colour(t['roof:colour']);
        if (colour(t['building:colour'])) b.wc = colour(t['building:colour']);
        b.id = id;
        out.buildings.push(b);
      }
      continue;
    }

    if (t.highway && g.type === 'LineString') {
      const c = ROAD_CLASS[t.highway];
      if (!c || t.area === 'yes') continue;
      const r = { c, p: flat(g.coordinates) };
      if (t.name) r.n = t.name;
      if (t.bridge && t.bridge !== 'no') r.b = 1;
      if (t.tunnel && t.tunnel !== 'no') r.u = 1;
      out.roads.push(r);
      continue;
    }

    if ((t.railway === 'rail' || t.railway === 'light_rail') && g.type === 'LineString') {
      const r = { p: flat(g.coordinates) };
      if (t.service) r.s = 1;
      if (t.bridge && t.bridge !== 'no') r.b = 1;
      out.rails.push(r);
      continue;
    }

    if (t.waterway && g.type === 'LineString') {
      const w = { river: 10, canal: 6, stream: 2.5, ditch: 1.2, drain: 1.2 }[t.waterway];
      const ww = { p: flat(g.coordinates), w };
      if (t.name) ww.n = t.name;
      out.waterways.push(ww);
      continue;
    }

    if (g.type === 'Point') {
      const [x, y] = project(g.coordinates);
      if (t.natural === 'tree') { out.trees.push(x, y); continue; }
      if (t.place) { out.places.push({ n: t.name, x, y, k: t.place }); continue; }
      if (t.railway === 'station' && t.name) { out.landmarks.push({ n: t.name, x, y, k: 'station' }); continue; }
    }

    const landmarkKind = t.tourism ?? t.amenity ?? (t.shop === 'mall' ? 'mall' : null) ?? t.leisure;
    if (t.name && landmarkKind && (t.tourism || ['townhall', 'library', 'place_of_worship', 'theatre', 'arts_centre', 'hospital'].includes(t.amenity) || t.shop === 'mall' || ['stadium', 'sports_centre', 'ice_rink', 'swimming_pool'].includes(t.leisure))) {
      const c = g.type === 'Point' ? g.coordinates : centroid(polygons(g)[0]?.[0] ?? g.coordinates);
      if (c) {
        const [x, y] = project(c);
        out.landmarks.push({ n: t.name, x, y, k: landmarkKind });
      }
    }

    if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
      const k = areaKind(t);
      if (!k) continue;
      for (const poly of polygons(g)) {
        const a = { k, o: flat(poly[0]) };
        if (poly.length > 1) a.i = poly.slice(1).map(flat);
        out.areas.push(a);
      }
    }
  }

  // Draw large areas first so smaller ones (parks inside residential etc.) end up on top.
  out.areas.sort((a, b) => Math.abs(ringArea(b.o)) - Math.abs(ringArea(a.o)));
  out.places = out.places.filter((p) => p.n);

  await mkdir(new URL('.', OUT), { recursive: true });
  const json = JSON.stringify(out);
  await writeFile(OUT, json);
  console.log(`Wrote ${(json.length / 1e6).toFixed(1)} MB: ${out.buildings.length} buildings, ${out.roads.length} roads, ${out.rails.length} rails, ${out.areas.length} areas, ${out.waterways.length} waterways, ${out.places.length} places, ${out.landmarks.length} landmarks, ${out.trees.length / 2} trees`);
}

function centroid(coords) {
  if (!Array.isArray(coords) || !coords.length || !Array.isArray(coords[0])) return null;
  let x = 0, y = 0;
  for (const [a, b] of coords) { x += a; y += b; }
  return [x / coords.length, y / coords.length];
}

main().catch((e) => { console.error(e); process.exit(1); });
