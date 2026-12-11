'use strict';
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const mock = require('./mock.js');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const get = (port, p, opt = {}) => new Promise((res, rej) => { const r = http.request({ port, path: p, method: opt.method || 'GET', headers: opt.headers }, x => { let b = ''; x.on('data', d => b += d); x.on('end', () => res({ code: x.statusCode, body: b })); }); r.on('error', rej); if (opt.body) r.write(opt.body); r.end(); });
(async () => {
  const up = mock.server().listen(0), upPort = up.address().port, dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fin-'));
  fs.copyFileSync(path.join(__dirname, '..', 'config.json'), path.join(dataDir, 'config.test.json'));
  Object.assign(process.env, { YAHOO_BASE: `http://127.0.0.1:${upPort}`, GOLD_URL: `http://127.0.0.1:${upPort}/gold`, NEWS_BASE: `http://127.0.0.1:${upPort}`, GOOGLE_BASE: `http://127.0.0.1:${upPort}`, DATA_DIR: dataDir, CONFIG_PATH: path.join(dataDir, 'config.test.json'), RETRY_MS: '30', PACE_MS: '0', FALLBACK_YAHOO: '0' });
  const app = require('../server.js'), srv = app.server.listen(0), P = srv.address().port, J = async (p, o) => { const r = await get(P, p, o); let j = null; try { j = JSON.parse(r.body); } catch (e) {} return { code: r.code, j, body: r.body }; };
  ok((await J('/api/health')).j.ok === true, 'health check');
  // gold
  let g = await J('/api/gold');
  ok(g.j.price === 13135 && g.j.price24 === 14329 && g.j.asOf === 'Dec 4, 2026', '22K gold parsed: ₹' + g.j.price + '/g, 24K ' + g.j.price24 + ', page dated ' + g.j.asOf);
  await J('/api/gold'); ok(mock.hits.gold === 1, 'gold page fetched once, second call served from cache');
  ok(app.parseGold('<p>x ₹13,135 per gram for 22 karat gold</p>').price === 13135 && app.parseGold('<a>22k Gold ₹ 13,200/gm</a>').price === 13200, 'gold parser fallbacks work (sentence, ticker)');
  let bad = false; try { app.parseGold('<p>nothing here</p>'); } catch (e) { bad = /Could not read/.test(e.message); } ok(bad, 'layout change gives a clear error instead of a wrong number');
  // quotes (Google Finance)
  const q = await J('/api/quotes?symbols=' + encodeURIComponent('HDFCBANK,ARE&M,NSE:INFY,GOLD,NAVI,BADSYM,BLOCKED1'));
  const Q = q.j.quotes, pr = mock.price;
  ok(Math.abs(Q.HDFCBANK.price - pr('HDFCBANK')) < 0.01 && Q.HDFCBANK.name === 'HDFCBANK Ltd' && Q.HDFCBANK.source === 'google', 'NSE share priced from Google Finance: HDFCBANK ₹' + Q.HDFCBANK.price);
  ok(Math.abs(Q.HDFCBANK.prevClose - (pr('HDFCBANK') - 2)) < 0.01 && Q.HDFCBANK.dayLow < Q.HDFCBANK.dayHigh && Q.HDFCBANK.low52 < Q.HDFCBANK.high52 && Q.HDFCBANK.marketCap === '6.13T' && Q.HDFCBANK.pe === 21.92 && Q.HDFCBANK.dividendYield === 3.04 && Q.HDFCBANK.avgVolume === '369.39K', 'stats read: previous close, day range, 52-week range, market cap, P/E, dividend yield, avg volume');
  ok(mock.hits.gtickers.includes('HDFCBANK:NSE') && mock.hits.gtickers.includes('ARE&M:NSE') && mock.hits.gtickers.includes('INFY:NSE') && !mock.hits.symbols.some(x => /^(HDFCBANK|ARE|INFY)/.test(x)), 'tickers sent as SYMBOL:NSE (incl. ARE&M and NSE: prefix), Yahoo not used: ' + mock.hits.gtickers.join(','));
  ok(Math.abs(Q['ARE&M'].price - pr('ARE&M')) < 0.01, 'symbol with & works');
  ok(Q.GOLD.price === 13135 && Q.GOLD.asOf === 'Dec 4, 2026', 'GOLD holding uses the 22K Chennai rate');
  ok(Q.NAVI.error && !mock.hits.gtickers.includes('NAVI:NSE'), 'NAVI bond is never fetched');
  ok(/No price on the Google Finance page for BADSYM:NSE/.test(Q.BADSYM.error), 'unknown symbol: clear error for that symbol only');
  ok(/verification/.test(Q.BLOCKED1.error), 'Google block page gives a clear message');
  // resilience: retry after a 429, clear reason when it keeps failing, Yahoo fallback only when enabled
  const rlq = await J('/api/quotes?symbols=RLTEST1'); ok(rlq.j.quotes.RLTEST1.price > 0, 'a one-off HTTP 429 from Google is retried and succeeds');
  const a4 = await J('/api/quotes?symbols=ALWAYS429'); ok(/HTTP 429.*rate-limited/.test(a4.j.quotes.ALWAYS429.error), 'persistent 429 gives a clear reason: ' + a4.j.quotes.ALWAYS429.error);
  const ng = await J('/api/quotes?symbols=NOGOOG1'); ok(ng.j.quotes.NOGOOG1.error && !mock.hits.symbols.includes('NOGOOG1.NS'), 'Google-only mode: no Yahoo call when Google has no price');
  process.env.FALLBACK_YAHOO = '1'; const fb = await J('/api/quotes?symbols=NOGOOG2,ALWAYS429X'); process.env.FALLBACK_YAHOO = '0';
  ok(fb.j.quotes.NOGOOG2.price > 0 && fb.j.quotes.NOGOOG2.source === 'yahoo', 'with fallback on, a share Google cannot price is filled from Yahoo (source: yahoo)');
  const before = mock.hits.google; await J('/api/quotes?symbols=HDFCBANK,INFY'); ok(mock.hits.google === before, 'repeat request within 2 minutes uses the cache');
  const many = Array.from({ length: 60 }, (_, i) => 'STK' + i).join(','); const m = await J('/api/quotes?symbols=' + many); ok(Object.values(m.j.quotes).filter(x => x.price > 0).length === 60, '60 holdings priced in one call');
  for (const v of ['class', 'text']) { process.env.MOCK_VARIANT = v; const x = await J('/api/quotes?symbols=VAR' + v.toUpperCase()); ok(Math.abs(x.j.quotes['VAR' + v.toUpperCase()].price - pr('VAR' + v.toUpperCase())) < 0.01, 'layout fallback "' + v + '" still finds the price'); }
  delete process.env.MOCK_VARIANT;
  ok(app.parseGoogle('<div data-last-price="1479.7" data-currency-code="INR">x</div>', 'A:NSE').price === 1479.7, 'parser: data-last-price attribute');
  ok(app.gTicker('M&M') === 'M&M:NSE' && app.gTicker('GOLD') === '@gold22', 'ticker mapping');
  // ---- the price must belong to the right ticker (ITC example: GOOGLEFINANCE("NSE:ITC","price") = 302.15) ----
  for (const [v, want] of [['default', 302.15], ['decoy', 302.15], ['attronly', 302.15], ['class', 302.15], ['text', 302.15]]) {
    process.env.MOCK_VARIANT = v === 'default' ? '' : v; const x = await J('/api/quotes?symbols=ITC'); cache_bust();
    ok(x.j.quotes.ITC.price === want, 'ITC = ₹' + want + ' with page layout "' + v + '" (ignores index/related-stock prices): got ' + x.j.quotes.ITC.price);
  }
  function cache_bust() { }
  process.env.MOCK_VARIANT = 'ambiguous'; const am = await J('/api/quotes?symbols=ITCA'); ok(am.j.quotes.ITCA.error && /No price on the Google Finance page/.test(am.j.quotes.ITCA.error), 'several unlabelled prices and no main price → no price rather than a guess');
  process.env.MOCK_VARIANT = 'badrange'; const br = await J('/api/quotes?symbols=ITCB'); ok(/does not fit its own day\/52-week range/.test(br.j.quotes.ITCB.error) && !(br.j.quotes.ITCB.price > 0), 'a price that contradicts the page\'s own ranges is refused: ' + br.j.quotes.ITCB.error.slice(0, 80));
  delete process.env.MOCK_VARIANT;
  const dg = await J('/api/diag?symbol=ITC'); ok(dg.j.formulaEquivalent === '=GOOGLEFINANCE("NSE:ITC","price")' && dg.j.page.chosen.price === 302.15 && dg.j.page.candidates.mainQuotePrice === 302.15 && dg.j.page.candidates.dataLastPriceTags.length >= 1, 'diag page shows the equivalent formula, the candidates and the chosen price');
  ok((await J('/api/diag?symbol=GOLD')).j.note && (await J('/api/diag')).code === 400, 'diag handles gold / missing symbol');
  // ---- settings: save the Google script link from the app ----
  const st0 = await J('/api/settings'); ok(st0.j.scriptConfigured === false && st0.j.tokenSet === true && st0.j.scriptUrl === '', 'settings: no script link yet, private token already set');
  const badU = await J('/api/settings', { method: 'PUT', body: JSON.stringify({ googleScriptUrl: 'https://example.com/x' }) }); ok(badU.code === 400 && /Apps Script web app link/.test(badU.j.error), 'a link that is not a Google Apps Script link is rejected with a clear message');
  const goodU = await J('/api/settings', { method: 'PUT', body: JSON.stringify({ googleScriptUrl: 'https://script.google.com/macros/s/AKfycbxyz/exec' }) });
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.test.json'), 'utf8'));
  ok(goodU.code === 200 && saved.googleScriptUrl === 'https://script.google.com/macros/s/AKfycbxyz/exec' && saved.symbols.GOLD === '@gold22' && (await J('/api/settings')).j.scriptConfigured === true, 'script link saved to config.json (other settings kept) and used at once, no restart');
  ok(fs.existsSync(path.join(dataDir, 'config.test.prev.json')), 'previous config kept as a backup');
  await J('/api/settings', { method: 'PUT', body: JSON.stringify({ googleScriptUrl: '' }) }); ok((await J('/api/settings')).j.scriptConfigured === false, 'link can be removed');
  // ---- Google Finance through the Google Sheet script ----
  const base = `http://127.0.0.1:${upPort}/script`; process.env.GOOGLE_SCRIPT_URL = base; process.env.GOOGLE_SCRIPT_TOKEN = 'tok';
  const gBefore = mock.hits.google, sh0 = mock.hits.script;
  const sg = await J('/api/quotes?symbols=' + encodeURIComponent('S1,S2,ARE&M,NSE:INFY,GOLD,NAVI,BADSYM9,LOADING1'));
  const SQ = sg.j.quotes;
  ok(mock.hits.script === sh0 + 1 && mock.hits.scriptSyms.includes('NSE:ARE&M') && mock.hits.scriptSyms.includes('NSE:INFY'), 'all shares asked in ONE request to the Google Sheet script (NSE:SYMBOL form incl. ARE&M)');
  ok(Math.abs(SQ.S1.price - pr('S1')) < 0.01 && SQ.S1.source === 'google' && SQ.S1.via === 'sheets' && SQ.S1.prevClose === SQ.S1.price - 2 && SQ.S1.pe === 21.92, 'prices + stats come from GOOGLEFINANCE via the script: S1 ₹' + SQ.S1.price);
  ok(SQ.S1.marketCap === '6.13T' && SQ.S1.delayMin === 15 && SQ.S1.high52 > SQ.S1.low52 && SQ.S1.time === '2026-12-04T09:55:00.000Z', 'market cap formatted (6.13T), data delay (15 min) and trade time carried');
  ok(mock.hits.google === gBefore, 'the Google web page is not scraped when the script is set up');
  ok(SQ.GOLD.price === 13135 && SQ.NAVI.error && !mock.hits.scriptSyms.includes('NSE:NAVI') && !mock.hits.scriptSyms.some(x => /GOLD/.test(x)), 'gold still from goodreturns; bond never sent');
  ok(/not found on Google Finance/.test(SQ.BADSYM9.error) && /still loading/.test(SQ.LOADING1.error), 'unknown ticker and "still loading" reported per share');
  const s1 = mock.hits.script; await J('/api/quotes?symbols=S1,S2'); ok(mock.hits.script === s1, 'repeat within 2 minutes uses the cache (no script call)');
  await J('/api/quotes?symbols=S1,BRANDNEW'); ok(mock.hits.script === s1 + 1 && mock.hits.scriptSyms.slice(-1)[0] === 'NSE:BRANDNEW', 'a brand-new stock only asks for the new ticker: NSE:BRANDNEW');
  const rs = await J('/api/research?symbol=S1&range=1y'); ok(rs.j.source === 'google' && rs.j.pe === 21.92 && rs.j.marketCap === '6.13T' && rs.j.series.length > 100, 'research page uses the same Google data (+ Yahoo chart)');
  process.env.GOOGLE_SCRIPT_TOKEN = 'wrong'; await J('/api/quotes?symbols=TOK1'); let tk = (await J('/api/quotes?symbols=TOK1')).j.quotes.TOK1; ok(/rejected the token/.test(tk.error), 'wrong token: ' + tk.error);
  process.env.GOOGLE_SCRIPT_TOKEN = 'tok'; process.env.MOCK_SCRIPT_MODE = 'html'; tk = (await J('/api/quotes?symbols=HTML1')).j.quotes.HTML1; ok(/Web app with access set to "Anyone"/.test(tk.error), 'script not deployed for "Anyone": ' + tk.error); delete process.env.MOCK_SCRIPT_MODE;
  process.env.GOOGLE_SCRIPT_URL = 'http://127.0.0.1:1/none'; tk = (await J('/api/quotes?symbols=DOWN1')).j.quotes.DOWN1; ok(tk.error && !(tk.price > 0), 'script unreachable → clear error, no page scraping by default: ' + tk.error);
  process.env.GOOGLE_PAGE_FALLBACK = '1'; tk = (await J('/api/quotes?symbols=DOWN2')).j.quotes.DOWN2; ok(tk.price > 0 && tk.via === 'page', 'with googlePageFallback on, the web page is used when the script is unreachable'); delete process.env.GOOGLE_PAGE_FALLBACK;
  delete process.env.GOOGLE_SCRIPT_URL; delete process.env.GOOGLE_SCRIPT_TOKEN;
  ok(app.fmtBig(6.13e12) === '6.13T' && app.fmtBig(4.5e9) === '4.5B' && app.fmtBig(0) === null, 'market-cap formatter');
  // research
  const r = await J('/api/research?symbol=INFY&range=1y');
  ok(r.j.symbol === 'INFY' && r.j.ticker === 'INFY:NSE' && r.j.series.length > 100 && r.j.high52 > r.j.low52 && r.j.name === 'INFY Ltd' && r.j.pe === 21.92 && r.j.source === 'google', 'research: Google stats (name, 52w range, P/E) + ' + r.j.series.length + ' chart points');
  ok(r.j.news.length === 2 && r.j.news[0].title === 'Infosys wins big deal & raises outlook' && r.j.news[1].title === 'IT stocks rally' && r.j.news[0].source === 'Mint', 'news parsed (entities and CDATA handled)');
  const nc = await J('/api/research?symbol=NOCHART'); ok(nc.code === 200 && nc.j.series.length === 0 && /No data found/.test(nc.j.chartError) && nc.j.price > 0 && nc.j.pe === 21.92, 'research still shows Google stats when the Yahoo chart is unavailable (chartError reported)');
  ok((await J('/api/research?symbol=GOLD')).code === 502 && (await J('/api/research')).code === 400, 'gold/missing symbol handled');
  ok((await J('/api/research?symbol=INFY&range=bogus')).j.range === '1y', 'bad range falls back to 1y');
  // state
  ok((await J('/api/state')).code === 404, 'no state yet → 404');
  const st = { tx: [{ id: 1 }], hold: [{ s: 'A' }], cats: {} };
  ok((await J('/api/state', { method: 'PUT', body: JSON.stringify(st) })).code === 200, 'save state');
  ok(JSON.stringify((await J('/api/state')).j) === JSON.stringify(st), 'state read back identical');
  ok((await J('/api/state', { method: 'PUT', body: '{bad' })).code === 400 && (await J('/api/state', { method: 'PUT', body: '{"x":1}' })).code === 400, 'invalid state rejected');
  await J('/api/state', { method: 'PUT', body: JSON.stringify(Object.assign({}, st, { tx: [{ id: 2 }] })) });
  ok(fs.existsSync(path.join(dataDir, 'state.prev.json')) && JSON.parse(fs.readFileSync(path.join(dataDir, 'state.prev.json'))).tx[0].id === 1, 'previous save kept as state.prev.json');
  ok(!fs.existsSync(path.join(dataDir, 'state.json.tmp')), 'no temp file left behind');
  // notes
  await J('/api/notes?symbol=infy', { method: 'PUT', body: JSON.stringify({ text: 'watch margins' }) });
  ok((await J('/api/notes?symbol=INFY')).j.text === 'watch margins', 'notes saved per symbol');
  // static
  const idx = await get(P, '/'); ok(idx.code === 200 && /<script src="\/bridge\.js"><\/script>/.test(idx.body) && /Finance &amp; Investments|Finance & Investments/.test(idx.body), 'tracker page served with the live-price bridge attached');
  ok((await get(P, '/research.html')).code === 200 && (await get(P, '/bridge.js')).code === 200, 'research page and bridge served');
  ok((await get(P, '/..%2Fserver.js')).code !== 200 && (await get(P, '/../server.js')).code !== 200, 'path traversal blocked');
  ok((await get(P, '/api/nope')).code === 404, 'unknown API → 404');
  // upstream down → stale / error
  up.close(); srv.close();
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
