# Detroit ports of entry demo: Gordie Howe International Bridge, Ambassador Bridge, Detroit-Windsor Tunnel

`index.html` lists the three sites. The Ambassador Bridge and the Detroit-Windsor Tunnel are built from OpenStreetMap by the same
code as Gordie Howe, without hand tracing and without the sample truck; which lanes are for trucks is partly a guess there, and
each site's `site.json` says what was estimated (`meta.notes`). The rest of this page describes the Gordie Howe site.

A browser model of a real land border crossing, built from public data only: the site with its 36 inspection lanes and booths,
simulated traffic, time-of-day light, a map view, a labelling tool with JSON export, live border wait times, and a sample
"vehicle journal" for one mock truck (menu, Journal, Mock truck): its events spread over the map as flags, cameras on the map
that play sample footage, and an inspection view with an X-ray style scan.

Open: `site/app/index.html` (add `?site=ambassador-bridge` or `?site=detroit-windsor-tunnel` for the other two). Add `?panels=journal` to open with the mock truck showing,
or `?panels=open` for all panels.
The truck on its own, with the unpack sequence and the X-ray style scan: `site/app/truck-inspection.html`.
A trial that drives the same pages with hand gestures through the camera: `site/app/gesture.html` (the picture stays in the browser).

What is real and what is not
- Real: the layout (roads, lanes, booth positions, buildings, river) from OpenStreetMap; the live tiles, read in your browser from
  U.S. Customs and Border Protection's public border wait times feed (bwt.cbp.gov).
- Simulated: all traffic. Sample data: the mock truck's journal, plates, carrier, trailer unit number, driver card, inspection
  findings and the shapes the X-ray scan shows (invented for the demo; nothing was observed).
  Estimated: camera positions, building and mast heights, inspection zones. Nothing here comes from any agency system.
- Traced by hand from aerial views, good to about 5 to 10 m: four buildings missing from the map, the light masts, grass,
  car parks, gantries, the drainage channel, the bridge junction paving and the two plaza entrances.
- Footage: the camera clips and the mock truck's photos are from another place, the Sheriffhall roundabout near Edinburgh,
  mirrored left to right so traffic keeps right, with number plates blurred. They stand in for port cameras; they were not taken here.

Credits and licences
- Map data (c) OpenStreetMap contributors, Open Database License (ODbL) 1.0. `site/data/gordie-howe/site.json`, `places.json`,
  `public.json` and `backdrop.png` are derived from it (site.json also holds the hand-traced items) and are offered under the same licence.
- The national border line is the OpenStreetMap way "Canada-US boundary (Detroit River section)", which names the International
  Boundary Commission's digital boundary as its source.
- Footage (`site/app/media/sheriffhall`): frames from "Truck Spotting at Sheriffhall Roundabout, Scotland" by A&F TruckSpotting
  (YouTube, https://www.youtube.com/watch?v=uarukUaBjRA), shown for research illustration; vehicle outlines by SAM 3.
- Border wait times: U.S. Customs and Border Protection, bwt.cbp.gov (public feed; one saved reading in `waits-snapshot.json`).
- Cars, vans, trucks and trailers: built for this demo by script in Blender, with proportions taken from vehicles seen in the
  Sheriffhall footage (shape and colour only; no badges, liveries or plates). Coach and police SUV: "Free Low Poly Vehicles Pack"
  by rgsdev (CC0), repainted and rescaled. All site models: built for this demo by script in Blender.
- three.js 0.170.0, MIT licence (`site/app/vendor/node_modules/three/LICENSE`). IBM Plex Sans and Mono, SIL Open Font Licence
  (`site/app/vendor/fonts`).
- Hand tracking on the gesture page: MediaPipe Tasks Vision 0.10.14 and its gesture recognizer model, Google, Apache License 2.0
  (`site/app/vendor/node_modules/@mediapipe/tasks-vision`, `site/app/vendor/mediapipe-models`).
- Site model, data pipeline and page: built with Claude (Anthropic) under the owner's direction.
