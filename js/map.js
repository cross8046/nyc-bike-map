/* NYC Bike Network & Bike Priority Districts
 * Mapbox GL JS v3 + Mapbox Standard style.
 * Data is prepared by scripts/prepare_data.py and loaded from /data.
 */

// ---------- Configuration ----------

const NYC_BOUNDS = [[-74.26, 40.49], [-73.69, 40.92]];

// NYC DOT facility classes (field: facilitycl). Colors match css/style.css.
const LANE_CLASSES = [
  { id: 'I',   label: 'Protected / off-street path', color: '#12804a' },
  { id: 'II',  label: 'Painted bike lane',           color: '#2b8cd6' },
  { id: 'III', label: 'Shared route',                color: '#e8823a' },
  { id: 'L',   label: 'Link / connector',            color: '#8a8f98' },
];
const AREA_COLOR = '#c2185b';
const FATAL_COLOR = '#d7191c';
const INJURY_COLOR = '#f2b134';
const CRASH_POINT_ZOOM = 12.5;   // heat map below this zoom, individual crashes above it

// Icons for fatal crashes: who died. Red badge with a white symbol, drawn as SVG.
const FATAL_ICONS = {
  'fatal-ped': {
    label: 'Pedestrian killed',
    glyph: `<circle cx="14.6" cy="7.4" r="2.1" fill="#fff"/>
      <path d="M14.2 10.4 L13.2 15.6 M13.2 15.6 L10.6 20.6 M13.2 15.6 L16.2 20.6 M13.9 11.6 L10.9 14.2 M13.9 11.6 L17.2 13.6"
        stroke="#fff" stroke-width="2.1" stroke-linecap="round" fill="none"/>`,
  },
  'fatal-bike': {
    label: 'Cyclist killed',
    glyph: `<g stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" fill="none">
        <circle cx="9" cy="17" r="3.5"/><circle cx="19" cy="17" r="3.5"/>
        <path d="M9 17 L12 11.8 H17.2 L19 17 M12 11.8 L14.6 17 H9 M17.2 11.8 L14.6 17 M10.8 10.3 H13.2 M16.4 9.8 L17.2 11.8"/>
      </g>`,
  },
  'fatal-car': {
    label: 'Motorist killed',
    glyph: `<path d="M7.4 18.2 V14.6 L9.6 10.4 H18.4 L20.6 14.6 V18.2 Z" fill="#fff"/>
      <path d="M10.6 11.7 H17.4 L18.6 14.2 H9.4 Z" fill="${'#d7191c'}"/>
      <circle cx="10.6" cy="19" r="2" fill="#fff" stroke="#d7191c" stroke-width="1"/>
      <circle cx="17.4" cy="19" r="2" fill="#fff" stroke="#d7191c" stroke-width="1"/>`,
  },
};
const iconSVG = (name, size = 28) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 28 28">
  <circle cx="14" cy="14" r="12.6" fill="#d7191c" stroke="#fff" stroke-width="1.6"/>${FATAL_ICONS[name].glyph}</svg>`;
const iconURL = (name, size) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(iconSVG(name, size))}`;

// Which icon a fatal crash gets. If people of several kinds died, cyclist comes first, then pedestrian.
const FATAL_ICON_EXPR = [
  'case',
  ['>', ['coalesce', ['get', 'ck'], 0], 0], 'fatal-bike',
  ['>', ['coalesce', ['get', 'pk'], 0], 0], 'fatal-ped',
  'fatal-car',
];

function loadIcons(map) {
  return Promise.all(Object.keys(FATAL_ICONS).map((name) => new Promise((resolve, reject) => {
    const img = new Image(56, 56);
    img.onload = () => {
      if (!map.hasImage(name)) map.addImage(name, img, { pixelRatio: 2 });
      resolve();
    };
    img.onerror = reject;
    img.src = iconURL(name, 56);
  })));
}

// Basemap choices, all variations of the Mapbox Standard style (switching is instant, no reload).
const BASEMAPS = {
  light: { theme: 'monochrome', lightPreset: 'day' },
  roads: { theme: 'default',    lightPreset: 'day' },   // full-color streets and highways
};

const KM_PER_MI = 1.609344;

// Choices for shading the priority districts.
const SHADE_METRICS = {
  pct_streets_bike_lanes: { label: '% of streets with bike lanes', format: (v) => `${v.toFixed(0)}%` },
  lane_mi_per_10k:        { label: 'Lane miles per 10k residents', format: (v) => toUnits(v).toFixed(1) },
  median_hh_income:       { label: 'Median household income',      format: (v) => `$${Math.round(v / 1000)}k` },
  pct_hh_under_25k:       { label: '% households under $25k',      format: (v) => `${v.toFixed(0)}%` },
  cyc_ped_hurt_per_10k:   { label: 'Hurt per 10k residents',       format: (v) => v.toFixed(0) },
  cyc_ped_hurt_per_mi:    { label: 'Hurt per street mile',         format: (v) => (state.units === 'metric' ? v / KM_PER_MI : v).toFixed(0) },
};
const SHADE_RAMP = ['#fce4ef', '#f3a9cb', '#e0679f', '#c2185b', '#7a0a3a'];

// Line widths by zoom level for each class (protected lanes drawn widest).
const laneWidth = (scale = 1) => [
  'interpolate', ['linear'], ['zoom'],
  10, ['*', scale, ['match', ['get', 'facilitycl'], 'I', 1.4, 'II', 1.0, 'III', 0.9, 0.6]],
  14, ['*', scale, ['match', ['get', 'facilitycl'], 'I', 3.4, 'II', 2.6, 'III', 2.2, 1.5]],
  17, ['*', scale, ['match', ['get', 'facilitycl'], 'I', 6.5, 'II', 5.0, 'III', 4.0, 2.8]],
];
const laneColor = ['match', ['get', 'facilitycl'], ...LANE_CLASSES.flatMap((c) => [c.id, c.color]), '#999'];

// ---------- App state ----------

const state = {
  activeClasses: new Set(LANE_CLASSES.map((c) => c.id)),
  crashKinds: new Set(['fatal', 'injury']),
  crashLookup: [],
  maxYear: null,
  shade: 'none',
  priorityData: null,
  hoveredId: null,
  summary: null,
  units: 'imperial',
  basemap: 'light',
  popup: null,          // the map's popup
  popupRender: null,    // function that rebuilds the open popup (used when units change)
};

// ---------- Units ----------

const toUnits = (mi) => (state.units === 'metric' ? mi * KM_PER_MI : mi);
const unitShort = () => (state.units === 'metric' ? 'km' : 'mi');
const unitLong = () => (state.units === 'metric' ? 'kilometers' : 'miles');
const fmtDist = (mi, digits = 0) =>
  toUnits(mi).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });

// ---------- Start ----------

function showMessage(title, html) {
  const box = document.getElementById('message');
  box.innerHTML = `<strong>${title}</strong>${html}`;
  box.hidden = false;
}

const token = window.MAPBOX_TOKEN || '';
if (location.protocol === 'file:') {
  showMessage('Open the map through a web server',
    `<p>Browsers block a page opened straight from your computer (a <code>file://</code> address) from loading its data files.</p>
     <p>In this folder, run <code>python -m http.server 8000</code> and open <code>http://localhost:8000</code>, or view the GitHub Pages link.</p>`);
} else if (typeof mapboxgl === 'undefined') {
  showMessage('Mapbox GL JS did not load', '<p>Check your internet connection, or check the Mapbox script link in <code>index.html</code>.</p>');
} else if (!token.startsWith('pk.')) {
  showMessage('Add your Mapbox access token',
    '<p>Open <code>js/config.js</code> and replace <code>YOUR_MAPBOX_PUBLIC_TOKEN</code> with your public token (it starts with <code>pk.</code>).</p>');
} else {
  mapboxgl.accessToken = token;
  init();
}

async function loadJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} (${res.status} ${res.statusText})`);
  return res.json();
}

async function init() {
  const isPhone = window.matchMedia('(max-width: 640px)').matches;

  const map = new mapboxgl.Map({
    container: 'map',
    style: 'mapbox://styles/mapbox/standard',
    config: {
      basemap: {
        theme: 'monochrome',          // quiet basemap so the data stands out
        lightPreset: 'day',
        showPointOfInterestLabels: false,
      },
    },
    bounds: NYC_BOUNDS,
    fitBoundsOptions: { padding: fitPadding(isPhone) },
    minZoom: 8,
    maxBounds: [[-75.2, 40.0], [-72.8, 41.4]],
    // Keep the Mapbox logo clear of the side panel (required by Mapbox's terms).
    logoPosition: isPhone ? 'top-left' : 'bottom-right',
    // When the map is embedded in another page, scrolling should move the page, not zoom the map.
    // Visitors zoom with Ctrl/Cmd + scroll, or two fingers on a phone.
    cooperativeGestures: window.self !== window.top,
  });

  map.addControl(new mapboxgl.NavigationControl({ visualizePitch: true }), 'top-right');
  state.scale = new mapboxgl.ScaleControl({ unit: 'imperial' });
  map.addControl(state.scale, 'bottom-right');

  setupPanelToggle(isPhone);
  setupBasemapButtons(map);
  setupUnitButtons(map);

  map.on('error', (e) => console.error('Map error:', e.error?.message || e));

  // Listen for the style before awaiting anything, so a fast style load isn't missed.
  const styleLoaded = new Promise((resolve) => map.once('style.load', resolve));

  let summary, priority;
  try {
    [summary, priority, state.crashLookup] = await Promise.all([
      loadJSON('data/summary.json'),
      loadJSON('data/priority_areas.geojson'),
      loadJSON('data/crash_lookup.json'),
    ]);
  } catch (err) {
    console.error(err);
    showMessage('Could not load the map data',
      `<p>Missing or unreadable: <code>${err.message}</code></p>
       <p>Check that the <code>data</code> folder sits next to <code>index.html</code> in your repo, with the same file names.</p>`);
    return;
  }
  state.priorityData = priority;
  state.summary = summary;
  state.maxYear = summary.last_year;

  renderLaneLegend();
  renderFatalKey();
  setupYearSlider(summary);
  updateNumbers();

  await styleLoaded;
  await loadIcons(map);
  addSources(map, priority);
  addLayers(map);
  setupInteractions(map);
  setupControls(map);
}

function fitPadding(isPhone) {
  return isPhone
    ? { top: 30, bottom: 120, left: 20, right: 20 }
    : { top: 40, bottom: 40, left: 380, right: 60 };
}

// ---------- Sources & layers ----------

function addSources(map, priority) {
  map.addSource('boroughs', { type: 'geojson', data: 'data/boroughs.geojson' });
  map.addSource('community-districts', { type: 'geojson', data: 'data/community_districts.geojson' });
  map.addSource('cd-labels', { type: 'geojson', data: 'data/community_district_labels.geojson' });
  map.addSource('priority', { type: 'geojson', data: priority, promoteId: 'cd_code' });
  map.addSource('lanes', { type: 'geojson', data: 'data/bike_routes.geojson' });
  map.addSource('crashes', { type: 'geojson', data: 'data/crashes.geojson' });
}

function addLayers(map) {
  // Slots in the Standard style: 'bottom' sits under roads, 'middle' above roads, 'top' above labels.

  map.addLayer({
    id: 'priority-fill',
    type: 'fill',
    source: 'priority',
    slot: 'bottom',
    paint: {
      'fill-color': ['case', ['has', 'cd_code'], AREA_COLOR, AREA_COLOR],
      'fill-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.22, 0.1],
    },
  });

  // Crash heat map (zoomed out). Sits under the lanes so the network stays visible.
  map.addLayer({
    id: 'crash-heat',
    type: 'heatmap',
    source: 'crashes',
    slot: 'middle',
    maxzoom: CRASH_POINT_ZOOM + 1.5,
    paint: {
      'heatmap-weight': ['case', ['==', ['get', 'fatal'], 1], 2, 1],   // deaths count extra
      // Low intensity, because 80,000+ crashes would otherwise saturate the whole map
      'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 9, 0.08, 11, 0.15, 13, 0.45],
      'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 9, 2.5, 11, 5, 13, 10],
      'heatmap-color': [
        'interpolate', ['linear'], ['heatmap-density'],
        0, 'rgba(255,255,255,0)',
        0.15, 'rgba(254,224,139,0.55)',
        0.4, 'rgba(253,174,97,0.75)',
        0.7, 'rgba(244,109,67,0.85)',
        1, 'rgba(215,48,39,0.9)',
      ],
      'heatmap-opacity': ['interpolate', ['linear'], ['zoom'], CRASH_POINT_ZOOM - 0.5, 0.7, CRASH_POINT_ZOOM + 1, 0],
    },
  });

  map.addLayer({
    id: 'cd-line',
    type: 'line',
    source: 'community-districts',
    slot: 'middle',
    layout: { visibility: 'none' },
    paint: { 'line-color': '#6b7380', 'line-width': 1, 'line-dasharray': [2, 2], 'line-opacity': 0.8 },
  });

  map.addLayer({
    id: 'borough-line',
    type: 'line',
    source: 'boroughs',
    slot: 'middle',
    paint: {
      'line-color': '#3a3f47',
      'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1, 14, 2.5],
      'line-opacity': 0.85,
    },
  });

  // Thin halo under the lanes so they stay readable over busy streets.
  map.addLayer({
    id: 'lanes-casing',
    type: 'line',
    source: 'lanes',
    slot: 'middle',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': laneWidth(1.9), 'line-opacity': 0.85 },
  });

  map.addLayer({
    id: 'lanes-solid',
    type: 'line',
    source: 'lanes',
    slot: 'middle',
    filter: ['!=', ['get', 'facilitycl'], 'III'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': laneColor, 'line-width': laneWidth() },
  });

  // Shared routes get a dashed line (dash patterns can't vary per feature, so they get their own layer).
  map.addLayer({
    id: 'lanes-shared',
    type: 'line',
    source: 'lanes',
    slot: 'middle',
    filter: ['==', ['get', 'facilitycl'], 'III'],
    layout: { 'line-join': 'round' },
    paint: { 'line-color': laneColor, 'line-width': laneWidth(), 'line-dasharray': [2, 1.2] },
  });

  map.addLayer({
    id: 'priority-line',
    type: 'line',
    source: 'priority',
    slot: 'middle',
    paint: {
      'line-color': AREA_COLOR,
      'line-width': ['case', ['boolean', ['feature-state', 'hover'], false], 4, 2.4],
    },
  });

  // Individual crashes (zoomed in), fading in as the heat map fades out
  const fadeIn = ['interpolate', ['linear'], ['zoom'], CRASH_POINT_ZOOM - 0.5, 0, CRASH_POINT_ZOOM + 0.5, 1];
  map.addLayer({
    id: 'crash-points',
    type: 'circle',
    source: 'crashes',
    slot: 'middle',
    minzoom: CRASH_POINT_ZOOM - 0.5,
    paint: {
      'circle-color': INJURY_COLOR,
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 16, 5.5],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 12, 0.5, 16, 1.5],
      'circle-opacity': fadeIn,
      'circle-stroke-opacity': fadeIn,
    },
  });

  // Fatal crashes: an icon showing who died (person, bike or car), drawn above the injury dots
  map.addLayer({
    id: 'crash-fatal',
    type: 'symbol',
    source: 'crashes',
    slot: 'middle',
    minzoom: CRASH_POINT_ZOOM - 0.5,
    layout: {
      'icon-image': FATAL_ICON_EXPR,
      'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.5, 14, 0.75, 17, 1.1],
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
    paint: { 'icon-opacity': fadeIn },
  });

  // District names, one label per district at its visual center (points made in prepare_data.py)
  map.addLayer({
    id: 'cd-label',
    type: 'symbol',
    source: 'cd-labels',
    slot: 'top',
    layout: {
      visibility: 'none',
      'text-field': ['get', 'label'],
      'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 9, 9, 12, 12, 15, 15],
      'text-max-width': 6,
      'text-padding': 4,
    },
    paint: { 'text-color': '#3f4650', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 },
  });

  // Room for the crash layer later: add a 'crashes' source here and a circle layer in the 'middle' slot.

  applyLaneFilters(map);
  applyCrashFilters(map);
}

// ---------- Filters ----------

function applyLaneFilters(map) {
  const classes = ['in', ['get', 'facilitycl'], ['literal', [...state.activeClasses]]];
  // Lanes with no install date are always shown.
  const year = ['<=', ['coalesce', ['get', 'year'], 0], state.maxYear];

  map.setFilter('lanes-casing', ['all', classes, year]);
  map.setFilter('lanes-solid', ['all', ['!=', ['get', 'facilitycl'], 'III'], classes, year]);
  map.setFilter('lanes-shared', ['all', ['==', ['get', 'facilitycl'], 'III'], classes, year]);
}

function applyCrashFilters(map) {
  const year = ['<=', ['to-number', ['slice', ['get', 'd'], 0, 4]], state.maxYear];
  const isFatal = ['==', ['coalesce', ['get', 'fatal'], 0], 1];
  const kinds = ['any'];
  if (state.crashKinds.has('fatal')) kinds.push(isFatal);
  if (state.crashKinds.has('injury')) kinds.push(['!', isFatal]);
  const filter = ['all', year, kinds];   // an empty 'any' matches nothing
  map.setFilter('crash-heat', filter);
  map.setFilter('crash-points', ['all', filter, ['!', isFatal]]);
  map.setFilter('crash-fatal', ['all', filter, isFatal]);
}

function applyShading(map) {
  const legend = document.getElementById('shade-legend');
  const hoverBoost = ['case', ['boolean', ['feature-state', 'hover'], false], 0.15, 0];

  if (state.shade === 'none') {
    // Written as a per-feature expression (not a plain color) on purpose: switching a fill between
    // data-driven and constant colors while a district is highlighted breaks Mapbox's renderer.
    map.setPaintProperty('priority-fill', 'fill-color', ['case', ['has', 'cd_code'], AREA_COLOR, AREA_COLOR]);
    map.setPaintProperty('priority-fill', 'fill-opacity', ['+', 0.1, hoverBoost]);
    legend.hidden = true;
    return;
  }

  const metric = SHADE_METRICS[state.shade];
  const values = state.priorityData.features.map((f) => f.properties[state.shade]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const step = (max - min) / (SHADE_RAMP.length - 1);
  const stops = SHADE_RAMP.flatMap((color, i) => [min + step * i, color]);

  map.setPaintProperty('priority-fill', 'fill-color', ['interpolate', ['linear'], ['get', state.shade], ...stops]);
  map.setPaintProperty('priority-fill', 'fill-opacity', ['+', 0.62, hoverBoost]);

  legend.hidden = false;
  legend.innerHTML = `
    <div class="shade-bar" style="background: linear-gradient(90deg, ${SHADE_RAMP.join(', ')})"></div>
    <div class="shade-labels"><span>${metric.format(min)}</span><span>${metric.format(max)}</span></div>`;
}

// ---------- Panel ----------

// Miles of today's network (per class) installed in or before the slider year.
function milesThrough(cls, year) {
  const byYear = state.summary.miles_by_year[cls] || {};
  let total = state.summary.undated_mi?.[cls] || 0;
  for (const [y, mi] of Object.entries(byYear)) if (Number(y) <= year) total += mi;
  return total;
}

function renderFatalKey() {
  document.getElementById('fatal-key').innerHTML = Object.keys(FATAL_ICONS).map((name) =>
    `<span><img src="${iconURL(name, 28)}" width="16" height="16" alt="">${FATAL_ICONS[name].label.replace(' killed', '')}</span>`).join('');
}

function renderLaneLegend() {
  const list = document.getElementById('lane-legend');
  list.innerHTML = LANE_CLASSES.map((c) => `
    <li>
      <label class="toggle">
        <input type="checkbox" data-class="${c.id}" checked>
        <span class="swatch swatch-${c.id}"></span>
        ${c.label}
        <span class="miles" data-miles="${c.id}"></span>
      </label>
    </li>`).join('');
}

// Refreshes every number in the panel for the current year and units.
function updateNumbers() {
  const year = state.maxYear;
  const latest = state.summary.last_year;
  let total = 0;
  for (const c of LANE_CLASSES) {
    const mi = milesThrough(c.id, year);
    total += mi;
    document.querySelector(`[data-miles="${c.id}"]`).textContent = `${fmtDist(mi)} ${unitShort()}`;
  }
  const since = year >= 2014
    ? LANE_CLASSES.reduce((sum, c) => sum + milesThrough(c.id, year) - milesThrough(c.id, 2013), 0)
    : 0;

  document.getElementById('stat-total').textContent = fmtDist(total);
  document.getElementById('stat-total-label').textContent =
    year >= latest ? `${unitLong()} of bike routes` : `${unitLong()} of bike routes by ${year}`;
  document.getElementById('stat-since').textContent = fmtDist(since);
  document.getElementById('stat-since-label').textContent =
    year >= latest || year < 2014 ? `${unitLong()} added since 2014`
      : year === 2014 ? `${unitLong()} added in 2014`
      : `${unitLong()} added 2014–${year}`;
  document.getElementById('opt-per-10k').textContent = `Bike lane ${unitLong()} per 10,000 residents`;
  document.getElementById('opt-hurt-per-mi').textContent = `Cyclists & pedestrians hurt per street ${unitShort() === 'km' ? 'kilometer' : 'mile'}`;

  const crashesThrough = (kind) => Object.entries(state.summary.crashes_by_year?.[kind] || {})
    .reduce((sum, [y, n]) => (Number(y) <= year ? sum + n : sum), 0);
  document.getElementById('count-fatal').textContent = crashesThrough('fatal').toLocaleString();
  document.getElementById('count-injury').textContent = crashesThrough('injury').toLocaleString();
}

function setupYearSlider(summary) {
  const slider = document.getElementById('year-slider');
  const label = document.getElementById('year-value');
  slider.min = summary.first_year;
  slider.max = summary.last_year;
  slider.value = summary.last_year;
  label.textContent = summary.last_year;
  document.getElementById('year-min').textContent = summary.first_year;
  document.getElementById('year-max').textContent = summary.last_year;
}

function setupPanelToggle(isPhone) {
  const panel = document.getElementById('panel');
  const button = document.getElementById('panel-toggle');
  if (isPhone) {
    panel.classList.add('collapsed');
    button.setAttribute('aria-expanded', 'false');
  }
  button.addEventListener('click', () => {
    const collapsed = panel.classList.toggle('collapsed');
    button.setAttribute('aria-expanded', String(!collapsed));
  });
}

function setupControls(map) {
  // Lane class checkboxes
  document.querySelectorAll('#lane-legend input').forEach((box) => {
    box.addEventListener('change', () => {
      box.checked ? state.activeClasses.add(box.dataset.class) : state.activeClasses.delete(box.dataset.class);
      applyLaneFilters(map);
    });
  });

  // Year slider
  const slider = document.getElementById('year-slider');
  const label = document.getElementById('year-value');
  const setYear = (y) => {
    state.maxYear = Number(y);
    slider.value = y;
    label.textContent = y;
    applyLaneFilters(map);
    applyCrashFilters(map);
    updateNumbers();
  };
  slider.addEventListener('input', () => setYear(slider.value));
  document.getElementById('year-2014').addEventListener('click', () => {
    setYear(Number(slider.value) === 2014 ? slider.max : 2014);
  });

  // Crash toggles
  [['toggle-crash-fatal', 'fatal'], ['toggle-crash-injury', 'injury']].forEach(([id, kind]) => {
    const box = document.getElementById(id);
    box.addEventListener('change', () => {
      box.checked ? state.crashKinds.add(kind) : state.crashKinds.delete(kind);
      applyCrashFilters(map);
    });
  });

  // Area toggles
  const toggleLayers = (checkboxId, layers) => {
    const box = document.getElementById(checkboxId);
    const apply = () => layers.forEach((id) => map.setLayoutProperty(id, 'visibility', box.checked ? 'visible' : 'none'));
    box.addEventListener('change', apply);
    apply();
  };
  toggleLayers('toggle-priority', ['priority-fill', 'priority-line']);
  toggleLayers('toggle-cd', ['cd-line', 'cd-label']);
  toggleLayers('toggle-boro', ['borough-line']);

  // Shading
  const select = document.getElementById('shade-select');
  select.addEventListener('change', () => {
    state.shade = select.value;
    applyShading(map);
  });
  state.shade = select.value;
  applyShading(map);

}

function setupBasemapButtons(map) {
  // Wired up right away, so the basemap switch works even if a data layer fails to load.
  const buttons = document.querySelectorAll('#basemap-buttons button');
  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      buttons.forEach((b) => b.classList.toggle('active', b === btn));
      state.basemap = btn.dataset.basemap;
      map.isStyleLoaded() ? applyBasemap(map) : map.once('style.load', () => applyBasemap(map));
    });
  });
}

function applyBasemap(map) {
  const { theme, lightPreset } = BASEMAPS[state.basemap];
  map.setConfigProperty('basemap', 'theme', theme);
  map.setConfigProperty('basemap', 'lightPreset', lightPreset);

}

function setupUnitButtons(map) {
  const buttons = document.querySelectorAll('#unit-buttons button');
  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      buttons.forEach((b) => b.classList.toggle('active', b === btn));
      state.units = btn.dataset.units;
      state.scale.setUnit(state.units);
      if (!state.summary) return;
      updateNumbers();
      if (state.shade !== 'none') applyShading(map);           // legend labels
      if (state.popup?.isOpen() && state.popupRender) state.popup.setHTML(state.popupRender());
    });
  });
}

// ---------- Hover & popups ----------

function setupInteractions(map) {
  const laneLayers = ['lanes-solid', 'lanes-shared'];
  const popup = new mapboxgl.Popup({ maxWidth: '320px', focusAfterOpen: false });
  state.popup = popup;
  const open = (lngLat, render) => {
    state.popupRender = render;
    popup.setLngLat(lngLat).setHTML(render()).addTo(map);
  };

  // Highlight the district under the mouse
  map.on('mousemove', 'priority-fill', (e) => {
    const id = e.features[0]?.id;
    if (id === state.hoveredId) return;
    clearHover(map);
    state.hoveredId = id;
    map.setFeatureState({ source: 'priority', id }, { hover: true });
  });
  map.on('mouseleave', 'priority-fill', () => clearHover(map));

  // Pointer cursor over anything clickable
  map.on('mousemove', (e) => {
    const hits = map.queryRenderedFeatures(pad(e.point, 4), { layers: ['crash-fatal', 'crash-points', ...laneLayers, 'priority-fill'].filter((id) => isVisible(map, id)) });
    map.getCanvas().style.cursor = hits.length ? 'pointer' : '';
  });

  // Click: a crash wins, then a bike lane, then the district
  map.on('click', (e) => {
    const crash = map.getZoom() >= CRASH_POINT_ZOOM && map.queryRenderedFeatures(pad(e.point, 4), { layers: ['crash-fatal', 'crash-points'] })[0];
    if (crash) {
      open(crash.geometry.coordinates, () => crashPopup(crash.properties));
      return;
    }
    const lane = map.queryRenderedFeatures(pad(e.point, 5), { layers: laneLayers })[0];
    if (lane) {
      open(e.lngLat, () => lanePopup(lane.properties));
      return;
    }
    if (!isVisible(map, 'priority-fill')) return;
    const district = map.queryRenderedFeatures(e.point, { layers: ['priority-fill'] })[0];
    if (district) {
      open(e.lngLat, () => districtPopup(district.properties));
    }
  });
}

function clearHover(map) {
  if (state.hoveredId != null) {
    map.setFeatureState({ source: 'priority', id: state.hoveredId }, { hover: false });
  }
  state.hoveredId = null;
}

const pad = (p, r) => [[p.x - r, p.y - r], [p.x + r, p.y + r]];
const isVisible = (map, id) => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => Number(v).toLocaleString();
const money = (v) => `$${Number(v).toLocaleString()}`;
const pct = (v) => `${Number(v).toFixed(1)}%`;

function districtPopup(p) {
  const mix = [
    { share: p.pct_lanes_class1, ...LANE_CLASSES[0] },
    { share: p.pct_lanes_class2, ...LANE_CLASSES[1] },
    { share: p.pct_lanes_class3, ...LANE_CLASSES[2] },
    { share: p.pct_lanes_class4, ...LANE_CLASSES[3] },
  ].filter((m) => m.share > 0);

  return `
    <div class="popup">
      <h3>${esc(p.neighborhoods || p.name)}</h3>
      <p class="sub">${esc(p.name)} · Bike Priority District</p>

      <div class="group-title">People</div>
      <dl>
        <dt>Population (2020)</dt><dd>${num(p.population)}</dd>
        <dt>Median household income</dt><dd>${money(p.median_hh_income)}</dd>
        <dt>Households under $25k</dt><dd>${pct(p.pct_hh_under_25k)}</dd>
        <dt>Residents under 20</dt><dd>${pct(p.pct_under_20)}</dd>
        <dt>Median age</dt><dd>${p.median_age}</dd>
      </dl>

      <div class="group-title">Bike network</div>
      <dl>
        <dt>Bike lane ${unitLong()}</dt><dd>${fmtDist(p.bike_lane_mi, 1)} of ${fmtDist(p.street_mi)} street ${unitShort()}</dd>
        <dt>Streets with bike lanes</dt><dd>${pct(p.pct_streets_bike_lanes)}</dd>
        <dt>Lane ${unitLong()} per 10k residents</dt><dd>${fmtDist(p.lane_mi_per_10k, 2)}</dd>
      </dl>

      <div class="group-title">Road safety · 2014–${state.summary.last_year}</div>
      <dl>
        <dt>Cyclists injured or killed</dt><dd>${num(p.cyc_hurt)}</dd>
        <dt>Pedestrians injured or killed</dt><dd>${num(p.ped_hurt)}</dd>
        <dt>People killed (all road users)</dt><dd>${num(p.people_killed)}</dd>
        <dt>Cyclists &amp; pedestrians hurt per 10k residents</dt><dd>${Number(p.cyc_ped_hurt_per_10k).toFixed(0)}</dd>
      </dl>

      <div class="group-title">Lane mix</div>
      <div class="mix-bar" role="img" aria-label="Share of bike lane miles by type">
        ${mix.map((m) => `<span style="width:${m.share}%;background:${m.color}"></span>`).join('')}
      </div>
      <div class="mix-key">
        ${mix.map((m) => `<span><i style="background:${m.color}"></i>${esc(m.label.split(' /')[0])} ${Math.round(m.share)}%</span>`).join('')}
      </div>
    </div>`;
}

function lanePopup(p) {
  const cls = LANE_CLASSES.find((c) => c.id === p.facilitycl) || { label: p.facilitycl, color: '#999' };
  const segment = p.from_st && p.to_st ? `${esc(p.from_st)} to ${esc(p.to_st)}` : '';
  return `
    <div class="popup">
      <span class="badge" style="background:${cls.color}">Class ${esc(p.facilitycl)} · ${esc(cls.label)}</span>
      <h3>${esc(p.street)}</h3>
      ${segment ? `<p class="sub">${segment}</p>` : ''}
      <dl>
        ${p.facility ? `<dt>Facility type</dt><dd>${esc(p.facility)}</dd>` : ''}
        ${p.year ? `<dt>Installed</dt><dd>${esc(p.year)}</dd>` : ''}
        ${p.greenway === true || p.greenway === 'true' ? '<dt>Greenway</dt><dd>Yes</dd>' : ''}
      </dl>
    </div>`;
}

function fatalIcon(p) {
  if (Number(p.ck || 0) > 0) return 'fatal-bike';
  if (Number(p.pk || 0) > 0) return 'fatal-ped';
  return 'fatal-car';
}

function crashPopup(p) {
  const fatal = Number(p.fatal) === 1;
  const n = (key) => Number(p[key] || 0);
  const who = [
    ['Pedestrians', n('pi'), n('pk')],
    ['Cyclists', n('ci'), n('ck')],
    ['Motorists', n('mi'), n('mk')],
  ].filter(([, hurt, killed]) => hurt || killed)
    .map(([label, hurt, killed]) => {
      const parts = [hurt && `${hurt} injured`, killed && `${killed} killed`].filter(Boolean).join(', ');
      return `<dt>${label}</dt><dd>${parts}</dd>`;
    }).join('');
  const lookup = (key) => (p[key] !== undefined ? state.crashLookup[p[key]] || '' : '');
  const vehicles = [lookup('v1'), lookup('v2')].filter(Boolean).join(' & ');
  const date = new Date(`${p.d}T12:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });

  return `
    <div class="popup">
      <span class="badge" style="background:${fatal ? FATAL_COLOR : INJURY_COLOR};color:${fatal ? '#fff' : '#3d2b00'}">
        ${fatal ? `Fatal crash · ${FATAL_ICONS[fatalIcon(p)].label}` : 'Injury crash'}
      </span>
      <h3>${esc(p.loc || 'Location not recorded')}</h3>
      <p class="sub">${esc(date)}</p>
      <dl>
        ${who}
        ${lookup('f') ? `<dt>Contributing factor</dt><dd>${esc(lookup('f'))}</dd>` : ''}
        ${vehicles ? `<dt>Vehicles</dt><dd>${esc(vehicles)}</dd>` : ''}
      </dl>
    </div>`;
}
