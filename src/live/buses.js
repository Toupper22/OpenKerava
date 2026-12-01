import mqtt from 'mqtt';

// HSL high-frequency positioning (HFP). The geohash part of the topic is
// "60;25/<lat 1st decimal><lon 1st decimal>/…", so these four cells cover Kerava.
const CELLS = ['30', '31', '40', '41'];

export function startBuses({ project, bounds, onUpdate, onStatus }) {
  const client = mqtt.connect('wss://mqtt.hsl.fi:443/', { reconnectPeriod: 5000, connectTimeout: 15000 });

  client.on('connect', () => {
    onStatus('ok');
    for (const cell of CELLS) client.subscribe(`/hfp/v2/journey/ongoing/vp/bus/+/+/+/+/+/+/+/+/60;25/${cell}/#`);
  });
  client.on('offline', () => onStatus('error'));
  client.on('error', (e) => { console.warn(e); onStatus('error'); });

  client.on('message', (topic, payload) => {
    let vp;
    try { vp = JSON.parse(payload.toString()).VP; } catch { return; }
    if (!vp || vp.lat == null || vp.long == null) return;
    const [x, y] = project(vp.long, vp.lat);
    if (x < bounds.minX || x > bounds.maxX || y < bounds.minY || y > bounds.maxY) return;
    const parts = topic.split('/');
    onUpdate({
      id: `${parts[7]}/${parts[8]}`,
      x, y, hdg: vp.hdg, speed: vp.spd, delay: vp.dl, occupancy: vp.occu,
      route: vp.desi, headsign: parts[11],
    });
  });

  return () => client.end(true);
}
