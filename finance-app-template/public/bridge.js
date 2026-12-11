// Connects the tracker page to the local server: saves your data on disk and keeps prices live.
(function () {
  const $ = id => document.getElementById(id);
  let synced = false, timer = null, serverOK = false, busy = false, scriptOn = false;
  // header controls
  const th = $('th'), btn = document.createElement('button'), rs = document.createElement('a'), st = document.createElement('div');
  btn.className = 'b'; btn.id = 'rp'; btn.textContent = '↻ Live prices';
  rs.className = 'b'; rs.href = '/research.html'; rs.textContent = 'Research'; rs.style.textDecoration = 'none';
  st.className = 'm'; st.id = 'pst'; st.style.margin = '-6px 0 8px';
  const gp = document.createElement('button'); gp.className = 'b'; gp.id = 'gp'; gp.textContent = '⚙ Google prices';
  th.parentNode.insertBefore(rs, th); th.parentNode.insertBefore(btn, th); th.parentNode.insertBefore(gp, th);
  document.querySelector('header').after(st);
  // save to the server whenever the tracker saves
  const _set = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    _set.call(this, k, v);
    if (k === 'fin_tracker_v2' && synced) { clearTimeout(timer); timer = setTimeout(() => fetch('/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: v }).catch(() => {}), 600); }
  };
  async function refresh(manual) {
    if (!serverOK || busy) return;
    const a = document.activeElement; if (!manual && a && /INPUT|SELECT|TEXTAREA/.test(a.tagName)) return;
    busy = true; btn.disabled = true; st.textContent = 'Updating prices…';
    try {
      const hs = S.hold.filter(h => !(/bond/i.test(h.sec || '') || h.rate > 0));
      const r = await fetch('/api/quotes?symbols=' + encodeURIComponent(hs.map(h => h.s).join(',')));
      const j = await r.json(), Q = j.quotes || {}; let n = 0; const bad = [];
      hs.forEach(h => { const q = Q[h.s]; if (q && q.price > 0) { h.c = q.price; h.pt = q.time || new Date().toISOString(); h.src = q.source === 'goodreturns' ? 'goodreturns (22K Chennai)' : q.source === 'yahoo' ? 'Yahoo Finance' : q.via === 'sheets' ? 'Google Finance via your Google Sheet (GOOGLEFINANCE)' : 'Google Finance web page'; n++; } else bad.push(h.s); });
      save(); render();
      const g = Q.GOLD;
      const why = {}; bad.forEach(x => { const e = (Q[x] && Q[x].error) || 'no price'; why[e] = (why[e] || 0) + 1; });
      const top = Object.entries(why).sort((x, y) => y[1] - x[1])[0], cnt = k => hs.filter(h => Q[h.s] && Q[h.s].price > 0 && Q[h.s].source === k).length;
      const parts = [['Google Finance', cnt('google')], ['Yahoo', cnt('yahoo')], ['gold rate', cnt('goodreturns')]].filter(x => x[1] > 0).map(x => x[0] + ' ' + x[1]);
      st.textContent = 'Live prices updated ' + new Date().toLocaleTimeString() + ' · ' + n + '/' + hs.length + ' priced' + (parts.length ? ' (' + parts.join(' · ') + ')' : '') +
        (g && g.price ? ' · Gold 22K ₹' + g.price.toLocaleString('en-IN') + '/g' + (g.asOf ? ' (page dated ' + g.asOf + ')' : '') : '') +
        (bad.length ? ' · ' + bad.length + ' without a price' + (top ? ' (' + top[0].slice(0, 120) + ')' : '') : '') +
        (!scriptOn && cnt('google') === 0 ? ' · Google prices are not set up yet — click “⚙ Google prices”' : '');
      st.title = bad.length ? 'No price for: ' + bad.join(', ') : '';
    } catch (e) { st.textContent = 'Could not fetch prices: ' + e.message; }
    busy = false; btn.disabled = false;
  }
  // hover a price in Holdings to see where it came from
  const _render = window.render;
  window.render = function () { _render.apply(this, arguments); try { S.hold.forEach(h => { const a = document.querySelector('a[data-ed="' + h.id + '"]'); if (!a) return; if (h.src) { a.title = 'Price from ' + h.src + (h.pt ? ' · ' + new Date(h.pt).toLocaleString() : ''); a.style.opacity = ''; } else if (serverOK && !(/bond/i.test(h.sec || '') || h.rate > 0)) { a.title = 'Saved price from your sheet import — not live yet'; a.style.opacity = '.6'; } }); } catch (e) {} };
  // ⚙ Google prices: paste the Apps Script link, save and test
  async function openGP() {
    let d = document.getElementById('gpd');
    if (!d) {
      d = document.createElement('div'); d.id = 'gpd'; d.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:50;display:flex;align-items:center;justify-content:center;padding:16px';
      d.innerHTML = '<div class="c" style="max-width:640px;width:100%"><div class="k">Google Finance prices</div><p class="m">Prices are read with <b>=GOOGLEFINANCE("NSE:SYMBOL","price")</b> from your own Google Sheet, for every holding, including ones you add later. Paste the <b>Web app link</b> of your Apps Script here (it starts with https://script.google.com and ends with /exec). Setup steps are in README.md.</p>' +
        '<input id="gpu" placeholder="https://script.google.com/macros/s/…/exec" style="width:100%;padding:8px;border-radius:8px;border:1px solid var(--bd);background:var(--bg);color:var(--tx);font:inherit"><div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><button class="b p" id="gps">Save &amp; test</button><button class="b" id="gpx">Close</button></div><p class="m" id="gpr" style="margin:10px 0 0"></p></div>';
      document.body.appendChild(d);
      document.getElementById('gpx').onclick = () => { d.style.display = 'none'; };
      document.getElementById('gps').onclick = async () => {
        const r = document.getElementById('gpr'), url = document.getElementById('gpu').value.trim(); r.style.color = ''; r.textContent = 'Saving…';
        try {
          const pr = await fetch('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ googleScriptUrl: url }) }), pj = await pr.json();
          if (!pr.ok) throw new Error(pj.error);
          scriptOn = !!url; if (!url) { r.textContent = 'Link removed.'; return; }
          r.textContent = 'Saved. Testing with your Google Sheet (the first call can take up to ~30 seconds)…';
          const held = S.hold.filter(h => !(/bond/i.test(h.sec || '') || h.rate > 0) && h.s !== 'GOLD'), sym = (held.find(h => h.s === 'ITC') || held[0] || { s: 'ITC' }).s;
          const j = await (await fetch('/api/diag?symbol=' + encodeURIComponent(sym))).json();
          if (j.script && j.script.row && typeof j.script.row.price === 'number') { r.style.color = 'var(--up)'; r.textContent = '✓ Works: ' + (j.formulaEquivalent || sym) + ' = ₹' + j.script.row.price + '. Updating all prices now…'; refresh(true); }
          else { r.style.color = 'var(--dn)'; r.textContent = 'Not working yet: ' + ((j.script && (j.script.error || (j.script.row && j.script.row.error))) || 'no answer from the script'); }
        } catch (e) { r.style.color = 'var(--dn)'; r.textContent = e.message; }
      };
    }
    d.style.display = 'flex';
    try { const s = await (await fetch('/api/settings')).json(); document.getElementById('gpu').value = s.scriptUrl || ''; } catch (e) {}
  }
  gp.onclick = openGP;
  btn.onclick = () => refresh(true);
  // a new holding gets its live price straight away
  document.addEventListener('submit', e => { if (['hf', 'itf', 'bf', 'qf'].includes(e.target.id)) setTimeout(() => refresh(true), 400); }, true);
  (async function init() {
    try {
      const r = await fetch('/api/state'); serverOK = true;
      if (r.ok) { const d = await r.json(); if (d && Array.isArray(d.tx) && Array.isArray(d.hold)) { S = d; fix(); autoInt(); save(); render(); } }
      else await fetch('/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(S) });
      synced = true;
      try { scriptOn = !!(await (await fetch('/api/settings')).json()).scriptConfigured; } catch (e) {}
    } catch (e) { serverOK = false; st.textContent = 'Server not reachable — working offline with browser storage.'; return; }
    refresh(true); setInterval(() => refresh(false), 5 * 60 * 1000);
  })();
})();
