/* Quick desk — the "new version" of the Rental Desk (4 Dec 2026).
   One table of homes and people, one plain-words search, "Find matches" with a call list,
   one-tap call results, freshness and broker filters on by default. Uses the desk's globals
   (S, render, writeLead, mWrite, prepare, leadAreaKeys, isBroker, phone, esc, icon, toast, FB). */
(function () {
  const Q = window.QS = window.QS || {q: '', kind: 'both', fresh: true, brokers: false, due: false, sort: 'fresh', dir: 'desc', limit: 80, match: null, sel: new Set(), edit: null};
  const DAY = 864e5, now = () => Date.now();
  const e = s => esc(s), ic = n => icon(n);

  /* ---------- reading a lead ---------- */
  const when = l => Date.parse(l.listedAt || '') || Date.parse(l.addedAt || '') || Date.parse(l.added || '') || 0;
  const lastCall = l => (l.callHistory || []).map(c => Date.parse(c.at) || 0).sort((a, b) => b - a)[0] || 0;
  const touched = l => Math.max(when(l), lastCall(l), Date.parse(l.confirmedAt || '') || 0);
  const ageTxt = t => {if (!t) return '—'; const d = Math.floor((now() - t) / DAY); return d < 1 ? 'Today' : d === 1 ? '1 day' : d < 14 ? d + ' days' : d < 60 ? Math.round(d / 7) + ' wks' : Math.round(d / 30) + ' mths';};
  const ageCls = t => {const d = (now() - t) / DAY; return !t ? 'old' : d < 3 ? 'new' : d < 14 ? 'ok' : d < 30 ? 'mid' : 'old';};
  const bhkOf = l => {const s = [l.bhk, l.requirement, l.configuration, l.scope].join(' '); const m = s.match(/(\d(?:\.5)?)\s*-?\s*bhk/i); if (m) return Number(m[1]); if (/\b1\s*rk\b/i.test(s)) return 0.5; if (/\b(room|pg|bed|flatmate|sharing)\b/i.test(s)) return 0.25; return null;};
  const bhkTxt = n => n == null ? '' : n === 0.5 ? '1RK' : n === 0.25 ? 'Room' : n + 'BHK';
  const money = l => {try {const a = prepare(l).amount; return a == null ? null : Number(a);} catch (x) {return null;}};
  const moneyTxt = n => n == null ? '' : '₹' + (n >= 1e5 ? (n / 1e5).toFixed(n % 1e5 ? 1 : 0) + 'L' : Math.round(n / 1000) + 'k');
  const areasOf = l => leadAreaKeys(l);
  const areaTxt = l => [l.society, areasOf(l).join(', ') || l.locality].filter(Boolean).join(' · ');
  const ph = l => {try {return phone(l.phone) || '';} catch (x) {return String(l.phone || '').replace(/\D/g, '').slice(-10);}};
  const furnTxt = l => {const f = String(l.furnishing || '').toLowerCase(); return /semi/.test(f) ? 'Semi' : /un|bare/.test(f) ? 'Unfurn.' : /full|furn/.test(f) ? 'Full' : '';};
  const moveTxt = l => String(l.kind === 'owner' ? (l.availableFrom || l.available === 'yes' && '' || '') : (l.moveIn || '')).slice(0, 10);
  const geo = a => (typeof geoOf === 'function' ? geoOf(a) : null);
  const km = (p, q) => (typeof kmBetween === 'function' ? kmBetween(p, q) : 99);

  /* ---------- plain-words search ---------- */
  const num = s => {s = String(s).toLowerCase().replace(/,/g, ''); const m = s.match(/(\d+(?:\.\d+)?)\s*(k|l|lac|lakh|lakhs)?/); if (!m) return null; let v = Number(m[1]); if (m[2] === 'k') v *= 1000; else if (m[2]) v *= 1e5; else if (v < 1000) v *= 1000; return v;};
  function parse(q) {
    const out = {bhk: null, min: null, max: null, kind: null, words: []};
    let s = ' ' + String(q || '').toLowerCase() + ' ';
    s = s.replace(/(\d(?:\.5)?)\s*-?\s*bhk/g, (_, n) => {out.bhk = Number(n); return ' ';}).replace(/\b1\s*rk\b/g, () => {out.bhk = 0.5; return ' ';});
    s = s.replace(/\b(under|below|upto|up to|within|max|<)\s*(₹|rs\.?)?\s*([\d.,]+\s*(k|l|lac|lakh|lakhs)?)/g, (_, a, b, n) => {out.max = num(n); return ' ';});
    s = s.replace(/\b(above|over|min|from|>)\s*(₹|rs\.?)?\s*([\d.,]+\s*(k|l|lac|lakh|lakhs)?)/g, (_, a, b, n) => {out.min = num(n); return ' ';});
    s = s.replace(/(₹|rs\.?)?\s*\b(\d+(?:\.\d+)?\s*(k|l|lac|lakh|lakhs))\b/g, (_, a, n) => {const v = num(n); out.min = v * 0.85; out.max = v * 1.15; return ' ';});
    if (/\b(tenants?|looking|seekers?|families|family|bachelors?|people)\b/.test(s)) out.kind = 'tenant';
    if (/\b(owners?|homes?|houses?|flats? for rent|properties|property|to let)\b/.test(s)) out.kind = out.kind ? null : 'owner';
    s = s.replace(/\b(tenants?|looking|seekers?|owners?|homes?|houses?|properties|property|for|rent|in|at|near|the|a|flats?|to let|people)\b/g, ' ');
    out.words = s.split(/\s+/).filter(w => w.length >= 2);
    return out;
  }
  const hay = l => [l.name, l.society, l.locality, areasOf(l).join(' '), l.requirement, l.notes, l.furnishing, ph(l)].join(' ').toLowerCase();

  /* ---------- the list ---------- */
  function rows() {
    const P = parse(Q.q), today = localDay();
    const kind = P.kind || (Q.kind === 'both' ? null : Q.kind);
    return S.leads.filter(l => {
      if (l.deletedAt || l.status === 'closed' || l.movedAway) return false;
      if (kind && l.kind !== kind) return false;
      if (!Q.brokers && isBroker(l)) return false;
      if (Q.brokers === 'only' && !isBroker(l)) return false;
      if (Q.fresh && now() - touched(l) > 30 * DAY) return false;
      if (Q.due && !(l.followup && String(l.followup).slice(0, 10) <= today)) return false;
      if (P.bhk != null) {const b = bhkOf(l); if (b != null && b !== P.bhk) return false;}
      const m = money(l); if (m != null && ((P.max && m > P.max) || (P.min && m < P.min))) return false;
      if (P.words.length) {const h = hay(l); if (!P.words.every(w => h.includes(w))) return false;}
      return true;
    }).sort((a, b) => {
      const k = Q.sort, d = Q.dir === 'asc' ? 1 : -1;
      const v = l => k === 'fresh' ? touched(l) : k === 'rent' ? (money(l) ?? -1) : k === 'bhk' ? (bhkOf(l) ?? -1) : k === 'call' ? lastCall(l) : k === 'area' ? areaTxt(l).toLowerCase() : String(l.name || '').toLowerCase();
      const x = v(a), y = v(b); return x < y ? -d : x > y ? d : 0;
    });
  }
  const chip = (on, attrs, label, icn) => `<button class="qd-chip ${on ? 'on' : ''}" ${attrs}>${icn ? ic(icn) : ''}${label}</button>`;
  const th = (k, t) => `<th><button class="qd-th ${Q.sort === k ? 'on' : ''}" data-q="sort" data-k="${k}">${t}${Q.sort === k ? (Q.dir === 'asc' ? ' ↑' : ' ↓') : ''}</button></th>`;
  const cell = (l, f, val, ph_) => `<td class="qd-ed" data-q="edit" data-id="${e(l.id)}" data-f="${f}" title="Click to edit">${val ? e(val) : `<span class="qd-ph">${ph_}</span>`}</td>`;
  function rowHtml(l, opt = {}) {
    const p = ph(l), own = l.kind === 'owner', t = touched(l), lc = lastCall(l);
    const lastOut = (l.callHistory || []).slice(-1)[0]?.outcome || '';
    return `<tr data-row="${e(l.id)}" class="${opt.sel ? 'sel' : ''}">
      ${opt.pick ? `<td class="qd-pick"><input type="checkbox" data-q="pick" data-id="${e(l.id)}" ${opt.sel ? 'checked' : ''} aria-label="Add to call list"></td>` : ''}
      <td><span class="qd-kind ${own ? 'own' : 'ten'}">${own ? 'Home' : 'Tenant'}</span>${isBroker(l) ? '<span class="qd-brk">Broker</span>' : ''}</td>
      <td class="qd-who"><b class="nodict">${e(l.name || (own ? 'Owner' : 'Tenant'))}</b>${p ? `<a class="qd-tel" href="tel:+91${e(p)}">${e(p)}</a>` : '<span class="qd-ph">no number</span>'}</td>
      ${cell(l, 'area', areaTxt(l), 'Add area')}
      ${cell(l, 'bhk', bhkTxt(bhkOf(l)), 'BHK?')}
      ${cell(l, 'rent', moneyTxt(money(l)), own ? 'Rent?' : 'Budget?')}
      ${cell(l, 'furn', furnTxt(l), '—')}
      <td><span class="qd-age ${ageCls(t)}">${ageTxt(t)}</span></td>
      <td class="qd-last">${lc ? `${ageTxt(lc)}<small>${e(lastOut)}</small>` : '<span class="qd-ph">Never</span>'}</td>
      <td class="qd-acts">${opt.score != null ? `<span class="qd-score" title="How well it fits">${opt.score}%</span>` : ''}
        ${opt.pick ? '' : `<button class="btn primary qd-mbtn" data-q="match" data-id="${e(l.id)}">${ic('sparkles')} Find ${own ? 'tenants' : 'homes'}</button>`}
        <button class="btn qd-ibtn" data-q="out" data-o="spoke" data-id="${e(l.id)}" title="Spoke to them">${ic('phone-call')}</button>
        <button class="btn qd-ibtn" data-q="out" data-o="noans" data-id="${e(l.id)}" title="No answer">${ic('phone-missed')}</button>
        <button class="btn qd-ibtn danger" data-q="out" data-o="gone" data-id="${e(l.id)}" title="${own ? 'No longer available' : 'No longer looking'}">${ic('circle-x')}</button></td></tr>`;
  }
  function tableHtml(list, opt = {}) {
    return `<div class="qd-tablewrap"><table class="qd-table"><thead><tr>${opt.pick ? '<th></th>' : ''}<th>Type</th>${th('name', 'Name · phone')}${th('area', 'Area / society')}${th('bhk', 'BHK')}${th('rent', 'Rent / budget')}<th>Furnished</th>${th('fresh', 'Posted')}${th('call', 'Last call')}<th></th></tr></thead>
      <tbody>${list.map(x => rowHtml(x.l || x, {...opt, score: x.score, sel: opt.pick && Q.sel.has((x.l || x).id)})).join('') || `<tr><td colspan="10" class="qd-empty">Nothing matches. Try fewer words, or turn off <b>Last 30 days</b>.</td></tr>`}</tbody></table></div>`;
  }
  function view() {
    const all = rows(), list = all.slice(0, Q.limit);
    const P = parse(Q.q), hints = [P.bhk != null ? bhkTxt(P.bhk) : '', P.max ? 'up to ' + moneyTxt(P.max) : '', P.min && !P.max ? 'from ' + moneyTxt(P.min) : '', P.kind ? (P.kind === 'owner' ? 'homes' : 'tenants') : '', P.words.length ? '“' + P.words.join(' ') + '”' : ''].filter(Boolean);
    return `<div class="qd">
      <div class="qd-head"><div><h1>Quick desk</h1><p class="sub">Search like a sheet. Click a cell to fix it. <b>Find matches</b> gives you who to call.</p></div>
        <div class="row"><button class="btn" data-add="tenant">${ic('user-plus')} Add tenant</button><button class="btn" data-add="owner">${ic('house-plus')} Add home</button></div></div>
      <div class="qd-search"><span class="qd-sicon">${ic('search')}</span><input id="qd-q" data-q="q" value="${e(Q.q)}" placeholder="e.g. 3bhk gachibowli under 60k  ·  tenants 2bhk kondapur  ·  prestige" autocomplete="off">${Q.q ? '<button class="btn link" data-q="clear">Clear</button>' : ''}</div>
      <div class="qd-bar">
        <div class="qd-seg">${[['both', 'All'], ['owner', 'Homes'], ['tenant', 'Tenants']].map(([k, t]) => `<button class="${Q.kind === k ? 'on' : ''}" data-q="kind" data-k="${k}">${t}</button>`).join('')}</div>
        ${chip(Q.fresh, 'data-q="fresh"', 'Last 30 days', 'clock')}${chip(Q.due, 'data-q="due"', 'Follow-ups due', 'calendar-clock')}${chip(Q.brokers, 'data-q="brokers"', 'Show brokers', 'briefcase')}
        <span class="qd-count" id="qd-count">${all.length} ${all.length === 1 ? 'lead' : 'leads'}${hints.length ? ' · ' + e(hints.join(' · ')) : ''}</span></div>
      <div id="qd-body">${tableHtml(list)}${all.length > list.length ? `<div class="qd-more"><button class="btn" data-q="more">Show ${Math.min(80, all.length - list.length)} more</button></div>` : ''}</div>
    </div>`;
  }

  /* ---------- matching ---------- */
  function score(a, b) {
    let s = 0, w = 0;
    const A = areasOf(a), B = areasOf(b);
    w += 40; if (A.length && B.length) {if (A.some(x => B.includes(x))) s += 40; else {const ga = A.map(geo).filter(Boolean), gb = B.map(geo).filter(Boolean); const d = ga.length && gb.length ? Math.min(...ga.flatMap(p => gb.map(q => km(p, q)))) : 99; s += d <= 3 ? 30 : d <= 6 ? 18 : d <= 10 ? 6 : 0;}} else s += 12;
    w += 25; const x = bhkOf(a), y = bhkOf(b); s += x == null || y == null ? 8 : x === y ? 25 : Math.abs(x - y) <= 0.5 ? 18 : Math.abs(x - y) <= 1 ? 8 : 0;
    w += 25; const own = a.kind === 'owner' ? a : b, ten = a.kind === 'owner' ? b : a, r = money(own), bud = money(ten);
    s += r == null || bud == null ? 8 : r <= bud ? 25 : r <= bud * 1.1 ? 16 : r <= bud * 1.2 ? 6 : 0;
    w += 10; const age = (now() - touched(b)) / DAY; s += age < 7 ? 10 : age < 30 ? 5 : 0;
    return Math.round(s / w * 100);
  }
  function matchesFor(src) {
    const want = src.kind === 'owner' ? 'tenant' : 'owner';
    return S.leads.filter(l => l.kind === want && !l.deletedAt && l.status !== 'closed' && !l.movedAway && ph(l) && (Q.brokers || !isBroker(l)) && now() - touched(l) <= 45 * DAY)
      .filter(l => {const own = src.kind === 'owner' ? src : l, ten = src.kind === 'owner' ? l : src, r = money(own), b = money(ten), x = bhkOf(src), y = bhkOf(l);
        if (r != null && b != null && r > b * 1.3) return false; // budget clearly too low
        if (x != null && y != null && x >= 1 && y >= 1 && Math.abs(x - y) > 1) return false; // size far off
        return true;})
      .map(l => ({l, score: score(src, l)})).filter(x => x.score >= 35).sort((a, b) => b.score - a.score || touched(b.l) - touched(a.l)).slice(0, 40);
  }
  function matchHtml() {
    const src = S.byId.get(Q.match); if (!src) return '';
    const own = src.kind === 'owner', list = matchesFor(src), picked = list.filter(x => Q.sel.has(x.l.id));
    const facts = [areaTxt(src), bhkTxt(bhkOf(src)), moneyTxt(money(src)) && (own ? 'rent ' : 'budget ') + moneyTxt(money(src))].filter(Boolean).join(' · ') || 'details not filled yet';
    return `<div class="qd-ov" data-q="mclose"><section class="qd-panel" role="dialog" aria-modal="true" aria-label="Matches">
      <div class="qd-phead"><div><p class="qd-eyebrow">${own ? 'Tenants for this home' : 'Homes for this tenant'}</p><h2 class="nodict">${e(src.name || (own ? 'Owner' : 'Tenant'))} <small>${e(facts)}</small></h2></div><button class="btn" data-q="mclose">${ic('x')} Close</button></div>
      <p class="sub">Best fit first: same or nearby area, same BHK, ${own ? 'budget covers the rent' : 'rent within budget'}, posted recently. Tick the ones to call.</p>
      ${list.length ? tableHtml(list, {pick: true}) : `<p class="qd-empty">No good matches yet. ${!areasOf(src).length || bhkOf(src) == null || money(src) == null ? 'Fill in the area, BHK and ' + (own ? 'rent' : 'budget') + ' on this lead to get better matches.' : 'Try again when new leads come in, or turn on Show brokers.'}</p>`}
      ${picked.length ? `<div class="qd-calllist"><h3>${ic('list-checks')} Call list · ${picked.length}</h3>
        ${picked.map(({l}) => `<div class="qd-cl"><b class="nodict">${e(l.name || '—')}</b><a class="btn" href="tel:+91${e(ph(l))}">${ic('phone')} ${e(ph(l))}</a><span class="qd-cl-meta">${e([areaTxt(l), bhkTxt(bhkOf(l)), moneyTxt(money(l))].filter(Boolean).join(' · '))}</span>
          <span class="qd-cl-acts">${[['interested', 'Interested', 'thumbs-up'], ['visit', 'Visit booked', 'calendar-check'], ['no', 'Not interested', 'thumbs-down'], ['noans', 'No answer', 'phone-missed']].map(([k, t, i]) => `<button class="btn ${(Q.done?.[l.id] === k) ? 'on' : ''}" data-q="mout" data-o="${k}" data-id="${e(l.id)}">${ic(i)} ${t}</button>`).join('')}</span></div>`).join('')}
        ${!own ? `<div class="row"><a class="btn primary" target="_blank" rel="noopener" href="https://wa.me/91${e(ph(src))}?text=${encodeURIComponent('Hi ' + (src.name || '') + ', here are homes that fit what you are looking for:\n' + picked.map(({l}, i) => `${i + 1}. ${[l.society || 'Home', areasOf(l)[0] || l.locality, bhkTxt(bhkOf(l)), moneyTxt(money(l)) && moneyTxt(money(l)) + '/month', furnTxt(l) && furnTxt(l) + ' furnished'].filter(Boolean).join(' · ')}`).join('\n') + '\nTell me which ones you want to visit. — TrustKeyper')}">${ic('message-circle')} Send these ${picked.length} homes on WhatsApp</a></div>` : ''}
      </div>` : ''}
    </section></div>`;
  }

  /* ---------- writing ---------- */
  async function save(l, patch, msg) {const ok = await writeLead({...S.byId.get(l.id) || l, ...patch}); if (ok && msg) toast(msg); return ok;}
  function logCall(l, outcome) {return [...(l.callHistory || []).slice(-49), {at: new Date().toISOString(), outcome}];}
  async function outcome(id, o) {
    const l = S.byId.get(id); if (!l) return; const own = l.kind === 'owner';
    if (o === 'spoke') await save(l, {callHistory: logCall(l, 'Called'), confirmedAt: new Date().toISOString(), available: 'yes'}, 'Saved: spoke to them.');
    else if (o === 'noans') await save(l, {callHistory: logCall(l, 'No answer')}, 'Saved: no answer.');
    else if (o === 'gone') {if (!confirm(own ? 'Mark this home as no longer available?' : 'Mark this person as no longer looking?')) return;
      await save(l, {callHistory: logCall(l, 'Called'), status: 'closed', closeReason: own ? 'unavailable' : 'tenant-gone', closedAt: new Date().toISOString(), available: 'no'}, own ? 'Removed: no longer available.' : 'Removed: no longer looking.');}
    refresh();
  }
  async function matchOutcome(id, o) {
    const src = S.byId.get(Q.match), other = S.byId.get(id); if (!src || !other) return;
    const ten = src.kind === 'tenant' ? src : other, home = src.kind === 'tenant' ? other : src;
    const stage = {interested: 'interested', visit: 'visit', no: null, noans: null}[o];
    await save(other, {callHistory: logCall(other, o === 'noans' ? 'No answer' : 'Called')});
    if (typeof mWrite === 'function') {
      if (stage) await mWrite(ten.id, x => ({shortlist: {...(x.shortlist || {}), [home.id]: {...((x.shortlist || {})[home.id] || {}), added: ((x.shortlist || {})[home.id] || {}).added || 'manual', stage}}}), (o === 'visit' ? 'Visit booked: ' : 'Interested: ') + homeName(home));
      else if (o === 'no') await mWrite(ten.id, x => ({hiddenHomes: {...(x.hiddenHomes || {}), [home.id]: {reason: 'Not interested', at: new Date().toISOString()}}}), 'Not interested: ' + homeName(home));
    }
    Q.done = {...(Q.done || {}), [id]: o}; toast({interested: 'Saved: interested.', visit: 'Saved: visit booked.', no: 'Saved: not interested.', noans: 'Saved: no answer.'}[o]); paintMatch();
  }
  async function editCell(id, f, v) {
    const l = S.byId.get(id); if (!l) return; v = String(v || '').trim();
    if (f === 'area') {const parts = v.split('·').map(x => x.trim()); await save(l, parts.length > 1 ? {society: parts[0], locality: parts[1]} : {locality: v});}
    else if (f === 'bhk') {const n = v.match(/(\d(?:\.5)?)/); const t = /rk/i.test(v) ? '1RK' : /room|pg/i.test(v) ? 'Room' : n ? n[1] + 'BHK' : v; const r = String(l.requirement || ''); await save(l, {requirement: /\d(?:\.5)?\s*-?\s*bhk|1\s*rk|\broom\b/i.test(r) ? r.replace(/\d(?:\.5)?\s*-?\s*bhk|1\s*rk|\broom\b/i, t) : (t + ' ' + r).trim()});}
    else if (f === 'rent') {const n = num(v); await save(l, {amountText: n ? '₹' + Math.round(n).toLocaleString('en-IN') : v});}
    else if (f === 'furn') await save(l, {furnishing: /semi/i.test(v) ? 'semi-furnished' : /un|bare/i.test(v) ? 'unfurnished' : /f/i.test(v) ? 'fully furnished' : v});
    refresh();
  }

  /* ---------- painting without losing the search box ---------- */
  function refresh() {
    const b = document.getElementById('qd-body'); if (!b) return;
    const all = rows(), list = all.slice(0, Q.limit);
    b.innerHTML = tableHtml(list) + (all.length > list.length ? `<div class="qd-more"><button class="btn" data-q="more">Show ${Math.min(80, all.length - list.length)} more</button></div>` : '');
    const c = document.getElementById('qd-count'); if (c) {const P = parse(Q.q); const h = [P.bhk != null ? bhkTxt(P.bhk) : '', P.max ? 'up to ' + moneyTxt(P.max) : '', P.min && !P.max ? 'from ' + moneyTxt(P.min) : '', P.kind ? (P.kind === 'owner' ? 'homes' : 'tenants') : '', P.words.length ? '“' + P.words.join(' ') + '”' : ''].filter(Boolean); c.textContent = `${all.length} ${all.length === 1 ? 'lead' : 'leads'}${h.length ? ' · ' + h.join(' · ') : ''}`;}
    if (Q.match) paintMatch();
  }
  function paintMatch() {let ov = document.getElementById('qd-layer'); if (!ov) {ov = document.createElement('div'); ov.id = 'qd-layer'; document.body.appendChild(ov);} ov.innerHTML = Q.match ? matchHtml() : ''; document.body.classList.toggle('qd-lock', !!Q.match);}
  function startEdit(td) {
    if (td.querySelector('input')) return; const l = S.byId.get(td.dataset.id); if (!l) return; const f = td.dataset.f;
    const cur = f === 'area' ? [l.society, l.locality].filter(Boolean).join(' · ') : f === 'bhk' ? bhkTxt(bhkOf(l)) : f === 'rent' ? (money(l) ?? '') : furnTxt(l);
    td.innerHTML = f === 'furn' ? `<select class="qd-in"><option value="">—</option>${['Full', 'Semi', 'Unfurnished'].map(o => `<option ${o.startsWith(cur || 'x') ? 'selected' : ''}>${o}</option>`).join('')}</select>`
      : `<input class="qd-in" value="${e(cur)}" placeholder="${f === 'area' ? 'Society · Area' : f === 'bhk' ? '2BHK' : f === 'rent' ? '45000' : ''}">`;
    const inp = td.querySelector('.qd-in'); inp.focus(); inp.select?.();
    let done = false; const fin = ok => {if (done) return; done = true; if (ok && String(inp.value) !== String(cur)) editCell(l.id, f, inp.value); else refresh();};
    inp.addEventListener('keydown', ev => {if (ev.key === 'Enter') fin(true); if (ev.key === 'Escape') fin(false);});
    inp.addEventListener('blur', () => fin(true)); if (f === 'furn') inp.addEventListener('change', () => fin(true));
  }

  /* ---------- events ---------- */
  let tmr;
  document.addEventListener('input', ev => {const t = ev.target; if (t.dataset?.q !== 'q') return; Q.q = t.value; Q.limit = 80; clearTimeout(tmr); tmr = setTimeout(refresh, 150);});
  document.addEventListener('click', ev => {
    const b = ev.target.closest('[data-q]'); if (!b || !(b.closest('.qd') || b.closest('#qd-layer'))) return;
    const k = b.dataset.q;
    if (k === 'mclose') {if (b.classList.contains('qd-ov') && ev.target !== b) return; Q.match = null; Q.sel = new Set(); Q.done = {}; paintMatch(); return;}
    if (k === 'q' || k === 'pick' && false) return;
    if (k === 'kind') {Q.kind = b.dataset.k; render(true); return;}
    if (k === 'fresh' || k === 'due') {Q[k] = !Q[k]; render(true); return;}
    if (k === 'brokers') {Q.brokers = !Q.brokers; render(true); return;}
    if (k === 'clear') {Q.q = ''; render(true); return;}
    if (k === 'more') {Q.limit += 80; refresh(); return;}
    if (k === 'sort') {const s = b.dataset.k; if (Q.sort === s) Q.dir = Q.dir === 'asc' ? 'desc' : 'asc'; else {Q.sort = s; Q.dir = ['name', 'area'].includes(s) ? 'asc' : 'desc';} refresh(); return;}
    if (k === 'edit') {startEdit(b); return;}
    if (k === 'match') {Q.match = b.dataset.id; Q.sel = new Set(); Q.done = {}; paintMatch(); return;}
    if (k === 'pick') {const id = b.dataset.id; Q.sel.has(id) ? Q.sel.delete(id) : Q.sel.add(id); paintMatch(); return;}
    if (k === 'out') {outcome(b.dataset.id, b.dataset.o); return;}
    if (k === 'mout') {matchOutcome(b.dataset.id, b.dataset.o); return;}
  });
  document.addEventListener('keydown', ev => {if (ev.key === 'Escape' && Q.match) {Q.match = null; paintMatch();}});

  window.QuickDesk = {view, refresh, after() {if (Q.match) paintMatch();}};
})();
