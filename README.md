# Leonida trophy map

A fan-made GTA VI companion: an interactive map of Leonida with a full trophy checklist.

- **Trophies** – all 55 trophies with grade, in-game description and a short tip. Tick the ones you've earned; filter by to do / earned and by grade. A search looks through every trophy, earned or not.
- **Checklists** – trophies that need a set of places (meditations, shooting ranges, WAiNK spots, card sets, gang operations…) have a checklist: tick each place there, or tap its pin to see it on the map.
- **Show on map** – shows only the markers that matter for a trophy (WAiNK spots, card sets, stunts, drone races, meditation spots, Ocean View Rooftop Bar, Mile Zero Air Station…).
- **Progress from the map** – tick markers as done and trophies like *You WAiNKer!* (x / 100), *Cunning Stunts* (x / 250) or *Don't Touch My Deck* (sets complete) count up.
- **Map layers** – every GTAVIMap category, with search, day/night map, "hide done" and place names.
- **Install as an app** – on a phone it can be added to the home screen; it then opens full screen and works offline once loaded (map tiles you haven't viewed still need a connection).
- **App & sync** – progress is saved in the browser (the installed app has its own copy). Copy a backup code on one device and paste it on another, or download a backup file.

It's a static site (plain HTML, CSS and JavaScript, no build step), so GitHub Pages can host it.

## Where the data comes from

- Map tiles, marker positions, names, hints and icons are loaded live from [GTAVIMap](https://jeanropke.github.io/GTAVIMap/) by Jean Ropke, which allows reuse of its data. `snapshot/` holds a copy that is used if the live site can't be reached. GTAVIMap's own source code is not used.
- Map imagery belongs to Rockstar Games.
- Trophy list based on the [PowerPyx trophy guide](https://www.powerpyx.com/gta-6-grand-theft-auto-vi-trophy-guide-roadmap/). Tips are short summaries; each trophy links to the full guide.
- Uses [MapLibre GL JS](https://maplibre.org/) 5.24.1 (BSD-3-Clause) and [PMTiles](https://github.com/protomaps/PMTiles) 4.5.0 (BSD-3-Clause), in `vendor/`.

Unofficial fan project, not affiliated with Rockstar Games, GTAVIMap or PowerPyx.

## Files

- `index.html` – page layout
- `css/style.css` – styles
- `js/trophies.js` – trophy list, tips and which map layers each trophy uses
- `js/app.js` – map, markers, checklists, place names, progress and backup
- `sw.js` – offline support for the installed app
- `manifest.webmanifest`, `icons/` – app name and icons

## Updating

GitHub Pages lets browsers cache files for 10 minutes, and the installed app keeps its own copy. After changing `css/style.css` or a file in `js/`, change the `?v=` number on the links in `index.html` and set `VERSION` in `sw.js` to the same number, so phones and the app load the new files together with the new page.

## Run locally

```
python3 -m http.server 8000
```

Then open http://localhost:8000.
