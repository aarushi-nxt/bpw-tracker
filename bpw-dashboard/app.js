// BPW Tracker dashboard. Reads data/bpw.json (built by scripts/build_data.py)
// and draws five tabs with Chart.js. Every figure that depends on today's date
// is worked out here in the browser, so the page stays current between builds.

const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FIRST_YEAR = 2019;
const AREAS = ['Cyber', 'Consulting', 'PMO', 'Data', 'AI'];
const PIPE_AREAS = ['Technology', 'Cyber', 'Consulting', 'PMO', 'Data', 'AI'];
const AC = { Technology: '#c4d4e8', Cyber: '#14457a', Consulting: '#3a6ea5', PMO: '#7a9cc2', Data: '#47515e', AI: '#1b2430', Other: '#a9b4c2' };
const SRC = {
  log: { label: 'BPW log 2025-2026', short: 'Log', cls: '' },
  cons: { label: 'Consolidated BPW tracker (unverified)', short: 'Unverified', cls: 'w' },
};
const TABS = [['trends', 'Trend Analysis'], ['pipeline', 'Recompete Pipeline'], ['vendors', 'Agencies & Vendors'], ['explorer', 'Contract Explorer'], ['meetings', 'Meeting Log']];
const NOT_A_VENDOR = /^(various|see vendor list.*|multiple( vendors)?|tbd|n\/a|-|—)$/i;

let DATA, ROWS, BYID, GROUPS, ROW_GROUP;
const charts = {};
const drawn = new Set();

// ---------- formatting ----------
function parseISO(s) {
  if (!s) return null;
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function isoOf(dt) {
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}
function addMonths(dt, n) {
  const d = new Date(dt.getFullYear(), dt.getMonth() + n, 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(dt.getDate(), last));
  return d;
}
const fmtDay = (s) => { const d = parseISO(s); return d ? `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}` : ''; };
const fmtMonth = (s) => { const d = parseISO(s); return d ? `${MONTHS[d.getMonth()]} ${d.getFullYear()}` : ''; };
const money = (v) => (v == null ? '' : '$' + Math.round(v).toLocaleString('en-US'));
const millions = (v) => '$' + (v / 1e6).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + 'M';
const billions = (v) => '$' + (v / 1e9).toFixed(2) + 'B';
const shortAgency = (a) => String(a || '').replace(/^Department of /, 'Dept. of ');
const sum = (rows) => rows.reduce((t, r) => t + (r.amt || 0), 0);
const srcTag = (code, short) => {
  const s = SRC[code] || { label: code || 'Unknown source', short: code || 'Unknown', cls: '' };
  return `<span class="tag ${s.cls}" title="${esc(s.label)}">${esc(short ? s.short : s.label)}</span>`;
};
function safeUrl(u) { return /^https?:\/\//i.test(u || '') ? u : ''; }
function pdfHref(url, page) { const u = safeUrl(url); return u && page ? `${u}#page=${Math.round(page)}` : u; }
function vendorKey(v) {
  return String(v || '').toLowerCase().replace(/&/g, ' and ').replace(/[.,'’()]/g, ' ')
    .replace(/\b(incorporated|inc|llc|l l c|corp|corporation|co|company|ltd|lp|llp|pllc|pc)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

// ---------- today ----------
const NOW = new Date();
const TODAY = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate());
const TODAY_ISO = isoOf(TODAY);
const IN12 = isoOf(addMonths(TODAY, 12));
const IN24 = isoOf(addMonths(TODAY, 24));

// ---------- data shaping ----------
function primaryArea(areas) {
  const own = (areas || []).filter((a) => a !== 'Technology' && a !== 'Other');
  return own.length ? (PIPE_AREAS.includes(own[0]) ? own[0] : 'Technology') : 'Technology';
}
function buildGroups() {
  // A contract = Using Agency + Contract Name + Award (vendor). Its end date is
  // the latest Award End Date in the group; its value is the sum of counted rows.
  const map = new Map();
  ROW_GROUP = new Map();
  for (const r of ROWS) {
    const key = [r.ag, r.nm, r.v].map((x) => String(x || '').trim().toLowerCase()).join('|');
    let g = map.get(key);
    if (!g) { g = { key, rows: [] }; map.set(key, g); }
    g.rows.push(r);
    ROW_GROUP.set(r.id, g);
  }
  const out = [];
  for (const g of map.values()) {
    g.rows.sort((a, b) => (a.d || '').localeCompare(b.d || ''));
    const counted = g.rows.filter((r) => r.c);
    const withEnd = g.rows.filter((r) => r.e);
    const latest = withEnd.reduce((m, r) => (!m || r.e > m.e ? r : m), null);
    const last = g.rows[g.rows.length - 1];
    g.value = sum(counted);
    g.end = latest ? latest.e : '';
    g.watch = latest ? latest.w : '';
    g.ref = latest || last;
    g.agency = last.ag; g.name = last.nm; g.vendor = last.v;
    g.veh = [...g.rows].reverse().find((r) => r.veh)?.veh || '';
    g.src = g.rows.some((r) => r.src === 'log') ? 'log' : (last.src || '');
    g.area = primaryArea(g.ref.ar);
    g.counted = counted.length > 0;
    out.push(g);
  }
  return out;
}
const pipeGroups = () => GROUPS.filter((g) => g.counted && g.value > 0 && g.end);
const inWindow = () => pipeGroups().filter((g) => g.watch && g.watch <= TODAY_ISO && g.end > TODAY_ISO);
const endingBy = (limit) => pipeGroups().filter((g) => g.end > TODAY_ISO && g.end <= limit);

function countedInScope() { return ROWS.filter((r) => r.c && r.y >= FIRST_YEAR); }
function yearsInScope() {
  const ys = [...new Set(ROWS.filter((r) => r.y >= FIRST_YEAR).map((r) => r.y))].sort();
  if (!ys.length) return [];
  const out = [];
  for (let y = ys[0]; y <= ys[ys.length - 1]; y++) out.push(y);
  return out;
}
const mStatus = (m) => m.status || (m.src === 'none' || !m.n ? 'none' : 'logged');
const loggedMeetings = () => DATA.meetings.filter((m) => mStatus(m) === 'logged' && m.d >= `${FIRST_YEAR}-01-01`);
const pendingMeetings = () => DATA.meetings.filter((m) => mStatus(m) === 'none' && m.d >= `${FIRST_YEAR}-01-01`);
const checkMeetings = () => DATA.meetings.filter((m) => mStatus(m) === 'check' && m.d >= `${FIRST_YEAR}-01-01`);
function rangeText() {
  const ms = loggedMeetings();
  if (!ms.length) return '';
  return `BPW meetings ${fmtMonth(ms[0].d)} to ${fmtDay(ms[ms.length - 1].d)}`;
}

// ---------- tabs ----------
function show(k, focus) {
  document.querySelectorAll('[data-tab]').forEach((s) => { s.hidden = s.dataset.tab !== k; });
  document.querySelectorAll('#tabs button').forEach((b) => {
    const on = b.dataset.k === k;
    b.setAttribute('aria-selected', on);
    b.tabIndex = on ? 0 : -1;
    if (on && focus) b.focus();
  });
  draw(k);
}
function setupTabs() {
  const nav = $('#tabs');
  nav.innerHTML = TABS.map(([k, l]) => `<button type="button" role="tab" id="tab-${k}" aria-controls="panel-${k}" data-k="${k}">${esc(l)}</button>`).join('');
  const go = (k, focus) => { show(k, focus); if (location.hash !== '#' + k) history.replaceState(null, '', '#' + k); };
  nav.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) go(b.dataset.k); });
  nav.addEventListener('keydown', (e) => {
    const i = TABS.findIndex((t) => t[0] === document.activeElement?.dataset?.k);
    if (i < 0) return;
    let j = null;
    if (e.key === 'ArrowRight') j = (i + 1) % TABS.length;
    if (e.key === 'ArrowLeft') j = (i - 1 + TABS.length) % TABS.length;
    if (e.key === 'Home') j = 0;
    if (e.key === 'End') j = TABS.length - 1;
    if (j !== null) { e.preventDefault(); go(TABS[j][0], true); }
  });
  window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (TABS.some((t) => t[0] === h)) show(h); });
}

// ---------- charts ----------
const hasChart = () => typeof window.Chart === 'function';
function noChart(id) {
  const c = document.getElementById(id);
  if (c && !c.parentElement.querySelector('.nochart')) {
    c.hidden = true;
    c.parentElement.insertAdjacentHTML('beforeend', '<div class="nochart">The chart library did not load. Check the connection and reload the page.</div>');
  }
}
function chartDefaults() {
  if (!hasChart()) return;
  Chart.defaults.color = '#47515e';
  Chart.defaults.font.family = 'system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif';
  Chart.defaults.plugins.legend.labels.boxWidth = 12;
  Chart.defaults.maintainAspectRatio = false;
}
const axisMoney = (v) => '$' + (Math.abs(v) >= 1000 ? (v / 1000) + 'B' : v + 'M');
const tipMoney = (ctx) => `${ctx.dataset.label}: $${Number(ctx.parsed.y ?? ctx.parsed.x).toLocaleString('en-US', { maximumFractionDigits: 1 })}M`;

let yearMode = 'amt';
function yearData() {
  const years = yearsInScope();
  const rows = countedInScope();
  const logYears = new Set(ROWS.filter((r) => r.src === 'log' && r.y).map((r) => r.y));
  return years.map((y) => {
    const ys = rows.filter((r) => r.y === y);
    return { y, n: ys.length, amt: +(sum(ys) / 1e6).toFixed(1), log: logYears.has(y) };
  });
}
function drawYears() {
  if (!hasChart()) return noChart('cYears');
  const D = yearData();
  charts.y?.destroy();
  charts.y = new Chart($('#cYears'), {
    type: 'bar',
    data: { labels: D.map((r) => r.y), datasets: [{ label: yearMode === 'amt' ? '$ millions' : 'Awards', data: D.map((r) => r[yearMode]), backgroundColor: D.map((r) => (r.log ? '#14457a' : '#7a9cc2')), borderRadius: 3 }] },
    options: {
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx) => (yearMode === 'amt' ? tipMoney(ctx) : `${ctx.parsed.y.toLocaleString('en-US')} awards`) } } },
      scales: { y: { ticks: { callback: (v) => (yearMode === 'amt' ? axisMoney(v) : v) } }, x: { grid: { display: false } } },
    },
  });
}
function agencyData() {
  const rows = countedInScope();
  const total = sum(rows);
  const by = new Map();
  for (const r of rows) by.set(r.ag || 'Not recorded', (by.get(r.ag || 'Not recorded') || 0) + (r.amt || 0));
  let cum = 0;
  return [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([a, v]) => {
    cum += v;
    return { a, amt: +(v / 1e6).toFixed(1), cum: total ? +((cum / total) * 100).toFixed(1) : 0 };
  });
}
function drawAgencies() {
  const top = agencyData();
  const half = top.findIndex((a) => a.cum >= 50);
  const n = half >= 0 ? half + 1 : top.length;
  $('#agInsight').textContent = top.length ? `${top[n - 1].cum}% of award dollars go to just ${n} ${n === 1 ? 'agency' : 'agencies'}` : '';
  if (!hasChart()) return noChart('cAg');
  charts.a = new Chart($('#cAg'), {
    data: {
      labels: top.map((a) => shortAgency(a.a)),
      datasets: [
        { type: 'line', label: 'Cumulative %', data: top.map((a) => a.cum), yAxisID: 'p', borderColor: '#1b2430', backgroundColor: '#1b2430', borderDash: [4, 3], tension: 0.3 },
        { type: 'bar', label: '$ millions', data: top.map((a) => a.amt), backgroundColor: '#3a6ea5', borderRadius: 3 },
      ],
    },
    options: {
      plugins: { tooltip: { callbacks: { title: (items) => top[items[0].dataIndex].a, label: (ctx) => (ctx.dataset.yAxisID === 'p' ? `Cumulative share: ${ctx.parsed.y}%` : tipMoney(ctx)) } } },
      scales: {
        y: { ticks: { callback: (v) => axisMoney(v) } },
        p: { position: 'right', min: 0, max: 100, grid: { display: false }, ticks: { callback: (v) => v + '%' } },
        x: { ticks: { autoSkip: false, maxRotation: 40, font: { size: 10 } } },
      },
    },
  });
}
function drawAreas() {
  if (!hasChart()) return noChart('cArea');
  const years = yearsInScope();
  const rows = countedInScope();
  const present = AREAS.filter((a) => rows.some((r) => (r.ar || []).includes(a)));
  charts.ar = new Chart($('#cArea'), {
    type: 'line',
    data: { labels: years, datasets: present.map((a) => ({ label: a, data: years.map((y) => rows.filter((r) => r.y === y && (r.ar || []).includes(a)).length), borderColor: AC[a], backgroundColor: AC[a], tension: 0.25 })) },
    options: { interaction: { mode: 'index', intersect: false }, scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { precision: 0 } } } },
  });
}
function quarterLabel(iso) { const d = parseISO(iso); return `${d.getFullYear()} Q${Math.floor(d.getMonth() / 3) + 1}`; }
function drawPipeline() {
  const groups = endingBy(IN24);
  const labels = [];
  for (let d = new Date(TODAY.getFullYear(), Math.floor(TODAY.getMonth() / 3) * 3, 1); isoOf(d) <= IN24; d = new Date(d.getFullYear(), d.getMonth() + 3, 1)) labels.push(quarterLabel(isoOf(d)));
  const present = PIPE_AREAS.filter((a) => groups.some((g) => g.area === a));
  if (!hasChart()) return noChart('cPipe');
  charts.p = new Chart($('#cPipe'), {
    type: 'bar',
    data: {
      labels,
      datasets: present.map((a) => ({
        label: a,
        data: labels.map((q) => +(sum(groups.filter((g) => g.area === a && quarterLabel(g.end) === q).map((g) => ({ amt: g.value }))) / 1e6).toFixed(1)),
        backgroundColor: AC[a],
      })),
    },
    options: {
      plugins: { tooltip: { callbacks: { label: tipMoney, footer: (items) => `${groups.filter((g) => quarterLabel(g.end) === items[0].label).length} contracts ending` } } },
      scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, ticks: { callback: (v) => axisMoney(v) } } },
    },
  });
}
function drawUpcoming() {
  const list = endingBy(IN12).sort((a, b) => b.value - a.value).slice(0, 12);
  $('#tUp').innerHTML = '<thead><tr><th>Ends</th><th>Watch from</th><th>Agency</th><th>Contract</th><th>Incumbent</th><th>Vehicle</th><th class="n">Value</th><th><span class="sr">Source</span></th></tr></thead><tbody>' +
    (list.length ? list.map((g) => `<tr><td class="nw">${esc(fmtMonth(g.end))}</td><td class="nw">${esc(fmtMonth(g.watch))}</td><td>${esc(shortAgency(g.agency))}</td><td class="name"><button type="button" class="linkbtn" data-id="${esc(g.ref.id)}">${esc(g.name)}</button></td><td>${esc(g.vendor)}</td><td>${esc(g.veh || '—')}</td><td class="n">${millions(g.value)}</td><td>${srcTag(g.src, true)}</td></tr>`).join('')
      : '<tr><td colspan="8" class="muted">No contracts end in the next 12 months.</td></tr>') + '</tbody>';
}
function vendorData() {
  const by = new Map();
  for (const r of countedInScope()) {
    if (!r.v || NOT_A_VENDOR.test(r.v.trim())) continue;
    const k = r.vn ? 'n:' + r.vn.trim().toLowerCase() : vendorKey(r.v);
    let v = by.get(k);
    if (!v) { v = { names: new Map(), amt: 0, n: 0, yes: 0, no: 0 }; by.set(k, v); }
    const shown = r.vn || r.v;
    v.names.set(shown, (v.names.get(shown) || 0) + 1);
    v.amt += r.amt || 0; v.n++;
    if (r.res === 'Yes') v.yes++; else if (r.res === 'No') v.no++;
  }
  return [...by.values()].map((v) => ({
    v: [...v.names.entries()].sort((a, b) => b[1] - a[1])[0][0],
    amt: +(v.amt / 1e6).toFixed(1), n: v.n,
    res: v.yes || v.no ? (v.yes >= v.no ? 'Yes' : 'No') : '',
  })).sort((a, b) => b.amt - a.amt).slice(0, 12);
}
function drawVendors() {
  const V = vendorData();
  if (!hasChart()) return noChart('cVend');
  charts.v = new Chart($('#cVend'), {
    type: 'bar',
    data: { labels: V.map((v) => v.v + (v.res === 'Yes' ? ' (MD)' : '')), datasets: [{ label: '$ millions', data: V.map((v) => v.amt), backgroundColor: V.map((v) => (v.res === 'Yes' ? '#14457a' : '#7a9cc2')), borderRadius: 3 }] },
    options: {
      indexAxis: 'y',
      plugins: { legend: { display: false }, tooltip: { callbacks: { title: (items) => V[items[0].dataIndex].v + (V[items[0].dataIndex].res === 'Yes' ? ' (MD)' : ''), label: (ctx) => [tipMoney(ctx), `${V[ctx.dataIndex].n} awards`, V[ctx.dataIndex].res === 'Yes' ? 'Maryland-resident business' : V[ctx.dataIndex].res === 'No' ? 'Not a Maryland-resident business' : 'Residency not recorded'] } } },
      scales: { x: { ticks: { callback: (v) => axisMoney(v) } }, y: { ticks: { font: { size: 11 }, callback(v) { const l = this.getLabelForValue(v); const md = l.endsWith(' (MD)'); const base = md ? l.slice(0, -5) : l; const max = window.innerWidth < 600 ? 20 : 44; return (base.length > max ? base.slice(0, max - 1).trimEnd() + '…' : base) + (md ? ' (MD)' : ''); } } } },
    },
  });
}
function holdersFor(veh) {
  const k = String(veh || '').trim().toLowerCase();
  const hit = Object.keys(DATA.vehicleHolders || {}).find((x) => x.toLowerCase() === k);
  return hit ? DATA.vehicleHolders[hit].length : null;
}
function drawVehicles() {
  const by = new Map();
  for (const r of countedInScope()) { const k = r.veh || 'Not recorded'; by.set(k, (by.get(k) || 0) + 1); }
  const V = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([v, n]) => ({ v, n }));
  if (!hasChart()) return noChart('cVeh');
  charts.vh = new Chart($('#cVeh'), {
    type: 'bar',
    data: { labels: V.map((v) => v.v), datasets: [{ label: 'Awards', data: V.map((v) => v.n), backgroundColor: '#3a6ea5', borderRadius: 3 }] },
    options: {
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx) => { const h = holdersFor(V[ctx.dataIndex].v); return [`${ctx.parsed.y.toLocaleString('en-US')} awards`].concat(h ? [`${h} vendors hold this master contract`] : []); } } } },
      scales: { x: { grid: { display: false }, ticks: { font: { size: 10 } } }, y: { ticks: { precision: 0 } } },
    },
  });
}

// ---------- KPI cards ----------
const kpi = (k, v, s) => `<div class="kpi"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div><div class="s">${esc(s)}</div></div>`;
function renderKpis() {
  const rows = countedInScope();
  const years = yearsInScope();
  const win = inWindow();
  const e24 = endingBy(IN24);
  const known = rows.filter((r) => r.res === 'Yes' || r.res === 'No');
  const knownAmt = sum(known);
  const mdShare = knownAmt ? ((sum(known.filter((r) => r.res === 'Yes')) / knownAmt) * 100).toFixed(1) : '0.0';
  const ms = loggedMeetings();
  const span = years.length ? `${years[0]} to ${years[years.length - 1]}` : '';
  $('#kpis').innerHTML = [
    kpi('Award dollars', billions(sum(rows)), span),
    kpi('Awards logged', ROWS.length.toLocaleString('en-US'), 'one row per BPW item'),
    kpi('Meetings covered', ms.length.toLocaleString('en-US'), ms.length ? `${fmtMonth(ms[0].d)} to ${fmtDay(ms[ms.length - 1].d)}` : ''),
    kpi('In recompete window', win.length.toLocaleString('en-US'), `${billions(win.reduce((t, g) => t + g.value, 0))} not yet ended`),
    kpi('Ending in 24 months', e24.length.toLocaleString('en-US'), `${billions(e24.reduce((t, g) => t + g.value, 0))} up for re-bid`),
    kpi('MD-resident share', `${mdShare}%`, 'of award dollars'),
  ].join('');
  $('#kpis2').innerHTML = [
    kpi('In recompete window now', win.length.toLocaleString('en-US'), billions(win.reduce((t, g) => t + g.value, 0))),
    kpi('Ending in 24 months', e24.length.toLocaleString('en-US'), billions(e24.reduce((t, g) => t + g.value, 0))),
  ].join('');
}

// ---------- static text ----------
function renderText() {
  const years = yearsInScope();
  const span = years.length ? `${years[0]} to ${years[years.length - 1]}` : '';
  const ms = loggedMeetings();
  const lastLogged = ms.length ? ms[ms.length - 1].d : '';
  $('#trendsLead').textContent = `Technology, cyber, AI, data, PMO and consulting awards approved by Maryland's Board of Public Works, ${years[0] || ''} to ${lastLogged ? fmtMonth(lastLogged) : ''}.`;
  $('#kpiRange').textContent = rangeText();
  const logYears = yearData().filter((r) => r.log).map((r) => r.y);
  const logSpan = logYears.length ? (logYears.length > 1 ? `${logYears[0]} to ${logYears[logYears.length - 1]}` : `${logYears[0]}`) : '';
  $('#yearsDesc').textContent = `Dollars approved at BPW each year for NXT-relevant work.${logSpan ? ` Darker bars (${logSpan}) include rows from the hand-checked BPW log; lighter bars come from the Consolidated tracker.` : ''} Toggle to see the number of awards.`;
  $('#agDesc').textContent = `Bars: each agency's awards since ${years[0] || FIRST_YEAR}. Dashed line: cumulative share of all award dollars.`;
  $('#agSource').textContent = `Source: BPW Agenda and Summary PDFs, ${span}.`;
  $('#areaSource').textContent = 'Areas for BPW log rows are reviewed by hand; older rows are tagged by keyword.';
  $('#vendDesc').textContent = `Since ${years[0] || FIRST_YEAR}. Dark bars and (MD): Maryland-resident businesses.`;
  $('#vendSource').textContent = `Source: BPW Agenda and Summary PDFs, ${span}. Counted awards only.`;
  $('#vehSource').textContent = `Source: BPW Agenda and Summary PDFs, ${span}. "Not recorded" means the row has no contract vehicle.`;
  const pend = pendingMeetings().filter((m) => m.d > lastLogged);
  const chk = checkMeetings().length;
  $('#meetLead').textContent = `BPW meetings in the dataset by year. Meetings from ${ms.length ? fmtDay(ms[0].d) : ''} to ${fmtDay(lastLogged)} are logged.` + (chk ? ` ${chk} dates marked "Check date" may be contract dates and are not counted as meetings.` : '') + (pend.length ? (pend.length <= 4 ? ` Not logged yet: ${pend.map((m) => fmtDay(m.d)).join(', ')}.` : ` ${pend.length} later meetings are not logged yet, through ${fmtDay(pend[pend.length - 1].d)}.`) : '');
  $('#foot').textContent = DATA.built ? `Data file built ${fmtDay(DATA.built)}.` : '';
}

// ---------- Contract Explorer ----------
const PAGE = 50;
const ex = { q: '', agency: '', area: '', from: '', to: '', source: '', rel: '', sort: 'd', dir: -1, page: 0 };
const EX_COLS = [
  { k: 'd', l: 'BPW date', v: (r) => r.d || '', f: (r) => `<td class="nw">${esc(fmtDay(r.d))}</td>` },
  { k: 'ag', l: 'Agency', v: (r) => r.ag || '', f: (r) => `<td>${esc(r.ag)}</td>` },
  { k: 'nm', l: 'Contract', v: (r) => r.nm || '', f: (r) => `<td class="name">${esc(r.nm)}</td>` },
  { k: 'v', l: 'Vendor', v: (r) => r.v || '', f: (r) => `<td>${esc(r.v)}</td>` },
  { k: 'amt', l: 'Value', num: true, v: (r) => r.amt ?? -Infinity, f: (r) => `<td class="n">${esc(money(r.amt))}</td>` },
  { k: 'e', l: 'Ends', v: (r) => r.e || '', f: (r) => `<td class="nw">${esc(fmtMonth(r.e))}</td>` },
  { k: 'ar', l: 'Area', v: (r) => (r.ar || []).join(' / '), f: (r) => `<td>${esc((r.ar || []).join(' / '))}</td>` },
  { k: 'rel', l: 'Relevance', v: (r) => ({ High: 1, Medium: 2, Low: 3 }[r.rel] || 4), f: (r) => `<td>${esc(r.rel || '')}</td>` },
  { k: 'src', l: 'Source', v: (r) => r.src || '', f: (r) => `<td>${srcTag(r.src)}${r.c ? '' : ` <span class="tag x" title="${esc(r.fl || 'Not counted in totals')}">Not counted</span>`}</td>` },
];
function searchText(r) {
  if (!r._s) r._s = [r.id, r.ag, r.sub, r.nm, r.v, r.desc, r.veh, r.pm, r.it, r.ad, r.cm, (r.ar || []).join(' ')].join(' ').toLowerCase();
  return r._s;
}
function filtered() {
  const terms = ex.q.toLowerCase().split(/\s+/).filter(Boolean);
  return ROWS.filter((r) => {
    if (ex.agency && r.ag !== ex.agency) return false;
    if (ex.area && !(r.ar || []).includes(ex.area)) return false;
    if (ex.from && !(r.y >= +ex.from)) return false;
    if (ex.to && !(r.y <= +ex.to)) return false;
    if (ex.source && r.src !== ex.source) return false;
    if (ex.rel) { if (ex.rel === 'none' ? r.rel : r.rel !== ex.rel) return false; }
    if (terms.length) { const s = searchText(r); if (!terms.every((t) => s.includes(t))) return false; }
    return true;
  });
}
function sorted(rows) {
  const col = EX_COLS.find((c) => c.k === ex.sort) || EX_COLS[0];
  return rows.slice().sort((a, b) => {
    const x = col.v(a), y = col.v(b);
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en', { numeric: true, sensitivity: 'base' });
    return c * ex.dir || (b.d || '').localeCompare(a.d || '') || a.id.localeCompare(b.id);
  });
}
function opt(v, l, cur) { return `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(l)}</option>`; }
function setupExplorer() {
  const agencies = [...new Set(ROWS.map((r) => r.ag).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const areas = [...new Set(ROWS.flatMap((r) => r.ar || []))].sort((a, b) => ['Technology', ...AREAS, 'Other'].indexOf(a) - ['Technology', ...AREAS, 'Other'].indexOf(b));
  const years = [...new Set(ROWS.map((r) => r.y).filter(Boolean))].sort();
  const sources = [...new Set(ROWS.map((r) => r.src).filter(Boolean))];
  $('#fAgency').innerHTML = opt('', 'All agencies') + agencies.map((a) => opt(a, a)).join('');
  $('#fArea').innerHTML = opt('', 'All areas') + areas.map((a) => opt(a, a)).join('');
  $('#fFrom').innerHTML = opt('', `From ${years[0] || ''}`) + years.map((y) => opt(y, y)).join('');
  $('#fTo').innerHTML = opt('', `To ${years[years.length - 1] || ''}`) + years.map((y) => opt(y, y)).join('');
  $('#fSource').innerHTML = opt('', 'All sources') + ['log', 'cons'].filter((s) => sources.includes(s)).concat(sources.filter((s) => !SRC[s])).map((s) => opt(s, SRC[s]?.label || s)).join('');
  $('#fRel').innerHTML = opt('', 'All relevance') + ['High', 'Medium', 'Low'].map((r) => opt(r, `Relevance: ${r}`)).join('') + opt('none', 'Relevance: not rated');
  const bind = (id, key, ev = 'change') => $(id).addEventListener(ev, (e) => { ex[key] = e.target.value; ex.page = 0; renderExplorer(); });
  let t;
  $('#fq').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { ex.q = e.target.value.trim(); ex.page = 0; renderExplorer(); }, 150); });
  bind('#fAgency', 'agency'); bind('#fArea', 'area'); bind('#fFrom', 'from'); bind('#fTo', 'to'); bind('#fSource', 'source'); bind('#fRel', 'rel');
  $('#fReset').addEventListener('click', () => {
    Object.assign(ex, { q: '', agency: '', area: '', from: '', to: '', source: '', rel: '', page: 0 });
    $('#exFilters').reset();
    renderExplorer();
  });
  $('#tEx').addEventListener('click', (e) => {
    const sb = e.target.closest('th button');
    if (sb) { const k = sb.dataset.k; ex.dir = ex.sort === k ? -ex.dir : (k === 'amt' || k === 'd' || k === 'e' ? -1 : 1); ex.sort = k; ex.page = 0; renderExplorer(); return; }
    const tr = e.target.closest('tr[data-id]');
    if (tr) openDetail(tr.dataset.id);
  });
  $('#tEx').addEventListener('keydown', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openDetail(tr.dataset.id); } });
  $('#pager').addEventListener('click', (e) => { const b = e.target.closest('button[data-p]'); if (b) { ex.page = +b.dataset.p; renderExplorer(); $('#tEx').scrollIntoView({ block: 'nearest' }); } });
  $('#csvBtn').addEventListener('click', downloadCsv);
}
function renderExplorer() {
  const rows = sorted(filtered());
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  ex.page = Math.min(ex.page, pages - 1);
  const slice = rows.slice(ex.page * PAGE, ex.page * PAGE + PAGE);
  const counted = rows.filter((r) => r.c);
  $('#exCount').textContent = rows.length
    ? `Showing ${(ex.page * PAGE + 1).toLocaleString('en-US')} to ${(ex.page * PAGE + slice.length).toLocaleString('en-US')} of ${rows.length.toLocaleString('en-US')} rows. ${money(sum(counted))} in the ${counted.length.toLocaleString('en-US')} rows counted in totals.`
    : 'No rows match these filters.';
  const head = EX_COLS.map((c) => `<th${c.num ? ' class="n"' : ''}${ex.sort === c.k ? ` aria-sort="${ex.dir > 0 ? 'ascending' : 'descending'}"` : ''}><button type="button" data-k="${c.k}">${esc(c.l)}</button></th>`).join('');
  $('#tEx').innerHTML = `<thead><tr>${head}</tr></thead><tbody>` + slice.map((r) => `<tr class="click" tabindex="0" data-id="${esc(r.id)}">${EX_COLS.map((c) => c.f(r)).join('')}</tr>`).join('') + '</tbody>';
  $('#pager').innerHTML = pages > 1
    ? `<button type="button" class="btn" data-p="0" ${ex.page === 0 ? 'disabled' : ''}>First</button><button type="button" class="btn" data-p="${ex.page - 1}" ${ex.page === 0 ? 'disabled' : ''}>Previous</button><span>Page ${ex.page + 1} of ${pages}</span><button type="button" class="btn" data-p="${ex.page + 1}" ${ex.page >= pages - 1 ? 'disabled' : ''}>Next</button><button type="button" class="btn" data-p="${pages - 1}" ${ex.page >= pages - 1 ? 'disabled' : ''}>Last</button>`
    : '';
  $('#csvBtn').disabled = !rows.length;
}
const CSV_COLS = [
  ['Record ID', 'id'], ['BPW Date', 'd'], ['Item #', 'it'], ['Using Agency', 'ag'], ['Using Agency (w/ Subagency)', 'sub'], ['Contract Name', 'nm'],
  ['Award', 'v'], ['State', 'st'], ['Resident Business', 'res'], ['Award Amount', 'amt'], ['Total Contract / NTE', 'tot'], ['Award Start Date', 's'],
  ['Award End Date', 'e'], ['Recompete Watch Date', 'w'], ['Contract', 'veh'], ['Procurement Method', 'pm'], ['Net New / MOD', 'nn'], ['Item Type', 'ity'],
  ['Action Detail', 'ad'], ['BPW Action', 'act'], ['NXT Area', (r) => (r.ar || []).join(' / ')], ['Relevance', 'rel'], ['Description', 'desc'],
  ['Source', (r) => SRC[r.src]?.label || r.src || ''], ['Count in Totals', (r) => (r.c ? 'Yes' : 'No')], ['Flags', 'fl'],
  ['Agenda PDF', 'au'], ['Agenda Page', 'ap'], ['Summary PDF', 'su'], ['Summary Page', 'sp'],
];
function csvCell(v) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function downloadCsv() {
  const rows = sorted(filtered());
  const lines = [CSV_COLS.map((c) => csvCell(c[0])).join(',')].concat(rows.map((r) => CSV_COLS.map(([, k]) => csvCell(typeof k === 'function' ? k(r) : r[k])).join(',')));
  const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `bpw-awards-${TODAY_ISO}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- detail panel ----------
function vehiclesHeldBy(vendor) {
  const k = vendorKey(vendor);
  if (!k) return [];
  return Object.entries(DATA.vehicleHolders || {}).filter(([, list]) => list.some((v) => vendorKey(v) === k)).map(([veh]) => veh);
}
function openDetail(id) {
  const r = BYID.get(id);
  if (!r) return;
  const g = ROW_GROUP.get(id);
  const pct = (x) => (x == null ? '' : `${+(x <= 1 ? x * 100 : x).toFixed(1)}%`);
  const f = [
    ['Record ID', r.id], ['BPW date', fmtDay(r.d)], ['Item', [r.it, r.ity].filter(Boolean).join(', ')],
    ['Agency', r.sub && r.sub !== r.ag ? `${r.ag} (${r.sub})` : r.ag], ['Vendor', r.v],
    ['Vendor state', [r.st, r.res === 'Yes' ? 'Maryland-resident business' : r.res === 'No' ? 'not a Maryland-resident business' : r.res].filter(Boolean).join(', ')],
    ['Award amount', money(r.amt)], ['Total contract / NTE', money(r.tot)],
    ['Term', [fmtDay(r.s), fmtDay(r.e)].filter(Boolean).join(' to ')], ['Recompete watch date', fmtDay(r.w)],
    ['Contract vehicle', r.veh], ['Procurement method', r.pm], ['Net new / MOD', r.nn], ['Action detail', r.ad],
    ['BPW action', [r.act, r.disc === 'Yes' ? 'discussed at the meeting' : ''].filter(Boolean).join(', ')],
    ['Practice area', (r.ar || []).join(' / ')], ['Relevance', r.rel], ['Fund source', r.fund],
    ['MBE / VSBE', [r.mbe != null ? `MBE ${pct(r.mbe)}` : '', r.mbeAmt ? money(r.mbeAmt) : '', r.vsbe != null ? `VSBE ${pct(r.vsbe)}` : ''].filter(Boolean).join(', ')],
    ['Description', r.desc], ['Comments', r.cm],
    ['Source', SRC[r.src]?.label || r.src], ['Counted in totals', r.c ? 'Yes' : `No${r.fl ? ` (${r.fl})` : ''}`],
    ['Flags', r.c ? r.fl : ''], ['Fields unverified', r.fu], ['Auto-check', r.chk],
  ].filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '');
  const held = vehiclesHeldBy(r.v);
  if (held.length) f.splice(5, 0, ['Vendor holds', held.join(', ')]);
  const agenda = pdfHref(r.au, r.ap);
  const summary = pdfHref(r.su, r.sp);
  const links = [agenda && `<a href="${esc(agenda)}" target="_blank" rel="noopener noreferrer">Agenda PDF${r.ap ? `, page ${Math.round(r.ap)}` : ''}</a>`, summary && `<a href="${esc(summary)}" target="_blank" rel="noopener noreferrer">Summary PDF${r.sp ? `, page ${Math.round(r.sp)}` : ''}</a>`].filter(Boolean).join('');
  const hist = g && g.rows.length > 1
    ? `<h3>BPW history for this contract (${g.rows.length} rows)</h3><div class="scroll"><table><thead><tr><th>BPW date</th><th>Action</th><th class="n">Amount</th><th>Ends</th><th></th></tr></thead><tbody>${g.rows.map((h) => `<tr><td class="nw">${h.id === r.id ? '<b>' : ''}${esc(fmtDay(h.d))}${h.id === r.id ? '</b>' : ''}</td><td>${h.id === r.id ? esc(h.ad || h.nn || 'This row') : `<button type="button" class="linkbtn" data-id="${esc(h.id)}">${esc(h.ad || h.nn || h.id)}</button>`}</td><td class="n">${esc(money(h.amt))}</td><td class="nw">${esc(fmtMonth(h.e))}</td><td>${h.c ? '' : '<span class="tag x">Not counted</span>'}</td></tr>`).join('')}</tbody></table></div>`
    : '';
  $('#detail-title').textContent = r.nm || r.id;
  $('#detail-body').innerHTML = `${links ? `<div class="links">${links}</div>` : '<p class="muted small">No PDF link recorded for this row.</p>'}<dl>${f.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>${hist}`;
  const dlg = $('#detail');
  if (!dlg.open) { typeof dlg.showModal === 'function' ? dlg.showModal() : dlg.setAttribute('open', ''); }
  $('#detail-body').scrollTop = 0; dlg.scrollTop = 0;
}
function setupDetail() {
  const dlg = $('#detail');
  dlg.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]') || e.target === dlg) { dlg.close ? dlg.close() : dlg.removeAttribute('open'); return; }
    const b = e.target.closest('button[data-id]');
    if (b) openDetail(b.dataset.id);
  });
  $('#tUp').addEventListener('click', (e) => { const b = e.target.closest('button[data-id]'); if (b) openDetail(b.dataset.id); });
}

// ---------- Meeting Log ----------
function renderMeetings() {
  const ms = loggedMeetings();
  const by = new Map();
  for (const m of ms) by.set(m.d.slice(0, 4), (by.get(m.d.slice(0, 4)) || 0) + 1);
  $('#strip').innerHTML = [...by.entries()].map(([y, n]) => `<div>${esc(y)}<b>${n}</b>${n === 1 ? 'meeting' : 'meetings'}</div>`).join('');
  const all = DATA.meetings.filter((m) => m.d >= `${FIRST_YEAR}-01-01`).slice().reverse();
  const link = (u, l) => (safeUrl(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${l}</a>` : '');
  $('#tMeet').innerHTML = '<thead><tr><th>Meeting</th><th>Source</th><th class="n">Rows logged</th><th class="n">High / Med / Low</th><th class="n">Items in Summary</th><th>PDFs</th></tr></thead><tbody>' +
    all.map((m) => `<tr><td class="nw">${esc(fmtDay(m.d))}${mStatus(m) === 'check' ? ' <span class="tag x" title="Only 1 or 2 rows on a day other than Wednesday; may be a contract date. Not counted as a meeting until checked.">Check date</span>' : ''}</td><td>${mStatus(m) === 'none' ? '<span class="tag x">Not logged yet</span>' : srcTag(m.src)}</td><td class="n">${mStatus(m) === 'none' ? '' : m.n}</td><td class="n">${m.hi || m.med || m.low ? `${m.hi} / ${m.med} / ${m.low}` : ''}</td><td class="n">${m.items ?? ''}</td><td class="nw">${[link(m.au, 'Agenda'), link(m.su, 'Summary')].filter(Boolean).join(' · ')}</td></tr>`).join('') + '</tbody>';
}

// ---------- draw on demand ----------
function draw(k) {
  if (k === 'trends') {
    drawYears();
    if (!drawn.has('trends')) { drawAgencies(); drawAreas(); }
  }
  if (k === 'pipeline' && !drawn.has(k)) { drawPipeline(); drawUpcoming(); }
  if (k === 'vendors' && !drawn.has(k)) { drawVendors(); drawVehicles(); }
  if (k === 'explorer' && !drawn.has(k)) renderExplorer();
  if (k === 'meetings' && !drawn.has(k)) renderMeetings();
  drawn.add(k);
}

async function start() {
  try {
    const res = await fetch('data/bpw.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    DATA = await res.json();
  } catch (err) {
    $('#loading').outerHTML = '<p class="error">The data file could not be loaded. Reload the page to try again.</p>';
    return;
  }
  ROWS = DATA.rows || [];
  DATA.meetings = (DATA.meetings || []).slice().sort((a, b) => a.d.localeCompare(b.d));
  BYID = new Map(ROWS.map((r) => [r.id, r]));
  GROUPS = buildGroups();
  $('#loading').remove();
  chartDefaults();
  setupTabs();
  renderText();
  renderKpis();
  setupExplorer();
  setupDetail();
  $('#yt').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    yearMode = b.dataset.m;
    $('#yt').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b));
    drawYears();
  });
  const h = location.hash.slice(1);
  show(TABS.some((t) => t[0] === h) ? h : 'trends');
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
