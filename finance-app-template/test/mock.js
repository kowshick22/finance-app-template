// Stand-ins for Yahoo Finance, goodreturns and Google News, used only by the tests.
const http = require('http');
const rl = {};
const D = (p) => ({ price: p, closeyest: p - 2, high: p + 3, low: p - 3, high52: p + 50, low52: p - 40, volume: 1000, volumeavg: 2000, marketcap: 6.13e12, pe: 21.92, eps: 50, tradetime: '2026-12-04T09:55:00.000Z', datadelay: 15, currency: 'INR', name: 'GS Ltd' });
const hits = { script: 0, scriptSyms: [], yahoo: 0, gold: 0, news: 0, google: 0, symbols: [], gtickers: [] };
const GOLD = `<html><body><script>var x="22K Gold ₹ 99/gm"</script><div class="ticker"><a>22k Gold ₹ 13,135/gm</a></div>
<h1>Gold Rate in Chennai</h1><p>Today's gold price in Chennai stands at <b>₹14,329</b> per gram for 24 karat gold (99.9% purity), <b>₹13,135</b> per gram for 22 karat gold (91.6% purity), and <b>₹10,750</b> per gram for 18 karat gold.</p>
<table><tr><th>Date</th><th>24K</th><th>22K</th></tr><tr><td>Dec 4, 2026</td><td>₹14,329 <span>(+54)</span></td><td>₹13,135 <span>(+50)</span></td></tr><tr><td>Dec 3, 2026</td><td>₹14,275 <span>(+17)</span></td><td>₹13,085 <span>(+15)</span></td></tr></table></body></html>`;
const FIXED = { ITC: 302.15 };
const price = s => FIXED[s] || 100 + [...s].reduce((a, c) => a + c.charCodeAt(0), 0) % 900 + 0.35;
const fmt = n => Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function gPage(c, e, variant) {
  if (c.startsWith('BLOCKED')) return '<html><body>Our systems have detected unusual traffic from your computer network.</body></html>';
  if (c.startsWith('BADSYM') || c.startsWith('NOGOOG')) return '<html><head><title>Google Finance</title></head><body>Your search did not match any securities</body></html>';
  const p = price(c), ts = Math.floor(Date.now() / 1000), name = c + ' Ltd';
  const stats = `<div class="mfs7Fc">Previous close</div><div class="P6K39c">₹${fmt(p - 2)}</div><div class="mfs7Fc">Day range</div><div class="P6K39c">₹${fmt(p - 3)} - ₹${fmt(p + 3)}</div><div class="mfs7Fc">Year range</div><div class="P6K39c">₹${fmt(p - 40)} - ₹${fmt(p + 50)}</div><div class="mfs7Fc">Market cap</div><div class="P6K39c">6.13T INR</div><div class="mfs7Fc">Avg Volume</div><div class="P6K39c">369.39K</div><div class="mfs7Fc">P/E ratio</div><div class="P6K39c">21.92</div><div class="mfs7Fc">Dividend yield</div><div class="P6K39c">3.04%</div>`;
  const head = `<title>${name} (${c}) Stock Price &amp; News - Google Finance</title>`;
  const decoy = '<div data-last-price="25000" data-source="NIFTY_50" data-exchange="INDEXNSE"></div><div data-last-price="1234.5" data-source="RELATED1"></div>';
  if (variant === 'decoy') return `<html><head>${head}</head><body>${decoy}<c-wiz data-last-price="${p}" data-source="${c}" data-currency-code="INR"><div class="YMlKec fxKbKc">₹${fmt(p)}</div></c-wiz><div class="YMlKec">₹999.00</div>${stats}</body></html>`;
  if (variant === 'attronly') return `<html><head>${head}</head><body>${decoy}<c-wiz data-last-price="${p}" data-source="${c}" data-currency-code="INR"></c-wiz>${stats}</body></html>`;
  if (variant === 'ambiguous') return `<html><head>${head}</head><body>${decoy}${stats}</body></html>`;
  if (variant === 'badrange') return `<html><head>${head}</head><body><div class="YMlKec fxKbKc">₹${fmt(p * 3)}</div>${stats}</body></html>`;
  if (variant === 'class') return `<html><head>${head}</head><body><div><div class="YMlKec fxKbKc">₹${fmt(p)}</div></div>${stats}</body></html>`;
  if (variant === 'text') return `<html><head>${head}</head><body>Finance ${name} ₹${fmt(p)} <span>-1.53%</span> (-15.30) 1D Dec 4, 3:30:00 PM GMT+5:30 · INR ${stats}</body></html>`;
  return `<html><head>${head}<script>var junk="data-last-price=1"</script></head><body><c-wiz data-last-price="${p}" data-currency-code="INR" data-last-normal-market-timestamp="${ts}" data-source="${c}" data-exchange="${e}"><div class="YMlKec fxKbKc">₹${fmt(p)}</div></c-wiz>${stats}</body></html>`;
}
function server() {
  return http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname.startsWith('/v8/finance/chart/')) {
      hits.yahoo++; const sym = decodeURIComponent(u.pathname.split('/').pop()); hits.symbols.push(sym);
      if (sym.startsWith('BADSYM') || sym.startsWith('NOCHART')) { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ chart: { result: null, error: { code: 'Not Found', description: 'No data found, symbol may be delisted' } } })); }
      const p = price(sym), n = u.searchParams.get('range') === '1d' ? 1 : 250, now = Math.floor(Date.now() / 1000);
      const ts = Array.from({ length: n }, (_, i) => now - (n - 1 - i) * 86400), close = ts.map((_, i) => +(p * (0.8 + 0.2 * i / n)).toFixed(2));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ chart: { result: [{ meta: { symbol: sym, longName: sym.replace('.NS', '') + ' Limited', exchangeName: 'NSI', currency: 'INR', regularMarketPrice: p, chartPreviousClose: p - 2, regularMarketTime: now, fiftyTwoWeekHigh: p + 50, fiftyTwoWeekLow: p - 40, regularMarketVolume: 123456, regularMarketDayHigh: p + 3, regularMarketDayLow: p - 3 }, timestamp: ts, indicators: { quote: [{ close }] } }], error: null } }));
    }
    if (u.pathname.startsWith('/finance/quote/')) {
      hits.google++; const tk = decodeURIComponent(u.pathname.split('/').pop()), [c, e] = tk.split(':'); hits.gtickers.push(tk);
      if (c.startsWith('RLTEST') && !rl[c]) { rl[c] = 1; res.writeHead(429); return res.end('Too Many Requests'); }
      if (c.startsWith('ALWAYS429')) { res.writeHead(429); return res.end('Too Many Requests'); }
      res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(gPage(c, e, process.env.MOCK_VARIANT));
    }
    if (u.pathname === '/script') {
      hits.script++;
      if (process.env.MOCK_SCRIPT_MODE === 'html') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>Sign in - Google Accounts</html>'); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (u.searchParams.get('token') !== 'tok') return res.end(JSON.stringify({ ok: false, error: 'bad token' }));
      const syms = (u.searchParams.get('symbols') || '').split(',').filter(Boolean); hits.scriptSyms.push(...syms); const quotes = {};
      for (const s of syms) { const c = s.split(':')[1] || s;
        if (c.startsWith('BADSYM')) quotes[s] = { price: '#N/A', error: 'not found on Google Finance (check the ticker, e.g. NSE:INFY)' };
        else if (c.startsWith('LOADING')) quotes[s] = { price: 'Loading...', error: 'still loading, try again in a minute' };
        else quotes[s] = D(price(c)); }
      return res.end(JSON.stringify({ ok: true, quotes }));
    }
    if (u.pathname === '/gold') { hits.gold++; res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(GOLD); }
    if (u.pathname === '/rss/search') { hits.news++; res.writeHead(200, { 'Content-Type': 'application/xml' });
      return res.end('<rss><channel><item><title>Infosys wins big deal &amp; raises outlook</title><link>https://example.com/a</link><pubDate>Fri, 04 Dec 2026 05:00:00 GMT</pubDate><source url="https://x">Mint</source></item><item><title><![CDATA[IT stocks rally]]></title><link>https://example.com/b</link><pubDate>Thu, 03 Dec 2026 05:00:00 GMT</pubDate><source url="https://y">ET</source></item></channel></rss>'); }
    res.writeHead(404); res.end();
  });
}
module.exports = { server, hits, price, GOLD };
