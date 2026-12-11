'use strict';
// Personal finance app server — no dependencies, needs Node 18+ (built-in fetch).
const http = require('http'), fs = require('fs'), path = require('path');
const PORT = +process.env.PORT || 3000, HOST = process.env.HOST || '127.0.0.1';
const YAHOO = process.env.YAHOO_BASE || 'https://query1.finance.yahoo.com';
const GOLD_URL = process.env.GOLD_URL || 'https://www.goodreturns.in/gold-rates/chennai.html';
const NEWS = process.env.NEWS_BASE || 'https://news.google.com';
const GOOGLE = process.env.GOOGLE_BASE || 'https://www.google.com';
const ROOT = __dirname, PUB = path.join(ROOT, 'public');
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const QTTL = (+(process.env.QUOTE_TTL === undefined ? 120 : process.env.QUOTE_TTL)) * 1000, GTTL = (+process.env.GOLD_TTL || 600) * 1000, RTTL = 300 * 1000;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const GHEAD = { 'User-Agent': UA, 'Accept-Language': 'en-IN,en;q=0.9', Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Upgrade-Insecure-Requests': '1', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'none', 'Sec-Fetch-User': '?1', Cookie: 'CONSENT=YES+cb' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const RETRY_MS = +(process.env.RETRY_MS || 1500), PACE_MS = +(process.env.PACE_MS === undefined ? 150 : process.env.PACE_MS);
const useYahooFallback = () => process.env.FALLBACK_YAHOO !== undefined ? process.env.FALLBACK_YAHOO === '1' : !!CONFIG.fallbackToYahoo;
fs.mkdirSync(DATA, { recursive: true });
const CONFIG_FILE = process.env.CONFIG_PATH || path.join(ROOT, 'config.json');
let CONFIG = {}; try { CONFIG = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch (e) {}

// ---------- helpers ----------
const cache = new Map();
async function cached(key, ttl, fn) {
  const c = cache.get(key);
  if (c && Date.now() - c.t < ttl) return c.v;
  try { const v = await fn(); cache.set(key, { t: Date.now(), v }); return v; }
  catch (e) { if (c) return Object.assign({}, c.v, { stale: true }); throw e; }
}
async function fetchText(url, headers, ms = 12000) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { headers, signal: ac.signal, redirect: 'follow' });
    if (!r.ok) {
      const body = await r.text().catch(() => ''); let d = '';
      try { d = JSON.parse(body).chart.error.description; } catch (e) {}
      const hint = r.status === 429 ? ' — rate-limited' : r.status === 403 ? ' — blocked' : '';
      throw new Error(d || 'HTTP ' + r.status + ' from ' + new URL(url).host + hint);
    }
    return await r.text();
  } finally { clearTimeout(t); }
}
async function pool(jobs, n) { const q = jobs.slice(); await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { while (q.length) await q.shift()(); })); }
const norm = s => String(s).replace(/^[A-Za-z]+:/, '').trim().toUpperCase();
// Google Finance ticker for a holding: SYMBOL:NSE by default. config.json "symbols" can override: "-" = skip, "@gold22" = 22K gold, "500209:BOM" = explicit Google ticker.
function gTicker(s) { const k = norm(s), o = CONFIG.symbols && CONFIG.symbols[k]; if (o === '-') return null; if (o === '@gold22') return o; if (o && o.includes(':')) return o; return k + ':NSE'; }
function yahooSym(t) { const i = t.lastIndexOf(':'), c = t.slice(0, i), e = t.slice(i + 1), o = CONFIG.yahoo && CONFIG.yahoo[c]; if (o) return o; return e === 'NSE' ? c + '.NS' : e === 'BOM' ? c + '.BO' : null; }
const dec = s => String(s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

// ---------- Yahoo Finance ----------
async function yChart(ysym, range = '1d', interval = '1d') {
  const u = `${YAHOO}/v8/finance/chart/${encodeURIComponent(ysym)}?range=${range}&interval=${interval}`;
  const j = JSON.parse(await fetchText(u, { 'User-Agent': UA, Accept: 'application/json' }));
  const r = j.chart && j.chart.result && j.chart.result[0];
  if (!r) throw new Error((j.chart && j.chart.error && j.chart.error.description) || 'no data');
  return r;
}
function quoteFrom(r) {
  const m = r.meta || {};
  return { price: m.regularMarketPrice, prevClose: m.chartPreviousClose != null ? m.chartPreviousClose : m.previousClose,
    time: m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString() : null, currency: m.currency,
    name: m.longName || m.shortName || m.symbol, exchange: m.exchangeName, high52: m.fiftyTwoWeekHigh, low52: m.fiftyTwoWeekLow,
    volume: m.regularMarketVolume, dayHigh: m.regularMarketDayHigh, dayLow: m.regularMarketDayLow, source: 'yahoo' };
}

// ---------- Google Finance (quote pages) ----------
const numG = x => x == null ? null : +String(x).replace(/[,\s₹]/g, '');
function priceCandidates(html, ticker) {
  const code = ticker.split(':')[0].toUpperCase(), c = {};
  const t = String(html).replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  let m = String(html).match(/class="[^"]*YMlKec[^"]*fxKbKc[^"]*"[^>]*>\s*[^\d<]*([\d,]+(?:\.\d+)?)\s*</);
  if (m) c.main = numG(m[1]);
  c.attrs = [...String(html).matchAll(/<[^>]*data-last-price="([^"]*)"[^>]*>/g)].map(x => ({ v: numG(x[1]), src: (x[0].match(/data-source="([^"]*)"/) || [])[1] || null, target: (x[0].match(/data-target="([^"]*)"/) || [])[1] || null }));
  const own = c.attrs.find(a => a.v > 0 && ((a.src && a.src.toUpperCase() === code) || (a.target && a.target.toUpperCase().endsWith(':' + code))));
  if (own) c.own = own.v;
  m = t.match(/₹\s*([\d,]+(?:\.\d+)?)\s+(?:[+\-−][\d.,]+%\s*)?(?:\([^)]*\)\s*1D\s*)?[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2}:\d{2} [AP]M GMT/);
  if (m) c.text = numG(m[1]);
  return { c, t };
}
// The price must belong to THIS ticker: prefer the big quote price shown on the page, then the attribute tagged with this ticker. A bare first attribute is not trusted (it can belong to an index or a related stock).
function parseGoogle(html, ticker) {
  html = String(html);
  if (/unusual traffic|consent\.google\.com|g-recaptcha/i.test(html) && !/data-last-price|YMlKec/.test(html)) throw new Error('Google asked for verification (too many requests?) — try again in a few minutes');
  const { c, t } = priceCandidates(html, ticker), attr = a => { const m = html.match(new RegExp(a + '="([^"]*)"')); return m ? m[1] : null; };
  const pick = [['main', c.main], ['own', c.own], ['text', c.text], ['only', c.attrs.length === 1 ? c.attrs[0].v : null]].find(x => x[1] > 0);
  if (!pick) throw new Error('No price on the Google Finance page for ' + ticker + ' (symbol not found, blocked, or the page layout changed)');
  const price = pick[1], n = numG;
  const rng = lab => { const m = t.match(new RegExp(lab + '\\s*₹?\\s*([\\d,]+(?:\\.\\d+)?)\\s*-\\s*₹?\\s*([\\d,]+(?:\\.\\d+)?)')); return m ? [n(m[1]), n(m[2])] : [null, null]; };
  const one = re => { const m = t.match(re); return m ? m[1] : null; };
  const [dl, dh] = rng('Day range'), [yl, yh] = rng('Year range'), prev = n(one(/Previous close\s*₹?\s*([\d,]+(?:\.\d+)?)/));
  // refuse a price that contradicts the same page's own ranges — a wrong number is worse than none
  if ((yl && price < yl * 0.99) || (yh && price > yh * 1.01) || (dl && price < dl * 0.995) || (dh && price > dh * 1.005) || (prev && Math.abs(price / prev - 1) > 0.35))
    throw new Error('The price read from the Google page (' + price + ') does not fit its own day/52-week range for ' + ticker + ' — not using it (open /api/diag?symbol=' + ticker.split(':')[0] + ')');
  const tm = n(attr('data-last-normal-market-timestamp')), title = html.match(/<title>\s*([^<]*?)\s*\(([^)]*)\)/);
  return { price, prevClose: prev, time: tm ? new Date(tm * 1000).toISOString() : new Date().toISOString(), currency: attr('data-currency-code') || 'INR', name: title ? dec(title[1]) : ticker.split(':')[0],
    exchange: ticker.split(':')[1], dayLow: dl, dayHigh: dh, low52: yl, high52: yh, chosenFrom: pick[0],
    marketCap: one(/(?:Market cap|Mkt\. cap)\s*([\d.,]+\s*[KMBT]?)(?:\s*INR)?/i), pe: n(one(/P\/E ratio\s*([\d.,]+)/)), dividendYield: n(one(/Dividend yield\s*([\d.]+)\s*%/)),
    avgVolume: one(/Avg\.? [Vv]ol(?:ume)?\.?\s*([\d.,]+\s*[KMB]?)/), source: 'google', via: 'page' };
}
async function gQuote(ticker) {
  const i = ticker.lastIndexOf(':'), url = `${GOOGLE}/finance/quote/${encodeURIComponent(ticker.slice(0, i))}:${encodeURIComponent(ticker.slice(i + 1))}?hl=en`;
  let err;
  for (let n = 0; n < 3; n++) {
    try { return parseGoogle(await fetchText(url, GHEAD), ticker); }
    catch (e) { err = e; if (!/HTTP (429|5\d\d)|fetch failed|aborted|timeout/i.test(e.message)) break; await sleep(RETRY_MS * (n + 1)); }
  }
  throw err;
}

// ---------- 22K gold (goodreturns, Chennai) ----------
function parseGold(html) {
  const t = String(html).replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#8377;|&rupee;|\|/g, ' ').replace(/\s+/g, ' ');
  const num = x => +String(x).replace(/,/g, '');
  let price = null, price24 = null, asOf = null, m;
  if ((m = t.match(/([A-Z][a-z]{2} \d{1,2}, \d{4})\s*₹\s*([\d,]+)\s*(?:\([^)]*\))?\s*₹\s*([\d,]+)/))) { asOf = m[1]; price24 = num(m[2]); price = num(m[3]); }
  let s;
  if ((s = t.match(/₹\s*([\d,]+)\s*per gram for 22 karat/i))) price = num(s[1]);
  else if (!price && (s = t.match(/22K Gold\s*₹\s*([\d,]+)\s*\/\s*gm/i))) price = num(s[1]);
  else if (!price && (s = t.match(/22K Gold\s*\/g\s*₹\s*([\d,]+)/i))) price = num(s[1]);
  if (!(price > 5000 && price < 100000)) throw new Error('Could not read the 22K rate from the page (its layout may have changed)');
  return { price, price24, asOf, unit: 'INR per gram, 22K, Chennai', source: GOLD_URL, fetchedAt: new Date().toISOString() };
}
const getGold = () => cached('gold', GTTL, async () => parseGold(await fetchText(GOLD_URL, { 'User-Agent': UA, Accept: 'text/html' })));

// ---------- quotes ----------
// ---------- Google Finance through your own Google Sheet (Apps Script + GOOGLEFINANCE) ----------
const gsUrl = () => process.env.GOOGLE_SCRIPT_URL || CONFIG.googleScriptUrl || '';
const gsToken = () => process.env.GOOGLE_SCRIPT_TOKEN || CONFIG.googleScriptToken || '';
const pageFallbackOn = () => !gsUrl() || process.env.GOOGLE_PAGE_FALLBACK === '1' || CONFIG.googlePageFallback === true;
const gsName = t => { const i = t.lastIndexOf(':'); return t.slice(i + 1) + ':' + t.slice(0, i); }; // INFY:NSE -> NSE:INFY
function fmtBig(n) { n = +n; if (!(n > 0)) return null; for (const [v, u] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M']]) if (n >= v) return (n / v).toFixed(2).replace(/\.?0+$/, '') + u; return String(n); }
function quoteFromGS(q) {
  if (!q || typeof q.price !== 'number') throw new Error((q && q.error) || 'no price from the Google Sheet');
  return { price: q.price, prevClose: q.closeyest, time: q.tradetime || new Date().toISOString(), currency: q.currency || 'INR', name: q.name, dayHigh: q.high, dayLow: q.low,
    high52: q.high52, low52: q.low52, volume: q.volume, avgVolume: q.volumeavg != null ? String(q.volumeavg) : null, marketCap: fmtBig(q.marketcap), pe: q.pe, eps: q.eps, delayMin: q.datadelay, source: 'google', via: 'sheets' };
}
async function gsFetch(names) {
  const base = gsUrl(), url = `${base}${base.includes('?') ? '&' : '?'}token=${encodeURIComponent(gsToken())}&symbols=${encodeURIComponent(names.join(','))}`;
  const txt = await fetchText(url, { 'User-Agent': UA, Accept: 'application/json' }, 70000); // new tickers can take ~25 s the first time
  let j; try { j = JSON.parse(txt); } catch (e) { throw new Error('The Apps Script link did not return data — deploy it as a Web app with access set to "Anyone" and use the /exec link'); }
  if (!j.ok) throw new Error(/bad token/.test(j.error || '') ? 'Apps Script rejected the token — check googleScriptToken in config.json' : 'Apps Script: ' + (j.error || 'error'));
  return j.quotes || {};
}
async function gsBatch(tickers) {
  const out = {}, need = [];
  tickers.forEach(t => { const c = cache.get('gs:' + t); if (c && Date.now() - c.t < QTTL) out[t] = c.v; else need.push(t); });
  if (need.length) {
    let raw = null, err = null; try { raw = await gsFetch(need.map(gsName)); } catch (e) { err = e.message; }
    need.forEach(t => { let v; try { if (!raw) throw new Error(err); v = quoteFromGS(raw[gsName(t)]); cache.set('gs:' + t, { t: Date.now(), v }); } catch (e) { v = { error: e.message }; } out[t] = v; });
  }
  return out;
}

async function getQuotes(symbols) {
  const out = {}, jobs = [], market = [];
  for (const s of symbols) {
    const t = gTicker(s);
    if (t === null) { out[s] = { error: 'skipped (not a market-priced holding)' }; continue; }
    if (t === '@gold22') { jobs.push(async () => { try { const g = await getGold(); out[s] = { price: g.price, time: g.fetchedAt, asOf: g.asOf, name: 'Gold 22K per gram (Chennai)', source: 'goodreturns' }; } catch (e) { out[s] = { error: e.message }; } }); continue; }
    market.push([s, t]);
  }
  if (market.length && gsUrl()) { const r = await gsBatch(market.map(x => x[1])); for (const [s, t] of market) out[s] = r[t]; }
  for (const [s, t] of market) {
    if (out[s] && !out[s].error) continue;
    jobs.push(async () => {
      let err = out[s] && out[s].error;
      if (pageFallbackOn()) { try { out[s] = await cached('g:' + t, QTTL, async () => { await sleep(PACE_MS); return gQuote(t); }); return; } catch (e) { err = err || e.message; } }
      const ys = useYahooFallback() ? yahooSym(t) : null;
      if (ys) { try { out[s] = await cached('q:' + ys, QTTL, async () => quoteFrom(await yChart(ys))); return; } catch (e2) { err = err || e2.message; } }
      out[s] = { error: err || 'no price' };
    });
  }
  await pool(jobs, 2);
  return out;
}

// ---------- research ----------
async function getNews(query) {
  const xml = await fetchText(`${NEWS}/rss/search?q=${encodeURIComponent(query + ' stock')}&hl=en-IN&gl=IN&ceid=IN:en`, { 'User-Agent': UA });
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 10).map(m => {
    const b = m[1], g = t => { const x = b.match(new RegExp('<' + t + '[^>]*>([\\s\\S]*?)</' + t + '>')); return x ? x[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : ''; };
    return { title: dec(g('title')), link: g('link'), date: g('pubDate'), source: dec(g('source')) };
  });
}
const INTERVAL = { '1mo': '1d', '6mo': '1d', '1y': '1d', '5y': '1wk' };
async function research(sym, range) {
  range = INTERVAL[range] ? range : '1y';
  const t = gTicker(sym);
  if (!t || t === '@gold22') throw new Error('No market data for this symbol (bonds and gold are priced separately)');
  let q = null, gerr = null, r = null, cerr = null, series = [];
  try {
    if (gsUrl()) { const r = (await gsBatch([t]))[t]; if (r.error) throw new Error(r.error); q = r; }
    else q = await cached('g:' + t, QTTL, () => gQuote(t));
  } catch (e) { gerr = e.message; if (gsUrl() && pageFallbackOn()) { try { q = await cached('g:' + t, QTTL, () => gQuote(t)); } catch (e2) {} } }
  // Get chart from screener.in instead of Yahoo Finance
  if (CONFIG.chartSource !== 'none') { try { const ch = await cached(`chart:${norm(sym)}:${range}`, RTTL, async () => await getChart(sym, range)); series = ch.series || []; if (!series.length) throw new Error(ch.error || 'no series'); } catch (e) { cerr = e.message; } }
  if (!q && r) q = quoteFrom(r);
  if (!q) throw new Error(gerr || cerr || 'no data');
  if (series.length > 320) { const step = Math.ceil(series.length / 320); series = series.filter((_, i) => i % step === 0 || i === series.length - 1); }
  let news = []; try { news = await cached('n:' + t, RTTL, async () => ({ items: await getNews(q.name && q.name !== t ? q.name : norm(sym)) })).then(x => x.items); } catch (e) {}
  return Object.assign({ symbol: norm(sym), ticker: t, range, series, news, chartError: cerr }, q);
}

// ---------- Fundamental metrics from screener.in ----------
function numF(x) {
  if (x == null) return null;
  const s = String(x).replace(/[,%₹]/g, '').trim();
  const v = +s;
  return isNaN(v) ? null : v;
}
function pctF(x) {
  if (x == null) return null;
  const s = String(x).replace(/[%₹,]/g, '').trim();
  const v = +s;
  return isNaN(v) ? null : v;
}
// Parse screener.in company page: each key metric is in
// <li class="flex flex-space-between" ...><span class="name">LABEL</span><span class="nowrap value">...<span class="number">VALUE</span></span></li>
function parseScreenerMetrics(html) {
  const metrics = {};
  const liRegex = /<li[^>]*class="[^"]*flex flex-space-between[^"]*"[^>]*>([\s\S]*?)<\/li>/gi;
  let m;
  while ((m = liRegex.exec(html)) !== null) {
    const li = m[1];
    const nameMatch = li.match(/<span[^>]*class="[^"]*name[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    const valMatch = li.match(/<span[^>]*class="[^"]*number[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    if (!nameMatch || !valMatch) continue;
    let name = nameMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    let val = valMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    metrics[name] = val;
  }
  return metrics;
}
function marketCapToNumber(raw) {
  if (raw == null) return null;
  const s = String(raw).replace(/[,%₹]/g, '').trim();
  const m = s.match(/^([\d\.]+)\s*(Cr|Lakh|M|B|T)?$/i);
  if (!m) return numF(s);
  const v = +m[1];
  const unit = (m[2] || '').toLowerCase();
  let mult = 1;
  if (unit === 'cr') mult = 1e7;
  else if (unit === 'lakh') mult = 1e5;
  else if (unit === 'm') mult = 1e6;
  else if (unit === 'b') mult = 1e9;
  else if (unit === 't') mult = 1e12;
  return v * mult;
}
// Parse quarterly results table from screener.in main page HTML
// Returns latest quarter values for OPM %, Operating Profit, Interest, YoY Sales growth
function parseQuarterlyResults(html) {
  const out = {};
  const qIdx = html.indexOf('Quarterly Results');
  if (qIdx < 0) return out;
  const section = html.slice(qIdx, qIdx + 60000);
  // Strip tags, normalize whitespace/pipes
  const text = section
    .replace(/<[^>]+>/g, '|')
    .replace(/\s+/g, ' ')
    .replace(/\|+/g, ' | ')
    .trim();

  // All row labels in order, used as end-boundaries for each row
  const allLabels = [
    'Sales', 'YoY Sales growth', 'Expenses', 'Operating Profit', 'OPM %',
    'Other Income', 'Interest', 'Depreciation', 'Profit before tax',
    'Tax %', 'Net Profit', 'EPS in Rs'
  ];

  const rows = [
    { key: 'opm', label: 'OPM %' },
    { key: 'operatingProfit', label: 'Operating Profit' },
    { key: 'interest', label: 'Interest' },
    { key: 'salesGrowthYoY', label: 'YoY Sales growth' }
  ];

  for (const row of rows) {
    const idx = text.indexOf(row.label);
    if (idx < 0) continue;
    const after = text.slice(idx + row.label.length);
    // Find the next row label as end boundary
    let endIdx = after.length;
    for (const el of allLabels) {
      if (el === row.label) continue;
      const e = after.indexOf(el);
      if (e >= 0 && e < endIdx) endIdx = e;
    }
    const rowText = after.slice(0, endIdx);
    const values = rowText.split('|').map(v => v.trim()).filter(v => v.length > 0);
    const nums = values.map(v => {
      const cleaned = v.replace(/[%+,\s]/g, '');
      const n = +cleaned;
      return isNaN(n) ? null : n;
    }).filter(n => n !== null);
    if (nums.length > 0) {
      out[row.key] = nums[nums.length - 1];
    }
  }

  return out;
}
async function getFundamentals(symbol) {
  const sym = symbol.toUpperCase();
  const url = `https://marketlens.nseindia.in/api/stocks/${sym}`;
  let data;
  try {
    const txt = await fetchText(url, { 'User-Agent': UA, Accept: 'application/json' }, 15000);
    data = JSON.parse(txt);
  } catch (e) {
    return { error: 'Could not reach marketlens.nseindia.in — ' + e.message };
  }
  if (!data || !data.success || !data.data) return { error: 'marketlens.nseindia.in returned no data' };
  const f = data.data;

  // Browser-scraped metrics as fallback (Promoter if marketlens returns 0)
  let browser = null;
  try { browser = await scrapeBrowserMetrics(sym); } catch (e) {}

  // ROIC: no direct field in marketlens, use ROCE as proxy
  let roic = null;
  if (f.roce != null && f.roce !== 0) roic = f.roce;

  // Sales Growth 3Y: revenueGrowth from marketlens (may be 0 due to NSE data issue)
  let salesGrowth3Y = null;
  if (f.revenueGrowth != null && f.revenueGrowth !== 0) salesGrowth3Y = f.revenueGrowth;
  else if (f.salesGrowth3Y != null) salesGrowth3Y = f.salesGrowth3Y;

  // Promoter Holding: use marketlens, fallback to browser scraping
  let promoter = null;
  if (f.promoterHolding != null && f.promoterHolding !== 0) promoter = f.promoterHolding;
  else if (browser?.promoter != null) promoter = browser.promoter;

  // ROE: marketlens returnOnEquity may be 0 (NSE data issue)
  let roe = null;
  if (f.returnOnEquity != null && f.returnOnEquity !== 0) roe = f.returnOnEquity;

  // D/E: marketlens debtToEquity
  let de = null;
  if (f.debtToEquity != null && f.debtToEquity !== 0) de = f.debtToEquity;

  // Interest Coverage
  let interestCoverage = null;
  if (f.interestCover != null && f.interestCover !== 0) interestCoverage = f.interestCover;

  // OPM: ebitdaMargin from marketlens
  let opm = null;
  if (f.ebitdaMargin != null && f.ebitdaMargin !== 0) opm = f.ebitdaMargin;

  // P/B
  let pb = null;
  if (f.pbRatio != null && f.pbRatio !== 0) pb = f.pbRatio;

  // Market Cap
  let marketCap = null;
  if (f.marketCap != null && f.marketCap !== 0) marketCap = f.marketCap;

  return {
    symbol: sym,
    pe: f.peRatio != null && f.peRatio !== 0 ? f.peRatio : null,
    de: de,
    roe: roe,
    roic: roic,
    roce: f.roce != null && f.roce !== 0 ? f.roce : null,
    opm: opm,
    salesGrowth3Y: salesGrowth3Y,
    interestCoverage: interestCoverage,
    pb: pb,
    sector: f.sector || null,
    marketCap: marketCap,
    promoter: promoter,
    fetchedAt: new Date().toISOString(),
    source: 'marketlens.nseindia.in'
  };
}

// ---------- Browser-based scraping for JS-rendered pages (D/E, ROIC, Promoter) ----------
const { execSync } = require('child_process');
const os = require('os');

const BROWSER_CACHE = path.join(DATA, 'browser-cache');
try { fs.mkdirSync(BROWSER_CACHE, { recursive: true }); } catch (e) {}

function browserCachePath(symbol) {
  return path.join(BROWSER_CACHE, symbol.toUpperCase() + '.json');
}

function readBrowserCache(symbol) {
  try {
    const f = browserCachePath(symbol);
    if (fs.existsSync(f)) {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      const age = Date.now() - new Date(j.fetchedAt || 0).getTime();
      if (age < 24 * 60 * 60 * 1000) return j; // cache for 24 hours
    }
  } catch (e) {}
  return null;
}
function writeBrowserCache(symbol, data) {
  try {
    fs.writeFileSync(browserCachePath(symbol), JSON.stringify(data, null, 2));
  } catch (e) {}
}

function agentBrowser(cmd, args = '') {
  try {
    const out = execSync(`agent-browser ${cmd} ${args}`, {
      timeout: 25000,
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024
    });
    return out;
  } catch (e) {
    return e.stdout || e.stderr || '';
  }
}

function agentBrowserSession(session, cmd, args = '') {
  try {
    const out = execSync(`agent-browser --session ${session} ${cmd} ${args}`, {
      timeout: 25000,
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024
    });
    return out;
  } catch (e) {
    return e.stdout || e.stderr || '';
  }
}

// Scrape D/E, ROIC, Promoter Holding using headless browser (agent-browser)
// Navigates to company page, balance sheet, and ratios pages
async function scrapeBrowserMetrics(symbol) {
  const cached = readBrowserCache(symbol);
  if (cached) return cached;

  const session = 'scrape-' + symbol.toUpperCase() + '-' + Date.now();
  const result = { de: null, roic: null, promoter: null, fetchedAt: new Date().toISOString() };

  try {
    // Helper: find link ref by text from a snapshot
    const findRef = (snap, linkText) => {
      // Look for link "Balance Sheet" [ref=eN] or link "Ratios" [ref=eN]
      const m = snap.match(new RegExp('link "' + linkText.replace(/[.+?^${}()|[\]\\]/g, '\\$&') + '" \\[ref=(e\\d+)\\]', 'i'));
      return m ? m[1] : null;
    };

    // Helper: extract percentage value after a label in snapshot
    const extractPct = (snap, label) => {
      const idx = snap.indexOf(label);
      if (idx < 0) return null;
      const after = snap.slice(idx, idx + 500);
      const m = after.match(/cell\s+"([\d.]+)%?"/);
      return m ? parseFloat(m[1]) : null;
    };

    // Step 1: Open company page, scroll to Shareholding Pattern, extract Promoter
    agentBrowserSession(session, 'open', `https://www.screener.in/company/${symbol.toUpperCase()}/`);
    agentBrowserSession(session, 'scroll down', '4000');
    const snap1 = agentBrowserSession(session, 'snapshot -i');

    // Parse promoter from snapshot
    result.promoter = extractPct(snap1, 'Promoters');
    if (result.promoter == null) {
      result.promoter = extractPct(snap1, 'Promoter');
    }

    // Find Balance Sheet link ref
    const bsRef = findRef(snap1, 'Balance Sheet');
    if (bsRef) {
      // Step 2: Click Balance Sheet, extract D/E
      agentBrowserSession(session, 'click', '@' + bsRef);
      agentBrowserSession(session, 'scroll down', '3000');
      const snap2 = agentBrowserSession(session, 'snapshot -i');
      result.de = extractPct(snap2, 'Debt to Equity') || extractPct(snap2, 'D/E');
    }

    // Step 3: Go back to company page, click Ratios, extract ROIC
    agentBrowserSession(session, 'open', `https://www.screener.in/company/${symbol.toUpperCase()}/`);
    agentBrowserSession(session, 'scroll down', '4000');
    const snap3 = agentBrowserSession(session, 'snapshot -i');
    const ratiosRef = findRef(snap3, 'Ratios');
    if (ratiosRef) {
      agentBrowserSession(session, 'click', '@' + ratiosRef);
      agentBrowserSession(session, 'scroll down', '3000');
      const snap4 = agentBrowserSession(session, 'snapshot -i');
      result.roic = extractPct(snap4, 'Return on Invested Capital') || extractPct(snap4, 'ROIC');
    }

  } catch (e) {
    // Non-fatal
  } finally {
    agentBrowserSession(session, 'close');
    writeBrowserCache(symbol, result);
  }

  return result;
}

// ---------- End browser scraping ----------

// Extract company ID from screener.in page HTML
function extractCompanyId(html) {
  const m = html.match(/data-row-company-id="(\d+)"/);
  return m ? m[1] : null;
}

// Parse screener.in chart API response into chart series
function parseChartData(json) {
  if (!json || !json.datasets) return { series: [], error: 'No chart data' };
  const priceDs = json.datasets.find(d => d.metric === 'Price');
  if (!priceDs || !priceDs.values) return { series: [], error: 'No price data' };
  const series = priceDs.values.map(v => ({ t: new Date(v[0]).getTime(), c: +v[1] })).filter(p => p.c != null);
  return { series };
}
// Filter series by time range
function filterByRange(series, range) {
  if (!series || !series.length) return series;
  const now = Date.now();
  let days;
  switch (range) {
    case '1mo': days = 30; break;
    case '6mo': days = 180; break;
    case '1y': days = 365; break;
    case '5y': days = 365 * 5; break;
    default: days = 365; break;
  }
  const cutoff = now - days * 24 * 60 * 60 * 1000;
  return series.filter(p => p.t >= cutoff);
}
async function getChart(symbol, range = '1y') {
  // First fetch the company page to get the company ID
  const pageUrl = `https://www.screener.in/company/${symbol.toUpperCase()}/`;
  let html;
  try {
    html = await fetchText(pageUrl, { 'User-Agent': UA, Accept: 'text/html' }, 15000);
  } catch (e) {
    return { error: 'Could not reach screener.in — ' + e.message };
  }
  if (!html || html.length < 1000) return { error: 'screener.in returned empty page' };
  if (/captcha|unusual traffic|blocked/i.test(html)) return { error: 'screener.in blocked the request' };

  const companyId = extractCompanyId(html);
  if (!companyId) return { error: 'Could not find company ID on screener.in' };

  // Fetch chart data from screener.in API
  const chartUrl = `https://www.screener.in/api/company/${companyId}/chart/`;
  let chartTxt;
  try {
    chartTxt = await fetchText(chartUrl, { 'User-Agent': UA, Accept: 'application/json' }, 15000);
  } catch (e) {
    return { error: 'Could not fetch chart data — ' + e.message };
  }
  let chartJson;
  try { chartJson = JSON.parse(chartTxt); } catch (e) { return { error: 'Chart API did not return JSON' }; }

  const result = parseChartData(chartJson);
  if (result.series) result.series = filterByRange(result.series, range);
  return result;
}

// ---------- state + notes storage ----------
function saveConfig() { writeAtomic(CONFIG_FILE, JSON.stringify(CONFIG, null, 2)); }
const SF = path.join(DATA, 'state.json'), NF = path.join(DATA, 'notes.json');
const LBD = path.join(DATA, 'last-backup.json');
function writeAtomic(file, text) { const tmp = file + '.tmp'; fs.writeFileSync(tmp, text); if (fs.existsSync(file)) fs.copyFileSync(file, file.replace(/\.json$/, '.prev.json')); fs.renameSync(tmp, file); }
const readBody = (req, max = 10e6) => new Promise((res, rej) => { let n = 0; const c = []; req.on('data', d => { n += d.length; if (n > max) { rej(new Error('too large')); req.destroy(); } else c.push(d); }); req.on('end', () => res(Buffer.concat(c).toString('utf8'))); req.on('error', rej); });

// ---------- Google Sheets daily backup ----------
let lastBackupDate = null;

function backupDateKey() { return new Date().toISOString().slice(0, 10); }

function shouldBackup() {
  if (lastBackupDate !== null) return lastBackupDate !== backupDateKey();
  try {
    if (fs.existsSync(LBD)) {
      const j = JSON.parse(fs.readFileSync(LBD, 'utf8'));
      lastBackupDate = j.date || null;
    }
  } catch (e) {}
  return lastBackupDate !== backupDateKey();
}

function setBackupDate(d) {
  lastBackupDate = d;
  try { fs.writeFileSync(LBD, JSON.stringify({ date: d })); } catch (e) {}
}

async function fetchJson(url, opts, ms = 30000) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { ...opts, signal: ac.signal, redirect: 'follow' });
    if (!r.ok) throw new Error('HTTP ' + r.status + ' from ' + new URL(url).host);
    return await r.text();
  } finally { clearTimeout(t); }
}

async function backupStateToSheets(state) {
  const url = gsUrl();
  const token = gsToken();
  if (!url || !token) return { skipped: true, reason: 'Google Sheet script not configured' };

  const payload = {
    token: gsToken(),
    date: backupDateKey(),
    tx: state.tx || [],
    hold: state.hold || [],
    div: state.div || [],
    itx: state.itx || [],
    emi: state.emi || [],
    sg: state.sg || [],
    bud: state.bud || {},
    acc: state.acc || [],
    chk: state.chk || {}
  };

  const txt = await fetchJson(url, {
    method: 'POST',
    headers: { 'User-Agent': UA, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }, 30000);

  let j; try { j = JSON.parse(txt); } catch (e) { throw new Error('Sheets script did not return JSON'); }
  if (!j.ok) throw new Error(j.error || 'Sheets backup failed');
  return j;
}

// ---------- http ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const send = (res, code, obj, type) => { const body = typeof obj === 'string' ? obj : JSON.stringify(obj); res.writeHead(code, { 'Content-Type': type || 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(body); };
const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x'), p = u.pathname;
    if (p === '/api/health') return send(res, 200, { ok: true, time: new Date().toISOString() });
    if (p === '/api/diag') {
      const sym = (u.searchParams.get('symbol') || '').trim(); if (!sym) return send(res, 400, { error: 'symbol required, e.g. /api/diag?symbol=ITC' });
      const t = gTicker(sym), info = { symbol: norm(sym), googleTicker: t, formulaEquivalent: t && t !== '@gold22' ? '=GOOGLEFINANCE("' + gsName(t) + '","price")' : null, script: { configured: !!gsUrl() }, page: {} };
      if (!t || t === '@gold22') return send(res, 200, Object.assign(info, { note: 'This holding is skipped or priced from goodreturns, not Google Finance.' }));
      if (gsUrl()) { try { info.script.row = (await gsFetch([gsName(t)]))[gsName(t)]; } catch (e) { info.script.error = e.message; } }
      try {
        const i = t.lastIndexOf(':'), html = await fetchText(`${GOOGLE}/finance/quote/${encodeURIComponent(t.slice(0, i))}:${encodeURIComponent(t.slice(i + 1))}?hl=en`, GHEAD), { c, t: txt } = priceCandidates(html, t);
        info.page = { htmlLength: html.length, candidates: { mainQuotePrice: c.main, priceTaggedWithThisTicker: c.own, priceFromTimestampLine: c.text, dataLastPriceTags: c.attrs.slice(0, 8) }, visibleTextStart: txt.slice(0, 400) };
        try { info.page.chosen = parseGoogle(html, t); } catch (e) { info.page.chosenError = e.message; }
      } catch (e) { info.page = { error: e.message }; }
      return send(res, 200, info);
    }
    if (p === '/api/backup-status') {
      if (req.method === 'GET') {
        return send(res, 200, {
          scriptConfigured: !!gsUrl(),
          lastBackupDate: lastBackupDate || null,
          today: backupDateKey(),
          due: shouldBackup()
        });
      }
      return send(res, 405, { error: 'method not allowed' });
    }
    if (p === '/api/backup') {
      if (req.method === 'GET') {
        try {
          const state = JSON.parse(fs.readFileSync(SF, 'utf8'));
          const result = await backupStateToSheets(state);
          setBackupDate(backupDateKey());
          return send(res, 200, { ok: true, ...result });
        } catch (e) { return send(res, 502, { error: e.message }); }
      }
      return send(res, 405, { error: 'method not allowed' });
    }
    if (p === '/api/settings') {
      if (req.method === 'GET') return send(res, 200, { scriptConfigured: !!gsUrl(), scriptUrl: gsUrl(), tokenSet: !!gsToken(), fallbackToYahoo: useYahooFallback(), pageFallback: pageFallbackOn() });
      if (req.method === 'PUT') {
        let d; try { d = JSON.parse(await readBody(req, 1e5)); } catch (e) { return send(res, 400, { error: 'invalid JSON' }); }
        if (typeof d.googleScriptUrl === 'string') {
          const v = d.googleScriptUrl.trim();
          if (v && !/^https:\/\/script\.google(usercontent)?\.com\//.test(v) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(v)) return send(res, 400, { error: 'That does not look like a Google Apps Script web app link — it should start with https://script.google.com/ and end with /exec' });
          CONFIG.googleScriptUrl = v;
        }
        if (typeof d.googleScriptToken === 'string' && d.googleScriptToken.trim()) CONFIG.googleScriptToken = d.googleScriptToken.trim();
        saveConfig(); cache.clear(); return send(res, 200, { ok: true });
      }
    }
    if (p === '/api/gold') { try { return send(res, 200, await getGold()); } catch (e) { return send(res, 502, { error: e.message }); } }
    if (p === '/api/quotes') {
      const syms = [...new Set((u.searchParams.get('symbols') || '').split(',').map(s => s.trim()).filter(Boolean))].slice(0, 200);
      return send(res, 200, { quotes: await getQuotes(syms), at: new Date().toISOString() });
    }
    if (p === '/api/research') {
      const sym = (u.searchParams.get('symbol') || '').trim(); if (!sym) return send(res, 400, { error: 'symbol required' });
      try { return send(res, 200, await research(sym, u.searchParams.get('range') || '1y')); } catch (e) { return send(res, 502, { error: e.message }); }
    }
    if (p === '/api/fundamentals') {
      const sym = (u.searchParams.get('symbol') || '').trim(); if (!sym) return send(res, 400, { error: 'symbol required' });
      try { return send(res, 200, await getFundamentals(sym)); } catch (e) { return send(res, 502, { error: e.message }); }
    }
    if (p === '/api/chart') {
      const sym = (u.searchParams.get('symbol') || '').trim(); if (!sym) return send(res, 400, { error: 'symbol required' });
      const range = (u.searchParams.get('range') || '1y').trim();
      try { return send(res, 200, await getChart(sym, range)); } catch (e) { return send(res, 502, { error: e.message }); }
    }
    if (p === '/api/state') {
      if (req.method === 'GET') return fs.existsSync(SF) ? send(res, 200, fs.readFileSync(SF, 'utf8')) : send(res, 404, { error: 'no saved state yet' });
      if (req.method === 'PUT') {
        let d; try { d = JSON.parse(await readBody(req)); } catch (e) { return send(res, 400, { error: 'invalid JSON' }); }
        if (!d || !Array.isArray(d.tx) || !Array.isArray(d.hold)) return send(res, 400, { error: 'not a tracker state' });
        if (shouldBackup()) {
          try { await backupStateToSheets(d); setBackupDate(backupDateKey()); } catch (e) { /* non-fatal — continue to save locally */ }
        }
        writeAtomic(SF, JSON.stringify(d)); return send(res, 200, { ok: true });
      }
    }
    if (p === '/api/transaction') {
      if (req.method === 'POST') {
        let d; try { d = JSON.parse(await readBody(req)); } catch (e) { return send(res, 400, { error: 'invalid JSON' }); }
        if (!d || typeof d.d !== 'string' || typeof d.t !== 'string' || typeof d.c !== 'string' || typeof d.a !== 'number' || !d.ac) {
          return send(res, 400, { error: 'missing required fields: d, t, c, a, ac' });
        }
        let state; try { state = JSON.parse(fs.readFileSync(SF, 'utf8')); } catch (e) { return send(res, 500, { error: 'cannot read state' }); }
        if (!state || !Array.isArray(state.tx)) return send(res, 500, { error: 'invalid state file' });
        if (shouldBackup()) {
          try { await backupStateToSheets(state); setBackupDate(backupDateKey()); } catch (e) { /* non-fatal — continue to save locally */ }
        }
        const id = Date.now() + Math.floor(Math.random() * 1000);
        state.tx.push({ id, d: d.d, t: d.t, c: d.c, a: d.a, n: d.n || '', ac: d.ac });
        writeAtomic(SF, JSON.stringify(state));
        return send(res, 200, { ok: true, id });
      }
      return send(res, 405, { error: 'method not allowed' });
    }
    if (p === '/api/notes') {
      let notes = {}; try { notes = JSON.parse(fs.readFileSync(NF, 'utf8')); } catch (e) {}
      const k = norm(u.searchParams.get('symbol') || '');
      if (req.method === 'GET') return send(res, 200, { symbol: k, text: notes[k] || '' });
      if (req.method === 'PUT' && k) { const d = JSON.parse(await readBody(req, 1e6)); notes[k] = String(d.text || '').slice(0, 20000); writeAtomic(NF, JSON.stringify(notes)); return send(res, 200, { ok: true }); }
    }
    if (p.startsWith('/api/')) return send(res, 404, { error: 'not found' });
    let f = path.normalize(path.join(PUB, p === '/' ? 'index.html' : p));
    if (!f.startsWith(PUB + path.sep) && f !== PUB) return send(res, 403, 'Forbidden', 'text/plain');
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) return send(res, 404, 'Not found', 'text/plain');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(f).pipe(res);
  } catch (e) { send(res, 500, { error: e.message }); }
});
// Day-start backup: on first start of the day, push existing state to Google Sheets
if (require.main === module) {
  (async () => {
    try {
      if (shouldBackup() && fs.existsSync(SF)) {
        const state = JSON.parse(fs.readFileSync(SF, 'utf8'));
        if (state && Array.isArray(state.tx)) {
          await backupStateToSheets(state);
          setBackupDate(backupDateKey());
          console.log('Day-start backup to Google Sheets complete.');
        }
      }
    } catch (e) { console.log('Day-start backup skipped:', e.message); }
  })();
  server.listen(PORT, HOST, () => console.log(`Finance app running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}  (data in ${DATA})`));
}
module.exports = { server, parseGold, parseGoogle, gTicker, fmtBig };
