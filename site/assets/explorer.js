/* Explorer: Leaflet map, filters, fire list and detail card. Requires charts.js and leaflet.js.
   Cached as immutable: bump ?v= in explorer.html after editing. */

const SEVERITY_ORDER = ['Low', 'Medium', 'High'];
const SEVERITY_FILL = { Low: '#e5a02d', Medium: '#d2480f', High: '#6f0d1e' }; // mirrors explorer.css
const LIST_LIMIT = 50;

/** Mirrors analysis.events.format_acres. */
function formatAcres(acres) {
  if (acres >= 1e6) return (acres / 1e6).toFixed(1) + 'M';
  return Math.round(acres).toLocaleString('en-US');
}

/** Mirrors analysis.events.filter_events. */
function filterEvents(events, yearFrom, yearTo, severities, minAcres) {
  return events.filter(e =>
    e.year >= yearFrom && e.year <= yearTo &&
    severities.includes(e.severity) &&
    e.acres >= minAcres);
}

/** Mirrors analysis.events.compute_map_stats. */
function computeMapStats(rows) {
  if (rows.length === 0) {
    return { event_count: 0, total_acres_fmt: '0', pct_high_fmt: '0%', year_range: 'n/a' };
  }
  const totalAcres = rows.reduce((sum, e) => sum + e.acres, 0);
  const highCount = rows.filter(e => e.severity === 'High').length;
  const years = rows.map(e => e.year);
  return {
    event_count: rows.length,
    total_acres_fmt: formatAcres(totalAcres),
    pct_high_fmt: Math.round(highCount / rows.length * 100) + '%',
    year_range: Math.min.apply(null, years) + '–' + Math.max.apply(null, years),
  };
}

/** Marker radius: circle area tracks acreage, clamped to 3..23 px, smaller on phones. */
const MARKER_SCALE = window.innerWidth <= 800 ? 0.65 : 1;
function markerRadius(acres) {
  return MARKER_SCALE * Math.max(3, Math.min(23, Math.sqrt(acres) / 45));
}

function escapeHTML(text) {
  return String(text).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
}

(async function () {
  const [stats, events] = await Promise.all([
    loadJSON('/assets/stats.json', 'panel'),
    loadJSON('/assets/events.json', 'panel'),
  ]);
  if (!stats || !events) return;

  sampleNotice(stats, 'panel');
  // Largest first: heads the list, and leaves small markers on top of big ones.
  events.sort((a, b) => b.acres - a.acres);

  const $ = id => document.getElementById(id);
  const yearFromEl = $('year-from');
  const yearToEl = $('year-to');
  const detail = $('detail');

  // ── Map ─────────────────────────────────────────────────────────────────
  // USGS National Map tiles: public domain, no API key.
  const usgs = (service, className) => L.tileLayer(
    'https://basemap.nationalmap.gov/arcgis/rest/services/' + service + '/MapServer/tile/{z}/{y}/{x}', {
      attribution: 'Map: <a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">USGS The National Map</a>',
      maxNativeZoom: 16, maxZoom: 18, className: className,
    });
  const topo = usgs('USGSTopo', 'tiles-topo');

  // Canvas renderer: 1,000+ SVG circle markers make panning stutter badly.
  // The tolerance gives small markers a finger-sized hit area on touch screens.
  const map = L.map('map', { renderer: L.canvas({ tolerance: L.Browser.mobile ? 8 : 2 }), layers: [topo] })
    .fitBounds([[32.5, -124.4], [42, -114.1]]);
  L.control.layers({ 'Topo map': topo, 'Satellite': usgs('USGSImageryOnly', '') }, null,
    { position: 'bottomleft', collapsed: false }).addTo(map);

  const markerLayer = L.layerGroup().addTo(map);
  let selected = null;
  let highlight = null;
  let opener = null;

  // ── Detail card ─────────────────────────────────────────────────────────
  function select(e, fromList) {
    clearSelection();
    selected = e;
    opener = fromList ? e.event_id : null;
    // Dark ring on a white one, so it shows on both the topo map and satellite.
    highlight = L.layerGroup([['#fff', 7], ['#1b2329', 3]].map(([color, weight]) =>
      L.circleMarker([e.latitude, e.longitude], {
        radius: markerRadius(e.acres) + 6, color, weight, opacity: 1, fill: false, interactive: false,
      }))).addTo(map);
    if (fromList) map.setView([e.latitude, e.longitude], Math.max(map.getZoom(), 9));
    markCurrent();

    detail.style.setProperty('--sev', SEVERITY_FILL[e.severity]);
    detail.innerHTML =
      '<button class="close" type="button" aria-label="Close">&times;</button>' +
      '<h2>' + escapeHTML(e.event_name) + '</h2>' +
      '<p class="when">Ignited ' + new Date(e.ig_date + 'T00:00:00').toLocaleDateString('en-US',
        { year: 'numeric', month: 'long', day: 'numeric' }) + '</p>' +
      '<dl>' +
        '<div><dt>Acres</dt><dd>' + formatAcres(e.acres) + '</dd></div>' +
        '<div><dt>Severity</dt><dd>' + e.severity + '</dd></div>' +
        '<div><dt>Max temp</dt><dd>' + (e.max_temp_c === null ? 'n/a' : e.max_temp_c + ' °C') + '</dd></div>' +
        '<div><dt>Min humidity</dt><dd>' + (e.min_humidity_pct === null ? 'n/a' : e.min_humidity_pct + '%') + '</dd></div>' +
      '</dl>' +
      '<h3>Typical vegetation recovery</h3>' +
      '<p class="fine">Illustrative EVI curve, not measured for this fire.</p>' +
      '<div id="detail-evi" class="chart"></div>' +
      '<p class="fine">MTBS ID ' + escapeHTML(e.event_id) + '</p>';
    detail.hidden = false;
    detail.scrollTop = 0;
    detail.querySelector('.close').addEventListener('click', closeDetail);

    const chart = $('detail-evi');
    eviRecoveryChart(chart, stats.evi_recovery, 190);
    Plotly.relayout(chart, {
      'title.text': '', margin: { l: 34, r: 6, t: 8, b: 36 }, plot_bgcolor: '#fff',
      font: { family: 'Barlow, sans-serif', size: 12, color: '#59656e' },
      'yaxis.title.text': '', showlegend: true,
      legend: { orientation: 'h', x: 0, y: 1.02, yanchor: 'bottom', bgcolor: 'rgba(0,0,0,0)' },
    });
    Plotly.restyle(chart, { 'line.color': [SEVERITY_FILL.Low, SEVERITY_FILL.High] });
    if (fromList) detail.focus();
  }

  function clearSelection() {
    if (highlight) map.removeLayer(highlight);
    selected = highlight = null;
    detail.hidden = true;
    markCurrent();
  }

  function closeDetail() {
    const id = opener;
    clearSelection();
    const button = id && document.querySelector('[data-id="' + id + '"]');
    if (button) button.focus();
  }

  function markCurrent() {
    document.querySelectorAll('#fires button').forEach(b =>
      selected && b.dataset.id === selected.event_id
        ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'));
  }

  // ── Render ──────────────────────────────────────────────────────────────
  /** Acres per year, stacked by severity. Shows every year; the ones outside the range are dimmed. */
  function renderBars(rows, yearFrom, yearTo) {
    const years = {};
    for (let y = Number(yearFromEl.min); y <= Number(yearFromEl.max); y++) years[y] = { Low: 0, Medium: 0, High: 0 };
    rows.forEach(e => { if (years[e.year]) years[e.year][e.severity] += e.acres; });
    const total = y => years[y].Low + years[y].Medium + years[y].High;
    const max = Math.max(1, ...Object.keys(years).map(total));
    $('bars').innerHTML = Object.keys(years).map(y =>
      '<div class="' + (y < yearFrom || y > yearTo ? 'out' : '') + '" title="' + y + ': ' + formatAcres(total(y)) + ' acres">' +
      ['High', 'Medium', 'Low'].map(s =>
        '<i class="' + s + '" style="height:' + (years[y][s] / max * 100) + '%"></i>').join('') +
      '</div>').join('');
  }

  function render() {
    const yearFrom = Number(yearFromEl.value);
    const yearTo = Number(yearToEl.value);
    const severities = [...document.querySelectorAll('#sizes input:checked')].map(i => i.value);
    const query = $('search').value.trim().toUpperCase();

    const named = query ? events.filter(e => e.event_name.toUpperCase().includes(query)) : events;
    const rows = filterEvents(named, yearFrom, yearTo, severities, 0);
    renderBars(filterEvents(named, -Infinity, Infinity, severities, 0), yearFrom, yearTo);

    markerLayer.clearLayers();
    rows.forEach(e => {
      L.circleMarker([e.latitude, e.longitude], {
        radius: markerRadius(e.acres),
        color: '#fff', weight: 0.75,
        fillColor: SEVERITY_FILL[e.severity], fillOpacity: 0.85,
      })
        .bindTooltip(escapeHTML(e.event_name) + ' (' + e.year + '), ' + formatAcres(e.acres) + ' acres')
        .on('click', () => select(e, false))
        .addTo(markerLayer);
    });

    const s = computeMapStats(rows);
    $('stat-acres').textContent = s.total_acres_fmt;
    $('stat-count').textContent = s.event_count.toLocaleString('en-US') + (s.event_count === 1 ? ' fire' : ' fires') +
      ' · ' + s.pct_high_fmt + ' high severity';
    $('year-label').textContent = yearFrom === yearTo ? yearFrom : yearFrom + '–' + yearTo;

    $('list-title').textContent = rows.length > LIST_LIMIT ? LIST_LIMIT + ' largest fires' : 'Fires, largest first';
    $('fires').innerHTML = rows.length
      ? rows.slice(0, LIST_LIMIT).map(e =>
          '<li><button type="button" data-id="' + escapeHTML(e.event_id) + '"><b>' + escapeHTML(e.event_name) +
          '</b><span>' + e.year + '</span><span>' + formatAcres(e.acres) + '</span></button></li>').join('')
      : '<li class="none">No fires match. Widen the years, turn a severity back on, or clear the search.</li>';

    if (selected && !rows.includes(selected)) clearSelection();
    else markCurrent();
  }

  // Keep the two year handles from crossing over.
  yearFromEl.addEventListener('input', () => {
    if (Number(yearFromEl.value) > Number(yearToEl.value)) yearToEl.value = yearFromEl.value;
    render();
  });
  yearToEl.addEventListener('input', () => {
    if (Number(yearToEl.value) < Number(yearFromEl.value)) yearFromEl.value = yearToEl.value;
    render();
  });
  $('sizes').addEventListener('change', render);
  $('search').addEventListener('input', render);
  $('fires').addEventListener('click', ev => {
    const button = ev.target.closest('button');
    if (button) select(events.find(e => e.event_id === button.dataset.id), true);
  });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && selected) closeDetail(); });

  render();
})();
