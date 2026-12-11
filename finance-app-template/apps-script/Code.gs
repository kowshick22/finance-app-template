/**
 * Google Finance price service for the finance app.
 * Paste this into a Google Sheet (Extensions > Apps Script), set TOKEN, and deploy as a Web app.
 * It uses Google's own GOOGLEFINANCE() function, so any ticker Google Finance knows works,
 * including stocks you add later. Tickers look like NSE:INFY or BOM:500209.
 */
const TOKEN = 'hOx14dkD0ojVF17CPXm79n40Ah0WD7Bb';   // already matches the app's config.json; to change it, change both
const SHEET = 'GF_Prices';                      // helper sheet this script creates and fills
const ATTRS = ['price', 'closeyest', 'high', 'low', 'high52', 'low52', 'volume', 'volumeavg', 'marketcap', 'pe', 'eps', 'tradetime', 'datadelay', 'currency', 'name'];
const MAX_WAIT_MS = 25000;                      // how long to wait for Google to fill new rows
const REFRESH_EVERY_S = 120;                    // force fresh values at most this often

function doGet(e) {
  try {
    const p = (e && e.parameter) || {};
    if (!TOKEN || TOKEN.indexOf('PUT-A-LONG') === 0 /* placeholder not replaced */) return out_({ ok: false, error: 'Set TOKEN in the script first' });
    if (p.token !== TOKEN) return out_({ ok: false, error: 'bad token' });
    const syms = String(p.symbols || '').split(',').map(function (s) { return s.trim(); })
      .filter(function (s, i, a) { return s && a.indexOf(s) === i; }).slice(0, 150);
    return out_({ ok: true, quotes: quotes_(syms), at: new Date().toISOString() });
  } catch (err) { return out_({ ok: false, error: String((err && err.message) || err) }); }
}

/**
 * Receives daily backup POSTs from the Node.js server.
 * Appends rows to per-section tabs in the same Google Sheet.
 * Body: { token, date, tx[], hold[], div[], itx[], emi[], sg[], bud{}, acc[], chk{} }
 */
function doPost(e) {
  try {
    const p = (e && e.parameter) || {};
    let body = {};
    if (e && e.postData && e.postData.contents) {
      try { body = JSON.parse(e.postData.contents); } catch (ex) {}
    }
    const token = p.token || body.token;

    if (!TOKEN || TOKEN.indexOf('PUT-A-LONG') === 0 /* placeholder not replaced */) {
      return out_({ ok: false, error: 'Set TOKEN in the script first' });
    }
    if (token !== TOKEN) return out_({ ok: false, error: 'bad token' });

    const date = body.date || new Date().toISOString().slice(0, 10);
    const ss = SpreadsheetApp.getActive();
    const results = {};

    const sections = [
      { key: 'tx',   header: ['backup_date','id','d','t','c','a','n','ac','fr','to'],   map: it => [date, it.id, it.d, it.t, it.c, it.a, it.n || '', it.ac || '', it.fr || '', it.to || ''] },
      { key: 'hold', header: ['backup_date','id','s','q','p','c','sec','dv','pt','src'], map: it => [date, it.id, it.s, it.q, it.p, it.c, it.sec || '', it.dv || 0, it.pt || '', it.src || ''] },
      { key: 'div',  header: ['backup_date','id','d','s','q','ps','a','k'],             map: it => [date, it.id, it.d, it.s, it.q, it.ps, it.a, it.k] },
      { key: 'itx',  header: ['backup_date','id','d','s','t','q','p','a'],              map: it => [date, it.id, it.d, it.s, it.t, it.q, it.p, it.a] },
      { key: 'emi',  header: ['backup_date','id','n','a','t','p','p0'],                 map: it => [date, it.id, it.n, it.a, it.t, it.p, it.p0] },
      { key: 'sg',   header: ['backup_date','id','n','target','m'],                    map: it => [date, it.id, it.n, it.target, it.m] },
      { key: 'bud',  header: ['backup_date','category','monthlyBudget'],               map: null },
      { key: 'acc',  header: ['backup_date','name'],                                    map: it => [date, it] },
      { key: 'chk',  header: ['backup_date','date','account','balance'],                map: null }
    ];

    for (const sec of sections) {
      const data = body[sec.key];
      if (!data) continue;

      let rows;
      if (sec.key === 'bud') {
        rows = Object.entries(data).map(([cat, b]) => [date, cat, b]);
      } else if (sec.key === 'chk') {
        const bal = data.bal || {};
        rows = Object.entries(bal).map(([ac, b]) => [date, data.d, ac, b]);
      } else if (Array.isArray(data)) {
        rows = data.map(sec.map);
      } else {
        continue;
      }

      if (rows && rows.length > 0) {
        results[sec.key] = appendRowsToTab(ss, sec.key, sec.header, rows);
      }
    }

    return out_({ ok: true, sheets: results, date });
  } catch (err) {
    return out_({ ok: false, error: String((err && err.message) || err) });
  }
}

function appendRowsToTab(ss, tabName, header, rows) {
  let tab = ss.getSheetByName(tabName);
  if (!tab) {
    tab = ss.insertSheet(tabName);
    tab.getRange(1, 1, 1, header.length).setValues([header]);
  } else {
    const firstRow = tab.getRange(1, 1, 1, header.length).getValues()[0];
    const isEmpty = firstRow.every(cell => cell === '');
    if (isEmpty) {
      tab.getRange(1, 1, 1, header.length).setValues([header]);
    }
  }
  const lastRow = tab.getLastRow();
  tab.getRange(lastRow + 1, 1, rows.length, header.length).setValues(rows);
  return rows.length;
}

function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function sheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(SHEET);
  if (!sh) { sh = ss.insertSheet(SHEET); sh.getRange(1, 1, 1, ATTRS.length + 1).setValues([['symbol'].concat(ATTRS)]); }
  return sh;
}

function quotes_(syms) {
  const sh = sheet_(), cache = CacheService.getScriptCache();
  const lastRow = Math.max(sh.getLastRow(), 1), rowOf = {};
  if (lastRow > 1) sh.getRange(2, 1, lastRow - 1, 1).getValues().forEach(function (r, i) { const s = String(r[0]).trim(); if (s && !rowOf[s]) rowOf[s] = i + 2; });
  const fresh = syms.filter(function (s) { return !rowOf[s]; });
  fresh.forEach(function (s, i) { rowOf[s] = lastRow + 1 + i; });
  const endRow = lastRow + fresh.length, force = !cache.get('forced');
  if (fresh.length) sh.getRange(lastRow + 1, 1, fresh.length, 1).setValues(fresh.map(function (s) { return [s]; }));
  if ((fresh.length || force) && endRow > 1) {
    const from = force ? 2 : lastRow + 1;                       // refresh every row now and then; otherwise only the new ones
    const rng = sh.getRange(from, 2, endRow - from + 1, ATTRS.length);
    if (force) rng.clearContent();
    const f = [];
    for (let r = from; r <= endRow; r++) f.push(ATTRS.map(function (a) { return '=GOOGLEFINANCE($A' + r + ',"' + a + '")'; }));
    rng.setFormulas(f);
    SpreadsheetApp.flush();
    if (force) cache.put('forced', '1', REFRESH_EVERY_S);
  }
  const deadline = Date.now() + MAX_WAIT_MS;
  let vals;
  for (;;) {
    vals = endRow > 1 ? sh.getRange(2, 1, endRow - 1, ATTRS.length + 1).getValues() : [];
    const loading = syms.some(function (s) { const row = vals[rowOf[s] - 2]; return row && String(row[1]) === 'Loading...'; });
    if (!loading || Date.now() > deadline) break;
    Utilities.sleep(1500); SpreadsheetApp.flush();
  }
  const out = {};
  syms.forEach(function (s) {
    const row = vals[rowOf[s] - 2] || [], q = {};
    ATTRS.forEach(function (a, i) { let v = row[i + 1]; if (v instanceof Date) v = v.toISOString(); q[a] = (v === '' || v === undefined) ? null : v; });
    if (typeof q.price !== 'number') q.error = String(q.price).indexOf('Load') === 0 ? 'still loading, try again in a minute' : 'not found on Google Finance (check the ticker, e.g. NSE:INFY)';
    out[s] = q;
  });
  return out;
}
