# Detroit port demo: Gordie Howe International Bridge, U.S. port of entry

A browser model of a real land border crossing, built from public data only: the site with its 36 inspection lanes and booths,
simulated traffic, time-of-day light, a map view, a labelling tool with JSON export, live border wait times, and a sample
"vehicle journal" for one mock truck (menu, Journal, Mock truck).

Open: `site/app/index.html` (the folder's `index.html` forwards there). Add `?panels=journal` to open with the mock truck showing,
or `?panels=open` for all panels.

What is real and what is not
- Real: the layout (roads, lanes, booth positions, buildings, river) from OpenStreetMap; the live tiles, read in your browser from
  U.S. Customs and Border Protection's public border wait times feed (bwt.cbp.gov).
- Simulated: all traffic. Sample data: the mock truck's journal, plates, carrier, container number, driver card, inspection findings.
  Estimated: light mast and camera positions, building heights, inspection zones. Nothing here comes from any agency system.

Credits and licences
- Map data (c) OpenStreetMap contributors, Open Database License (ODbL) 1.0. `site/data/gordie-howe/site.json`, `places.json` and
  `backdrop.png` are derived from it and are offered under the same licence.
- Border wait times: U.S. Customs and Border Protection, bwt.cbp.gov (public feed; one saved reading in `waits-snapshot.json`).
- Cars, vans and coach: "Free Low Poly Vehicles Pack" by rgsdev (CC0), repainted and rescaled. Truck, trailers and all site models:
  built for this demo by script in Blender.
- three.js 0.170.0, MIT licence (`site/app/vendor/node_modules/three/LICENSE`). IBM Plex Sans and Mono, SIL Open Font Licence
  (`site/app/vendor/fonts`).
- Site model, data pipeline and page: built with Claude (Anthropic) under the owner's direction.
