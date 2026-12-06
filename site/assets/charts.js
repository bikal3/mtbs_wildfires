/* Shared by every page: chart theme and builders, map helpers, data loading.
   Charts need plotly-basic.min.js, map helpers need leaflet.js. */

const T = { ink: '#1b2329', ash: '#59656e', grid: '#d6dcdf' };

const SEVERITY_COLORS = { Low: '#e5a02d', Medium: '#d2480f', High: '#6f0d1e' }; // mirrors app.css

const PLOT_CONFIG = { displayModeBar: false, responsive: true };

/** Shared layout defaults; `over` merges per-chart overrides.
    The title names the y axis: Plotly moves a y-axis title into the plot to dodge the legend. */
function layout(titleText, over) {
  const o = over || {};
  const legend = o.showlegend !== false;
  return Object.assign({
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    font: { family: 'Barlow, sans-serif', size: 14, color: T.ash },
    title: {
      text: titleText || '', x: 0, xref: 'container', xanchor: 'left', y: 1, yref: 'container', yanchor: 'top',
      pad: { t: 6 }, font: { family: 'Barlow Condensed, sans-serif', size: 22, color: T.ink },
    },
    // A legend aligned to the container would otherwise push the plot right by its own width.
    margin: { l: 44, r: 8, t: (titleText ? 40 : 8) + (legend ? 26 : 0), b: 44, autoexpand: !legend },
    xaxis: { showgrid: false },
    yaxis: { gridcolor: T.grid },
    legend: { orientation: 'h', x: 0, xref: 'container', y: 1, yanchor: 'bottom', traceorder: 'normal', bgcolor: 'rgba(0,0,0,0)' },
  }, o);
}

/**
 * Fetch a JSON asset, rendering an inline error into `errorTargetId` on failure
 * rather than leaving a blank page.
 */
async function loadJSON(path, errorTargetId) {
  try {
    const res = await fetch(path);
    if (!res.ok) throw new Error(res.status + ' ' + res.statusText);
    return await res.json();
  } catch (err) {
    const target = document.getElementById(errorTargetId);
    if (target) {
      target.innerHTML =
        '<div class="error"><h3>Could not load the data</h3>' +
        '<p>Failed to fetch <code>' + path + '</code>: ' + err.message + '. ' +
        'Try a hard refresh; if it persists the deployment is incomplete.</p></div>';
    }
    return null;
  }
}

/** Acres per year, stacked by severity. Takes events, not pre-summed rows. */
function acresByYearChart(el, events, opts) {
  const o = opts || {};
  const sums = {};
  events.forEach(e => {
    const year = sums[e.year] || (sums[e.year] = { Low: 0, Medium: 0, High: 0 });
    year[e.severity] += e.acres;
  });
  const years = Object.keys(sums).map(Number);
  Plotly.newPlot(el, Object.keys(SEVERITY_COLORS).map(sev => ({
    type: 'bar', name: sev, x: years, y: years.map(y => sums[y][sev]),
    marker: { color: SEVERITY_COLORS[sev] },
    hovertemplate: '%{x}, ' + sev.toLowerCase() + ' severity<br>%{y:,.0f} acres<extra></extra>',
  })), layout(o.title, {
    barmode: 'stack', bargap: 0.2,
    height: o.height || 340,
    yaxis: { gridcolor: T.grid },
  }), PLOT_CONFIG);
}

function eviRecoveryChart(el, evi, opts) {
  const o = opts || {};
  Plotly.newPlot(el, [
    { type: 'scatter', mode: 'lines', name: 'Low',
      x: evi.months, y: evi.low, line: { color: SEVERITY_COLORS.Low, width: 2.5 } },
    { type: 'scatter', mode: 'lines', name: 'High',
      x: evi.months, y: evi.high, line: { color: SEVERITY_COLORS.High, width: 2.5, dash: 'dash' } },
  ], layout(o.title, {
    height: o.height || 340,
    xaxis: { title: 'Months after fire', showgrid: false },
    yaxis: { gridcolor: T.grid, range: [0, 0.7] },
  }), PLOT_CONFIG);
}

function decadeSeverityChart(el, rows) {
  const decades = [...new Set(rows.map(r => r.decade))];
  const traces = ['Low', 'Medium', 'High'].map(sev => ({
    type: 'bar',
    name: sev,
    x: decades,
    y: decades.map(d => {
      const hit = rows.find(r => r.decade === d && r.severity === sev);
      return hit ? hit.count : 0;
    }),
    marker: { color: SEVERITY_COLORS[sev] },
  }));
  Plotly.newPlot(el, traces, layout('Number of fires by severity', {
    barmode: 'group',
    height: 340,
    yaxis: { gridcolor: T.grid },
  }), PLOT_CONFIG);
}

function tempScatterChart(el, events) {
  const withTemp = events.filter(e => e.max_temp_c !== null && e.acres > 0);
  const maxAcres = Math.max.apply(null, withTemp.map(e => e.acres));
  const traces = ['Low', 'Medium', 'High'].map(sev => {
    const pts = withTemp.filter(e => e.severity === sev);
    return {
      type: 'scatter', mode: 'markers', name: sev,
      x: pts.map(e => e.max_temp_c),
      y: pts.map(e => e.acres),
      text: pts.map(e => e.event_name),
      customdata: pts.map(e => [e.year, e.min_humidity_pct]),
      marker: {
        color: SEVERITY_COLORS[sev],
        opacity: 0.75,
        line: { width: 0.5, color: 'white' },
        size: pts.map(e => e.acres),
        sizemode: 'area',
        sizeref: maxAcres / (40 * 40),
        sizemin: 4,
      },
      hovertemplate:
        '<b>%{text}</b> (%{customdata[0]})<br>' +
        '%{x:.1f} °C · %{customdata[1]}% RH<br>%{y:,.0f} acres<extra></extra>',
    };
  });
  Plotly.newPlot(el, traces, layout('Acres burned (log scale) by temperature', {
    height: 460,
    xaxis: { title: 'Max temperature (°C)', showgrid: false },
    yaxis: { type: 'log', gridcolor: T.grid, dtick: 1 },
  }), PLOT_CONFIG);
}

/** Strip plot: Plotly basic has no px.strip, so jitter the categorical axis by hand. */
function humidityStripChart(el, events) {
  const order = ['High', 'Medium', 'Low'];
  const traces = order.map((sev, i) => {
    const pts = events.filter(e => e.severity === sev && e.min_humidity_pct !== null);
    return {
      type: 'scatter', mode: 'markers', name: sev,
      x: pts.map(e => e.min_humidity_pct),
      y: pts.map(() => i + (Math.random() - 0.5) * 0.45),
      text: pts.map(e => e.event_name + ' (' + e.year + ')'),
      marker: { color: SEVERITY_COLORS[sev], size: 8, opacity: 0.7 },
      hovertemplate: '<b>%{text}</b><br>%{x}% min RH<extra></extra>',
    };
  });
  Plotly.newPlot(el, traces, layout('Minimum humidity by severity', {
    height: 300,
    showlegend: false,
    xaxis: { title: 'Min relative humidity (%)', showgrid: false, zeroline: false },
    yaxis: { gridcolor: T.grid, zeroline: false, tickmode: 'array', tickvals: [0, 1, 2], ticktext: order, automargin: true },
  }), PLOT_CONFIG);
}

function topFiresChart(el, rows) {
  Plotly.newPlot(el, [{
    type: 'bar',
    orientation: 'h',
    x: rows.map(r => r.acres),
    y: rows.map(r => r.label),
    marker: { color: rows.map(r => SEVERITY_COLORS[r.severity]) },
    hovertemplate: '%{y}<br>%{x:,.0f} acres<extra></extra>',
  }], layout('Ten largest fires', {
    height: 420,
    showlegend: false,
    xaxis: { title: 'Acres burned', gridcolor: T.grid },
    yaxis: { automargin: true, ticksuffix: ' ' },
  }), PLOT_CONFIG);
}

function fireSeasonChart(el, rows) {
  const peak = rows.reduce((a, b) => (b.count > a.count ? b : a), rows[0]);
  Plotly.newPlot(el, [{
    type: 'bar',
    x: rows.map(r => r.month_name),
    y: rows.map(r => r.count),
    marker: { color: SEVERITY_COLORS.Medium },
    hovertemplate: '%{x}<br>%{y} fires<extra></extra>',
  }], layout('Fires by month (peak: ' + peak.month_name + ')', {
    height: 420,
    showlegend: false,
    yaxis: { gridcolor: T.grid },
  }), PLOT_CONFIG);
}

// ── Map helpers ─────────────────────────────────────────────────────────────
const CALIFORNIA = [[32.5, -124.4], [42, -114.1]];

/** USGS National Map tiles: public domain, no API key. */
function usgsTiles(service, className) {
  return L.tileLayer(
    'https://basemap.nationalmap.gov/arcgis/rest/services/' + service + '/MapServer/tile/{z}/{y}/{x}', {
      attribution: 'Map: <a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">USGS The National Map</a>',
      maxNativeZoom: 16, maxZoom: 18, className: className || '',
    });
}

/** Marker radius: circle area tracks acreage, clamped to 3..23 px, smaller on phones. */
const MARKER_SCALE = window.innerWidth <= 800 ? 0.65 : 1;
function markerRadius(acres) {
  return MARKER_SCALE * Math.max(3, Math.min(23, Math.sqrt(acres) / 45));
}

function fireMarker(e, over) {
  return L.circleMarker([e.latitude, e.longitude], Object.assign({
    radius: markerRadius(e.acres), color: '#fff', weight: 0.75,
    fillColor: SEVERITY_COLORS[e.severity], fillOpacity: 0.85,
  }, over || {}));
}

/** Fill every [data-stat="a.b"] element from a stats object. */
function fillStats(stats) {
  document.querySelectorAll('[data-stat]').forEach(el => {
    const value = el.dataset.stat.split('.').reduce((o, k) => (o == null ? o : o[k]), stats);
    if (value !== undefined && value !== null) el.textContent = value;
  });
}

/** Show the sample-data banner when the build used the 50-event CSV. */
function sampleNotice(stats, targetId) {
  if (!stats.is_sample) return;
  document.getElementById(targetId).insertAdjacentHTML('afterbegin',
    '<div class="note"><strong>Sample dataset</strong>: showing ' + stats.event_count +
    ' representative events, not the full record.</div>');
}
