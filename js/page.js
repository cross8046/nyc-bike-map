/* Charts and table for the project page. Reads the same data files as the map. */

const PARTIAL_YEAR = 2026;          // the crash data for this year runs through Dec 17
const PARTIAL_NOTE = 'through Dec 17';

Promise.all([
  fetch('data/summary.json').then((r) => r.json()),
  fetch('data/priority_areas.geojson').then((r) => r.json()),
]).then(([summary, districts]) => {
  const injury = summary.crashes_by_year.injury;
  const fatal = summary.crashes_by_year.fatal;
  barChart('chart-injury', injury, '#e9a422', 'crashes injuring a cyclist or pedestrian');
  barChart('chart-fatal', fatal, '#d7191c', 'fatal crashes');
  trendTable(injury, fatal);
  districtTable(districts.features.map((f) => f.properties));
}).catch((err) => console.error('Could not load page data:', err));

// ---------- Bar chart (plain SVG) ----------

function niceMax(value) {
  const step = 10 ** Math.floor(Math.log10(value));
  const nice = [1, 2, 2.5, 5, 10].find((m) => m * step >= value);
  return nice * step;
}

function barChart(id, data, color, noun) {
  const el = document.getElementById(id);
  const years = Object.keys(data).map(Number).sort((a, b) => a - b);
  const W = 520, H = 240, m = { top: 12, right: 6, bottom: 26, left: 44 };
  const iw = W - m.left - m.right, ih = H - m.top - m.bottom;
  const max = niceMax(Math.max(...years.map((y) => data[y])) * 1.05);
  const band = iw / years.length;
  const bw = Math.min(26, band * 0.62);
  const y = (v) => m.top + ih - (v / max) * ih;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);

  // Bar with 4px rounded top corners, square at the baseline
  const barPath = (x, top, w) => {
    const r = Math.min(4, w / 2, m.top + ih - top);
    const b = m.top + ih;
    return `M${x},${b} V${top + r} Q${x},${top} ${x + r},${top} H${x + w - r} Q${x + w},${top} ${x + w},${top + r} V${b} Z`;
  };

  el.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Bar chart of ${noun} per year, ${years[0]} to ${years.at(-1)}">
      <g class="grid">${ticks.map((t) => `<line x1="${m.left}" x2="${W - m.right}" y1="${y(t)}" y2="${y(t)}"/>`).join('')}</g>
      <g class="axis">
        ${ticks.map((t) => `<text x="${m.left - 8}" y="${y(t) + 4}" text-anchor="end">${t.toLocaleString()}</text>`).join('')}
        ${years.map((yr, i) => `<text x="${m.left + band * i + band / 2}" y="${H - 6}" text-anchor="middle">'${String(yr).slice(2)}</text>`).join('')}
      </g>
      ${years.map((yr, i) => {
        const x = m.left + band * i + (band - bw) / 2;
        const partial = yr === PARTIAL_YEAR;
        return `<path class="bar" data-i="${i}" d="${barPath(x, y(data[yr]), bw)}" fill="${color}" ${partial ? 'fill-opacity="0.45"' : ''}/>`;
      }).join('')}
      ${years.map((yr, i) => `<rect class="hit" data-i="${i}" x="${m.left + band * i}" y="${m.top}" width="${band}" height="${ih}"/>`).join('')}
    </svg>
    <div class="tooltip" role="status"></div>`;

  // Hover tooltip (hit areas are the full column, larger than the bar)
  const tip = el.querySelector('.tooltip');
  const bars = el.querySelectorAll('.bar');
  const svg = el.querySelector('svg');
  el.querySelectorAll('.hit').forEach((hit) => {
    hit.addEventListener('mouseenter', () => {
      const i = Number(hit.dataset.i);
      const yr = years[i];
      bars.forEach((b) => b.classList.toggle('active', Number(b.dataset.i) === i));
      const scale = svg.getBoundingClientRect().width / W;
      tip.style.left = `${(m.left + band * i + band / 2) * scale}px`;
      tip.style.top = `${(y(data[yr]) - 8) * scale}px`;
      tip.innerHTML = `${yr}${yr === PARTIAL_YEAR ? ` (${PARTIAL_NOTE})` : ''}: <strong>${data[yr].toLocaleString()}</strong>`;
      tip.classList.add('show');
    });
  });
  svg.addEventListener('mouseleave', () => {
    tip.classList.remove('show');
    bars.forEach((b) => b.classList.remove('active'));
  });
}

// ---------- Tables ----------

function trendTable(injury, fatal) {
  const years = Object.keys(injury).sort();
  document.getElementById('trend-table').innerHTML = `
    <table>
      <thead><tr><th>Year</th><th class="num">Crashes injuring a cyclist or pedestrian</th><th class="num">Fatal crashes</th></tr></thead>
      <tbody>${years.map((y) => `
        <tr><td>${y}${Number(y) === PARTIAL_YEAR ? ` (${PARTIAL_NOTE})` : ''}</td>
          <td class="num">${injury[y].toLocaleString()}</td><td class="num">${(fatal[y] || 0).toLocaleString()}</td></tr>`).join('')}
      </tbody>
    </table>`;
}

function districtTable(rows) {
  const maxCov = Math.max(...rows.map((r) => r.pct_streets_bike_lanes));
  rows.sort((a, b) => a.pct_streets_bike_lanes - b.pct_streets_bike_lanes);
  document.querySelector('#district-table tbody').innerHTML = rows.map((r) => `
    <tr>
      <td>${r.neighborhoods}<span class="code">${r.borough} ${r.cd_num}</span></td>
      <td>
        <div class="cov">
          <div class="cov-track"><div class="cov-fill" style="width:${(r.pct_streets_bike_lanes / maxCov) * 100}%"></div></div>
          <span class="cov-val">${r.pct_streets_bike_lanes.toFixed(1)}%</span>
        </div>
      </td>
      <td class="num">${Math.round(r.pct_lanes_class1)}%</td>
      <td class="num">${Math.round(r.cyc_ped_hurt_per_10k)}</td>
      <td class="num">$${r.median_hh_income.toLocaleString()}</td>
    </tr>`).join('');
}
