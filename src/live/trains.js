const API = 'https://rata.digitraffic.fi/api/v1';
const HEADERS = { 'Digitraffic-User': 'OpenKerava' };
const STATION = 'KE';

async function get(path) {
  const res = await fetch(`${API}${path}`, { headers: HEADERS });
  if (!res.ok) throw new Error(`Digitraffic ${res.status} ${path}`);
  return res.json();
}

export function startTrains({ project, radius = 8000, onTrains, onBoard, onStatus }) {
  const stations = {};
  let meta = new Map();
  const name = (code) => stations[code] ?? code;

  function describe(t) {
    const rows = t.timeTableRows;
    return {
      label: t.commuterLineID || `${t.trainType} ${t.trainNumber}`,
      category: t.trainCategory,
      type: t.trainType,
      from: name(rows[0]?.stationShortCode),
      to: name(rows[rows.length - 1]?.stationShortCode),
    };
  }

  function departures(trains) {
    const now = Date.now();
    const out = [];
    for (const t of trains) {
      if (!['Commuter', 'Long-distance'].includes(t.trainCategory)) continue;
      const row = t.timeTableRows.find((r) => r.stationShortCode === STATION && r.type === 'DEPARTURE' && r.commercialStop);
      if (!row || row.actualTime) continue;
      const time = new Date(row.liveEstimateTime ?? row.scheduledTime);
      if (time.getTime() < now - 60_000) continue;
      const last = t.timeTableRows[t.timeTableRows.length - 1];
      if (last.stationShortCode === STATION) continue;
      out.push({
        time, scheduled: new Date(row.scheduledTime),
        line: t.commuterLineID || `${t.trainType} ${t.trainNumber}`,
        commuter: Boolean(t.commuterLineID),
        to: name(last.stationShortCode),
        track: row.commercialTrack,
        cancelled: row.cancelled || t.cancelled,
        late: row.differenceInMinutes ?? 0,
      });
    }
    return out.sort((a, b) => a.time - b.time).slice(0, 7);
  }

  async function loadBoard() {
    const trains = await get(`/live-trains/station/${STATION}?arrived_trains=5&arriving_trains=25&departed_trains=5&departing_trains=25&include_nonstopping=true`);
    meta = new Map(trains.map((t) => [t.trainNumber, describe(t)]));
    onBoard(departures(trains));
  }

  async function loadLocations() {
    const gj = await get('/train-locations.geojson/latest/');
    const now = Date.now();
    const list = [];
    for (const f of gj.features) {
      const p = f.properties;
      if (now - new Date(p.timestamp).getTime() > 5 * 60_000) continue;
      const [lon, lat] = f.geometry.coordinates;
      const [x, y] = project(lon, lat);
      if (Math.hypot(x, y) > radius) continue;
      list.push({
        id: `${p.departureDate}/${p.trainNumber}`, number: p.trainNumber, x, y, speed: p.speed,
        ...(meta.get(p.trainNumber) ?? { label: String(p.trainNumber), category: 'Other' }),
      });
    }
    onTrains(list);
  }

  async function tick(fn) {
    try { await fn(); onStatus('ok'); } catch (e) { console.warn(e); onStatus('error'); }
  }

  (async () => {
    try {
      for (const s of await get('/metadata/stations')) stations[s.stationShortCode] = s.stationName.replace(/ asema$/, '');
    } catch (e) { console.warn(e); }
    await tick(loadBoard);
    await tick(loadLocations);
  })();
  const t1 = setInterval(() => tick(loadLocations), 10_000);
  const t2 = setInterval(() => tick(loadBoard), 30_000);
  return () => { clearInterval(t1); clearInterval(t2); };
}
