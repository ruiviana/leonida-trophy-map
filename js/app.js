'use strict';
{
  // ---------- Config ----------
  // Map data, names and icons come live from GTAVIMap, which lets anyone reuse its data.
  // A snapshot in ./snapshot/ is used if the live site can't be reached.
  const LIVE = 'https://jeanropke.github.io/GTAVIMap/';
  const LOCAL = './snapshot/';
  const MEDIA = 'https://map-tiles.b-cdn.net/';
  const TILE_FALLBACK = {
    day: 'https://map-tiles.b-cdn.net/assets/gtavi/day_v4.pmtiles',
    night: 'https://map-tiles.b-cdn.net/assets/gtavi/night_v4.pmtiles'
  };
  // Game world -> map coordinates. The map image sits in zoom-8 web-mercator tile 127/127;
  // one tile spans 24576 game units, with its top-left corner at game (-15872, 13312).
  // (Same grid GTAVIMap uses to place its markers.)
  const GRID = { z: 8, ox: 127, oy: 127, left: -15872, top: 13312, size: 24576 };
  const toLngLat = (x, y) => {
    const n = 2 ** GRID.z;
    const u = (GRID.ox + (x - GRID.left) / GRID.size) / n;
    const v = (GRID.oy + (GRID.top - y) / GRID.size) / n;
    return [u * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * v))) * 180 / Math.PI];
  };
  const BOUNDS = [-1.40625, 0, 0, 1.4061088354351563];
  const STORE = 'leonida-trophy-map.v1';
  const GRADES = { platinum: 'Platinum', gold: 'Gold', silver: 'Silver', bronze: 'Bronze' };
  const TYPES = { story: 'Story', completion: '100%', collect: 'Collectibles', activity: 'Activities', side: 'Side quests', crime: 'Robberies', misc: 'Misc' };
  const GROUP_ORDER = ['exploration', 'collectible_cards', 'waink_locations', 'stunts', 'challenges', 'racing', 'activities', 'sports', 'illegal_operations', 'missions', 'easter_eggs', 'robberies', 'random_encounters', 'vehicles', 'locations', 'style', 'food_drink', 'points_of_interest', 'goods_dropoffs', 'vehicle_dropoffs'];

  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pretty = k => String(k).replace(/^native_(region_|world_)?/, '').replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());

  // ---------- Saved state (this browser only) ----------
  let S = { trophies: {}, done: {}, layers: null, night: false, hideDone: false, filter: 'todo', grade: '', tab: 'trophies' };
  try { Object.assign(S, JSON.parse(localStorage.getItem(STORE) || '{}')); } catch (e) { }
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) { } };

  // ---------- Data model ----------
  let L = {};                      // English strings from GTAVIMap
  const cats = new Map();          // category key -> {key, group, icon, scale, name, markers[]}
  const groups = new Map();        // group key -> [category keys]
  const markers = new Map();       // marker key -> marker
  let regions = [];
  let map, popup, placePin;

  const T = k => { const v = L[k]; return typeof v === 'string' && v.trim() ? v : ''; };

  async function getJSON(path) {
    for (const base of [LIVE, LOCAL]) {
      try {
        const r = await fetch(base + path);
        if (r.ok) return await r.json();
      } catch (e) { }
    }
    throw new Error('Could not load ' + path);
  }

  function addCategory(c, ds) {
    let cat = cats.get(c.key);
    if (!cat) {
      cat = { key: c.key, group: c.group || 'other', icon: c.icon, scale: c.scale || 0.5, markers: [],
        name: T('base.' + (c.i18nKey || c.key) + '.name') || pretty(c.key),
        markerName: T('base.' + c.key + '.marker_name'), hidden: !!c.defaultHidden };
      cats.set(c.key, cat);
      if (!groups.has(cat.group)) groups.set(cat.group, []);
      groups.get(cat.group).push(c.key);
    }
    for (const m of c.markers || []) {
      if (m.hidden || !Number.isFinite(m.x)) continue;
      const p = m.mapAnchor && Number.isFinite(m.mapAnchor.x) ? m.mapAnchor : m;
      const mk = {
        key: m.key, cat: c.key, ll: toLngLat(p.x, p.y), icon: m.icon || c.icon,
        shot: m.screenshot, desc: m.descriptionI18nKey || ds.defaultDescriptionI18nKey,
        door: m.doorCode, checklist: m.checklist, n: cat.markers.length + 1
      };
      cat.markers.push(mk);
      markers.set(m.key, mk);
    }
  }

  const markerName = m => T('base.' + m.key + '.name') || ((cats.get(m.cat).markerName || cats.get(m.cat).name) + ' ' + m.n);

  async function loadData() {
    const status = $('load-status');
    const [lang, index, reg] = await Promise.all([
      getJSON('locales/en.json'), getJSON('data/datasets.json'), getJSON('data/gtavi/regions.json').catch(() => [])
    ]);
    L = lang;
    regions = (reg || []).flatMap(g => g.markers || []);
    const list = index.datasets || [];
    let done = 0;
    const files = await Promise.all(list.map(ds => getJSON(ds.path).then(arr => {
      status.textContent = `Loading map data… ${++done} of ${list.length} files`;
      return [ds, arr];
    }).catch(() => [ds, []])));
    for (const [ds, arr] of files) for (const c of Array.isArray(arr) ? arr : []) if (c && c.key) addCategory(c, ds);
    for (const [k, c] of cats) if (!c.markers.length) { cats.delete(k); groups.set(c.group, groups.get(c.group).filter(x => x !== k)); }
  }

  // ---------- Trophy progress from map ticks ----------
  function catKeys(spec) {
    if (!spec) return [];
    if (spec.group) return (groups.get(spec.group) || []).slice();
    return (spec.cats || []).filter(k => cats.has(k));
  }
  function progressOf(t) {
    const p = t.progress;
    if (!p || !cats.size) return null;
    const keys = catKeys(p);
    if (p.sets) {
      const n = keys.filter(k => cats.get(k).markers.every(m => S.done[m.key])).length;
      return { n, of: p.target || keys.length, label: 'sets complete' };
    }
    let n = 0, total = 0;
    for (const k of keys) for (const m of cats.get(k).markers) { total++; if (S.done[m.key]) n++; }
    return { n, of: p.target || total, label: 'ticked' };
  }

  // ---------- Header progress ----------
  function renderSummary() {
    const earned = TROPHIES.filter(t => S.trophies[t.id]).length;
    const pct = Math.round(earned / TROPHIES.length * 100);
    $('sum-count').textContent = `${earned} / ${TROPHIES.length}`;
    $('sum-pct').textContent = pct + '%';
    $('sum-bar').style.width = pct + '%';
    $('sum-grades').innerHTML = Object.keys(GRADES).map(g => {
      const all = TROPHIES.filter(t => t.grade === g), got = all.filter(t => S.trophies[t.id]).length;
      return `<span class="gchip g-${g}"><i></i>${got}/${all.length}</span>`;
    }).join('');
  }

  // ---------- Trophy list ----------
  const cup = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h10v2h3v3a4 4 0 0 1-4 4h-.3A5 5 0 0 1 13 14.9V17h3v3H8v-3h3v-2.1A5 5 0 0 1 8.3 12H8a4 4 0 0 1-4-4V5h3V3zm10 4v3a2 2 0 0 0 1-2V7h-1zM6 7v1a2 2 0 0 0 1 1.7V7H6z"/></svg>';
  const tick = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 16.2 5.3 12l-1.4 1.4 5.6 5.6L20.1 8.4 18.7 7z"/></svg>';

  // Checklists: the markers behind a trophy, ticked straight from the trophy list.
  const pin = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>';
  const openCl = new Set();      // trophy ids whose checklist is open
  const openCat = new Set();     // "trophyId|categoryKey" open inside a checklist
  const listSpec = t => t.checklist || t.progress || null;
  const byName = (a, b) => markerName(a).localeCompare(markerName(b), 'en', { numeric: true });
  function catProgress(k) { const c = cats.get(k); let n = 0; for (const m of c.markers) if (S.done[m.key]) n++; return [n, c.markers.length]; }
  function itemsHtml(k) {
    return `<ul class="clitems">${cats.get(k).markers.slice().sort(byName).map(m => {
      const d = !!S.done[m.key];
      return `<li class="${d ? 'done' : ''}"><label><input type="checkbox" data-tick="${esc(m.key)}" ${d ? 'checked' : ''}><span>${esc(markerName(m))}</span></label><button class="pinbtn" data-goto="${esc(m.key)}" aria-label="Show ${esc(markerName(m))} on the map">${pin}</button></li>`;
    }).join('')}</ul>`;
  }
  function catBody(k) {
    return `<div class="clacts"><button class="link" data-catmap="${esc(k)}">Show these on the map</button></div>${itemsHtml(k)}`;
  }
  function clBody(t) {
    const keys = catKeys(listSpec(t));
    if (keys.length === 1) return catBody(keys[0]);
    return keys.map(k => {
      const c = cats.get(k), [n, of] = catProgress(k), id = t.id + '|' + k, open = openCat.has(id);
      return `<details class="clcat" data-clcat="${esc(id)}" ${open ? 'open' : ''}><summary><img src="${iconUrl(c.icon)}" alt="" loading="lazy" style="background:${colorOf(c.group)}" onerror="this.removeAttribute('src')"><span>${esc(c.name)}</span><small class="${n === of ? 'full' : ''}">${n === of ? '✓ ' : ''}${n} / ${of}</small></summary>${open ? catBody(k) : ''}</details>`;
    }).join('');
  }
  function clHtml(t) {
    const spec = listSpec(t);
    if (!spec || !cats.size) return '';
    const keys = catKeys(spec); if (!keys.length) return '';
    let n = 0, of = 0;
    for (const k of keys) { const [a, b] = catProgress(k); n += a; of += b; }
    const open = openCl.has(t.id), pr = progressOf(t);
    const same = pr && pr.label === 'ticked' && pr.of === of;   // the progress line already says n / of
    return `<details class="cl" data-cl="${t.id}" ${open ? 'open' : ''}><summary>Checklist <small>${same ? `${of} on the map` : `${n} / ${of} ticked`}</small></summary><div class="clbody">${open ? clBody(t) : ''}</div></details>`;
  }

  function renderTrophies() {
    const q = $('t-search').value.trim().toLowerCase();
    // A search looks through every trophy, earned or not; the grade filter still applies.
    const rows = TROPHIES.filter(t => {
      const got = !!S.trophies[t.id];
      if (!q && S.filter === 'todo' && got) return false;
      if (!q && S.filter === 'done' && !got) return false;
      if (S.grade && t.grade !== S.grade) return false;
      return !q || (t.name + ' ' + t.desc + ' ' + t.tip).toLowerCase().includes(q);
    });
    $('tab-trophies').classList.toggle('searching', !!q);
    for (const b of document.querySelectorAll('[data-filter]')) b.setAttribute('aria-pressed', b.dataset.filter === S.filter);
    for (const b of document.querySelectorAll('[data-grade]')) b.setAttribute('aria-pressed', b.dataset.grade === S.grade);
    const pb = document.querySelector('.pb'), top = pb.scrollTop;
    $('t-list').innerHTML = (q ? `<li class="snote">Searching all trophies, earned or not</li>` : '') + (rows.length ? rows.map(t => {
      const got = !!S.trophies[t.id], pr = progressOf(t);
      const pct = pr ? Math.min(100, Math.round(pr.n / pr.of * 100)) : 0;
      return `<li class="tro g-${t.grade}${got ? ' got' : ''}">
        <button class="chk" data-trophy="${t.id}" aria-pressed="${got}" aria-label="${got ? 'Earned' : 'Mark as earned'}: ${esc(t.name)}">${got ? tick : cup}</button>
        <div class="tb">
          <h3>${esc(t.name)}</h3>
          <p class="meta"><span class="grade">${GRADES[t.grade]}</span> · ${TYPES[t.type] || ''}${got ? ' · <b class="earned">Earned</b>' : ''}</p>
          <p class="desc">${esc(t.desc)}</p>
          <p class="tip">${esc(t.tip)}</p>
          ${pr ? `<div class="pbar" aria-hidden="true"><i style="width:${pct}%"></i></div><p class="pnote">${pr.n} / ${pr.of} ${pr.label}</p>` : ''}
          ${clHtml(t)}
          <div class="acts">
            ${t.map ? `<button class="btn" data-show="${t.id}">Show on map</button>` : ''}
            <a class="btn ghost" href="${esc(t.guide || TROPHY_META.source)}" target="_blank" rel="noopener">Guide ↗</a>
          </div>
        </div></li>`;
    }).join('') : `<li class="empty">${S.filter === 'todo' && !S.grade && !q ? 'Every trophy is earned. Nice work.' : 'No trophies match.'}</li>`);
    pb.scrollTop = top;
    renderSummary();
  }

  // ---------- Layer list ----------
  function visibleSet() {
    if (!S.layers) {
      const def = new Set();
      for (const t of TROPHIES) for (const k of catKeys(t.map)) def.add(k);
      S.layers = [...def];
    }
    return new Set(S.layers.filter(k => cats.has(k)));
  }
  function orderedGroups() {
    const keys = [...groups.keys()].filter(g => groups.get(g).length);
    const rank = g => { const i = GROUP_ORDER.indexOf(g); return i < 0 ? (g.startsWith('native_vehicle_') ? 200 : 100) : i; };
    return keys.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  }
  const iconUrl = icon => LIVE + 'images/icons/' + encodeURIComponent(icon) + '.png';
  const catStats = c => { let n = 0; for (const m of c.markers) if (S.done[m.key]) n++; return n; };

  function renderLayers() {
    const vis = visibleSet();
    let html = '', vehHeader = false;
    for (const g of orderedGroups()) {
      if (g.startsWith('native_vehicle_') && !vehHeader) { vehHeader = true; html += '<h3 class="lsub">Vehicle spawns by type</h3>'; }
      const keys = groups.get(g).slice().sort((a, b) => cats.get(a).name.localeCompare(cats.get(b).name));
      const on = keys.filter(k => vis.has(k)).length;
      html += `<details class="grp" ${on ? 'open' : ''}><summary><span>${esc(T('base.' + g + '.name') || pretty(g))}</span><small>${on ? on + ' shown' : keys.length}</small></summary>
        <div class="gacts"><button class="link" data-gall="${esc(g)}">Show all</button><button class="link" data-gnone="${esc(g)}">Hide all</button></div>
        ${keys.map(k => {
          const c = cats.get(k), n = catStats(c);
          return `<label class="cat"><input type="checkbox" data-cat="${esc(k)}" ${vis.has(k) ? 'checked' : ''}>
            <img src="${iconUrl(c.icon)}" alt="" loading="lazy" style="background:${colorOf(c.group)}" onerror="this.removeAttribute('src')">
            <span>${esc(c.name)}</span><small>${n ? n + '/' : ''}${c.markers.length}</small></label>`;
        }).join('')}</details>`;
    }
    $('l-list').innerHTML = html;
  }

  // ---------- Map ----------
  // Each marker is drawn as a coloured disc (colour by map group) with the white game icon on top.
  const GROUP_COLORS = {
    exploration: '#ff4f8b', collectible_cards: '#8a5cf6', waink_locations: '#139e90', stunts: '#f2762e',
    challenges: '#d9a514', racing: '#e5484d', activities: '#2f8fe8', sports: '#239e5c',
    illegal_operations: '#a3213a', missions: '#b14fe0', easter_eggs: '#2aa7c9', robberies: '#c76d1c',
    random_encounters: '#7d68bd', vehicles: '#4f6390', locations: '#5f7a8c', style: '#c2497c',
    food_drink: '#c4572e', points_of_interest: '#5f7a8c'
  };
  const colorOf = g => GROUP_COLORS[g] || (String(g).startsWith('native_vehicle_') ? '#4f6390' : '#6f5f86');
  const iconState = new Map(); // image id -> Promise
  function loadImg(url) {
    return new Promise((ok, fail) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = fail; i.src = url; });
  }
  function ensureIcon(id) {
    if (iconState.has(id)) return iconState.get(id);
    const [icon, color] = id.split('|');
    const draw = img => {
      const s = 72, cv = document.createElement('canvas'); cv.width = cv.height = s;
      const x = cv.getContext('2d');
      x.fillStyle = color; x.strokeStyle = 'rgba(20,10,28,.85)'; x.lineWidth = 4;
      x.beginPath(); x.arc(s / 2, s / 2, s / 2 - 3, 0, Math.PI * 2); x.fill(); x.stroke();
      if (img) x.drawImage(img, 13, 13, s - 26, s - 26);
      else { x.fillStyle = '#fff'; x.beginPath(); x.arc(s / 2, s / 2, 9, 0, Math.PI * 2); x.fill(); }
      if (!map.hasImage(id)) map.addImage(id, x.getImageData(0, 0, s, s), { pixelRatio: 2 });
    };
    const p = (icon ? loadImg(iconUrl(icon)) : Promise.reject()).then(draw, () => draw(null));
    iconState.set(id, p);
    return p;
  }

  let drawSeq = 0;
  async function drawMarkers() {
    if (!map || !map.getSource('pts')) return;
    const seq = ++drawSeq, vis = visibleSet(), feats = [], icons = new Set();
    for (const k of vis) {
      const c = cats.get(k);
      for (const m of c.markers) {
        const d = S.done[m.key] ? 1 : 0;
        if (d && S.hideDone) continue;
        const ic = (m.icon || '') + '|' + colorOf(c.group);
        icons.add(ic);
        feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: m.ll }, properties: { k: m.key, ic, d } });
      }
    }
    await Promise.all([...icons].map(ensureIcon));
    if (seq !== drawSeq) return;
    map.getSource('pts').setData({ type: 'FeatureCollection', features: feats });
    $('l-count').textContent = `${feats.length.toLocaleString()} markers shown`;
  }

  async function tileUrls() {
    try {
      const v = await getJSON('data/tile-versions.json');
      return v.versions[v.latest] || TILE_FALLBACK;
    } catch (e) { return TILE_FALLBACK; }
  }

  async function initMap() {
    const protocol = new pmtiles.Protocol();
    maplibregl.addProtocol('pmtiles', protocol.tile);
    const tiles = await tileUrls();
    const src = which => ({ type: 'raster', url: 'pmtiles://' + tiles[which], tileSize: 256, minzoom: 8, maxzoom: 16, bounds: BOUNDS, attribution: 'Map imagery: Rockstar Games · Map tiles & data: <a href="https://jeanropke.github.io/GTAVIMap/" target="_blank" rel="noopener">GTAVIMap</a>' });
    const view = S.view && Array.isArray(S.view.c) ? { center: S.view.c, zoom: S.view.z } : { bounds: BOUNDS, fitBoundsOptions: { padding: 20 } };
    map = new maplibregl.Map({
      ...view,
      container: 'map',
      style: {
        version: 8, sources: { day: src('day'), night: src('night') },
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': S.night ? '#272962' : '#549cb4' } },
          { id: 'day', type: 'raster', source: 'day', layout: { visibility: S.night ? 'none' : 'visible' } },
          { id: 'night', type: 'raster', source: 'night', layout: { visibility: S.night ? 'visible' : 'none' } }
        ]
      },
      minZoom: 8, maxZoom: 18,
      maxBounds: [[BOUNDS[0] - 0.6, BOUNDS[1] - 0.6], [BOUNDS[2] + 0.6, BOUNDS[3] + 0.6]],
      renderWorldCopies: false, attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false
    });
    map.touchZoomRotate.disableRotation();
    window.leonidaMap = map; // handy for debugging in the console
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    await new Promise(r => map.on('load', r));
    document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
    map.addSource('pts', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: 'pts', type: 'symbol', source: 'pts',
      layout: {
        'icon-image': ['get', 'ic'], 'icon-allow-overlap': true, 'icon-ignore-placement': true,
        'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.3, 10, 0.45, 12, 0.7, 15, 1],
        'symbol-sort-key': ['-', 1, ['get', 'd']]
      },
      paint: { 'icon-opacity': ['case', ['==', ['get', 'd'], 1], 0.35, 1] }
    });
    map.on('click', 'pts', e => openMarker(e.features[0].properties.k));
    map.on('click', e => { if (!map.queryRenderedFeatures(e.point, { layers: ['pts'] }).length) closeDetail(); });
    map.on('moveend', () => { const c = map.getCenter(); S.view = { c: [c.lng, c.lat], z: map.getZoom() }; save(); });
    map.on('mouseenter', 'pts', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'pts', () => { map.getCanvas().style.cursor = ''; });
  }

  // District and island names, shown at the zoom levels GTAVIMap gives them.
  // Where two would overlap, the more important one stays (major, then regional, then local).
  const labels = [];
  function initLabels() {
    for (const r of regions) {
      if (!r.title || !Number.isFinite(r.x)) continue;
      const el = document.createElement('div');
      el.className = 'plabel' + (r.importance === 'major' ? ' major' : r.importance === 'regional' ? ' regional' : '');
      el.textContent = r.title;
      const ll = toLngLat(r.x, r.y);
      new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat(ll).addTo(map);
      labels.push({ el, ll, min: r.minZoom ?? 8, max: r.maxZoom ?? 99, rank: r.importance === 'major' ? 0 : r.importance === 'regional' ? 1 : 2, w: 0, h: 0 });
    }
    labels.sort((a, b) => a.rank - b.rank);
    map.on('zoom', updateLabels);
    map.on('moveend', declutter);
    updateLabels(); declutter();
  }
  function updateLabels() {
    if (!map) return;
    const z = map.getZoom();
    for (const l of labels) l.el.classList.toggle('off', !S.labels || z < l.min || z >= l.max);
  }
  function declutter() {
    if (!map || !S.labels) return;
    const taken = [];
    for (const l of labels) {
      if (l.el.classList.contains('off')) continue;
      if (!l.w) { l.w = l.el.offsetWidth; l.h = l.el.offsetHeight; }
      const p = map.project(l.ll);
      const box = [p.x - l.w / 2 - 6, p.y - l.h / 2 - 3, p.x + l.w / 2 + 6, p.y + l.h / 2 + 3];
      const hit = taken.some(t => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1]);
      l.el.classList.toggle('clash', hit);
      if (!hit) taken.push(box);
    }
  }

  function setNight(on) {
    S.night = on; save();
    $('night').setAttribute('aria-pressed', on);
    $('night').textContent = on ? 'Night map' : 'Day map';
    if (!map) return;
    map.setLayoutProperty('day', 'visibility', on ? 'none' : 'visible');
    map.setLayoutProperty('night', 'visibility', on ? 'visible' : 'none');
    map.setPaintProperty('bg', 'background-color', on ? '#272962' : '#549cb4');
  }

  // ---------- Marker details (popup on wide screens, bottom card on phones) ----------
  const phone = () => innerWidth <= 760;
  let current = null;            // key of the marker whose details are open
  function mediaUrl(p) { return /^https?:/.test(p) ? p : MEDIA + String(p).replace(/^\//, ''); }
  const shotsOf = m => (Array.isArray(m.shot) ? m.shot : m.shot ? [m.shot] : []).filter(x => typeof x === 'string').map(mediaUrl);
  function popupHtml(m) {
    const c = cats.get(m.cat), done = !!S.done[m.key];
    const hint = T('base.' + m.key + '.hint'), spoiler = T('base.' + m.key + '.spoiler');
    const shots = shotsOf(m);
    // Like GTAVIMap: skip the generic "marker points to the object" note when there is a picture.
    const generic = shots.length && /^(native_card_fixture|native_meteorites)$/.test(m.desc || m.cat);
    const desc = generic ? '' : T('base.' + m.key + '.desc') || (m.desc ? T('base.' + m.desc + '.desc') : '') || T('base.' + m.cat + '.desc');
    const spoil2 = !spoiler && m.desc ? T('base.' + m.desc + '.spoiler') : '';
    const list = Array.isArray(m.checklist) ? m.checklist.flatMap(g => g.items || []).slice(0, 8) : [];
    return `<div class="pop">
      ${shots.length ? `<div class="gallery">${shots.map((u, i) => `<button class="shotbtn" data-zoom="${i}" aria-label="Open picture ${i + 1} full screen"><img class="shot" src="${esc(u)}" alt="Picture of this spot" loading="lazy">${shots.length > 1 ? `<span class="shotn">${i + 1} / ${shots.length}</span>` : ''}</button>`).join('')}</div>` : ''}
      <p class="pcat">${esc(c.name)}</p>
      <h3>${esc(markerName(m))}</h3>
      ${hint ? `<p>${esc(hint)}</p>` : ''}
      ${desc && desc !== hint ? `<p class="muted">${esc(desc)}</p>` : ''}
      ${m.door ? `<p>Door code: <b>${esc(m.door)}</b></p>` : ''}
      ${list.length ? `<ul class="plist">${list.map(i => `<li>${esc(T('base.' + i.key + '.name') || i.label || pretty(i.key))}</li>`).join('')}</ul>` : ''}
      ${spoiler || spoil2 ? `<details><summary>Spoiler</summary><p>${esc(spoiler || spoil2)}</p></details>` : ''}
      <button class="btn done-btn${done ? ' on' : ''}" data-done="${esc(m.key)}">${done ? '✓ Done (tap to undo)' : 'Mark as done'}</button>
    </div>`;
  }
  function openMarker(key, fly) {
    const m = markers.get(key); if (!m) return;
    current = key;
    if (popup) { popup.remove(); popup = null; }
    if (phone()) {
      $('detail-body').innerHTML = popupHtml(m);
      $('detail').hidden = false;
      $('detail-body').scrollTop = 0;
      document.body.classList.add('detail-open');
      // keep the marker visible above the card
      map.easeTo({ center: m.ll, zoom: fly ? Math.max(map.getZoom(), 13.5) : map.getZoom(), offset: [0, -innerHeight * 0.22], duration: 600 });
      return;
    }
    popup = new maplibregl.Popup({ maxWidth: '320px', offset: 14, focusAfterOpen: false })
      .setLngLat(m.ll).setHTML(popupHtml(m)).addTo(map);
    popup.on('close', () => { if (current === key && $('detail').hidden) current = null; });
    if (fly) map.flyTo({ center: m.ll, zoom: Math.max(map.getZoom(), 13.5) });
  }
  function refreshDetails() {
    const m = current && markers.get(current); if (!m) return;
    if (popup) popup.setHTML(popupHtml(m));
    if (!$('detail').hidden) $('detail-body').innerHTML = popupHtml(m);
  }
  function closeDetail() {
    $('detail').hidden = true;
    document.body.classList.remove('detail-open');
  }

  // ---------- Full-screen pictures ----------
  let lb = { shots: [], i: 0 };
  function showShot() {
    const img = $('lb-img');
    $('lightbox').classList.add('loading');
    img.onload = img.onerror = () => $('lightbox').classList.remove('loading');
    img.src = lb.shots[lb.i];
    $('lb-count').textContent = lb.shots.length > 1 ? `${lb.i + 1} / ${lb.shots.length}` : '';
    $('lb-prev').hidden = $('lb-next').hidden = lb.shots.length < 2;
    $('lb-open').href = lb.shots[lb.i];
  }
  function openLightbox(i) {
    const m = current && markers.get(current); if (!m) return;
    lb = { shots: shotsOf(m), i: Math.max(0, i) };
    if (!lb.shots.length) return;
    $('lb-title').textContent = markerName(m);
    $('lightbox').hidden = false;
    showShot();
    $('lb-close').focus();
  }
  function stepShot(d) { if (lb.shots.length > 1) { lb.i = (lb.i + d + lb.shots.length) % lb.shots.length; showShot(); } }
  function closeLightbox() { $('lightbox').hidden = true; $('lb-img').removeAttribute('src'); }

  function toggleDone(key) {
    if (S.done[key]) delete S.done[key]; else S.done[key] = 1;
    save(); drawMarkers(); renderTrophies(); renderLayers(); refreshDetails();
  }

  // ---------- Show a trophy on the map ----------
  function fit(points) {
    if (!points.length || !map) return;
    if (points.length === 1) { map.flyTo({ center: points[0], zoom: 14 }); return; }
    const b = new maplibregl.LngLatBounds(points[0], points[0]);
    for (const p of points) b.extend(p);
    const wide = innerWidth > 760;
    map.fitBounds(b, { padding: { top: 60, bottom: wide ? 60 : innerHeight * 0.3, left: wide ? 440 : 40, right: 60 }, maxZoom: 14, duration: 900 });
  }
  function showCats(keys) {
    keys = keys.filter(k => cats.has(k)); if (!keys.length || !map) return;
    if (placePin) { placePin.remove(); placePin = null; }
    S.layers = keys; save(); renderLayers(); drawMarkers();
    if (phone()) closePanel();
    fit(keys.flatMap(k => cats.get(k).markers.map(m => m.ll)));
    toast(`Showing ${keys.length === 1 ? cats.get(keys[0]).name : keys.length + ' layers'}`);
  }
  function showPlace(name) {
    const r = regions.find(x => x.title === name);
    if (!r) return null;
    const ll = toLngLat(r.x, r.y);
    if (placePin) placePin.remove();
    const el = document.createElement('div');
    el.className = 'place-pin';
    el.textContent = name;
    placePin = new maplibregl.Marker({ element: el }).setLngLat(ll).addTo(map);
    return ll;
  }
  function showTrophy(id) {
    const t = TROPHIES.find(x => x.id === id);
    if (!t || !t.map || !map) return;
    const keys = catKeys(t.map);
    let target = null;
    if (t.map.marker && markers.has(t.map.marker)) {
      const m = markers.get(t.map.marker);
      keys.push(m.cat);
      target = m;
    }
    if (placePin) { placePin.remove(); placePin = null; }
    if (keys.length) { S.layers = [...new Set(keys)]; save(); renderLayers(); drawMarkers(); }
    if (innerWidth <= 760) closePanel();
    if (target) { setTimeout(() => openMarker(target.key, true), 50); toast(`Showing ${markerName(target)}`); return; }
    const place = t.map.place ? showPlace(t.map.place) : null;
    if (place) { map.flyTo({ center: place, zoom: 12.5 }); toast(`${t.name}: ${t.map.place}`); return; }
    const pts = keys.flatMap(k => cats.get(k).markers.map(m => m.ll));
    fit(pts);
    toast(`Showing ${keys.length === 1 ? cats.get(keys[0]).name : keys.length + ' layers'} for ${t.name}`);
  }

  // ---------- Marker search ----------
  let nameIndex = null;
  function searchMarkers(q) {
    const out = $('s-results');
    q = q.trim().toLowerCase();
    if (q.length < 2) { out.innerHTML = ''; return; }
    if (!nameIndex) nameIndex = [...markers.values()].map(m => [m, (markerName(m) + ' ' + cats.get(m.cat).name).toLowerCase()]);
    const hits = [];
    for (const [m, s] of nameIndex) { if (s.includes(q)) { hits.push(m); if (hits.length >= 40) break; } }
    out.innerHTML = hits.length ? hits.map(m => `<li><button data-goto="${esc(m.key)}"><img src="${iconUrl(m.icon)}" alt="" loading="lazy" style="background:${colorOf(cats.get(m.cat).group)}" onerror="this.removeAttribute('src')"><span>${esc(markerName(m))}<small>${esc(cats.get(m.cat).name)}</small></span></button></li>`).join('') : '<li class="empty">Nothing found.</li>';
  }
  function gotoMarker(key) {
    const m = markers.get(key); if (!m) return;
    const vis = visibleSet();
    if (!vis.has(m.cat)) { S.layers = [...vis, m.cat]; save(); renderLayers(); drawMarkers(); }
    if (innerWidth <= 760) closePanel();
    openMarker(key, true);
  }

  // ---------- Panel, tabs, toast ----------
  const tabTop = {};   // each tab keeps its own scroll position
  function setTab(tab) {
    const pb = document.querySelector('.pb');
    if (S.tab && S.tab !== tab) tabTop[S.tab] = pb.scrollTop;
    const was = S.tab;
    S.tab = tab; save();
    for (const b of document.querySelectorAll('[role=tab]')) {
      const on = b.dataset.tab === tab;
      b.setAttribute('aria-selected', on);
      $(b.getAttribute('aria-controls')).hidden = !on;
    }
    if (was !== tab) pb.scrollTop = tabTop[tab] || 0;
  }
  // Phone keyboards shrink the visible area. While one is up over the panel's search box,
  // the panel is sized to the space above it. iPhone can hide the keyboard and keep the box
  // focused, so the keyboard counts as up only while the visible height has really shrunk.
  let fullH = 0, kbOn = false;
  function fitKeyboard() {
    const vv = window.visualViewport, a = document.activeElement;
    const h = vv ? vv.height : innerHeight;
    const focused = phone() && document.body.classList.contains('panel-open') && a && a.closest && a.closest('#panel') && /^(INPUT|TEXTAREA)$/.test(a.tagName) && !/^(checkbox|file|radio)$/.test(a.type);
    // fullH: the height with no keyboard. Learnt while nothing is focused; if we only find out
    // while typing, the layout height is the best guess (an iPhone keyboard doesn't change it).
    if (!focused) fullH = Math.max(fullH, h);
    else if (!fullH) fullH = innerHeight;
    const up = !!focused && h < fullH * 0.82;
    document.body.classList.toggle('kb', up);
    const p = $('panel');
    if (up) { p.style.top = (vv ? vv.offsetTop : 0) + 'px'; p.style.height = h + 'px'; }
    else {
      p.style.top = ''; p.style.height = '';
      if (kbOn) window.scrollTo(0, 0);   // undo the page shift iOS leaves behind
    }
    kbOn = up;
  }
  function openPanel(tab) { if (tab) setTab(tab); closeDetail(); document.body.classList.add('panel-open'); }
  function closePanel() { document.body.classList.remove('panel-open'); }
  let toastTimer;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
  }

  // ---------- Backup ----------
  const backupData = () => JSON.stringify({ app: 'leonida-trophy-map', v: 1, trophies: S.trophies, done: S.done });
  const toCode = s => btoa(unescape(encodeURIComponent(s)));
  const fromCode = c => decodeURIComponent(escape(atob(c.trim())));
  function applyBackup(text) {
    try {
      const d = JSON.parse(text.trim().startsWith('{') ? text : fromCode(text));
      if (!d || typeof d !== 'object' || (!d.trophies && !d.done)) throw 0;
      S.trophies = d.trophies || {}; S.done = d.done || {};
      save(); renderTrophies(); renderLayers(); drawMarkers();
      toast('Progress restored.');
      return true;
    } catch (e) { toast('That backup could not be read.'); return false; }
  }

  // ---------- Install as an app ----------
  let installPrompt = null;
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  function renderInstall() {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    let html;
    if (standalone()) html = '<p>You’re using the installed app.</p>';
    else if (installPrompt) html = '<p>Install the map as an app: it gets its own icon and opens full screen.</p><button id="install-btn" class="btn">Install app</button>';
    else if (ios) html = '<ol class="steps"><li>Open this page in <b>Safari</b>.</li><li>Tap the <b>Share</b> button (square with an arrow).</li><li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li></ol>';
    else html = '<p>Open your browser’s menu and choose <b>Install app</b> or <b>Add to Home screen</b>.</p>';
    $('install-body').innerHTML = html;
    $('install-note').hidden = standalone();
    const b = $('install-btn');
    if (b) b.addEventListener('click', async () => { installPrompt.prompt(); await installPrompt.userChoice.catch(() => { }); installPrompt = null; renderInstall(); });
  }

  // ---------- Events ----------
  function bind() {
    document.addEventListener('click', e => {
      const el = e.target.closest('button, a');
      if (!el) return;
      const d = el.dataset;
      if (d.done) { toggleDone(d.done); return; }
      if (d.catmap) { showCats([d.catmap]); return; }
      if (d.zoom !== undefined) { openLightbox(+d.zoom); return; }
      if (d.trophy) {
        if (S.trophies[d.trophy]) delete S.trophies[d.trophy]; else S.trophies[d.trophy] = Date.now();
        save(); renderTrophies();
      } else if (d.show) showTrophy(d.show);
      else if (d.filter) { S.filter = d.filter; save(); renderTrophies(); }
      else if (d.grade !== undefined && el.closest('#grade-row')) { S.grade = S.grade === d.grade ? '' : d.grade; save(); renderTrophies(); }
      else if (d.gall || d.gnone) {
        const g = d.gall || d.gnone, vis = visibleSet();
        for (const k of groups.get(g)) d.gall ? vis.add(k) : vis.delete(k);
        S.layers = [...vis]; save(); renderLayers(); drawMarkers();
      } else if (d.goto) gotoMarker(d.goto);
      else if (d.tab && el.getAttribute('role') === 'tab') setTab(d.tab);
      else if (d.open) openPanel(d.open);
    });
    $('l-list').addEventListener('change', e => {
      const k = e.target.dataset.cat; if (!k) return;
      const vis = visibleSet();
      e.target.checked ? vis.add(k) : vis.delete(k);
      S.layers = [...vis]; save(); drawMarkers();
      const sm = e.target.closest('details').querySelector('summary small');
      const n = [...e.target.closest('details').querySelectorAll('[data-cat]')].filter(i => i.checked).length;
      sm.textContent = n ? n + ' shown' : e.target.closest('details').querySelectorAll('[data-cat]').length;
    });
    $('t-search').addEventListener('input', renderTrophies);
    $('t-list').addEventListener('change', e => { const k = e.target.dataset.tick; if (k) toggleDone(k); });
    // <details> toggle events don't bubble, so listen in the capture phase
    $('t-list').addEventListener('toggle', e => {
      const el = e.target;
      if (el.dataset.cl) {
        el.open ? openCl.add(el.dataset.cl) : openCl.delete(el.dataset.cl);
        const t = TROPHIES.find(x => x.id === el.dataset.cl), body = el.querySelector('.clbody');
        if (el.open && t && !body.childElementCount) body.innerHTML = clBody(t);
      } else if (el.dataset.clcat) {
        el.open ? openCat.add(el.dataset.clcat) : openCat.delete(el.dataset.clcat);
        if (el.open && !el.querySelector('.clitems')) el.insertAdjacentHTML('beforeend', catBody(el.dataset.clcat.split('|')[1]));
      }
    }, true);
    $('labels').addEventListener('change', e => { S.labels = e.target.checked; save(); updateLabels(); declutter(); });
    addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; renderInstall(); });
    addEventListener('appinstalled', () => { installPrompt = null; renderInstall(); });
    addEventListener('orientationchange', () => { fullH = 0; setTimeout(fitKeyboard, 300); });
    $('s-input').addEventListener('input', e => searchMarkers(e.target.value));
    $('close-panel').addEventListener('click', closePanel);
    $('night').addEventListener('click', () => setNight(!S.night));
    $('hide-done').addEventListener('change', e => { S.hideDone = e.target.checked; save(); drawMarkers(); });
    $('trophy-layers').addEventListener('click', () => { S.layers = null; visibleSet(); save(); renderLayers(); drawMarkers(); });
    $('hide-layers').addEventListener('click', () => { S.layers = []; save(); renderLayers(); drawMarkers(); });

    $('b-export').addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([backupData()], { type: 'application/json' }));
      a.download = 'leonida-trophy-map-backup.json';
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
    $('b-import').addEventListener('click', () => $('b-file').click());
    $('b-file').addEventListener('change', async e => { const f = e.target.files[0]; if (f) applyBackup(await f.text()); e.target.value = ''; });
    $('b-copy').addEventListener('click', async () => {
      const code = toCode(backupData());
      $('b-code').value = code;
      try { await navigator.clipboard.writeText(code); toast('Backup code copied. Paste it on your other device.'); }
      catch (e) { $('b-code').select(); toast('Copy the code from the box below.'); }
    });
    $('b-apply').addEventListener('click', () => { if ($('b-code').value.trim()) applyBackup($('b-code').value); });
    $('b-reset').addEventListener('click', () => $('reset-dlg').showModal());
    $('reset-yes').addEventListener('click', () => { S.trophies = {}; S.done = {}; save(); renderTrophies(); renderLayers(); drawMarkers(); toast('Progress cleared.'); });
    if (window.visualViewport) {
      visualViewport.addEventListener('resize', fitKeyboard);
      visualViewport.addEventListener('scroll', fitKeyboard);
    }
    document.addEventListener('focusin', () => setTimeout(fitKeyboard, 0));
    document.addEventListener('focusout', () => setTimeout(fitKeyboard, 60));
    for (const id of ['t-search', 's-input']) $(id).addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
    $('detail-close').addEventListener('click', closeDetail);
    $('lb-close').addEventListener('click', closeLightbox);
    $('lb-prev').addEventListener('click', () => stepShot(-1));
    $('lb-next').addEventListener('click', () => stepShot(1));
    $('lightbox').addEventListener('click', e => { if (e.target.id === 'lightbox' || e.target.id === 'lb-stage') closeLightbox(); });
    let sx = null;
    $('lightbox').addEventListener('touchstart', e => { sx = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
    $('lightbox').addEventListener('touchend', e => { if (sx === null) return; const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 50) stepShot(dx < 0 ? 1 : -1); sx = null; });
    addEventListener('keydown', e => {
      if (!$('lightbox').hidden) {
        if (e.key === 'Escape') closeLightbox();
        else if (e.key === 'ArrowLeft') stepShot(-1);
        else if (e.key === 'ArrowRight') stepShot(1);
        return;
      }
      if (e.key === 'Escape') { if (!$('detail').hidden) closeDetail(); else closePanel(); }
    });
  }

  // ---------- Start ----------
  async function start() {
    if (S.labels === undefined) S.labels = true;
    $('hide-done').checked = S.hideDone;
    $('labels').checked = S.labels;
    renderInstall();
    fitKeyboard();
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => { });
    setNight(S.night);
    setTab(S.tab);
    if (innerWidth > 760) document.body.classList.add('panel-open');
    bind();
    renderTrophies();
    try {
      await Promise.all([loadData(), initMap()]);
      $('load-status').textContent = '';
      document.body.classList.add('ready');
      initLabels();
      renderLayers(); renderTrophies(); await drawMarkers();
    } catch (e) {
      console.error(e);
      $('load-status').textContent = 'The map data could not be loaded. Check your connection and reload the page.';
    }
  }
  start();
}
