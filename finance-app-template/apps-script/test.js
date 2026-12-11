// Runs Code.gs against a fake Google Sheet to check its logic (not Google's data).
const vm = require('vm'), fs = require('fs');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
function world(market, opts = {}) {
  const cells = {}, t = { now: 1e12 }, props = {}, cacheStore = {}; let reads = 0, sets = 0, clears = 0, flushes = 0, sleeps = 0;
  const key = (r, c) => r + ',' + c; let last = 0;
  const sheet = { getLastRow: () => last,
    getRange(r, c, nr = 1, nc = 1) { return {
      getValues() { reads++; const out = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) { const cell = cells[key(r + i, c + j)]; row.push(cell === undefined ? '' : cell.f ? ev(cell, r + i) : cell.v); } out.push(row); } return out; },
      setValues(v) { for (let i = 0; i < v.length; i++) for (let j = 0; j < v[0].length; j++) cells[key(r + i, c + j)] = { v: v[i][j] }; last = Math.max(last, r + v.length - 1); },
      setValue(v) { cells[key(r, c)] = { v }; last = Math.max(last, r); },
      setFormulas(f) { sets++; for (let i = 0; i < f.length; i++) for (let j = 0; j < f[0].length; j++) cells[key(r + i, c + j)] = { f: f[i][j], born: reads }; },
      clearContent() { clears++; for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) delete cells[key(r + i, c + j)]; } }; } };
  function ev(cell, row) { const m = cell.f.match(/GOOGLEFINANCE\(\$A(\d+),"(\w+)"\)/), sym = cells[key(+m[1], 1)].v, attr = m[2];
    if (reads - cell.born < (opts.loadReads === undefined ? 2 : opts.loadReads)) return 'Loading...';
    const d = market[sym]; if (!d) return '#N/A'; const v = d[attr]; return v === undefined ? '#N/A' : v; }
  const ctx = { console, Date: class extends Date { constructor(...a) { a.length ? super(...a) : super(t.now); } static now() { return t.now; } }, JSON, String, Math, Object, Array,
    SpreadsheetApp: { getActive: () => ({ getSheetByName: n => (sheet.created ? sheet : null), insertSheet: n => { sheet.created = true; return sheet; } }), flush: () => { flushes++; } },
    CacheService: { getScriptCache: () => ({ get: k => (cacheStore[k] && cacheStore[k].until > t.now ? cacheStore[k].v : null), put: (k, v, s) => { cacheStore[k] = { v, until: t.now + s * 1000 }; } }) },
    Utilities: { sleep: ms => { sleeps++; t.now += ms; } },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ s, setMimeType() { return this; }, getContent() { return this.s; } }) } };
  vm.createContext(ctx); vm.runInContext(fs.readFileSync(__dirname + '/Code.gs', 'utf8').replace(/const TOKEN = '[^']*';/, "const TOKEN = 'secret';"), ctx);
  const get = (p) => JSON.parse(ctx.doGet({ parameter: p }).getContent());
  return { get, cells, t, stats: () => ({ reads, sets, clears, flushes, sleeps }), last: () => last };
}
const D = (p) => ({ price: p, closeyest: p - 2, high: p + 3, low: p - 3, high52: p + 50, low52: p - 40, volume: 1000, volumeavg: 2000, marketcap: 6.13e12, pe: 21.9, eps: 50, tradetime: new Date(1.0e12), datadelay: 15, currency: 'INR', name: 'X Ltd' });
const market = { 'NSE:INFY': D(1500), 'NSE:TCS': D(3200), 'NSE:ARE&M': D(900) };
let w = world(market);
ok(w.get({ token: 'nope', symbols: 'NSE:INFY' }).error === 'bad token' && w.get({ symbols: 'NSE:INFY' }).error === 'bad token', 'wrong or missing token is refused');
let r = w.get({ token: 'secret', symbols: 'NSE:INFY,NSE:TCS,NSE:ARE&M,NSE:NOPE' });
ok(r.ok && r.quotes['NSE:INFY'].price === 1500 && r.quotes['NSE:TCS'].price === 3200 && r.quotes['NSE:ARE&M'].price === 900, 'prices returned for new symbols after waiting for "Loading..." (slept ' + w.stats().sleeps + 'x)');
ok(w.stats().sleeps >= 1, 'it waited while Google was still loading');
ok(r.quotes['NSE:INFY'].closeyest === 1498 && r.quotes['NSE:INFY'].high52 === 1550 && r.quotes['NSE:INFY'].pe === 21.9 && r.quotes['NSE:INFY'].marketcap === 6.13e12 && r.quotes['NSE:INFY'].datadelay === 15 && r.quotes['NSE:INFY'].name === 'X Ltd' && typeof r.quotes['NSE:INFY'].tradetime === 'string', 'all attributes carried (previous close, 52-week, P/E, market cap, delay, name, trade time as text)');
ok(/not found on Google Finance/.test(r.quotes['NSE:NOPE'].error) && r.quotes['NSE:INFY'].error === undefined, 'unknown ticker gets its own clear error');
ok(w.cells['2,2'].f === '=GOOGLEFINANCE($A2,"price")' && w.cells['3,1'].v === 'NSE:TCS', 'formulas written per row: ' + w.cells['2,2'].f);
const rows = w.last(); r = w.get({ token: 'secret', symbols: 'NSE:TCS,NSE:INFY' });
ok(w.last() === rows && r.quotes['NSE:TCS'].price === 3200, 'asking again reuses the same rows (no duplicates): ' + rows + ' rows');
const sets0 = w.stats().sets; w.get({ token: 'secret', symbols: 'NSE:INFY' }); ok(w.stats().sets === sets0, 'within 2 minutes no recalculation is forced');
w.t.now += 121000; w.get({ token: 'secret', symbols: 'NSE:INFY' }); ok(w.stats().sets === sets0 + 1 && w.stats().clears >= 2, 'after 2 minutes the rows are recalculated (cleared and rewritten) for fresh values');
// a new stock added later
r = w.get({ token: 'secret', symbols: 'NSE:INFY,NSE:NEWSTK' }); ok(w.last() === rows + 1 && r.quotes['NSE:NEWSTK'].error && w.cells[(rows + 1) + ',1'].v === 'NSE:NEWSTK', 'a stock added later gets a new row');
market['NSE:NEWSTK'] = D(100); w.t.now += 121000; r = w.get({ token: 'secret', symbols: 'NSE:NEWSTK' }); ok(r.quotes['NSE:NEWSTK'].price === 100, 'and is priced once Google knows it');
// never finishes loading
const slow = world(market, { loadReads: 9999 }); r = slow.get({ token: 'secret', symbols: 'NSE:INFY' });
ok(/still loading/.test(r.quotes['NSE:INFY'].error) && slow.t.now - 1e12 <= 27000, 'gives up after ~25 s with "still loading" instead of hanging');
// no params / empty
w = world(market); r = w.get({ token: 'secret' }); ok(r.ok && Object.keys(r.quotes).length === 0, 'empty request is fine');
const dflt = vm.createContext({ ContentService: { MimeType: {}, createTextOutput: s => ({ s, setMimeType() { return this; }, getContent() { return this.s; } }) }, JSON, String }); vm.runInContext(fs.readFileSync(__dirname + '/Code.gs', 'utf8').replace(/const TOKEN = '[^']*';/, "const TOKEN = 'PUT-A-LONG-RANDOM-TEXT-HERE';"), dflt);
ok(/Set TOKEN/.test(JSON.parse(dflt.doGet({ parameter: { token: 'x' } }).getContent()).error), 'refuses to run until you change the placeholder TOKEN');
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
