# OpenKerava

A live 3D model of Kerava, Finland, built entirely from open data. Inspired by [openespoo.fi](https://www.openespoo.fi/).
This is a hobby project, not an official City of Kerava service.

## What it shows

- **3D city**: about 9,400 buildings, 670 km of streets and paths, railways, water, parks and land use from OpenStreetMap. Trees are drawn inside forest areas.
- **Buildings**: houses and sheds get gabled or hipped roofs, and roofs and walls are coloured by building type. Windows are drawn by the shader, so they add no textures or triangles, and they light up at night. Roofs turn white when there is snow.
- **Street lights**: lamp posts are placed along main and residential streets. After dusk they light up, with a glow at each lamp and a warm pool of light on the street below.
- **Live weather** (Open-Meteo): current conditions, snow depth, and rain or snow effects. When snow depth reaches 3 cm the model switches to a winter palette.
- **Real sun position**: lighting follows the actual sun over Kerava, with Day and Night overrides.
- **Live trains** (Fintraffic Digitraffic): train positions snapped to the tracks, plus the next departures from Kerava station.
- **Live buses** (HSL realtime positioning over MQTT): every HSL bus in and around Kerava.
- **Search, presets, picking**: fly to any of the 29 districts or the stations, search addresses and places, and click a building for its details.

## Run locally

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in dist/
```

## Refresh the map data

`public/data/kerava.json` is generated from OpenStreetMap and committed. To regenerate it (about one minute):

```bash
npm run data
```

The script queries the Overpass API for everything inside the Kerava municipal boundary (OSM relation 35157). It then projects the data to local metres and estimates heights where OSM has none. Set `OVERPASS_URL` to use another Overpass instance.

## Deploy

Live at **https://toupper22.github.io/OpenKerava/**. Every push to `main` builds and deploys it with GitHub Actions (`.github/workflows/deploy.yml`).

`npm run build` produces a plain static site with a relative base path, so any other static host works too. The live feeds are called from the visitor's browser, so no backend is needed.

## Project layout

| Path | Purpose |
| --- | --- |
| `scripts/fetch-osm.mjs` | Overpass download and conversion to compact JSON |
| `src/city.js` | Builds the merged meshes: ground layers, roads, rails, trees |
| `src/buildings.js` | Building walls and roofs, plus the window, snow and night-light shader |
| `src/streetlights.js` | Lamp placement along streets and the night glow |
| `src/geometry.js` | Shared polygon and buffer helpers |
| `src/geo.js` | Local projection and solar position |
| `src/live/*.js` | Weather, train and bus feeds |
| `src/main.js` | Scene, lighting, labels, UI, picking, controls |

## Data sources and licences

| Data | Source | Licence |
| --- | --- | --- |
| Buildings, streets, land use, places | © OpenStreetMap contributors | ODbL |
| Train positions, station departures | Fintraffic / Digitraffic | CC BY 4.0 |
| Bus positions | HSL high-frequency positioning (HFP) | CC BY 4.0 |
| Weather, snow depth | Open-Meteo | CC BY 4.0 |

## Known limitations

- About 80% of building heights are estimated from building type and footprint, because most Kerava buildings in OSM have no `height` or `building:levels`. Adding floor counts in OSM improves the model directly.
- Roof shapes and colours come from OSM where mapped (about 1,700 buildings). Elsewhere they are guessed from building type and size.
- Forest trees are a seeded random scatter inside mapped forest, not surveyed trees.
- Bridges and tunnels are drawn flat at ground level.

## Ideas for next layers

These are the openespoo.fi layers that still need a Kerava data source to be checked:

- More accurate building heights from a national building dataset (Ryhti or the MML topographic database) instead of OSM estimates.
- A population grid (Statistics Finland 1 km grid) and Paavo postal-code statistics for Kerava's postcodes.
- Bus stops with next departures. The Digitransit routing API needs a free subscription key.
- Events, services and street maintenance, if Kerava publishes them as open data.
- 3D landmark models: the Kerava water tower, Kerava Manor and the stone arch bridge.
