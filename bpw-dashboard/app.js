// BPW Tracker dashboard. Plain JavaScript, no dependencies.
// Data comes from data/bpw.json, built from the workbook by scripts/build.mjs.

const TABS = [
  { id: 'overview', label: 'Overview', subs: [
    { id: 'summary', label: 'Summary' },
    { id: 'meetings', label: 'By Meeting' },
    { id: 'agencies', label: 'By Agency' },
    { id: 'areas', label: 'By Practice Area' },
  ] },
  { id: 'explorer', label: 'Contract Explorer', subs: [
    { id: 'all', label: 'All Items' },
    { id: 'high', label: 'High Relevance' },
    { id: 'vendors', label: 'Vendors' },
    { id: 'methods', label: 'Procurement Methods' },
  ] },
  { id: 'watch', label: 'Watch List & Sources', subs: [
    { id: 'terms', label: 'Term Watch' },
    { id: 'withdrawn', label: 'Withdrawn & Re-filed' },
    { id: 'sources', label: 'Sources' },
    { id: 'about', label: 'About This Data' },
  ] },
];

const GLOBAL_PARAMS = ['m', 'ag', 'ar', 'rel'];
const BLANK = '__blank';

let DATA = null;
let ROWS = [];
let BY_ID = new Map();
const TODAY = new Date().toISOString().slice(0, 10);

// ---------- formatting ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isBlank = (v) => v === null || v === undefined || String(v).trim() === '';
const dash = (v) => (isBlank(v) ? '-' : esc(v));
const lower = (s) => String(s ?? '').trim().toLowerCase();
const cents = (v) => (v === null || v === undefined ? 0 : Math.round(v * 100));
function money(v) {
  if (v === null || v === undefined) return '-';
  return '$' + Math.round(v).toLocaleString('en-US');
}
const moneyC = (c) => money(c / 100);
function fdate(iso) {
  if (!iso) return '-';
  const [y, m, d] = iso.split('-');
  return `${m}/${d}/${y}`;
}
function pct(v) {
  if (v === null || v === undefined) return '-';
  return `${parseFloat((v * 100).toFixed(2))}%`;
}
const num = (n) => n.toLocaleString('en-US');
const isWithdrawn = (r) => lower(r.action) === 'withdrawn';
const amountDerived = (r) => /not found/i.test(r.autoCheck || '');
const col = (key, fallback) => (DATA.columns[key] || fallback);

function safeUrl(u) {
  return typeof u === 'string' && /^https:\/\/[^\s"'<>]+$/i.test(u.trim()) ? u.trim() : null;
}
function pdfLink(url, page, label) {
  const u = safeUrl(url);
  if (!u) return dash(url);
  const p = !isBlank(page) && /^\d+$/.test(String(page)) ? `#page=${page}` : '';
  return `<a href="${esc(u + p)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
}

// ---------- routing ----------
function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [pathPart, query = ''] = h.split('?');
  const [main, sub] = pathPart.split('/');
  const tab = TABS.find((t) => t.id === main) || TABS[0];
  const subTab = tab.subs.find((s) => s.id === sub) || tab.subs[0];
  return { main: tab.id, sub: subTab.id, p: new URLSearchParams(query) };
}
function hashFor(main, sub, params) {
  const q = params.toString();
  return `#/${main}/${sub}${q ? '?' + q : ''}`;
}
function globalParams(p) {
  const g = new URLSearchParams();
  for (const k of GLOBAL_PARAMS) if (p.get(k)) g.set(k, p.get(k));
  return g;
}
function setParams(updates, { replace = true } = {}) {
  const r = parseHash();
  for (const [k, v] of Object.entries(updates)) {
    if (v === null || v === undefined || v === '') r.p.delete(k);
    else r.p.set(k, v);
  }
  const h = hashFor(r.main, r.sub, r.p);
  if (replace) { history.replaceState(null, '', h); render(); }
  else location.hash = h;
}

// ---------- filtering ----------
function matchVal(rowVal, want) {
  if (!want) return true;
  if (want === BLANK) return isBlank(rowVal);
  return (rowVal ?? '') === want;
}
function applyGlobal(rows, p) {
  return rows.filter((r) => matchVal(r.meeting, p.get('m')) && matchVal(r.agency, p.get('ag'))
    && matchVal(r.area, p.get('ar')) && matchVal(r.relevance, p.get('rel')));
}
function searchText(r) {
  if (!r._s) {
    const parts = [];
    for (const [k, v] of Object.entries(r)) {
      if (k === 'extra' || k.startsWith('_') || v === null) continue;
      if (['meeting', 'termStart', 'termEnd', 'watch'].includes(k)) parts.push(fdate(v));
      else if (k === 'amount' || k === 'total') parts.push(money(v), String(v));
      else parts.push(String(v));
    }
    if (r.extra) parts.push(...Object.values(r.extra).filter(Boolean));
    r._s = parts.join(' \u0001 ').toLowerCase();
  }
  return r._s;
}
function applyExplorer(rows, p) {
  const q = lower(p.get('q'));
  const from = p.get('from');
  const to = p.get('to');
  return rows.filter((r) => {
    if (q && !q.split(/\s+/).every((w) => searchText(r).includes(w))) return false;
    if (!matchVal(r.vendor, p.get('vendor'))) return false;
    if (!matchVal(r.method, p.get('method'))) return false;
    if (!matchVal(r.kind, p.get('kind'))) return false;
    if (!matchVal(r.action, p.get('action'))) return false;
    if ((from || to) && !r.termEnd) return false;
    if (from && r.termEnd < from) return false;
    if (to && r.termEnd > to) return false;
    return true;
  });
}

// ---------- aggregates ----------
function totals(rows) {
  const t = { n: rows.length, c: 0, withAmt: 0, nw: 0, cnw: 0 };
  for (const r of rows) {
    t.c += cents(r.amount);
    if (r.amount !== null) t.withAmt++;
    if (!isWithdrawn(r)) { t.nw++; t.cnw += cents(r.amount); }
  }
  return t;
}
function groupBy(rows, keyFn) {
  const m = new Map();
  for (const r of rows) {
    const k = keyFn(r);
    const key = isBlank(k) ? BLANK : k;
    if (!m.has(key)) m.set(key, { key, rows: [], count: 0, c: 0 });
    const g = m.get(key);
    g.rows.push(r); g.count++; g.c += cents(r.amount);
  }
  return [...m.values()];
}
const byCountThenAmt = (a, b) => b.count - a.count || b.c - a.c || String(a.key).localeCompare(String(b.key));
const byAmtThenCount = (a, b) => b.c - a.c || b.count - a.count || String(a.key).localeCompare(String(b.key));
const groupLabel = (k) => (k === BLANK ? '<span class="muted">- (blank in file)</span>' : esc(k));

function methodGroup(m) {
  const l = lower(m);
  if (!l) return null;
  if (/sole source/.test(l)) return 'Sole source';
  if (/icpa|intergovernmental cooperative|cooperative purchase/.test(l)) return 'Cooperative purchase (ICPA)';
  if (/task order|purchase order under master|master contract/.test(l)) return 'Task order / master contract';
  if (/qualification based/.test(l)) return 'Qualification-based selection';
  if (/competitive sealed|sealed bid/.test(l)) return 'Competitive sealed proposals or bids';
  if (/expedited/.test(l)) return 'Expedited procurement';
  if (/original contract/.test(l)) return 'Original contract (option or modification)';
  return 'Other';
}
function quarterOf(iso) {
  const [y, m] = iso.split('-').map(Number);
  const q = Math.floor((m - 1) / 3) + 1;
  const months = ['Jan to Mar', 'Apr to Jun', 'Jul to Sep', 'Oct to Dec'][q - 1];
  return { key: `${y}-Q${q}`, label: `Q${q} ${y}`, months };
}

// ---------- shared UI pieces ----------
function totalsStrip(rows) {
  const t = totals(rows);
  const all = totals(ROWS);
  const scope = t.n === all.n ? `All <strong>${num(t.n)}</strong> rows in the file` : `Showing <strong>${num(t.n)}</strong> of ${num(all.n)} rows`;
  return `<div class="totals" role="status">
    <span>${scope}</span>
    <span>${esc(col('amount', 'This-action amount ($)'))} total: <strong>${moneyC(t.c)}</strong></span>
    <span>Excluding withdrawn rows: <strong>${num(t.nw)}</strong> rows, <strong>${moneyC(t.cnw)}</strong></span>
    ${t.n - t.withAmt ? `<span class="muted">${num(t.n - t.withAmt)} rows have no amount in the file</span>` : ''}
  </div>`;
}

function itemBtn(r) {
  return `<button type="button" class="linkish" data-detail="${r.id}" aria-label="Details for item ${esc(r.item)}, ${esc(fdate(r.meeting))}">${dash(r.item)}</button>`;
}
function amountCell(r) {
  const flag = amountDerived(r)
    ? ` <span class="derived" title="Auto-check: ${esc(r.autoCheck)}" aria-label="flagged: ${esc(r.autoCheck)}">&dagger;</span>` : '';
  return `${money(r.amount)}${flag}`;
}
function unverifiedCell(r) {
  return r.unverified ? `<span class="flag" title="Fields unverified">${esc(r.unverified)}</span>` : '-';
}
function actionCell(r) {
  const cls = isWithdrawn(r) ? 'bad' : (lower(r.action) === 'approved' || lower(r.action) === 'accepted') ? 'ok' : '';
  return r.action ? `<span class="flag ${cls}">${esc(r.action)}</span>` : '-';
}

function barTable(caption, groups, { linkFn, first = 'Group' } = {}) {
  if (!groups.length) return `<p class="empty">No rows match the filters.</p>`;
  const maxN = Math.max(...groups.map((g) => g.count), 1);
  const maxC = Math.max(...groups.map((g) => g.c), 1);
  return `<div class="table-wrap"><table>
    <caption>${esc(caption)}</caption>
    <thead><tr><th scope="col">${esc(first)}</th><th scope="col" class="num">Items</th><th scope="col"><span class="sr">Items bar</span></th><th scope="col" class="num">This-action $</th><th scope="col"><span class="sr">Dollars bar</span></th></tr></thead>
    <tbody>${groups.map((g) => `<tr>
      <th scope="row" style="font-weight:500">${linkFn ? linkFn(g) : groupLabel(g.key)}</th>
      <td class="num">${num(g.count)}</td>
      <td class="bar-cell" aria-hidden="true"><div class="bar" style="width:${(g.count / maxN) * 100}%"></div></td>
      <td class="num">${moneyC(g.c)}</td>
      <td class="bar-cell" aria-hidden="true"><div class="bar alt" style="width:${(Math.max(g.c, 0) / maxC) * 100}%"></div></td>
    </tr>`).join('')}</tbody></table></div>`;
}

function options(values, current, allLabel) {
  const uniq = [...new Set(values.map((v) => (isBlank(v) ? BLANK : v)))];
  uniq.sort((a, b) => (a === BLANK) - (b === BLANK) || String(a).localeCompare(String(b)));
  return `<option value="">${esc(allLabel)}</option>` + uniq.map((v) =>
    `<option value="${esc(v)}"${v === current ? ' selected' : ''}>${v === BLANK ? '- (blank)' : esc(v)}</option>`).join('');
}
function selectField(id, label, param, values, p, allLabel = 'All') {
  return `<div class="field"><label for="${id}">${esc(label)}</label>
    <select id="${id}" data-param="${param}">${options(values, p.get(param) || '', allLabel)}</select></div>`;
}

// ---------- tables ----------
const EXPLORER_COLS = [
  { key: 'meeting', type: 'date', cls: 'nowrap' },
  { key: 'item', type: 'item', cls: 'nowrap' },
  { key: 'agency', type: 'text' },
  { key: 'description', type: 'text', cls: 'desc' },
  { key: 'vendor', type: 'text' },
  { key: 'method', type: 'text' },
  { key: 'kind', type: 'text' },
  { key: 'termStart', type: 'date', cls: 'nowrap' },
  { key: 'termEnd', type: 'date', cls: 'nowrap' },
  { key: 'amount', type: 'money', cls: 'num' },
  { key: 'total', type: 'money', cls: 'num' },
  { key: 'action', type: 'action' },
  { key: 'relevance', type: 'text' },
  { key: 'unverified', type: 'unverified' },
];
const FIELD_TYPES = {
  meeting: 'date', termStart: 'date', termEnd: 'date', watch: 'date',
  amount: 'money', total: 'money', mbe: 'pct', vsbe: 'pct',
  agendaPdf: 'url', summaryPdf: 'url', item: 'item', action: 'action', unverified: 'unverified',
};
function allColumns() {
  return DATA.meta.headers.map((h) => {
    const key = Object.keys(DATA.columns).find((k) => DATA.columns[k] === h);
    if (key) return { key, type: FIELD_TYPES[key] || 'text', cls: key === 'description' ? 'desc' : ['amount', 'total', 'mbe', 'vsbe'].includes(key) ? 'num' : '' };
    return { key: 'extra:' + h, label: h, type: 'text' };
  }).filter((c) => c.label !== '');
}
function cellValue(r, c) {
  if (c.key.startsWith('extra:')) return r.extra ? r.extra[c.key.slice(6)] : null;
  return r[c.key];
}
function renderCell(r, c) {
  const v = cellValue(r, c);
  switch (c.type) {
    case 'date': return fdate(v);
    case 'money': return c.key === 'amount' ? amountCell(r) : money(v);
    case 'pct': return pct(v);
    case 'item': return itemBtn(r);
    case 'action': return actionCell(r);
    case 'unverified': return unverifiedCell(r);
    case 'url': return safeUrl(v) ? pdfLink(v, null, 'PDF') : dash(v);
    default: return dash(v);
  }
}
function compare(a, b, c) {
  const va = cellValue(a, c), vb = cellValue(b, c);
  const ba = isBlank(va), bb = isBlank(vb);
  if (ba || bb) return ba === bb ? 0 : ba ? 1 : -1;
  if (typeof va === 'number' && typeof vb === 'number') return va - vb;
  return String(va).localeCompare(String(vb), 'en', { numeric: true, sensitivity: 'base' });
}
function sortRows(rows, cols, p) {
  const key = p.get('sort');
  const c = cols.find((x) => x.key === key);
  if (!c) return rows;
  const dir = p.get('dir') === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => {
    const ba = isBlank(cellValue(a, c)), bb = isBlank(cellValue(b, c));
    if (ba || bb) return ba === bb ? 0 : ba ? 1 : -1; // blanks always last
    return dir * compare(a, b, c) || a.id - b.id;
  });
}
function dataTable(rows, cols, p, { caption = '', sortable = true } = {}) {
  if (!rows.length) return `<p class="empty">No rows match the filters.</p>`;
  const sortKey = p.get('sort');
  const dir = p.get('dir') === 'desc' ? 'descending' : 'ascending';
  const head = cols.map((c) => {
    const label = c.label || col(c.key, c.key);
    const active = sortKey === c.key;
    const aria = active ? ` aria-sort="${dir}"` : '';
    const arrow = active ? (dir === 'ascending' ? '▲' : '▼') : '<span aria-hidden="true" class="muted">↕</span>';
    const inner = sortable ? `<button type="button" class="sort" data-sort="${esc(c.key)}">${esc(label)} ${arrow}</button>` : esc(label);
    return `<th scope="col" class="${c.cls === 'num' ? 'num' : ''}"${aria}>${inner}</th>`;
  }).join('');
  const body = rows.map((r) => `<tr>${cols.map((c) => `<td class="${c.cls || ''}">${renderCell(r, c)}</td>`).join('')}</tr>`).join('');
  return `<div class="table-wrap"><table>${caption ? `<caption>${esc(caption)}</caption>` : ''}<thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

// ---------- views ----------
function viewSummary(rows) {
  const t = totals(rows);
  const high = rows.filter((r) => lower(r.relevance) === 'high');
  const actions = groupBy(rows, (r) => lower(r.action));
  const order = ['approved', 'withdrawn', 'accepted'];
  actions.sort((a, b) => {
    const ia = order.indexOf(a.key), ib = order.indexOf(b.key);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || b.count - a.count;
  });
  const actionCards = actions.map((g) => {
    const spellings = groupBy(g.rows, (r) => r.action);
    const label = g.key === BLANK ? '- (blank)' : (spellings.sort(byCountThenAmt)[0].key);
    const sub = spellings.length > 1
      ? 'Written as ' + spellings.map((s) => `"${esc(s.key)}" (${s.count})`).join(', ')
      : `${moneyC(g.c)} this-action`;
    return `<div class="card"><div class="k">BPW action: ${g.key === BLANK ? '- (blank)' : esc(label)}</div><div class="v">${num(g.count)}</div><div class="s">${sub}</div></div>`;
  }).join('');
  const noAmt = t.n - t.withAmt;
  return `<h1>Summary</h1>
    ${totalsStrip(rows)}
    <div class="cards">
      <div class="card"><div class="k">Items (rows)</div><div class="v">${num(t.n)}</div><div class="s">${num(t.withAmt)} with an amount, ${num(noAmt)} blank</div></div>
      <div class="card"><div class="k">Total this-action amount</div><div class="v">${moneyC(t.c)}</div><div class="s">Sum of every row, as in the file</div></div>
      <div class="card"><div class="k">Excluding withdrawn rows</div><div class="v">${moneyC(t.cnw)}</div><div class="s">${num(t.nw)} rows; avoids counting re-filed items twice</div></div>
      <div class="card"><div class="k">High-relevance items</div><div class="v">${num(high.length)}</div><div class="s">${moneyC(totals(high).c)} this-action</div></div>
      ${actionCards}
    </div>
    <div class="note"><strong>How totals are counted.</strong> Each row is counted once, at its own "${esc(col('amount'))}" value. Multi-award items are logged as one row per sub-item, each with only that sub-item's amount, so adding rows does not repeat an item total. A row that names several vendors is still one row, so its amount is counted once. Blank amounts add nothing and are not estimated. Three withdrawn items were re-filed at a later meeting and appear twice in the file (once withdrawn, once approved), so the "Excluding withdrawn rows" figure is the one to use for value acted on; the plain file total is shown for checking against the spreadsheet. Amounts marked <span class="derived">&dagger;</span> were not found as typed in the agenda (the Auto-check column) and may be derived.</div>
    <div class="grid2">
      <div class="panel">${barTable('Items and dollars by relevance', groupBy(rows, (r) => r.relevance).sort((a, b) => relOrder(a.key) - relOrder(b.key)), { first: col('relevance') })}</div>
      <div class="panel">${barTable('Items and dollars by meeting', groupBy(rows, (r) => r.meeting).sort((a, b) => String(a.key).localeCompare(String(b.key))).map((g) => ({ ...g, keyLabel: fdate(g.key) })), { first: col('meeting'), linkFn: (g) => esc(fdate(g.key)) })}</div>
    </div>`;
}
function relOrder(k) { const i = ['high', 'medium', 'low'].indexOf(lower(k)); return i < 0 ? 9 : i; }

function viewMeetings(rows, p) {
  const groups = groupBy(rows, (r) => r.meeting).sort((a, b) => String(a.key).localeCompare(String(b.key)));
  let meetingTable = '<p class="empty">The file has no Meetings tab.</p>';
  if (DATA.meetings) {
    const M = DATA.meetings;
    const rowsLoggedIdx = M.headers.findIndex((h) => /rows logged/i.test(h));
    const logCounts = groupBy(ROWS, (r) => r.meeting);
    const fmtCell = (h, v, i) => {
      if (i === 0 && /date/i.test(h)) return fdate(v);
      if (safeUrl(v)) return pdfLink(v, null, /summary/i.test(h) ? 'Summary PDF' : 'Agenda PDF');
      return typeof v === 'number' ? num(v) : dash(v);
    };
    const body = M.rows.map((r) => {
      const inLog = logCounts.find((g) => g.key === r[0]);
      const n = inLog ? inLog.count : 0;
      const c = inLog ? inLog.c : 0;
      const match = rowsLoggedIdx >= 0 ? (r[rowsLoggedIdx] === n ? '<span class="flag ok">matches</span>' : '<span class="flag bad">differs</span>') : '';
      return `<tr>${r.map((v, i) => `<td class="${typeof v === 'number' ? 'num' : ''}">${fmtCell(M.headers[i], v, i)}</td>`).join('')}<td class="num">${num(n)} ${match}</td><td class="num">${moneyC(c)}</td></tr>`;
    }).join('');
    const tr = M.totalRow;
    const foot = tr ? `<tr>${tr.map((v, i) => `<td class="${typeof v === 'number' ? 'num' : ''}"><strong>${i === 0 ? esc(v) : typeof v === 'number' ? num(v) : dash(v)}</strong></td>`).join('')}<td class="num"><strong>${num(ROWS.length)}</strong></td><td class="num"><strong>${moneyC(totals(ROWS).c)}</strong></td></tr>` : '';
    meetingTable = `<div class="table-wrap"><table><caption>Per-meeting counts from the "${esc(M.sheet)}" tab, as written (global filters do not apply)</caption>
      <thead><tr>${M.headers.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}<th scope="col" class="num">Rows in log (counted here)</th><th scope="col" class="num">This-action $ (all rows)</th></tr></thead>
      <tbody>${body}${foot}</tbody></table></div>`;
  }
  return `<h1>By Meeting</h1>${totalsStrip(rows)}
    ${barTable('Items and this-action dollars per meeting date (filtered)', groups, { first: col('meeting'), linkFn: (g) => g.key === BLANK ? groupLabel(g.key) : esc(fdate(g.key)) })}
    <h2>Meeting counts</h2>${meetingTable}`;
}

function viewAgencies(rows) {
  const groups = groupBy(rows, (r) => r.agency);
  const link = (g) => g.key === BLANK ? groupLabel(g.key) : `<a href="${esc(withGlobal('explorer', 'all', { ag: g.key }))}">${esc(g.key)}</a>`;
  return `<h1>By Agency</h1>${totalsStrip(rows)}
    <p class="lead">Agencies are grouped exactly as written in the file (for example "MDOT / MTA" and "MDOT / MVA" are separate). Select an agency to open its rows.</p>
    <div class="grid2">
      <div class="panel">${barTable('Top 15 agencies by number of items', [...groups].sort(byCountThenAmt).slice(0, 15), { first: col('agency'), linkFn: link })}</div>
      <div class="panel">${barTable('Top 15 agencies by this-action dollars', [...groups].sort(byAmtThenCount).slice(0, 15), { first: col('agency'), linkFn: link })}</div>
    </div>
    <details><summary><h2 style="display:inline">All ${groups.length} agencies</h2></summary>
      ${barTable('All agencies by number of items', [...groups].sort(byCountThenAmt), { first: col('agency'), linkFn: link })}
    </details>`;
}

function viewAreas(rows) {
  const areas = groupBy(rows, (r) => r.area).sort(byCountThenAmt);
  const rels = groupBy(rows, (r) => r.relevance).sort((a, b) => relOrder(a.key) - relOrder(b.key));
  const relKeys = rels.map((g) => g.key);
  const cross = `<div class="table-wrap"><table><caption>Items by practice area and relevance</caption>
    <thead><tr><th scope="col">${esc(col('area'))}</th>${relKeys.map((k) => `<th scope="col" class="num">${k === BLANK ? '- (blank)' : esc(k)}</th>`).join('')}<th scope="col" class="num">Total</th></tr></thead>
    <tbody>${areas.map((a) => `<tr><th scope="row" style="font-weight:500">${groupLabel(a.key)}</th>${relKeys.map((k) => `<td class="num">${a.rows.filter((r) => (isBlank(r.relevance) ? BLANK : r.relevance) === k).length || '-'}</td>`).join('')}<td class="num">${a.count}</td></tr>`).join('')}</tbody></table></div>`;
  return `<h1>By Practice Area</h1>${totalsStrip(rows)}
    <p class="lead">Practice areas are shown as written in the "${esc(col('area'))}" column. Combined labels such as "Consulting / Cyber" are kept as one group, so each row is counted once. Relevance is an analyst judgment, not a BPW field.</p>
    <div class="grid2">
      <div class="panel">${barTable('Items and dollars by practice area', areas, { first: col('area'), linkFn: (g) => g.key === BLANK ? groupLabel(g.key) : `<a href="${esc(withGlobal('explorer', 'all', { ar: g.key }))}">${esc(g.key)}</a>` })}</div>
      <div class="panel">${barTable('Items and dollars by relevance', rels, { first: col('relevance') })}</div>
    </div>
    <h2>Practice area by relevance</h2>${cross}`;
}

function withGlobal(main, sub, extra = {}) {
  const g = globalParams(parseHash().p);
  for (const [k, v] of Object.entries(extra)) g.set(k, v);
  return hashFor(main, sub, g);
}

function explorerToolbar(base, p, { showCols = true } = {}) {
  return `<div class="toolbar" role="search" aria-label="Contract filters">
    <div class="field"><label for="f-q">Search</label><input id="f-q" type="search" data-param="q" value="${esc(p.get('q') || '')}" placeholder="Words in any column"></div>
    ${selectField('f-vendor', col('vendor'), 'vendor', base.map((r) => r.vendor), p)}
    ${selectField('f-method', col('method'), 'method', base.map((r) => r.method), p)}
    ${selectField('f-kind', col('kind'), 'kind', base.map((r) => r.kind), p)}
    ${selectField('f-action', col('action'), 'action', base.map((r) => r.action), p)}
    <div class="field"><label for="f-from">Term end from</label><input id="f-from" type="date" data-param="from" value="${esc(p.get('from') || '')}"></div>
    <div class="field"><label for="f-to">Term end to</label><input id="f-to" type="date" data-param="to" value="${esc(p.get('to') || '')}"></div>
    ${showCols ? `<label class="check"><input type="checkbox" id="f-cols" data-toggle="cols" ${p.get('cols') === 'all' ? 'checked' : ''}> Show all columns</label>` : ''}
    <button type="button" class="btn" data-reset="explorer">Clear these filters</button>
    <button type="button" class="btn primary" data-csv>Download filtered rows as CSV</button>
  </div>
  ${(p.get('from') || p.get('to')) ? '<p class="small muted">A term-end date range leaves out rows that have no term end in the file.</p>' : ''}`;
}

let CURRENT_TABLE_ROWS = [];
function viewExplorer(rows, p, { high = false } = {}) {
  const base = high ? rows.filter((r) => lower(r.relevance) === 'high') : rows;
  const filtered = applyExplorer(base, p);
  const cols = p.get('cols') === 'all' ? allColumns() : EXPLORER_COLS;
  const sorted = sortRows(filtered, cols, p);
  CURRENT_TABLE_ROWS = sorted;
  const title = high ? 'High Relevance' : 'All Items';
  const lead = high
    ? `Rows where "${esc(col('relevance'))}" is High. Relevance is an analyst judgment, not a BPW field.`
    : 'Every row in the log. Select a column heading to sort, and an item number to see every field for that row.';
  const cards = high ? `<h2>Item cards</h2>${sorted.length ? `<div class="item-cards">${sorted.map(itemCard).join('')}</div>` : '<p class="empty">No rows match the filters.</p>'}` : '';
  return `<h1>${title}</h1>${totalsStrip(filtered)}
    <p class="lead">${lead} <span class="derived">&dagger;</span> marks an amount the Auto-check could not find as typed in the agenda. Amber tags list the "${esc(col('unverified'))}" for that row.</p>
    ${explorerToolbar(base, p)}
    ${dataTable(sorted, cols, p)}
    ${cards}`;
}
function itemCard(r) {
  return `<article class="item-card">
    <h3>${itemBtn(r)} <span class="muted small">${esc(fdate(r.meeting))}</span> ${actionCell(r)}</h3>
    <div>${dash(r.description)}</div>
    <dl>
      <dt>${esc(col('agency'))}</dt><dd>${dash(r.agency)}</dd>
      <dt>${esc(col('vendor'))}</dt><dd>${dash(r.vendor)}</dd>
      <dt>Term</dt><dd>${fdate(r.termStart)} to ${fdate(r.termEnd)}</dd>
      <dt>${esc(col('amount'))}</dt><dd>${amountCell(r)}</dd>
      <dt>${esc(col('total'))}</dt><dd>${money(r.total)}</dd>
      <dt>Source</dt><dd>${pdfLink(r.agendaPdf, r.agendaPage, `Agenda p.${r.agendaPage ?? '-'}`)} · ${pdfLink(r.summaryPdf, r.summaryPage, `Summary p.${r.summaryPage ?? '-'}`)}</dd>
      ${r.unverified ? `<dt>Unverified</dt><dd>${unverifiedCell(r)}</dd>` : ''}
      ${r.notes ? `<dt>${esc(col('notes'))}</dt><dd class="small">${esc(r.notes)}</dd>` : ''}
    </dl>
  </article>`;
}

function viewVendors(rows, p) {
  const groups = groupBy(rows, (r) => r.vendor);
  const byAmt = p.get('vs') === 'amount';
  groups.sort(byAmt ? byAmtThenCount : byCountThenAmt);
  const maxN = Math.max(...groups.map((g) => g.count), 1);
  const maxC = Math.max(...groups.map((g) => g.c), 1);
  const body = groups.map((g, i) => `<tr>
    <td class="num">${i + 1}</td>
    <th scope="row" style="font-weight:500"><a href="${esc(withGlobal('explorer', 'all', { vendor: g.key }))}">${g.key === BLANK ? '- (blank in file)' : esc(g.key)}</a></th>
    <td class="num">${num(g.count)}</td><td class="bar-cell" aria-hidden="true"><div class="bar" style="width:${(g.count / maxN) * 100}%"></div></td>
    <td class="num">${moneyC(g.c)}</td><td class="bar-cell" aria-hidden="true"><div class="bar alt" style="width:${(Math.max(g.c, 0) / maxC) * 100}%"></div></td>
  </tr>`).join('');
  return `<h1>Vendors</h1>${totalsStrip(rows)}
    <p class="lead">Vendors are grouped exactly as written in the "${esc(col('vendor'))}" column, so the same company can appear under more than one spelling. A row that names several vendors stays one entry, and its amount is counted once. Select a vendor to see its rows.</p>
    <div class="toolbar"><div class="field"><label for="f-vs">Rank by</label><select id="f-vs" data-param="vs">
      <option value="">Number of items</option><option value="amount"${byAmt ? ' selected' : ''}>Total this-action dollars</option></select></div></div>
    ${groups.length ? `<div class="table-wrap"><table><caption>${groups.length} vendors ranked by ${byAmt ? 'this-action dollars' : 'number of items'}</caption>
      <thead><tr><th scope="col" class="num">Rank</th><th scope="col">${esc(col('vendor'))}</th><th scope="col" class="num">Items</th><th scope="col"><span class="sr">Items bar</span></th><th scope="col" class="num">This-action $</th><th scope="col"><span class="sr">Dollars bar</span></th></tr></thead>
      <tbody>${body}</tbody></table></div>` : '<p class="empty">No rows match the filters.</p>'}`;
}

function viewMethods(rows, p) {
  const groups = groupBy(rows, (r) => methodGroup(r.method)).sort(byCountThenAmt);
  const asWritten = groupBy(rows, (r) => r.method).sort(byCountThenAmt);
  const by = p.get('by') === 'agency' ? 'agency' : 'method';
  const mbeGroups = groupBy(rows, (r) => (by === 'agency' ? r.agency : methodGroup(r.method))).sort(byCountThenAmt);
  const stat = (rs, k) => {
    const vals = rs.map((r) => r[k]).filter((v) => v !== null && v !== undefined);
    if (!vals.length) return { n: 0, avg: '-', range: '-' };
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    return { n: vals.length, avg: pct(avg), range: `${pct(Math.min(...vals))} to ${pct(Math.max(...vals))}` };
  };
  const mbeRows = mbeGroups.map((g) => {
    const m = stat(g.rows, 'mbe'), v = stat(g.rows, 'vsbe');
    return `<tr><th scope="row" style="font-weight:500">${groupLabel(g.key)}</th><td class="num">${g.count}</td><td class="num">${m.n}</td><td class="num">${m.avg}</td><td class="num">${m.range}</td><td class="num">${v.n}</td><td class="num">${v.avg}</td><td class="num">${v.range}</td></tr>`;
  }).join('');
  return `<h1>Procurement Methods</h1>${totalsStrip(rows)}
    <p class="lead">The method groups below are assigned by matching words in the "${esc(col('method'))}" text (for example "Sole Source" or "ICPA"). They are a reading aid, not a field in the file; the methods as written are listed further down.</p>
    <div class="grid2">
      <div class="panel">${barTable('Items and dollars by method group', groups, { first: 'Method group (matched from text)' })}</div>
      <div class="panel"><h3>How groups are matched</h3><ul class="small">
        <li><strong>Sole source:</strong> text contains "sole source"</li>
        <li><strong>Cooperative purchase (ICPA):</strong> "ICPA", "intergovernmental cooperative" or "cooperative purchase"</li>
        <li><strong>Task order / master contract:</strong> "task order", "purchase order under master" or "master contract"</li>
        <li><strong>Qualification-based selection:</strong> "qualification based"</li>
        <li><strong>Competitive sealed proposals or bids:</strong> "competitive sealed" or "sealed bid"</li>
        <li><strong>Expedited procurement:</strong> "expedited"</li>
        <li><strong>Original contract (option or modification):</strong> "(original contract)"</li>
        <li><strong>Other:</strong> anything else. The first rule that matches wins, in this order.</li></ul></div>
    </div>
    <h2>MBE and VSBE participation</h2>
    <div class="toolbar"><div class="field"><label for="f-by">Group by</label><select id="f-by" data-param="by">
      <option value="">Method group</option><option value="agency"${by === 'agency' ? ' selected' : ''}>Agency</option></select></div></div>
    <p class="small muted">Averages and ranges use only rows where the file states a percentage; blank cells are left out, not treated as 0%. A stated 0% counts as 0%. Averages are simple (not weighted by dollars).</p>
    <div class="table-wrap"><table><caption>MBE and VSBE goals by ${by === 'agency' ? 'agency' : 'method group'}</caption>
      <thead><tr><th scope="col">${by === 'agency' ? esc(col('agency')) : 'Method group'}</th><th scope="col" class="num">Items</th><th scope="col" class="num">Rows with MBE %</th><th scope="col" class="num">Avg MBE %</th><th scope="col" class="num">MBE % range</th><th scope="col" class="num">Rows with VSBE %</th><th scope="col" class="num">Avg VSBE %</th><th scope="col" class="num">VSBE % range</th></tr></thead>
      <tbody>${mbeRows || '<tr><td colspan="8" class="empty">No rows match the filters.</td></tr>'}</tbody></table></div>
    <h2>Methods as written</h2>
    ${barTable(`${asWritten.length} distinct values of "${col('method')}"`, asWritten, { first: col('method'), linkFn: (g) => `${g.key === BLANK ? groupLabel(g.key) : `<a href="${esc(withGlobal('explorer', 'all', { method: g.key }))}">${esc(g.key)}</a>`} <span class="muted small">(${esc(methodGroup(g.key === BLANK ? '' : g.key) || 'blank')})</span>` })}`;
}

function viewTerms(rows, p) {
  const upcoming = p.get('up') === '1';
  const noWithdrawn = p.get('nw') === '1';
  const withEnd = rows.filter((r) => r.termEnd);
  let list = withEnd.filter((r) => (!upcoming || r.termEnd >= TODAY) && (!noWithdrawn || !isWithdrawn(r)));
  list = [...list].sort((a, b) => a.termEnd.localeCompare(b.termEnd) || a.id - b.id);
  const groups = [];
  for (const r of list) {
    const q = quarterOf(r.termEnd);
    let g = groups[groups.length - 1];
    if (!g || g.key !== q.key) { g = { ...q, rows: [], count: 0, c: 0 }; groups.push(g); }
    g.rows.push(r); g.count++; g.c += cents(r.amount);
  }
  const cols = [
    { key: 'termEnd', type: 'date', cls: 'nowrap' },
    { key: 'watch', type: 'watch', cls: 'nowrap' },
    { key: 'item', type: 'item', cls: 'nowrap' },
    { key: 'meeting', type: 'date', cls: 'nowrap' },
    { key: 'agency', type: 'text' },
    { key: 'description', type: 'text', cls: 'desc' },
    { key: 'vendor', type: 'text' },
    { key: 'amount', type: 'money', cls: 'num' },
    { key: 'total', type: 'money', cls: 'num' },
    { key: 'relevance', type: 'text' },
    { key: 'action', type: 'action' },
  ];
  const cell = (r, c) => {
    if (c.type === 'watch') {
      if (!r.watch) return '-';
      return `${fdate(r.watch)}${r.watch < TODAY ? ' <span class="flag">watch date passed</span>' : ''}`;
    }
    if (c.key === 'termEnd') return `${fdate(r.termEnd)}${r.termEnd < TODAY ? ' <span class="flag bad">ended</span>' : ''}`;
    return renderCell(r, c);
  };
  const table = (rs) => `<div class="table-wrap"><table><thead><tr>${cols.map((c) => `<th scope="col" class="${c.cls === 'num' ? 'num' : ''}">${esc(col(c.key))}</th>`).join('')}</tr></thead>
    <tbody>${rs.map((r) => `<tr>${cols.map((c) => `<td class="${c.cls || ''}">${cell(r, c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const maxN = Math.max(...groups.map((g) => g.count), 1);
  const timeline = groups.length ? `<div class="table-wrap"><table><caption>Term ends by quarter</caption>
    <thead><tr><th scope="col">Quarter</th><th scope="col" class="num">Items</th><th scope="col"><span class="sr">bar</span></th><th scope="col" class="num">This-action $</th></tr></thead>
    <tbody>${groups.map((g) => `<tr><th scope="row" style="font-weight:500"><button type="button" class="linkish" data-scroll="q-${g.key}">${esc(g.label)}</button> <span class="muted small">${esc(g.months)}</span></th><td class="num">${g.count}</td><td class="bar-cell" aria-hidden="true"><div class="bar" style="width:${(g.count / maxN) * 100}%"></div></td><td class="num">${moneyC(g.c)}</td></tr>`).join('')}</tbody></table></div>` : '';
  return `<h1>Term Watch</h1>${totalsStrip(list)}
    <p class="lead">Rows that have a "${esc(col('termEnd'))}" in the file, soonest first, grouped by calendar quarter. "${esc(col('watch'))}" is copied from the file, not recalculated. ${num(rows.length - withEnd.length)} filtered rows have no term end in the file and are not listed here. Today is ${fdate(TODAY)}.</p>
    <div class="toolbar">
      <label class="check"><input type="checkbox" data-toggle="up" ${upcoming ? 'checked' : ''}> Only terms ending on or after today</label>
      <label class="check"><input type="checkbox" data-toggle="nw" ${noWithdrawn ? 'checked' : ''}> Hide withdrawn rows</label>
    </div>
    ${timeline}
    ${groups.map((g) => `<section class="quarter" id="q-${g.key}" tabindex="-1"><h2>${esc(g.label)} <span class="muted small">${esc(g.months)} · ${g.count} items · ${moneyC(g.c)}</span></h2>${table(g.rows)}</section>`).join('') || '<p class="empty">No rows match the filters.</p>'}`;
}

// True when the text names this item number as a whole token. A number right
// after a month name ("Oct 29") is read as a date, not an item number.
function mentionsItem(text, item) {
  if (isBlank(item) || isBlank(text)) return false;
  const re = new RegExp(`(^|[^\\w-])(?<!(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?\\s)${String(item).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-]|\\s*\\()`);
  return re.test(text);
}
function viewWithdrawn(rows) {
  const withdrawn = rows.filter(isWithdrawn);
  const refiledNoted = ROWS.filter((r) => !isWithdrawn(r) && /re-?fil/i.test(`${r.notes || ''} ${r.description || ''}`));
  const pairs = withdrawn.map((w) => {
    const wText = w.notes || '';
    const related = ROWS.filter((r) => r.id !== w.id && !isWithdrawn(r) && (
      (/re-?fil/i.test(`${r.notes || ''} ${r.description || ''}`) && mentionsItem(`${r.notes || ''} ${r.description || ''}`, w.item)) ||
      (/re-?fil/i.test(wText) && r.meeting > w.meeting && mentionsItem(wText, r.item))
    ));
    return { w, related };
  });
  const cols = [
    { key: 'meeting', type: 'date', cls: 'nowrap' }, { key: 'item', type: 'item', cls: 'nowrap' },
    { key: 'agency', type: 'text' }, { key: 'description', type: 'text', cls: 'desc' },
    { key: 'amount', type: 'money', cls: 'num' }, { key: 'total', type: 'money', cls: 'num' },
    { key: 'action', type: 'action' }, { key: 'notes', type: 'text', cls: 'desc' },
  ];
  const tbl = (rs) => `<div class="table-wrap"><table><thead><tr>${cols.map((c) => `<th scope="col" class="${c.cls === 'num' ? 'num' : ''}">${esc(col(c.key))}</th>`).join('')}</tr></thead><tbody>${rs.map((r) => `<tr>${cols.map((c) => `<td class="${c.cls || ''}">${renderCell(r, c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const paired = pairs.filter((x) => x.related.length);
  const unpaired = pairs.filter((x) => !x.related.length);
  return `<h1>Withdrawn &amp; Re-filed</h1>${totalsStrip(withdrawn)}
    <p class="lead">Rows whose "${esc(col('action'))}" is "withdrawn", as written in the Summary. Related rows are found only from the file's own Notes and Description text (a note that names the other item number and says it was re-filed). Nothing here is inferred from amounts or vendors.</p>
    <h2>Withdrawn items with a re-filing noted (${paired.length})</h2>
    ${paired.length ? paired.map(({ w, related }) => `<div class="panel" style="margin-bottom:.8rem"><h3>${esc(w.item)} (${fdate(w.meeting)}) → ${related.map((r) => `${esc(r.item)} (${fdate(r.meeting)})`).join(', ')}</h3>${tbl([w, ...related])}</div>`).join('') : '<p class="empty">None in the current filters.</p>'}
    <h2>Withdrawn with no re-filing noted in the file (${unpaired.length})</h2>
    ${unpaired.length ? tbl(unpaired.map((x) => x.w)) : '<p class="empty">None in the current filters.</p>'}
    <h2>All rows noted as re-filed (${refiledNoted.length})</h2>
    <p class="small muted">Non-withdrawn rows whose Notes or Description mention a re-filing. This list ignores the global filters so the other half of a pair is always visible.</p>
    ${refiledNoted.length ? tbl(refiledNoted) : '<p class="empty">None.</p>'}`;
}

function viewSources(rows, p) {
  const q = lower(p.get('sq'));
  const list = rows.filter((r) => !q || q.split(/\s+/).every((w) => searchText(r).includes(w)));
  const meetingDocs = DATA.meetings ? `<h2>Meeting documents</h2><ul>${DATA.meetings.rows.map((r) => {
    const urls = r.filter((v) => safeUrl(v));
    return `<li>${esc(fdate(r[0]))}: ${urls.map((u) => pdfLink(u, null, /summary/i.test(u) ? 'Summary PDF' : 'Agenda PDF')).join(' · ')}</li>`;
  }).join('')}</ul>` : '';
  const body = list.map((r) => `<tr>
    <td class="nowrap">${fdate(r.meeting)}</td><td class="nowrap">${itemBtn(r)}</td><td>${dash(r.agency)}</td><td class="desc">${dash(r.description)}</td>
    <td class="nowrap">${pdfLink(r.agendaPdf, r.agendaPage, 'Agenda PDF')}</td><td class="num">${dash(r.agendaPage)}</td><td class="num">${dash(r.agendaPrinted)}</td>
    <td class="nowrap">${pdfLink(r.summaryPdf, r.summaryPage, 'Summary PDF')}</td><td class="num">${dash(r.summaryPage)}</td></tr>`).join('');
  return `<h1>Sources</h1>${totalsStrip(list)}
    <p class="lead">Every row's agenda and summary PDF with page numbers. Links open the PDF at the "PDF page" number (the page count in the file, which can differ from the page number printed on the page).</p>
    <div class="toolbar"><div class="field"><label for="f-sq">Search sources</label><input id="f-sq" type="search" data-param="sq" value="${esc(p.get('sq') || '')}" placeholder="Item, agency, words"></div></div>
    ${list.length ? `<div class="table-wrap"><table><caption>${num(list.length)} rows</caption><thead><tr>
      <th scope="col">${esc(col('meeting'))}</th><th scope="col">${esc(col('item'))}</th><th scope="col">${esc(col('agency'))}</th><th scope="col">${esc(col('description'))}</th>
      <th scope="col">${esc(col('agendaPdf'))}</th><th scope="col" class="num">${esc(col('agendaPage'))}</th><th scope="col" class="num">${esc(col('agendaPrinted'))}</th>
      <th scope="col">${esc(col('summaryPdf'))}</th><th scope="col" class="num">${esc(col('summaryPage'))}</th></tr></thead><tbody>${body}</tbody></table></div>` : '<p class="empty">No rows match.</p>'}
    ${meetingDocs}`;
}

function viewAbout() {
  const t = totals(ROWS);
  const m = DATA.meta;
  const generated = new Date(m.generatedAt);
  return `<h1>About This Data</h1>
    <div class="panel">
      <ul>
        <li>The data comes from public Maryland Board of Public Works (BPW) agendas and summaries.</li>
        <li>The BPW action is copied from the post-meeting Summary, exactly as it is written there.</li>
        <li>Relevance is an analyst judgment, not a BPW field.</li>
        <li>Cells left blank were not clearly readable in the source and should be checked against the PDF. Blank cells show as "-" and are never estimated or filled in.</li>
        <li>The "${esc(col('unverified', 'Fields unverified'))}" and "${esc(col('autoCheck', 'Auto-check'))}" columns show which values still need checking. Amounts the Auto-check could not find as typed are marked <span class="derived">&dagger;</span>.</li>
      </ul>
    </div>
    <h2>How the dashboard counts</h2>
    <div class="panel small"><ul>
      <li>Each row counts once, at its own "${esc(col('amount'))}" value. Multi-award items are logged one row per sub-item, each with only its own amount, so totals never repeat an item total. A row that names several vendors is one row and is counted once.</li>
      <li>"Excluding withdrawn rows" leaves out every row whose BPW action is "withdrawn". This avoids counting an item twice when it was withdrawn and re-filed later.</li>
      <li>Counts by BPW action group spellings that differ only in capital letters (for example "Approved" and "approved"); the cards show each spelling, and tables show the action exactly as written.</li>
      <li>Currency is shown as $#,##0 (rounded to the dollar) and dates as MM/DD/YYYY. Totals are added in cents before rounding.</li>
    </ul></div>
    <h2>This data file</h2>
    <div class="panel small"><ul>
      <li>Source file: ${esc(m.source)} (${esc(m.sourceType)}); tabs read: ${esc(m.sheets.join(', '))}</li>
      <li>Converted: ${esc(fdate(generated.toISOString().slice(0, 10)))} ${esc(generated.toISOString().slice(11, 16))} UTC</li>
      <li>Rows in "${esc(m.logSheet)}": <strong>${num(t.n)}</strong></li>
      <li>Total of "${esc(col('amount'))}": <strong>${moneyC(t.c)}</strong> (exact: ${esc(m.amountSum.toLocaleString('en-US', { style: 'currency', currency: 'USD' }))})</li>
      <li>Excluding withdrawn rows: ${num(t.nw)} rows, ${moneyC(t.cnw)}</li>
    </ul></div>
    ${DATA.notes.length ? `<h2>From the workbook's Notes tab</h2><div class="panel small">${DATA.notes.map((n) => `<p>${esc(n)}</p>`).join('')}</div>` : ''}`;
}

// ---------- detail dialog ----------
function openDetail(id) {
  const r = BY_ID.get(Number(id));
  if (!r) return;
  const dlg = document.getElementById('detail');
  document.getElementById('detail-title').textContent = `Item ${r.item ?? '-'} · ${fdate(r.meeting)}`;
  const rowsHtml = allColumns().map((c) => {
    let v;
    if (c.key === 'agendaPdf') v = pdfLink(r.agendaPdf, r.agendaPage, r.agendaPdf || '-');
    else if (c.key === 'summaryPdf') v = pdfLink(r.summaryPdf, r.summaryPage, r.summaryPdf || '-');
    else if (c.type === 'item') v = dash(r.item);
    else v = renderCell(r, c);
    return `<tr><th scope="row">${esc(c.label || col(c.key))}</th><td>${v}</td></tr>`;
  }).join('');
  document.getElementById('detail-body').innerHTML = `<table>${rowsHtml}</table>`;
  dlg.showModal();
}

// ---------- CSV ----------
function csvDownload() {
  const cols = allColumns();
  const escCsv = (v) => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s) && typeof v === 'string') s = "'" + s;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [cols.map((c) => escCsv(c.label || col(c.key))).join(',')];
  for (const r of CURRENT_TABLE_ROWS) {
    lines.push(cols.map((c) => {
      const v = cellValue(r, c);
      return escCsv(c.type === 'date' ? (v ? fdate(v) : '') : v);
    }).join(','));
  }
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `bpw-filtered-rows-${TODAY}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- chrome: tabs and global filters ----------
function renderChrome(route) {
  const g = globalParams(route.p);
  document.getElementById('main-tabs').innerHTML = TABS.map((t) =>
    `<a href="${esc(hashFor(t.id, t.subs[0].id, g))}"${t.id === route.main ? ' aria-current="page"' : ''}>${esc(t.label)}</a>`).join('');
  const tab = TABS.find((t) => t.id === route.main);
  document.getElementById('sub-tabs').innerHTML = tab.subs.map((s) =>
    `<a href="${esc(hashFor(tab.id, s.id, g))}"${s.id === route.sub ? ' aria-current="page"' : ''}>${esc(s.label)}</a>`).join('');
  const p = route.p;
  const meetingOpts = `<option value="">All meetings</option>` + [...new Set(ROWS.map((r) => r.meeting).filter(Boolean))].sort()
    .map((d) => `<option value="${d}"${p.get('m') === d ? ' selected' : ''}>${fdate(d)}</option>`).join('');
  const active = GLOBAL_PARAMS.some((k) => p.get(k));
  document.getElementById('filters').innerHTML = `
    <div class="field"><label for="g-m">${esc(col('meeting'))}</label><select id="g-m" data-param="m">${meetingOpts}</select></div>
    ${selectField('g-ag', col('agency'), 'ag', ROWS.map((r) => r.agency), p, 'All agencies')}
    ${selectField('g-ar', col('area'), 'ar', ROWS.map((r) => r.area), p, 'All practice areas')}
    ${selectField('g-rel', col('relevance'), 'rel', ROWS.map((r) => r.relevance), p, 'All relevance')}
    ${active ? '<button type="button" class="btn" data-reset="global">Clear filters</button>' : ''}
    <span class="small muted">${active ? 'Filters apply to every tab.' : 'These filters apply to every tab.'}</span>`;
}

const VIEWS = {
  'overview/summary': (rows) => viewSummary(rows),
  'overview/meetings': viewMeetings,
  'overview/agencies': viewAgencies,
  'overview/areas': viewAreas,
  'explorer/all': (rows, p) => viewExplorer(rows, p),
  'explorer/high': (rows, p) => viewExplorer(rows, p, { high: true }),
  'explorer/vendors': viewVendors,
  'explorer/methods': viewMethods,
  'watch/terms': viewTerms,
  'watch/withdrawn': viewWithdrawn,
  'watch/sources': viewSources,
  'watch/about': () => viewAbout(),
};

let lastPath = '';
function render() {
  if (!DATA) return;
  const route = parseHash();
  const path = `${route.main}/${route.sub}`;
  const focusId = document.activeElement && document.activeElement.id;
  const sel = document.activeElement && 'selectionStart' in document.activeElement ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
  renderChrome(route);
  const rows = applyGlobal(ROWS, route.p);
  const main = document.getElementById('main');
  main.innerHTML = VIEWS[path](rows, route.p);
  const tab = TABS.find((t) => t.id === route.main);
  document.title = `${tab.subs.find((s) => s.id === route.sub).label} · ${tab.label} · BPW Tracker`;
  if (focusId && document.getElementById(focusId)) {
    const el = document.getElementById(focusId);
    el.focus();
    if (sel && el.setSelectionRange && sel[0] !== null) { try { el.setSelectionRange(sel[0], sel[1]); } catch (e) { /* not a text field */ } }
  } else if (path !== lastPath && lastPath) {
    main.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  lastPath = path;
  document.getElementById('main-tabs').classList.remove('open');
  document.querySelector('.menu-btn').setAttribute('aria-expanded', 'false');
}

// ---------- events ----------
let debounce;
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.matches('input[type="search"][data-param]')) {
    clearTimeout(debounce);
    debounce = setTimeout(() => setParams({ [el.dataset.param]: el.value }), 200);
  }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.matches('select[data-param], input[type="date"][data-param]')) setParams({ [el.dataset.param]: el.value });
  else if (el.matches('input[data-toggle]')) {
    const k = el.dataset.toggle;
    setParams({ [k]: el.checked ? (k === 'cols' ? 'all' : '1') : null });
  }
});
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-detail],[data-sort],[data-reset],[data-csv],[data-scroll],[data-close],.menu-btn');
  if (!t) return;
  if (t.dataset.detail) openDetail(t.dataset.detail);
  else if (t.dataset.sort) {
    const p = parseHash().p;
    const same = p.get('sort') === t.dataset.sort;
    setParams({ sort: t.dataset.sort, dir: same && p.get('dir') !== 'desc' ? 'desc' : null });
  } else if (t.dataset.reset === 'global') setParams(Object.fromEntries(GLOBAL_PARAMS.map((k) => [k, null])));
  else if (t.dataset.reset === 'explorer') setParams({ q: null, vendor: null, method: null, kind: null, action: null, from: null, to: null });
  else if (t.hasAttribute('data-csv')) csvDownload();
  else if (t.dataset.scroll) { const s = document.getElementById(t.dataset.scroll); if (s) { s.scrollIntoView(); s.focus({ preventScroll: true }); } }
  else if (t.hasAttribute('data-close')) document.getElementById('detail').close();
  else if (t.classList.contains('menu-btn')) {
    const nav = document.getElementById('main-tabs');
    const open = nav.classList.toggle('open');
    t.setAttribute('aria-expanded', String(open));
  }
});
document.getElementById('detail').addEventListener('click', (e) => { if (e.target.id === 'detail') e.target.close(); });
window.addEventListener('hashchange', render);

async function init() {
  try {
    const res = await fetch('data/bpw.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    DATA = await res.json();
    ROWS = DATA.rows;
    BY_ID = new Map(ROWS.map((r) => [r.id, r]));
    if (!location.hash) history.replaceState(null, '', '#/overview/summary');
    render();
  } catch (err) {
    document.getElementById('main').innerHTML = `<p class="loading">Could not load the data file (${esc(err.message)}).</p>`;
  }
}
init();
