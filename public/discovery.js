/* Area discovery (Ajay's collector, handoff 28 Nov 2026), wired into rentaldesk.trustkeyper.com.
   Changes from the handoff copy: the callable runs on the staging collector app (window.stageApp),
   and 'Add to desk' also creates the lead in THIS desk (window.deskImportDiscovery). */
(() => {
  'use strict';
  const D = {catalog: null, loading: false, busy: '', error: '', notice: '',
    stateCode: 'TS', city: '', locality: '', location: null, sources: [],
    records: [], jobs: [], activeCollectionId: null, nextCursor: null, kind: 'all', sourceFilter: 'all',
    importSource: 'other', reference: '', authorized: false, media: false, rows: null,
    filename: '', importResult: null, places: [], showImages: false, timer: null,
    reviewId: null, reviewDrafts: {}, duplicateResults: {}, captureOpen: false,
    browserReady: false, browserBusy: false, browserNotice: '', browserChecked: false, browserVersion: '', browserStop: false,
    facebookGroups: [], groupLocation: null, groupDirty: false, groupNotice: '', groupUrlDraft: '', groupManaging: false, groupStop: false,
    watches: [], watchNotice: '', areas: [], areaResults: [], areaNotice: '', areaBusy: false, areaStop: false,
    post: {sourceId: 'facebook', sourceUrl: '', text: '', kind: '', listedAt: '', authorized: false, reference: ''}, postPreview: null};
  const e = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const redraw = () => { if (S.view === 'discovery') render(true); };
  const label = id => D.catalog?.sources.find(s => s.id === id)?.name || id;
  const agentChannel = 'rentaldesk-browser-agent-v1', agentRequests = new Map();
  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin || event.data?.channel !== agentChannel) return;
    if (event.data.direction === 'ready') {D.browserReady = true; D.browserVersion = event.data.version || ''; redraw(); return;}
    if (event.data.direction !== 'response') return;
    const pending = agentRequests.get(event.data.id);
    if (!pending) return;
    clearTimeout(pending.timer); agentRequests.delete(event.data.id);
    if (event.data.error) pending.reject(new Error(event.data.error)); else pending.resolve(event.data);
  });
  function agentRequest(action, location, timeout = 90000, options = {}) {
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      const timer = setTimeout(() => {agentRequests.delete(id); reject(new Error('The browser agent did not respond. Check that the extension is installed in this Chrome profile.'));}, timeout);
      agentRequests.set(id, {resolve, reject, timer});
      window.postMessage({channel: agentChannel, direction: 'request', id, action, location, scope: D.catalog?.browserScope, ...options}, window.location.origin);
    });
  }
  async function collectInBrowser(location, groups = [], options = {}) {
    if (D.browserBusy) return;
    D.browserBusy = true; D.browserStop = false; D.browserNotice = 'Searching public Facebook posts and discovering local rental groups…'; redraw();
    let sessionId, done = false, totals = {created: 0, updated: 0, rejected: 0, withoutContact: 0}, batches = 0, segments = 0, failure = '', stopReason = '', resumable = false;
    try {
      do {
        const {result} = await agentRequest(sessionId ? 'continue' : 'collect', location, 90000, {sessionId, groups, daily: options.daily === true});
        sessionId = result.sessionId; done = result.done !== false; stopReason = result.stopReason || ''; batches++;
        if (result.groupObservations?.length) {
          const observed = await call({action: 'observeFacebookGroups', location, groups: result.groupObservations});
          if (D.groupLocation?.key === location.key) D.facebookGroups = observed.groups;
        }
        const imported = await call({action: 'captureBrowser', location, posts: result.posts || [], coverage: result.coverage || [],
          observedAt: result.observedAt || new Date().toISOString(), requestId: 'browser-' + (result.batchId || crypto.randomUUID()), runId: sessionId, partial: result.partial === true,
          permission: {authorized: true, reference: 'Admin requested visible rental posts from public sources and explicitly selected joined groups for this exact area.', mediaRightsConfirmed: false}});
        for (const key of ['created', 'updated', 'rejected', 'withoutContact']) totals[key] += imported[key] || 0;
        if (result.batchId) await agentRequest('ack', location, 15000, {sessionId, batchId: result.batchId, daily: options.daily === true});
        resumable = result.resumable === true;
        D.browserNotice = `Facebook: ${totals.created} new records · ${totals.updated} refreshed · ${totals.rejected} outside-area, ambiguous or invalid posts excluded.`;
        if (totals.withoutContact) D.browserNotice += ` ${totals.withoutContact} excluded because no usable contact number was supplied.`;
        if (result.progress) D.browserNotice += ` ${result.progress.groupsDiscovered} groups discovered · ${result.progress.routesChecked} searches/feeds checked · ${result.progress.postsRead} unique posts read.`;
        const access = (result.coverage || []).filter(c => !['collected', 'checked', 'scanning'].includes(c.status)).map(c => c.message || c.status).slice(0, 3).join(' ');
        if (access) D.browserNotice += ' ' + access;
        if (done) D.browserNotice += resumable ? ' Progress saved. More source results remain; continue the saved scan.' : result.stopReason === 'run_limit' ? ' Search limit reached; coverage remains partial.' : ' Visible search finished; Facebook coverage remains partial.';
        else D.browserNotice += D.browserStop ? ' Stopping after this batch.' : ' Continuing through public posts, discovered groups and their feeds…';
        await refresh(); redraw();
        if (done && resumable && options.backfill && !D.browserStop && !['login_required', 'access_blocked', 'owner_closed'].includes(stopReason) && ++segments < 6) {sessionId = null; done = false; batches = 0;}
      } while (!done && !D.browserStop && batches < 24);
      if (!done) D.browserNotice += ' Stopped; records already collected were saved.';
    } catch (error) {failure = error.message; D.browserNotice = 'Facebook browser collection: ' + error.message;}
    finally {if (sessionId && !done) await agentRequest(queueCapable() ? 'pause' : 'cancel', location, 10000, {sessionId, daily: options.daily === true}).catch(() => {}); D.browserBusy = false; redraw();}
    return {...totals, status: failure || ['login_required', 'access_blocked'].includes(stopReason) ? 'failed' : 'completed_with_gaps',
      message: failure || D.browserNotice, pendingGroups: D.facebookGroups.filter(g => g.selected && g.membership === 'pending').length};
  }
  const groupCapable = () => D.browserReady && (Number(D.browserVersion.split('.')[0]) > 0 || Number(D.browserVersion.split('.')[0]) === 0 && Number(D.browserVersion.split('.')[1]) >= 3);
  const queueCapable = () => D.browserReady && (Number(D.browserVersion.split('.')[0]) > 0 || Number(D.browserVersion.split('.')[1]) >= 4);
  const headerCapable = () => queueCapable() && (Number(D.browserVersion.split('.')[0]) > 0 || Number(D.browserVersion.split('.')[1]) > 4 || Number(D.browserVersion.split('.')[2]) >= 1);
  function groupJoinMatch(group, area) {
    const fold = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const name = ' ' + fold(group.name) + ' ', city = fold(area.city).replace(/^new /, '');
    const local = fold(area.locality.split(',').at(-1)).replace(/\s+phase\s+(?:\d+|iii)$/, '');
    return Boolean(local && local !== city && name.includes(' ' + local + ' ')) || Boolean(city && name.includes(' ' + city + ' ') && /\b(?:rent(?:al|als|s)?|flats?|flatmates?|rooms?|roommates?|housing|property|properties|accommodation|pg|paying guest|to let)\b/.test(name));
  }
  async function loadFacebookGroups(location) {
    if (D.groupLocation?.key !== location.key) {
      D.facebookGroups = (await call({action: 'facebookGroups', location})).groups;
      D.groupLocation = location; D.groupDirty = false;
    }
    return D.facebookGroups;
  }
  async function saveFacebookGroupSelection(location) {
    if (D.groupDirty) {
      D.facebookGroups = (await call({action: 'selectFacebookGroups', location, urls: D.facebookGroups.filter(g => g.selected).map(g => g.url)})).groups;
      D.groupDirty = false;
    }
    return D.facebookGroups.filter(g => g.selected).map(g => ({url: g.url, name: g.name}));
  }
  function groupOutcome(g) {
    const st = g.status || '', mb = g.membership || '';
    if (mb === 'member') return {cat: 'joined', reason: 'Joined. Posts will be collected', fix: ''};
    if (mb === 'pending') return {cat: 'pending', reason: 'Join request sent. Waiting for the group admin', fix: 'open'};
    if (st === 'questions_required' || mb === 'questions_required') return {cat: 'questions', reason: 'Group asks membership questions or rules', fix: 'open'};
    if (mb === 'not_joined') return {cat: 'needJoin', reason: g.visibility === 'Private' || /private/i.test(g.visibility || '') ? 'Private group. Join it to read posts' : 'Not joined yet. Join it to collect reliably', fix: 'join'};
    if (st === 'login_required' || mb === 'login_required') return {cat: 'failed', reason: 'Facebook is signed out in this Chrome', fix: 'signin'};
    if (st === 'access_blocked' || mb === 'access_blocked') return {cat: 'failed', reason: 'Facebook showed a security check or blocked the page', fix: 'signin'};
    if (st === 'private_group') return {cat: 'needJoin', reason: 'Private group. Join it to read posts', fix: 'join'};
    if (st === 'unavailable') return {cat: 'failed', reason: g.message || 'Facebook did not load the group in time', fix: 'retry'};
    return {cat: 'failed', reason: g.message || 'Could not confirm the group (it may be deleted, renamed or the link is wrong)', fix: 'open'};
  }
  function groupReportHtml() {
    const R = D.groupReport; if (!R) return '';
    const by = c => R.rows.filter(r => r.cat === c), n = c => by(c).length;
    const okN = n('joined') + n('needJoin') + n('pending') + n('questions');
    const cats = [
      ['failed', 'Not added', 'bad', true],
      ['needJoin', 'Added, you need to join', 'warn', true],
      ['questions', 'Added, answer group questions', 'warn', false],
      ['pending', 'Added, waiting for admin approval', 'info', false],
      ['joined', 'Added and joined', 'good', false],
      ['waiting', 'Still to check', 'info', false]];
    const signin = by('failed').some(r => r.fix === 'signin');
    const fixBtn = r => r.fix === 'retry' ? `<button class="btn link" data-discovery="${R.joining ? 'wizRetryOne' : 'groupRetryOne'}" data-url="${e(r.url)}">Retry</button>`
      : r.fix === 'signin' ? `<a class="btn link" href="https://www.facebook.com/" target="_blank" rel="noopener">Sign in ↗</a>`
      : `<a class="btn link" href="${e(r.url)}" target="_blank" rel="noopener">${r.fix === 'join' ? 'Open and join ↗' : 'Open group ↗'}</a>`;
    const bulk = c => R.joining ? '' : c === 'failed' ? `${signin ? '<a class="btn" href="https://www.facebook.com/" target="_blank" rel="noopener">1. Sign in to Facebook ↗</a>' : ''}<button class="btn primary" data-discovery="groupRetryFailed" ${R.running ? 'disabled' : ''}>${signin ? '2. ' : ''}Retry ${n('failed')} not added</button>`
      : c === 'needJoin' ? `<button class="btn primary" data-discovery="groupJoinPasted" ${R.running ? 'disabled' : ''}>Send join requests to these ${n('needJoin')}</button>` : '';
    const pct = R.total ? Math.round(R.done / R.total * 100) : 0;
    return `<div class="gr-report">
      <div class="row"><b>${R.running ? `Checking ${R.done} of ${R.total} pasted groups…` : `${okN} of ${R.total} pasted groups added`}</b><span class="grow"></span>${!R.running ? '<button class="btn link" data-discovery="groupReportClose">Hide report</button>' : ''}</div>
      ${R.running ? `<div class="gr-bar"><i style="width:${pct}%"></i></div>` : ''}
      <div class="gr-chips">${cats.filter(([c]) => n(c)).map(([c, label, tone]) => `<span class="gr-chip ${tone}"><b>${n(c)}</b> ${label}</span>`).join('')}</div>
      ${cats.filter(([c]) => n(c)).map(([c, label, tone, open]) => {
        const rows = by(c), reasons = {};
        for (const r of rows) reasons[r.reason] = (reasons[r.reason] || 0) + 1;
        return `<details class="gr-group ${tone}" ${open && !R.running ? 'open' : ''}><summary><b>${rows.length}</b> ${label}${c === 'failed' ? ' · ' + Object.entries(reasons).map(([k, v]) => `${e(k)} (${v})`).join(' · ') : ''}</summary>
          ${!R.running && bulk(c) ? `<div class="row gr-fix">${bulk(c)}</div>` : ''}
          <div class="gr-rows">${rows.map(r => `<div class="gr-row"><a href="${e(r.url)}" target="_blank" rel="noopener">${e(r.name)}</a><span>${e(r.reason)}</span>${R.running || c === 'joined' || c === 'waiting' ? '' : fixBtn(r)}</div>`).join('')}</div></details>`;
      }).join('')}</div>`;
  }

  // ---- Discover & join wizard: 1 ask how to search → 2 pick groups → 3 join only the ones picked ----
  const wizCapable = () => D.browserReady && (() => {const [a, b, c] = D.browserVersion.split('.').map(Number); return a > 0 || b > 4 || b === 4 && c >= 3;})();
  function wizAreaLabel() {const l = D.groupLocation || {city: D.city, locality: D.locality}; return [l.locality, l.city].filter(Boolean).join(', ');}
  function wizDefaults() {
    const loc = (D.groupLocation?.locality || D.locality || '').split(',')[0].trim(), city = (D.groupLocation?.city || D.city || 'Hyderabad').trim();
    return [loc && `${loc} flats for rent`, loc && `${loc} flat and flatmates`, loc && `${loc} rooms for rent`, `${city} flats for rent no brokers`, `${city} flat and flatmates`, `${city} to let`].filter(Boolean).join('\n');
  }
  function wizOpen() {
    D.wiz = {step: 'ask', keywords: D.wiz?.keywords || wizDefaults(), refs: D.wiz?.refs || '', found: [], sel: new Set(), hideJoined: true, note: '', error: ''}; redraw();
  }
  const wizKeywords = () => [...new Set(String(D.wiz.keywords || '').split(/\n|,|;/).map(k => k.replace(/\s+/g, ' ').trim()).filter(k => k.length >= 3))];
  const wizRefLinks = () => [...new Set([...String(D.wiz.refs || '').matchAll(/facebook\.com\/groups\/([\w.-]+)/gi)].map(m => m[1]).filter(id => !/^(feed|discover|joins|search|create)$/i.test(id)))].slice(0, 5).map(id => ({url: 'https://www.facebook.com/groups/' + id + '/', name: 'Reference group'}));
  async function wizLocation() {
    const areaSet = String(D.city || '').trim().length > 1 && String(D.locality || '').trim().length > 1;
    if (!areaSet && !D.groupLocation) throw new Error('Choose the area first (State, City, Locality at the top of this page).');
    const {location} = await call({action: 'resolve', location: areaSet ? currentLocation() : D.groupLocation});
    D.city = location.city; D.locality = location.locality; await loadFacebookGroups(location); return location;
  }
  async function wizFind() {
    const W = D.wiz; W.error = '';
    if (!wizCapable()) {W.error = 'Your Chrome extension is an older version. Open chrome://extensions, click the reload ↻ icon on "TrustKeyper Rental Desk browser agent", then refresh this page.'; redraw(); return;}
    let keywords = wizKeywords(); const refs = wizRefLinks();
    if (!keywords.length && !refs.length) {W.error = 'Add at least one keyword or one reference group link.'; redraw(); return;}
    if (D.busy || D.browserBusy) {W.error = 'Another task is running on this page. Wait for it to finish, then try again.'; redraw(); return;}
    W.step = 'finding'; W.found = []; W.note = 'Starting…'; D.busy = 'Finding Facebook groups…'; redraw();
    const add = gs => {for (const g of gs || []) if (!W.found.some(f => f.url === g.url)) W.found.push(g);};
    try {
      const location = await wizLocation(); W.location = location;
      if (refs.length) {
        W.note = 'Reading your reference groups…'; redraw();
        for (let i = 0; i < refs.length; i += 3) {
          try {
            const r = (await agentRequest('inspectGroups', location, 120000, {groups: refs.slice(i, i + 3)})).result || {};
            add(r.groups); if (r.batchId) await agentRequest('ackDiscovery', location, 15000, {batchId: r.batchId}).catch(() => {});
            // Search for groups named like the references.
            for (const g of r.groups || []) {const n = String(g.name || '').replace(/[^\p{L}\p{N}&\- ]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60); if (n.length > 3 && !/^reference group$/i.test(n)) keywords.push(n);}
          } catch (err) {W.note = 'Some reference groups could not be read: ' + err.message;}
        }
        keywords = [...new Set(keywords)].slice(0, 10);
      }
      let result, batches = 0;
      do {
        W.note = `Searching Facebook with ${keywords.length} search${keywords.length > 1 ? 'es' : ''}… ${W.found.length} groups found so far.`; redraw();
        ({result} = await agentRequest('discoverGroups', location, 90000, {keywords}));
        add(result.groups);
        if (result.batchId) await agentRequest('ackDiscovery', location, 15000, {batchId: result.batchId}).catch(() => {});
        if (result.blocked) {W.note = 'Facebook stopped the search: ' + (result.message || 'check Facebook in Chrome') + '. Showing what was found.'; break;}
      } while (result.done === false && ++batches < 24 && D.wiz && !W.cancel);
      if (W.found.length) {try {D.facebookGroups = (await call({action: 'observeFacebookGroups', location, groups: W.found})).groups;} catch (err) {}}
      // Merge what the collector already knows (membership, privacy).
      W.found = W.found.map(g => ({...g, ...(D.facebookGroups.find(x => x.url === g.url) || {}), name: g.name || D.facebookGroups.find(x => x.url === g.url)?.name}));
      W.sel = new Set(W.found.filter(g => g.membership !== 'member' && g.membership !== 'pending').map(g => g.url));
      W.step = 'pick'; if (!/stopped/.test(W.note)) W.note = '';
      if (!W.found.length) W.error = 'No groups found with these searches. Try other keywords (e.g. society names, nearby localities) or add a reference group.';
    } catch (err) {W.step = 'ask'; W.error = err.message;}
    finally {D.busy = ''; redraw();}
  }
  async function wizJoin(urls) {
    const W = D.wiz; if (!W || !urls.length) return;
    if (D.busy || D.browserBusy) {W.error = 'Another task is running on this page. Wait for it to finish, then try again.'; redraw(); return;}
    const groups = urls.map(u => W.found.find(g => g.url === u) || {url: u, name: u}).map(g => ({url: g.url, name: g.name || 'Selected group'}));
    const rows = groups.map(g => ({url: g.url, name: g.name, cat: 'waiting', reason: 'Waiting'}));
    D.groupReport = {total: rows.length, done: 0, rows, running: true, at: Date.now(), joining: true};
    W.step = 'joining'; W.error = ''; D.busy = 'Sending join requests…'; redraw();
    const put = (url, patch) => {const r = rows.find(x => x.url === url); if (r) Object.assign(r, patch);};
    let halt = '';
    try {
      const location = W.location || await wizLocation(); W.location = location;
      for (let i = 0; i < groups.length; i += 3) {
        if (W.stop) {halt = 'Not sent: you paused'; break;}
        const batch = groups.slice(i, i + 3);
        try {
          const r = (await agentRequest('joinGroups', location, 150000, {groups: batch, confirmJoin: true})).result || {};
          const seen = new Set();
          for (const g of r.groups || []) {seen.add(g.url); const o = groupOutcome(g); put(g.url, {...o, reason: o.cat === 'pending' ? 'Request sent. Waiting for the group admin' : o.cat === 'joined' ? 'Joined. Posts will be collected' : o.cat === 'needJoin' ? 'Facebook did not accept the request. Open the group and click Join' : o.reason, fix: o.cat === 'needJoin' ? 'join' : o.fix});}
          for (const g of batch) if (!seen.has(g.url)) put(g.url, {cat: 'failed', reason: 'Not reached: Facebook stopped earlier in this batch', fix: 'retry'});
          if (r.groups?.length) {try {D.facebookGroups = (await call({action: 'observeFacebookGroups', location, groups: r.groups})).groups;} catch (err) {}}
          if (r.requiresAction) {halt = 'Not sent yet: answer the questions in the Facebook tab that just opened, then click Continue'; break;}
          if ((r.groups || []).some(g => ['login_required', 'access_blocked'].includes(g.status) || ['login_required', 'access_blocked'].includes(g.membership))) {halt = 'Not sent: Facebook is signed out or showed a security check'; break;}
        } catch (err) {for (const g of batch) put(g.url, {cat: 'failed', reason: /timed? ?out|did not respond/i.test(err.message) ? 'Facebook took too long to respond' : err.message, fix: 'retry'});}
        D.groupReport.done = Math.min(i + 3, groups.length); redraw();
      }
      if (halt) for (const r of rows) if (r.cat === 'waiting') Object.assign(r, {cat: 'failed', reason: halt, fix: /signed out/.test(halt) ? 'signin' : 'retry'});
      const ok = rows.filter(r => ['joined', 'pending', 'questions'].includes(r.cat)).map(r => r.url);
      if (ok.length) {
        const want = new Set([...D.facebookGroups.filter(g => g.selected).map(g => g.url), ...ok]);
        try {D.facebookGroups = (await call({action: 'selectFacebookGroups', location, urls: [...want].filter(u => D.facebookGroups.some(g => g.url === u))})).groups;} catch (err) {}
      }
    } catch (err) {W.error = err.message; for (const r of rows) if (r.cat === 'waiting') Object.assign(r, {cat: 'failed', reason: err.message, fix: 'retry'});}
    finally {D.groupReport.running = false; D.groupReport.done = rows.length; W.step = 'done'; W.stop = false; D.busy = ''; redraw();}
  }
  function wizardHtml() {
    const W = D.wiz; if (!W) return '';
    const head = n => `<div class="wz-steps">${['How to search', 'Pick groups', 'Join'].map((t, i) => `<span class="${i + 1 === n ? 'on' : i + 1 < n ? 'done' : ''}"><b>${i + 1}</b> ${t}</span>`).join('')}</div>`;
    const err = W.error ? `<p class="gr-alert">${e(W.error)}</p>` : '';
    let body = '';
    if (W.step === 'ask') {
      const kw = wizKeywords().length, rf = wizRefLinks().length;
      body = `${head(1)}<h2>How should we search for groups?</h2><p class="place">Area: <b>${e(wizAreaLabel() || 'not chosen yet')}</b>. Nothing is joined until you pick groups on the next step.</p>
        <label class="field"><span class="lab">Search keywords (one per line)</span><textarea rows="6" data-wiz="keywords" placeholder="gachibowli flats for rent&#10;flat and flatmates hyderabad&#10;my home bhooja to let">${e(W.keywords)}</textarea><small class="place">${kw} search${kw === 1 ? '' : 'es'}. Up to 10. Society names and nearby localities work well.</small></label>
        <label class="field"><span class="lab">Reference groups (optional, 2–3 links of groups you like)</span><textarea rows="3" data-wiz="refs" placeholder="https://www.facebook.com/groups/…">${e(W.refs)}</textarea><small class="place">${rf ? rf + ' reference group' + (rf > 1 ? 's' : '') + '. We search for groups named like these and include them.' : 'We will look for groups with similar names.'}</small></label>
        ${err}<div class="row wz-actions"><button class="btn" data-discovery="wizClose">Cancel</button><span class="grow"></span><button class="btn" data-discovery="wizReset">Reset keywords</button><button class="btn primary" data-discovery="wizFind">Find groups</button></div>`;
    } else if (W.step === 'finding') {
      body = `${head(1)}<h2>Finding groups…</h2><div class="gr-bar wz-indet"><i></i></div><p class="place">${e(W.note)}</p><p class="place">This can take a few minutes. Keep this tab and Chrome open.</p>`;
    } else if (W.step === 'pick') {
      const list = W.found.filter(g => !W.hideJoined || !['member', 'pending'].includes(g.membership));
      const hidden = W.found.length - list.length, nSel = [...W.sel].filter(u => list.some(g => g.url === u)).length, allOn = list.length && list.every(g => W.sel.has(g.url));
      const tag = g => g.membership === 'member' ? '<span class="tag ok">Joined</span>' : g.membership === 'pending' ? '<span class="tag">Request pending</span>' : '<span class="tag warn">Not joined</span>';
      body = `${head(2)}<h2>${W.found.length} groups found. Which ones should we join?</h2>${W.note ? `<p class="place">${e(W.note)}</p>` : ''}
        <div class="row wz-tools"><label><input type="checkbox" data-discovery="wizAll" ${allOn ? 'checked' : ''}> <b>Select all ${list.length}</b></label><span class="place">${nSel} selected</span><span class="grow"></span>${hidden ? `<label><input type="checkbox" data-discovery="wizHide" ${W.hideJoined ? 'checked' : ''}> Hide ${hidden} already joined or pending</label>` : ''}</div>
        <div class="wz-list">${list.map(g => `<label class="wz-row"><input type="checkbox" data-wiz-pick="${e(g.url)}" ${W.sel.has(g.url) ? 'checked' : ''}><span class="wz-name"><b>${e(g.name || g.url)}</b><small>${e(g.visibility || '')}${g.visibility ? ' group' : ''}${g.memberCount ? ' · ' + e(g.memberCount) : ''}</small></span>${tag(g)}<a href="${e(g.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">Open ↗</a></label>`).join('') || '<p class="place">Nothing to show.</p>'}</div>
        ${err}<div class="row wz-actions"><button class="btn" data-discovery="wizBack">← Change search</button><span class="grow"></span><button class="btn" data-discovery="wizClose">Close</button><button class="btn primary" data-discovery="wizJoin" ${nSel ? '' : 'disabled'}>Join ${nSel} selected group${nSel === 1 ? '' : 's'}</button></div>`;
    } else {
      const R = D.groupReport, failed = R ? R.rows.filter(r => r.cat === 'failed').length : 0;
      body = `${head(3)}<h2>${W.step === 'joining' ? 'Sending join requests…' : 'Join requests finished'}</h2>${groupReportHtml().replace('pasted groups added', 'groups requested').replace(/Checking (\d+) of (\d+) pasted groups…/, 'Requesting $1 of $2 groups…')}
        ${err}<div class="row wz-actions">${W.step === 'joining' ? '<button class="btn" data-discovery="wizStop">Pause after this batch</button>' : `<button class="btn" data-discovery="wizBackPick">← Back to the list</button><span class="grow"></span>${failed ? `<button class="btn" data-discovery="wizRetry">Continue / retry ${failed}</button>` : ''}<button class="btn primary" data-discovery="wizClose">Done</button>`}</div>`;
    }
    return `<div class="wz-overlay" data-discovery="wizBackdrop"><div class="wz-card" role="dialog" aria-modal="true">${body}</div></div>`;
  }
  async function manageFacebookGroups(action) {
    if (D.browserBusy) {D.error = 'Finish the Facebook search before managing group membership.'; redraw(); return;}
    if (!groupCapable()) {D.error = 'Reload the browser companion and refresh this page. Group joining needs version 0.3.0 or later.'; redraw(); return;}
    if (action === 'discoverAndJoin' && !queueCapable()) {D.error = 'Reload the browser companion to version 0.4.0 and refresh staging to process all matching groups with saved progress.'; redraw(); return;}
    if (['joinGroups', 'discoverAndJoin'].includes(action) && !headerCapable()) {D.error = 'Reload the browser companion to version 0.4.1 and refresh staging for the corrected Facebook group header reader.'; redraw(); return;}
    D.groupManaging = true; D.groupStop = false;
    await task(action === 'discoverGroups' ? 'Finding Facebook groups…' : action === 'joinGroups' ? 'Requesting selected group memberships…' : 'Checking selected group memberships…', async () => {
      const areaSet = String(D.city || '').trim().length > 1 && String(D.locality || '').trim().length > 1;
      if (action === 'addGroup' && !areaSet && !D.groupLocation) throw new Error('Choose the area first (State, City, Locality at the top of this page), then click Add all groups again.');
      const {location} = await call({action: 'resolve', location: action === 'addGroup' && !areaSet ? D.groupLocation : currentLocation()}); D.city = location.city; D.locality = location.locality;
      await loadFacebookGroups(location);
      if (action === 'discoverGroups' || action === 'addGroup' || action === 'discoverAndJoin') {
        let specific;
        if (action === 'addGroup') {
          // Paste one link or a whole list (from Sheets, Docs, Word…): every Facebook group link in the text is added.
          const ids = [...new Set([...String(D.groupUrlDraft || '').matchAll(/(?:https?:\/\/)?(?:www\.|m\.|web\.)?facebook\.com\/groups\/([\w.-]+)/gi)].map(m => m[1]).filter(id => !/^(feed|discover|joins|search|create)$/i.test(id)))];
          if (!ids.length) throw new Error('Paste one or more Facebook group links (facebook.com/groups/…).');
          specific = ids.map(id => ({url: 'https://www.facebook.com/groups/' + id + '/', name: 'Selected group'}));
        }
        let result, matching = new Set(), discoveryBatches = 0;
        do {
          if (specific) {
            // Facebook allows the companion to read at most 3 groups per batch.
            const all = specific, rows = all.map(g => ({url: g.url, name: g.url.replace(/^https:\/\/www\.facebook\.com\/groups\//, '').replace(/\/$/, ''), cat: 'waiting', reason: 'Waiting to be checked'}));
            D.groupReport = {total: all.length, done: 0, rows, running: true, at: Date.now()}; redraw();
            const put = (url, patch) => {const row = rows.find(r => r.url === url); if (row) Object.assign(row, patch);};
            let halt = '';
            for (let i = 0; i < all.length; i += 3) {
              const batch = all.slice(i, i + 3);
              if (D.groupStop) {halt = 'Paused by you before this group was checked'; break;}
              D.groupNotice = `Checking groups ${i + 1}–${Math.min(i + 3, all.length)} of ${all.length}…`; redraw();
              try {
                const r = (await agentRequest('inspectGroups', location, 120000, {groups: batch})).result || {};
                const seen = new Set();
                for (const g of r.groups || []) {seen.add(g.url); put(g.url, {...groupOutcome(g), name: g.name && g.name !== 'Selected group' ? g.name : rows.find(x => x.url === g.url)?.name});}
                for (const g of batch) if (!seen.has(g.url)) put(g.url, {cat: 'failed', reason: 'Facebook stopped before reaching this group', fix: 'retry'});
                if (r.groups?.length) {try {D.facebookGroups = (await call({action: 'observeFacebookGroups', location, groups: r.groups})).groups;} catch (err) {for (const g of r.groups) put(g.url, {cat: 'failed', reason: 'Read, but could not be saved: ' + err.message, fix: 'retry'});}}
                if (r.batchId) await agentRequest('ackDiscovery', location, 15000, {batchId: r.batchId}).catch(() => {});
                const stop = (r.groups || []).find(g => ['login_required', 'access_blocked'].includes(g.status) || ['login_required', 'access_blocked'].includes(g.membership));
                if (stop) {halt = stop.status === 'access_blocked' || stop.membership === 'access_blocked' ? 'Not checked: Facebook showed a security check' : 'Not checked: Facebook is signed out'; break;}
                if (r.requiresAction) {halt = 'Not checked: finish the membership questions in the open Facebook tab first'; break;}
              } catch (err) {
                const m = String(err.message || err);
                const reason = /at most three/i.test(m) ? 'Batch too large for the companion' : /finish the current|busy/i.test(m) ? 'Chrome companion was busy with another collection' : /timed out|timeout|did not respond/i.test(m) ? 'Facebook took too long to respond' : m;
                for (const g of batch) put(g.url, {cat: 'failed', reason, fix: 'retry'});
              }
              D.groupReport.done = Math.min(i + 3, all.length); redraw();
            }
            if (halt) for (const row of rows) if (row.cat === 'waiting') Object.assign(row, {cat: 'failed', reason: halt, fix: /signed out|security/.test(halt) ? 'signin' : 'retry'});
            const ok = rows.filter(r => ['joined', 'needJoin', 'pending', 'questions'].includes(r.cat)).map(r => r.url);
            const want = new Set([...D.facebookGroups.filter(g => g.selected).map(g => g.url), ...ok]);
            try {if (ok.length) D.facebookGroups = (await call({action: 'selectFacebookGroups', location, urls: [...want].filter(u => D.facebookGroups.some(g => g.url === u))})).groups;}
            catch (err) {for (const r of rows) if (ok.includes(r.url)) Object.assign(r, {cat: 'failed', reason: 'Read, but selection could not be saved: ' + err.message, fix: 'retry'});}
            D.groupReport.running = false; D.groupReport.done = all.length; D.groupUrlDraft = '';
            D.groupNotice = '';
            return;
          }
          ({result} = await agentRequest('discoverGroups', location, 90000, {groups: specific}));
          D.facebookGroups = (await call({action: 'observeFacebookGroups', location, groups: result.groups || []})).groups;
          for (const group of result.groups || []) if (groupJoinMatch(group, location)) matching.add(group.url);
          if (result.batchId) await agentRequest('ackDiscovery', location, 15000, {batchId: result.batchId});
          D.groupNotice = `${D.facebookGroups.length} groups saved. ${result.resumable ? 'Discovery progress saved; more results remain.' : result.done === false ? 'Continuing through matching group results…' : 'Visible group search finished.'}`; redraw();
        } while (!specific && !D.groupStop && result.done === false && ++discoveryBatches < 24);
        if (D.groupStop) {D.groupNotice = 'Group discovery paused. Saved groups and discovery progress were kept.'; return;}
        if (specific) D.groupUrlDraft = '';
        D.groupNotice = `${D.facebookGroups.length} matching groups found. Select the groups to join or collect from.` + (result.message ? ' ' + result.message : '');
        if (action !== 'discoverAndJoin') return;
        if (result.blocked || result.requiresAction) throw new Error(result.message || 'Facebook needs your attention before joining groups.');
        // This named button explicitly requests joining the discovered matching set.
        const eligible = new Set([...D.facebookGroups.filter(g => g.selected || groupJoinMatch(g, location)).map(g => g.url), ...matching]);
        if (!eligible.size) throw new Error('No matching rental or local community groups were found. Review the discovered groups before selecting them.');
        D.facebookGroups = D.facebookGroups.map(g => ({...g, selected: eligible.has(g.url)}));
        D.groupDirty = true; action = 'joinGroups';
        D.watches = (await call({action: 'saveDailyWatch', location, sources: [...new Set([...D.sources, 'facebook'])], enabled: true})).watches;
        await rememberArea(location, [...new Set([...D.sources, 'facebook'])]);
        D.watchNotice = 'This area is saved for daily collection at 9:00 AM India time.';
      }
      {
        const chosen = await saveFacebookGroupSelection(location);
        if (action === 'save') {D.groupNotice = 'Selected groups saved. Search this area will include them after access is confirmed.'; return;}
        if (!chosen.length) throw new Error('Select at least one group first.');
        let needsAttention = false;
        for (let index = 0; index < chosen.length; index += 3) {
          if (D.groupStop) {needsAttention = true; D.groupNotice += ' Group requests paused. Remaining groups stay selected for the next explicit join action.'; break;}
          const {result} = await agentRequest(action, location, 90000, {groups: chosen.slice(index, index + 3), confirmJoin: action === 'joinGroups'});
          D.facebookGroups = (await call({action: 'observeFacebookGroups', location, groups: result.groups || []})).groups;
          D.groupNotice = `${Math.min(index + (result.groups || []).length, chosen.length)} of ${chosen.length} selected groups checked. ${D.facebookGroups.filter(g => g.selected && g.membership === 'member').length} joined · ${D.facebookGroups.filter(g => g.selected && g.membership === 'pending').length} awaiting approval.`;
          if (result.requiresAction) {needsAttention = true; D.groupNotice += ' Complete the questions or group rules in the Facebook tab, then check membership again.'; break;}
          if ((result.groups || []).some(g => ['login_required', 'access_blocked'].includes(g.membership))) {needsAttention = true; D.groupNotice += ' Facebook needs your attention before more requests can be made.'; break;}
          if ((result.groups || []).some(g => ['unknown', 'unavailable'].includes(g.membership))) {needsAttention = true; D.groupNotice += ' Could not confirm every membership. No automatic collection will start; check the group access again.'; break;}
          redraw();
        }
        const joined = D.facebookGroups.filter(g => g.selected && g.membership === 'member').map(g => ({url: g.url, name: g.name}));
        if (!needsAttention && joined.length) {
          if (D.location?.key !== location.key) {D.records = []; D.jobs = []; D.nextCursor = null;}
          D.location = location; D.activeCollectionId = null;
          D.groupNotice += ' Membership confirmed. Collecting rental posts from joined groups…';
          void collectInBrowser(location, joined, {backfill: queueCapable()}); await refresh();
        }
      }
    });
    D.groupManaging = false;
    if (action === 'addGroup' && D.error) {D.groupNotice = 'Could not start: ' + D.error; D.error = '';}
    redraw();
  }

  async function loadWatches() {D.watches = (await call({action: 'dailyWatches'})).watches;}
  function mergeDiscoveredAreas(entries) {
    const areas = new Map();
    for (const area of entries) {
      const old = areas.get(area.location.key), priority = area.priority || 0;
      if (!old || priority > (old.priority || 0) || priority === old.priority && priority > 0 && area.updatedAt > old.updatedAt) areas.set(area.location.key, {...area, sources:[...area.sources]});
      else if (!priority && !old.priority) old.sources = [...new Set([...old.sources,...area.sources])];
    }
    D.areas = [...areas.values()].sort((a,b)=>a.location.locality.localeCompare(b.location.locality));
  }
  async function loadAreas() {
    let cursor, entries = [];
    do {
      const page = await call({action:'discoveredAreas', ...(cursor ? {cursor} : {})});
      entries.push(...page.areas); cursor = page.nextCursor;
    } while (cursor);
    mergeDiscoveredAreas(entries);
  }
  async function rememberArea(location, sources) {
    if (!sources.length) return;
    const {area} = await call({action:'rememberDiscoveredArea', location, sources});
    mergeDiscoveredAreas([...D.areas,area]);
  }
  async function runDiscoveredAreas() {
    if (D.browserBusy) {D.error = 'Wait for the current Facebook collection to finish.'; redraw(); return;}
    await task('Loading discovered areas…', async () => {
      D.areaBusy = true; D.areaStop = false; D.areaResults = [];
      try {
        await loadAreas();
        const plans = [...D.areas], runId = crypto.randomUUID();
        if (!plans.length) {D.areaNotice = 'No discovered areas yet. Search an area or save it for daily collection first.'; return;}
        for (const [index, plan] of plans.entries()) {
          if (D.areaStop) break;
          const location = plan.location, row = {location, status:'running', created:0, updated:0, rejected:0, withoutContact:0, messages:[]};
          D.areaResults.push(row);
          D.busy = `Fetching area ${index+1} of ${plans.length}: ${locationLabel(location)}`;
          D.areaNotice = D.busy;
          D.location = location; D.stateCode = location.stateCode; D.city = location.city; D.locality = location.locality;
          D.sources = [...plan.sources]; D.records = []; D.jobs = []; D.nextCursor = null; D.activeCollectionId = null;
          redraw();
          const portals = plan.sources.filter(id=>id!=='facebook' && D.catalog.sources.some(s=>s.id===id && (s.searchable ?? s.connected)));
          const unavailable = plan.sources.filter(id=>id!=='facebook' && !portals.includes(id));
          if (unavailable.length) {row.status='completed_with_gaps';row.messages.push('Sources unavailable: '+unavailable.map(label).join(', ')+'.');}
          if (portals.length) {
            try {row.jobId = (await call({action:'start',location,sources:portals,requestId:'bulk-'+runId+'-'+index})).id;}
            catch (error) {row.status='completed_with_gaps';row.messages.push(error.message);}
          }
          if (plan.sources.includes('facebook') && !D.areaStop) {
            if (!headerCapable()) {row.status='completed_with_gaps';row.messages.push('Facebook needs the connected browser collector version 0.4.1 or later.');}
            else {
              try {
                D.groupLocation = null;
                const groups = (await loadFacebookGroups(location)).filter(g=>g.selected).map(g=>({url:g.url,name:g.name}));
                const browser = await collectInBrowser(location,groups,{daily:true});
                for (const key of ['created','updated','rejected','withoutContact']) row[key] += browser[key] || 0;
                row.status='completed_with_gaps';row.messages.push(browser.message);
              } catch (error) {row.status='completed_with_gaps';row.messages.push(error.message);}
            }
          }
          if (row.jobId) {
            try {
              const deadline = Date.now()+360000;
              let job;
              do {
                job = await call({action:'collectionJob',id:row.jobId});
                if (!['queued','running'].includes(job.status) || D.areaStop || Date.now()>=deadline) break;
                D.areaNotice = `Waiting for portals in area ${index+1} of ${plans.length}: ${locationLabel(location)}`; redraw();
                await new Promise(resolve=>setTimeout(resolve,5000));
              } while (true);
              for (const result of job.results || []) {
                for (const key of ['created','updated','rejected','withoutContact']) row[key] += result[key] || 0;
                if (result.message) row.messages.push(label(result.sourceId)+': '+result.message);
              }
              if (['queued','running'].includes(job.status)) {row.status='queued';row.messages.push('Portal job is still running. Open this area to follow recent activity.');}
              else if (job.status!=='completed' || (job.results || []).some(r=>r.hasMore)) {row.status='completed_with_gaps';row.messages.push('Portal coverage has gaps; see recent activity for source details.');}
            } catch (error) {row.status='completed_with_gaps';row.messages.push(error.message);}
          }
          if (row.status==='running') row.status='completed';
          if (D.areaStop) {row.status='completed_with_gaps';row.messages.push('Paused by you; further areas were not started.');}
          await refresh().catch(error=>{row.messages.push(error.message);}); redraw();
        }
        const totals = D.areaResults.reduce((sum,r)=>({created:sum.created+r.created,updated:sum.updated+r.updated,withoutContact:sum.withoutContact+r.withoutContact}),{created:0,updated:0,withoutContact:0});
        D.areaNotice = `${D.areaStop ? 'Paused' : 'Area collection finished'}: ${D.areaResults.length} of ${plans.length} areas checked · ${totals.created} new · ${totals.updated} refreshed · ${totals.withoutContact} without usable contact skipped. Source coverage may be incomplete.`;
      } finally {D.areaBusy=false;}
    });
  }
  async function saveWatch(watch) {
    await task('Saving daily area…', async () => {
      const location = watch?.location || currentLocation(), sources = watch?.sources || D.sources;
      D.watches = (await call({action: 'saveDailyWatch', location, sources, enabled: watch ? !watch.enabled : true})).watches;
      await rememberArea(location, sources);
      D.watchNotice = 'Saved. Enabled areas are checked daily at 9:00 AM India time while this computer and Chrome are online.';
    });
  }
  async function runDailyWatches() {
    if (D.browserBusy) {D.error = 'Wait for the current Facebook collection to finish.'; redraw(); return;}
    await task('Collecting daily areas…', async () => {
      await loadWatches(); let collected = 0, skipped = 0, failed = 0;
      for (const watch of D.watches.filter(w => w.enabled)) {
        const claim = await call({action: 'claimDailyWatch', id: watch.id});
        if (!claim.claimed) {skipped++; D.watchNotice = `Skipped ${locationLabel(watch.location)}: ${claim.reason.replaceAll('_', ' ')}.`; continue;}
        const plan = claim.watch, location = plan.location;
        let result = {status: 'completed', created: 0, updated: 0, rejected: 0, pendingGroups: 0, cloudJobId: '', message: ''};
        try {
          D.busy = 'Daily collection: ' + locationLabel(location); redraw();
          D.location = location; D.stateCode = location.stateCode; D.city = location.city; D.locality = location.locality;
          D.sources = plan.sources; D.records = []; D.jobs = []; D.nextCursor = null; D.activeCollectionId = null;
          const cloudSources = plan.sources.filter(id => id !== 'facebook');
          if (cloudSources.length) {
            const job = await call({action: 'start', location, sources: cloudSources, requestId: claim.requestId});
            result.cloudJobId = job.id; D.activeCollectionId = job.id;
            result.message = 'Portal collection queued. See recent activity for final source results.';
          }
          if (plan.sources.includes('facebook')) {
            if (!groupCapable()) throw new Error('Reload the browser collector to version 0.3.0 or later, refresh staging and retry.');
            D.groupLocation = null;
            const groups = (await loadFacebookGroups(location)).filter(g => g.selected).map(g => ({url: g.url, name: g.name}));
            const browser = await collectInBrowser(location, groups, {daily: queueCapable()});
            result = {...result, ...browser, message: [browser.message, result.message].filter(Boolean).join(' ')};
          }
          await refresh();
        } catch (error) {result.status = 'failed'; result.message = error.message;}
        D.watches = (await call({action: 'finishDailyWatch', id: watch.id, token: claim.token, result})).watches;
        if (result.status === 'failed') failed++; else collected++;
        D.watchNotice = `Daily areas: ${collected} checked · ${failed} need attention · ${skipped} skipped. Portal jobs show their final status in recent activity.`;
        redraw();
      }
      if (!D.watches.some(w => w.enabled)) D.watchNotice = 'No enabled saved areas. Save an area to include it in daily collection.';
      await loadWatches();
    });
  }
  const timestamp = value => !value ? 'Not supplied' : /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(value + 'T12:00:00+05:30').toLocaleDateString('en-IN', {timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric'})
    : new Date(value).toLocaleString('en-IN', {timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit'}) + ' IST';
  const money = value => value == null ? 'Not supplied' : '₹' + value.toLocaleString('en-IN') + '/month';
  const locationLabel = location => [location.locality, location.city, location.state || D.catalog?.states.find(s => s.code === location.stateCode)?.name].filter(Boolean).join(', ');
  const status = value => ({queued: 'Queued', running: 'Collecting', completed: 'Completed', completed_with_errors: 'Completed with gaps', completed_with_gaps: 'Completed with gaps', failed: 'Failed', not_collected: 'Needs source access', promoted: 'Added to desk', pending: 'Needs review'}[value] || value);
  const call = async data => {
    if (!FB.admin) throw new Error('Area discovery is available to desk admins.');
    try {
      if (!window.stageApp || !window.stageApp().auth().currentUser) throw new Error('Sign in to the collector first.');
      return (await window.stageApp().functions('asia-south1').httpsCallable('areaDiscovery', {timeout: 120000})(data)).data;
    } catch (error) {
      if (error.code === 'functions/not-found') throw new Error('Deploy the areaDiscovery and collectAreaListings functions to enable this workspace.');
      throw new Error(error.message || 'Could not reach area discovery.');
    }
  };

  async function task(name, action) {
    if (D.busy) return;
    D.busy = name; D.error = ''; D.notice = ''; redraw();
    try { await action(); } catch (error) { D.error = error.message; }
    finally { D.busy = ''; redraw(); }
  }

  async function loadCatalog() {
    if (D.catalog || D.loading || !FB.admin) return;
    D.loading = true;
    try { D.catalog = await call({action: 'catalog'}); D.sources = D.catalog.sources.filter(s => s.searchable ?? s.connected).map(s => s.id); await Promise.all([loadWatches(),loadAreas()]); }
    catch (error) { D.error = error.message; }
    finally { D.loading = false; redraw(); }
  }

  function currentLocation() {
    const city = D.city.trim(), locality = D.locality.trim();
    if (city.length < 2 || locality.length < 2) throw new Error('Enter a city and locality with at least two characters.');
    return {stateCode: D.stateCode, city, locality, ...(D.placeId ? {placeId: D.placeId} : {})};
  }

  function collectionFeedback(job) {
    if (['queued', 'running'].includes(job.status)) {
      D.notice = job.status === 'queued' ? 'Collection queued. Results will appear here as each source finishes.' : 'Collecting listings. Results will appear as each source finishes.';
      return;
    }
    const results = job.results || [];
    if (job.status === 'failed') {
      D.notice = '';
      const locationError = results.some(r => r.reason === 'location_unverified');
      const reason = locationError ? 'Check the city and state. Put neighbourhoods and pockets in Locality / place name.' + (D.location?.stateCode === 'DL' ? ' For Delhi, enter Delhi or New Delhi as the city.' : '')
        : results.filter(r => ['failed', 'not_collected'].includes(r.status)).map(r => label(r.sourceId) + ': ' + r.message).join(' ') || job.error || 'See recent collection activity for source details.';
      D.error = 'Collection failed. ' + reason;
    } else {
      const created = results.reduce((n, r) => n + (r.created || 0), 0), updated = results.reduce((n, r) => n + (r.updated || 0), 0);
      D.notice = `${job.status === 'completed_with_errors' ? 'Collection completed with gaps' : 'Collection completed'}. ${created} new records · ${updated} refreshed.`
        + (results.some(r => r.hasMore) ? ' Coverage is limited to the pages fetched.' : '')
        + (results.some(r => ['failed', 'not_collected'].includes(r.status) || r.rejected) ? ' Check recent collection activity for source access, errors or rejected rows.' : '');
    }
    D.activeCollectionId = null;
  }

  async function refresh(append = false) {
    if (!D.location) return;
    const [page, history] = await Promise.all([
      call({action: 'list', location: D.location, cursor: append ? D.nextCursor : undefined}),
      call({action: 'jobs', location: D.location}),
    ]);
    const records = append ? [...D.records, ...page.records] : page.records;
    D.records = [...new Map(records.map(r => [r.id, r])).values()];
    if (window.deskAutoImport) window.deskAutoImport(D.records);
    D.nextCursor = page.nextCursor; D.jobs = history.jobs;
    const active = D.jobs.find(j => j.id === D.activeCollectionId);
    if (active) collectionFeedback(active);
    if (!D.jobs.some(j => j.type === 'collect' && ['queued', 'running'].includes(j.status))) D.collectSignature = null;
    schedulePoll();
  }

  function schedulePoll() {
    clearTimeout(D.timer); D.timer = null;
    if (S.view !== 'discovery' || !D.jobs.some(j => ['queued', 'running'].includes(j.status))) return;
    D.timer = setTimeout(async () => {
      D.timer = null;
      if (S.view !== 'discovery') return;
      if (D.busy) { schedulePoll(); return; }
      try { await refresh(); redraw(); } catch (error) { D.error = error.message; redraw(); }
    }, 5000);
  }

  async function search(collect = true) {
    if (D.browserBusy) {D.error = 'Wait for the current Facebook browser collection to finish before searching another area.'; redraw(); return;}
    await task('Searching area…', async () => {
      const resolved = await call({action: 'resolve', location: currentLocation()});
      const location = resolved.location;
      D.city = location.city; D.locality = location.locality;
      D.location = location; D.importResult = null; D.activeCollectionId = null;
      if (collect) await rememberArea(location, D.sources);
      const browserFacebook = collect && D.browserReady && (!D.browserVersion || D.browserVersion !== '0.1.0') && D.sources.includes('facebook');
      if (collect && D.browserReady && D.browserVersion === '0.1.0' && D.sources.includes('facebook')) D.browserNotice = 'Reload Rental Desk Browser Collector in chrome://extensions, then refresh this page to activate wider public post, group and feed search.';
      const cloudSources = D.sources.filter(id => !browserFacebook || id !== 'facebook');
      let selectedGroups = [];
      if (browserFacebook && groupCapable()) {await loadFacebookGroups(location); selectedGroups = await saveFacebookGroupSelection(location);}
      if (collect && cloudSources.length) {
        const signature = JSON.stringify({location, sources: cloudSources});
        if (D.collectSignature !== signature) { D.collectSignature = signature; D.collectRequest = crypto.randomUUID(); }
        const job = await call({action: 'start', location, sources: cloudSources, requestId: D.collectRequest});
        D.activeCollectionId = job.id;
        if (['queued', 'running'].includes(job.status)) collectionFeedback(job);
        if (!['queued', 'running'].includes(job.status)) D.collectSignature = null;
      } else D.notice = D.sources.length ? 'Showing records already collected for this area.' : 'No live feed is connected. Import an authorized export below to collect records for this area.';
      if (browserFacebook) void collectInBrowser(location, selectedGroups);
      await refresh();
    });
  }

  async function findPlaces() {
    await task('Finding places…', async () => {
      const location = currentLocation();
      const state = D.catalog.states.find(s => s.code === location.stateCode).name;
      const result = await psReq('places:searchText', {textQuery: `${location.locality}, ${location.city}, ${state}, India`, regionCode: 'IN', languageCode: 'en', pageSize: 8},
        'places.id,places.displayName,places.formattedAddress,places.addressComponents');
      D.places = (result.places || []).filter(p => {
        const component = (p.addressComponents || []).find(c => c.types?.includes('administrative_area_level_1'));
        return component?.longText?.toLowerCase() === state.toLowerCase() || component?.shortText === location.stateCode;
      });
      if (!D.places.length) D.notice = 'No matching place in this state. Refine the city or continue with the manually entered area.';
    });
    if (D.error === 'off') { D.error = 'Place suggestions need a Google Places key in the desk settings. You can search with the state, city and locality you entered.'; redraw(); }
  }

  async function readFile(file) {
    await task('Reading export…', async () => {
      D.rows = null; D.filename = ''; D.importResult = null; D.importSignature = null;
      if (file.size > 1024 * 1024) throw new Error('Choose a JSON export under 1 MB, with at most 100 records.');
      let parsed;
      try { parsed = JSON.parse(await file.text()); } catch { throw new Error('The file is not valid JSON.'); }
      const rows = Array.isArray(parsed) ? parsed : parsed.records;
      if (!Array.isArray(rows) || !rows.length || rows.length > 100) throw new Error('The export must be an array, or {"records": [...]}, containing 1–100 records.');
      D.rows = rows; D.filename = file.name; D.importSignature = null;
    });
  }

  async function importRows() {
    await task('Importing export…', async () => {
      if (!D.rows) throw new Error('Choose an export first.');
      const location = currentLocation(); D.location = location;
      const permission = {authorized: D.authorized, reference: D.reference, mediaRightsConfirmed: D.media};
      const payload = {sourceId: D.importSource, location, permission, rows: D.rows};
      const signature = JSON.stringify(payload);
      if (D.importSignature !== signature) { D.importSignature = signature; D.importRequest = crypto.randomUUID(); }
      D.importResult = await call({action: 'import', ...payload, requestId: D.importRequest});
      D.notice = `${D.importResult.created} new records · ${D.importResult.updated} refreshed · ${D.importResult.rejected} rejected. Review accepted records before adding them to the desk.`;
      await refresh();
    });
  }

  async function promote(id) {
    await task('Adding to desk…', async () => {
      const result = await call({action: 'promote', id});
      D.notice = result.alreadyExists ? 'This listing is already on the desk. Sales edits were kept.' : 'Added to the desk as an unverified lead. Confirm availability and missing details before matching.';
      const record = D.records.find(r => r.id === id);
      if (record) { record.reviewStatus = 'promoted'; record.leadId = result.leadId; record.deskLeadId = await window.deskImportDiscovery(record); D.notice = 'Added to this desk as an unverified lead. Confirm availability and missing details before matching.'; }
    });
  }

  async function checkSourceAccess() {
    await task('Checking source access…', async () => {
      const result = await call({action: 'checkSources'});
      D.catalog.sourceChecks = Object.fromEntries(result.checks.map(check => [check.sourceId, check]));
      D.notice = 'Source checks updated. A readable source is a technical access result; source-use and contact permissions remain separate.';
    });
  }

  function reviewDraft(record) {
    if (!D.reviewDrafts[record.id]) {
      const v = record.verification || {}, facts = v.correctedFacts || {};
      D.reviewDrafts[record.id] = {expectedReviewRevision: record.reviewRevision || 0, expectedSourceRevision: record.sourceRevision || 1,
        decision: v.decision || 'pending', availability: v.availability || 'unknown',
        locationConfirmed: Boolean(v.locationConfirmed), factsConfirmed: Boolean(v.factsConfirmed),
        name: v.contact?.name || record.contact?.name || '', phone: v.contact?.phone || record.contact?.phone || '',
        contactConsent: Boolean(v.contact?.consent), contactReference: v.contactReference || '', notes: v.notes || '',
        amount: facts[record.kind === 'property' ? 'rent' : 'budget'] ?? (record.kind === 'property' ? record.rent : record.budget) ?? '',
        society: facts.society ?? record.society, unit: facts.unit ?? record.unit, bhk: facts.bhk ?? record.bhk};
    }
    return D.reviewDrafts[record.id];
  }

  async function saveReview(id) {
    await task('Saving verification…', async () => {
      const record = await call({action: 'review', id, review: D.reviewDrafts[id]});
      D.records = D.records.map(r => r.id === id ? record : r); delete D.reviewDrafts[id]; D.reviewId = null;
      D.notice = record.salesReadiness.ready ? 'Verification saved. This record is ready for the sales desk.' : 'Review saved. Remaining checks are shown on the record.';
    });
  }

  async function collectDetails(id) {
    await task('Collecting listing details…', async () => {
      const record = await call({action: 'enrich', id});
      D.records = D.records.map(r => r.id === id ? record : r);
      D.notice = 'Source detail facts collected. Verify availability and contact permission separately. A changed source record needs a fresh review.';
    });
  }

  async function findDuplicates(id) {
    await task('Checking duplicate candidates…', async () => {
      D.duplicateResults[id] = await call({action: 'duplicates', id});
    });
  }

  async function capturePost(importNow = false) {
    await task(importNow ? 'Adding captured post…' : 'Reading rental post…', async () => {
      const location = currentLocation();
      if (!importNow) { D.postPreview = (await call({action: 'parsePost', location, post: D.post})).row; return; }
      const payload = {sourceId: D.post.sourceId, location, post: D.post,
        permission: {authorized: D.post.authorized, reference: D.post.reference, mediaRightsConfirmed: false}};
      const signature = JSON.stringify(payload);
      if (D.postSignature !== signature) {D.postSignature = signature; D.postRequestId = crypto.randomUUID();}
      const result = await call({action: 'capturePost', ...payload, requestId: D.postRequestId});
      D.location = location; D.notice = `${result.created} source post(s) added, ${result.updated} refreshed, ${result.rejected} rejected.`;
      if (result.errors.length) D.error = result.errors.map(error => error.message).join(' ');
      await refresh();
    });
  }

  function verificationHtml(record) {
    if (D.reviewId !== record.id) return '';
    const d = reviewDraft(record), id = record.id, disabled = D.busy ? 'disabled' : '';
    const input = (key, title, type = 'text') => `<label class="field"><span class="lab">${title}</span><input type="${type}" data-review-id="${id}" data-review-field="${key}" value="${e(d[key])}"></label>`;
    const check = (key, title) => `<label class="discovery-check"><input type="checkbox" data-review-id="${id}" data-review-field="${key}" ${d[key] ? 'checked' : ''}>${title}</label>`;
    const availability = record.kind === 'property' ? [['unknown', 'Not confirmed'], ['available', 'Available'], ['rented', 'Rented / unavailable']] : [['unknown', 'Not confirmed'], ['looking', 'Still looking'], ['not_looking', 'No longer looking']];
    return `<section class="discovery-verification"><h4>Team verification</h4><p class="place">Confirm facts with the source or enquiry contact. These checks record your review; collecting a page does not verify availability.</p><div class="fgrid">
      <label class="field"><span class="lab">Decision</span><select data-review-id="${id}" data-review-field="decision">${[['pending', 'Needs review'], ['approved', 'Approve'], ['rejected', 'Reject / duplicate']].map(([v, name]) => `<option value="${v}" ${d.decision === v ? 'selected' : ''}>${name}</option>`).join('')}</select></label>
      <label class="field"><span class="lab">${record.kind === 'property' ? 'Property availability' : 'Tenant search status'}</span><select data-review-id="${id}" data-review-field="availability">${availability.map(([v, name]) => `<option value="${v}" ${d.availability === v ? 'selected' : ''}>${name}</option>`).join('')}</select></label>
      ${input('amount', record.kind === 'property' ? 'Confirmed monthly rent ₹' : 'Confirmed monthly budget ₹', 'number')}${input('bhk', 'Confirmed BHK / room type')}${input('society', 'Confirmed society / preferred area')}${input('unit', 'Flat / unit (if supplied)')}
      ${input('name', 'Enquiry contact name')}${input('phone', 'Enquiry mobile number', 'tel')}${input('contactReference', 'How was enquiry contact permission obtained?')}${input('notes', 'Verification notes / rejection reason')}
      </div>${check('locationConfirmed', 'I confirmed the exact locality, city and state.')}${check('factsConfirmed', 'I reviewed the property facts or tenant requirement.')}${check('contactConsent', 'This contact agreed to their details being used for this rental enquiry.')}
      <div class="row"><button class="btn primary" data-discovery="saveReview" data-id="${id}" ${disabled}>Save verification</button><button class="btn" data-discovery="closeReview" ${disabled}>Close</button></div></section>`;
  }

  function captureHtml(sources) {
    return `<section class="panel"><button class="btn" data-discovery="toggleCapture">${D.captureOpen ? 'Hide' : 'Add'} an authorized source post</button>${!D.captureOpen ? '<p class="place">Facebook, MyGate or another source you can view: capture an actual rental offer or housing request with its permalink.</p>' : `
      <h2>Capture a source rental post</h2><p class="place">Paste a post you are authorized to collect. The text must identify the selected city and locality. Hidden contacts and resident/member lists are excluded.</p><div class="fgrid">
      <label class="field"><span class="lab">Source</span><select data-post-field="sourceId">${sources.map(source => `<option value="${source.id}" ${D.post.sourceId === source.id ? 'selected' : ''}>${e(source.name)}</option>`).join('')}</select></label>
      <label class="field"><span class="lab">Original post permalink</span><input type="url" data-post-field="sourceUrl" value="${e(D.post.sourceUrl)}" placeholder="https://…"></label>
      <label class="field"><span class="lab">Post intent</span><select data-post-field="kind">${[['', 'Detect from the post'], ['property', 'Property offer'], ['tenant', 'Tenant housing request']].map(([v, name]) => `<option value="${v}" ${D.post.kind === v ? 'selected' : ''}>${name}</option>`).join('')}</select></label>
      <label class="field"><span class="lab">Publication date, only if visible</span><input type="date" data-post-field="listedAt" value="${e(D.post.listedAt)}"></label></div>
      <label class="field"><span class="lab">Actual rental post text</span><textarea rows="5" data-post-field="text" maxlength="5000">${e(D.post.text)}</textarea></label>
      <label class="field"><span class="lab">Permission / capture reference</span><input data-post-field="reference" value="${e(D.post.reference)}" placeholder="How are you authorized to collect this post?"></label>
      <label class="discovery-check"><input type="checkbox" data-post-field="authorized" ${D.post.authorized ? 'checked' : ''}>I am authorized to collect and store this post.</label>
      ${D.postPreview ? `<div class="discovery-preview"><b>${e(D.postPreview.title)}</b><p>${e(D.postPreview.kind)} · ${e(money(D.postPreview.rent ?? D.postPreview.budget))} · ${D.postPreview.listedAt ? e(timestamp(D.postPreview.listedAt)) : 'Publication date unknown'}</p><p class="place">${D.postPreview.phone ? 'Published enquiry number: ' + e(D.postPreview.phone) + '. Follow-up permission still needs verification.' : 'No usable enquiry contact number found. This post cannot be saved.'}</p></div>` : ''}
      <div class="row"><button class="btn" data-discovery="previewPost" ${D.busy ? 'disabled' : ''}>Preview extracted facts</button><button class="btn primary" data-discovery="capturePost" ${D.busy || !D.postPreview?.phone || !D.post.authorized || D.post.reference.length < 5 ? 'disabled' : ''}>Add captured post to review</button></div>`}</section>`;
  }

  function recordCard(r) {
    const amount = r.kind === 'property' ? r.rent : r.budget;
    const repeats = r.fingerprint && D.records.filter(x => x.id !== r.id && x.fingerprint === r.fingerprint).length;
    if (!r.deskLeadId) { const mine = S.leads.find(l => l.discoveryId === r.id); if (mine) r.deskLeadId = mine.id; }
    const lead = r.deskLeadId && S.byId.has(r.deskLeadId);
    const v = r.verification, readiness = r.salesReadiness || {ready: false, reasons: ['Review not approved']};
    const cannotPromote = v?.decision === 'rejected' || ['rented', 'not_looking'].includes(v?.availability) || !(v ? v.contact?.phone : r.contact?.phone);
    const duplicates = D.duplicateResults[r.id];
    return `<article class="discovery-record"><div class="row"><span class="tag">${r.kind === 'property' ? 'Property' : 'Tenant request'}</span><span class="tag">${e(r.sourceName)}</span><span class="grow"></span><span class="tag">${e(status(r.reviewStatus))}</span></div>
      <h3>${e(r.title)}</h3><p class="place">${e(locationLabel(r.location))}${r.society ? ' · ' + e(r.society) : ''}${r.unit ? ' · Unit ' + e(r.unit) : ''}</p>
      <div class="discovery-facts"><div><small>${r.kind === 'property' ? 'Rent' : 'Budget'}</small><b>${e(money(amount))}</b></div><div><small>Source publication date</small><b>${e(timestamp(r.listedAt))}</b>${r.detailEvidence?.publicationConfidence === 'provider_label' ? '<small>Provider-reported label</small>' : ''}</div><div><small>First collected</small><b>${e(timestamp(r.firstSeenAt))}</b></div><div><small>Last collected</small><b>${e(timestamp(r.lastSeenAt))}</b></div></div>
      ${r.propertyFacts ? `<p class="place">${[['areaSqft', 'Area', ' sq.ft.'], ['deposit', 'Deposit ₹', ''], ['maintenance', 'Maintenance ₹', '/month'], ['bathrooms', 'Bathrooms', ''], ['balconies', 'Balconies', '']].filter(([key]) => r.propertyFacts[key] != null).map(([key, name, suffix]) => `${name} ${e(r.propertyFacts[key])}${suffix}`).join(' · ')}</p>` : ''}
      ${r.availableFrom ? `<p class="place">Source availability date: ${e(timestamp(r.availableFrom))} · Confirm current availability.</p>` : ''}
      ${r.detailEvidence?.dateCaveat ? `<p class="discovery-warning">${e(r.detailEvidence.dateCaveat)}</p>` : ''}
      <p>${e([r.bhk && r.bhk + (/bhk|rk/i.test(r.bhk) ? '' : ' BHK'), r.furnishing, r.scope].filter(Boolean).join(' · '))}</p>
      ${r.description ? `<p class="discovery-description">${e(r.description)}</p>` : ''}
      ${r.contact?.name || r.contact?.phone ? `<p>${r.contact.basis === 'published_enquiry' ? 'Published enquiry number' : 'Enquiry contact'}: ${e(r.contact.name)} ${e(r.contact.phone)}</p>${r.contact.basis === 'published_enquiry' ? '<p class="place">Published by the advertiser for this enquiry. Contact identity and follow-up permission need verification.</p>' : ''}` : '<p class="place">No saved contact number.</p>'}
      ${v ? `<p class="place">Team review: ${e(v.decision)} · ${e(v.availability)} · ${e(timestamp(v.at))}${v.contact?.phone ? ' · Confirmed enquiry: ' + e(v.contact.name) + ' ' + e(v.contact.phone) : ''}</p>` : ''}
      <p class="${readiness.ready ? 'discovery-ready' : 'discovery-warning'}">${readiness.ready ? 'Ready for sales' : e(readiness.reasons.join(' · '))}</p>
      ${r.images.length ? D.showImages ? `<div class="discovery-images">${r.images.map(url => `<a href="${e(url)}" target="_blank" rel="noopener noreferrer"><img src="${e(url)}" loading="lazy" referrerpolicy="no-referrer" alt="Source listing photo"></a>`).join('')}</div>` : `<p class="place">${r.images.length} source photo${r.images.length === 1 ? '' : 's'} saved. Use “Load source images” to preview.</p>` : ''}
      ${r.sourceImageReferences?.length ? `<p class="place">${r.sourceImageReferences.length} image URL reference(s) found. View photos on the original listing; copying or displaying them needs image rights.</p>` : ''}
      ${repeats ? `<p class="discovery-warning">Possible duplicate: ${repeats} other record(s) share ${r.kind === 'tenant' ? 'this enquiry contact' : 'this society and unit'} in the loaded results. Review before adding.</p>` : ''}
      ${r.warnings.length ? `<p class="discovery-warning">${r.warnings.map(e).join(' · ')}</p>` : ''}
      <details><summary>Import permission</summary><p class="place">${e(r.permission.reference)} · ${e(r.permission.confirmedBy)} · ${e(timestamp(r.permission.confirmedAt))}</p></details>
      ${r.collectorEvidence ? `<details><summary>Collection evidence</summary><p class="place">${e(r.collectorEvidence.sourceAddress)} · ${e(r.collectorEvidence.dateBasis)} · ${e(timestamp(r.collectorEvidence.observedAt))}${r.collectorEvidence.accessScope === 'selected_member_group' ? ' · Selected group source; Facebook membership required' : ''}</p></details>` : ''}
      ${duplicates ? `<div class="discovery-duplicates"><b>Duplicate review</b><p class="place">${duplicates.strongKeyAvailable ? duplicates.records.length + ' record(s) share the strong duplicate key.' : 'No strong duplicate key is available; missing unit or contact details prevent a reliable match.'}</p>${duplicates.records.map(d => `<p><a href="${e(d.sourceUrl)}" target="_blank" rel="noopener noreferrer">${e(d.sourceName)} · ${e(d.title)}</a></p>`).join('')}</div>` : ''}
      <div class="row discovery-actions"><button class="btn" data-discovery="review" data-id="${e(r.id)}" ${D.busy ? 'disabled' : ''}>Verify record</button><button class="btn" data-discovery="duplicates" data-id="${e(r.id)}" ${D.busy ? 'disabled' : ''}>Check duplicates</button>${['nobroker', 'squareyards', 'housing', '99acres', 'magicbricks'].includes(r.sourceId) ? `<button class="btn" data-discovery="enrich" data-id="${e(r.id)}" ${D.busy ? 'disabled' : ''}>Collect detail facts</button>` : ''}</div>
      ${verificationHtml(r)}
      <div class="row"><a class="btn" href="${e(r.sourceUrl)}" target="_blank" rel="noopener noreferrer">Original listing ↗</a><span class="grow"></span>${lead ? `<button class="btn" data-act="golead" data-id="${e(r.deskLeadId)}">Open in desk</button>` : r.reviewStatus === 'promoted' ? `<button class="btn primary" data-discovery="deskimport" data-id="${e(r.id)}" ${D.busy ? 'disabled' : ''}>Add to this desk</button>` : `<button class="btn primary" data-discovery="promote" data-id="${e(r.id)}" ${D.busy || cannotPromote ? 'disabled' : ''}>${readiness.ready ? 'Add verified lead to desk' : 'Add to ' + (r.kind === 'property' ? 'Properties' : 'Tenants')}</button>`}</div></article>`;
  }

  function jobsHtml() {
    if (!D.jobs.length) return '';
    return `<section class="panel"><h2>Recent collection activity</h2>${D.jobs.map(job => `<details class="discovery-job"><summary>${e(job.type === 'collect' ? 'Area collection' : label(job.sourceId) + (job.type === 'browser_capture' ? ' browser collection' : ' import'))} · ${e(status(job.status))} · ${e(timestamp(job.createdAt))}</summary>
      ${job.type !== 'collect' ? `<p>${job.created} new · ${job.updated} refreshed · ${job.rejected} excluded/rejected · ${job.batchDuplicates || 0} repeats${job.withoutContact ? ` · ${job.withoutContact} without usable contact` : ''}</p>` : (job.results || []).map(r => `<p><b>${e(label(r.sourceId))}</b>: ${e(status(r.status))}${['completed', 'partial'].includes(r.status) ? ` · ${r.created} new · ${r.updated} refreshed · ${r.rejected} rejected` : ' · ' + e(r.message)}${r.withoutContact ? ' · ' + r.withoutContact + ' without usable contact' : ''}${r.hasMore ? ' · Coverage is limited to this batch; additional listings may exist.' : ''}</p>`).join('')}
      ${(job.browserCoverage || []).map(c => `<p>${e(c.groupName || 'Facebook source')}${c.sourceType ? ' · ' + e(c.sourceType.replaceAll('_', ' ')) : ''}: ${e(c.status.replaceAll('_', ' '))}${c.postsRead != null ? ' · ' + e(c.postsRead) + ' posts read' : ''}${c.stopReason ? ' · ' + e(c.stopReason.replaceAll('_', ' ')) : ''}${c.message ? ' · ' + e(c.message) : ''}</p>`).join('')}
      ${job.error ? `<p>${e(job.error)}</p>` : ''}${job.errors?.length ? `<ul>${job.errors.map(error => `<li>Row ${error.row}: ${e(error.message)}</li>`).join('')}</ul>` : ''}</details>`).join('')}</section>`;
  }

  function facebookGroupsHtml() {
    const disabled = D.busy || D.browserBusy || !groupCapable() ? 'disabled' : '';
    const membership = value => ({unknown: 'Check membership', not_joined: 'Not joined', pending: 'Awaiting admin approval', member: 'Joined', questions_required: 'Questions or rules need attention', unavailable: 'Unavailable', login_required: 'Facebook sign-in needed', access_blocked: 'Facebook access check required'}[value] || value);
    return `<section class="panel"><div class="row"><h2>Facebook group memberships</h2><span class="grow"></span>${D.groupManaging ? '<button class="btn" data-discovery="groupStop">Pause group requests</button>' : ''}<button class="btn" data-discovery="groupDiscover" ${disabled}>Find Facebook groups</button><button class="btn" data-discovery="groupDiscoverJoin" ${disabled}>Discover and join matching groups</button></div>
      <p class="place">Choose groups for the area above. Discover and join queues all matching groups returned by the visible area searches, processing membership requests in small batches using your current Facebook account and saves the area for daily collection. After approval, searches include selected joined groups you can access. Complete membership questions and group rules yourself in Facebook.</p>
      <div class="row"><label class="field grow"><span class="lab">Facebook group links: paste one or a whole list</span><textarea rows="5" data-discovery-field="groupUrlDraft" placeholder="Paste links straight from Google Sheets, Docs or Word. One per line, or mixed with other text.&#10;https://www.facebook.com/groups/…&#10;https://www.facebook.com/groups/…">${e(D.groupUrlDraft)}</textarea><small class="place">${(() => {const n = new Set([...String(D.groupUrlDraft || '').matchAll(/facebook\.com\/groups\/([\w.-]+)/gi)].map(m => m[1])).size; return n ? n + ' group link' + (n > 1 ? 's' : '') + ' found' : 'Links are picked out automatically; duplicates are ignored.';})()}</small></label><button class="btn primary" data-discovery="groupAdd" ${groupCapable() ? '' : 'disabled title="Connect the browser companion first"'}>${D.groupAddQueued ? 'Starting soon…' : 'Add all groups'}</button></div>
      ${groupReportHtml()}
      ${!groupCapable() ? '<p role="status">Reload the browser companion and refresh this page to enable group membership controls (version 0.3.0).</p>' : ''}
      ${D.groupLocation ? `<p class="place">Groups for ${e(locationLabel(D.groupLocation))}${D.groupDirty ? ' · Selection not saved yet' : ''}</p>` : ''}
      ${D.facebookGroups.length ? `<div class="row gr-selall"><label><input type="checkbox" data-discovery="grpAll" ${D.facebookGroups.every(g => g.selected) ? 'checked' : ''} ${disabled}> <b>Select all ${D.facebookGroups.length} groups</b></label><span class="place">${D.facebookGroups.filter(g => g.selected).length} selected</span></div><div class="discovery-sources">${D.facebookGroups.map((group, index) => `<label class="discovery-source"><span><input type="checkbox" data-facebook-group="${index}" ${group.selected ? 'checked' : ''} ${disabled}> <b>${e(group.name)}</b></span><span class="tag">${e(membership(group.membership))}</span><small>${e(group.visibility)} group · <a href="${e(group.url)}" target="_blank" rel="noopener noreferrer">Open group</a></small>${group.message ? `<small>${e(group.message)}</small>` : ''}</label>`).join('')}</div>
      <div class="row"><button class="btn" data-discovery="groupSave" ${disabled}>Save selected groups</button><button class="btn primary" data-discovery="groupJoin" ${disabled}>Join selected groups and collect</button><button class="btn" data-discovery="groupInspect" ${disabled}>Check access and collect</button>${queueCapable() && D.location ? `<button class="btn" data-discovery="groupContinue" ${disabled}>Continue saved scan</button>` : ''}</div>` : '<p class="place">Find groups, then select the groups to join or collect from.</p>'}
      ${D.groupNotice ? `<p role="status" class="${/^Could not start/.test(D.groupNotice) ? 'gr-alert' : ''}">${e(D.groupNotice)}</p>` : ''}</section>`;
  }

  // ---- Daily collection schedules: numbered, pause / resume / delete, team area suggestions ----
  const ic = n => (typeof icon === 'function' ? icon(n) : '');
  const SCH = {meta: null, loading: false};
  async function schMeta() {
    if (SCH.meta || SCH.loading || typeof fdb === 'undefined') return SCH.meta || {deleted: {}, nums: {}, next: 1};
    SCH.loading = true;
    try {const d = await fdb.doc('config/fbSchedules').get(); SCH.meta = d.exists ? {deleted: {}, nums: {}, next: 1, ...d.data()} : {deleted: {}, nums: {}, next: 1};}
    catch (err) {SCH.meta = {deleted: {}, nums: {}, next: 1};}
    SCH.loading = false; redraw(); return SCH.meta;
  }
  async function schSave() {try {await fdb.doc('config/fbSchedules').set(SCH.meta);} catch (err) {D.watchNotice = 'Could not save schedule numbers: ' + err.message;}}
  function schVisible() {
    const M = SCH.meta || {deleted: {}, nums: {}, next: 1}; let changed = false;
    const list = D.watches.filter(w => !M.deleted?.[w.id]).sort((a, b) => String(a.createdAt || a.id).localeCompare(String(b.createdAt || b.id)));
    for (const w of list) if (!M.nums[w.id]) {M.nums[w.id] = M.next++; changed = true;}
    if (changed && SCH.meta) schSave();
    return list.sort((a, b) => (M.nums[a.id] || 0) - (M.nums[b.id] || 0));
  }
  const normArea = v => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  function schSuggestions() {
    const scheduled = new Set(schVisible().map(w => normArea(w.location.locality)));
    const out = new Map();
    const profiles = (typeof S !== 'undefined' && S.profiles) ? Object.values(S.profiles) : [];
    for (const p of profiles) for (const a of (Array.isArray(p.workAreas) ? p.workAreas : [])) {
      const k = normArea(a); if (!k || scheduled.has(k)) continue;
      const row = out.get(k) || {locality: String(a).trim(), who: []}; row.who.push(p.name || p.email); out.set(k, row);
    }
    return [...out.values()];
  }
  function watchesHtml() {
    if (!SCH.meta) schMeta();
    const disabled = D.busy || D.browserBusy ? 'disabled' : '';
    const list = schVisible(), M = SCH.meta || {nums: {}}, sug = schSuggestions();
    return `<div class="sch"><div class="row sch-headrow"><div><h3>${ic('calendar-clock')} Scheduled daily searches (${list.length})</h3><p class="place">Each runs every day at 9:00 AM India time while this computer, Chrome and Facebook are on and signed in. Never sends new join requests.</p></div><span class="grow"></span><button class="btn" data-discovery="watchRun" ${disabled}>${ic('play')} Run all now</button><button class="btn" data-discovery="schOpen" ${disabled}>${ic('list-plus')} Schedule several areas</button></div>
      ${sug.length ? `<div class="sch-sug"><b>${ic('sparkles')} Suggested from your team's work areas</b><div class="sch-chips">${sug.map(a => `<span class="sch-chip">${e(a.locality)} <small>· ${e([...new Set(a.who)].join(', '))}</small><button class="btn link" data-discovery="schSuggest" data-area="${e(a.locality)}">${ic('plus')} Schedule</button></span>`).join('')}</div></div>` : ''}
      ${D.watchNotice ? `<p role="status">${e(D.watchNotice)}</p>` : ''}
      ${list.length ? `<div class="sch-list">${list.map(w => `<div class="sch-item ${w.enabled ? '' : 'off'}">
        <span class="sch-num">#${M.nums[w.id] || '–'}</span>
        <div class="sch-main"><div class="row"><b>${e(locationLabel(w.location))}</b><span class="sch-tag ${w.enabled ? 'on' : 'off'}">${w.enabled ? ic('clock') + ' Daily · 9:00 AM' : ic('pause') + ' Paused'}</span></div>
          <p class="place">${w.sources.map(label).map(e).join(' · ')}</p>
          ${w.lastRun ? `<p class="place">Last run ${e(timestamp(w.lastRun.startedAt))} · ${e(status(w.lastRun.status))}${w.sources.includes('facebook') && w.lastRun.finishedAt ? ` · ${w.lastRun.created || 0} new, ${w.lastRun.updated || 0} refreshed` : ''}</p>` : '<p class="place">Waiting for its first run.</p>'}</div>
        <div class="sch-acts"><button class="btn sch-view" data-discovery="watchOpen" data-id="${e(w.id)}" ${disabled}>${ic('eye')} View area</button><button class="btn ${w.enabled ? 'sch-pause' : 'sch-resume'}" data-discovery="watchToggle" data-id="${e(w.id)}" ${disabled}>${w.enabled ? ic('pause') + ' Pause' : ic('play') + ' Resume'}</button><button class="btn sch-del ${D.schDelArm === w.id ? 'armed' : ''}" data-discovery="schDelete" data-id="${e(w.id)}" ${disabled}>${ic('trash-2')} ${D.schDelArm === w.id ? 'Confirm delete' : 'Delete'}</button></div>
      </div>`).join('')}</div>` : '<p class="place">No schedules yet. Fill the area above and click “Schedule this area daily”, or schedule several areas at once.</p>'}</div>${schWizardHtml()}`;
  }
  // Schedule wizard: 1 what to collect → 2 which areas → 3 confirm
  function schOpen(prefill) {
    const fb = (D.catalog?.sources || []).filter(x => x.searchable ?? x.connected).map(x => x.id);
    D.sch = {step: 1, sources: new Set(fb.includes('facebook') ? ['facebook'] : fb.slice(0, 1)), stateCode: 'TS', city: 'Hyderabad', input: '', areas: prefill ? [prefill] : [], log: [], error: ''};
    redraw();
  }
  function schAddInput() {
    const parts = String(D.sch.input || '').split(/\n|,|;/).map(x => x.replace(/\s+/g, ' ').trim()).filter(x => x.length >= 2);
    for (const p of parts) if (!D.sch.areas.some(a => normArea(a) === normArea(p))) D.sch.areas.push(p);
    D.sch.input = '';
  }
  async function schCreate() {
    const W = D.sch; W.step = 4; W.log = W.areas.map(a => ({area: a, state: 'waiting', msg: 'Waiting'})); D.busy = 'Creating schedules…'; redraw();
    await schMeta(); const M = SCH.meta;
    for (const row of W.log) {
      row.state = 'run'; row.msg = 'Saving…'; redraw();
      try {
        const {location} = await call({action: 'resolve', location: {stateCode: W.stateCode, city: W.city.trim(), locality: row.area}});
        const sources = [...W.sources];
        D.watches = (await call({action: 'saveDailyWatch', location, sources, enabled: true})).watches;
        await rememberArea(location, sources).catch(() => {});
        const w = D.watches.find(x => x.location?.key === location.key) || D.watches.find(x => normArea(x.location?.locality) === normArea(location.locality));
        if (w) {if (M.deleted[w.id]) {delete M.deleted[w.id]; delete M.nums[w.id];} if (!M.nums[w.id]) M.nums[w.id] = M.next++;}
        row.state = 'ok'; row.msg = w ? `Scheduled as #${M.nums[w.id]}` : 'Scheduled';
      } catch (err) {row.state = 'bad'; row.msg = /10|limit/i.test(err.message) ? 'Limit reached: up to 10 schedules per account. Delete one first.' : err.message;}
      redraw();
    }
    await schSave(); W.step = 5; D.busy = ''; redraw();
  }
  function schWizardHtml() {
    const W = D.sch; if (!W) return '';
    const steps = `<div class="wz-steps">${['What to collect', 'Which areas', 'Confirm'].map((t, i) => `<span class="${i + 1 === Math.min(W.step, 3) ? 'on' : i + 1 < W.step ? 'done' : ''}"><b>${i + 1}</b> ${t}</span>`).join('')}</div>`;
    const err = W.error ? `<p class="gr-alert">${e(W.error)}</p>` : '';
    const srcs = (D.catalog?.sources || []).filter(x => x.searchable ?? x.connected);
    let body = '';
    if (W.step === 1) {
      body = `${steps}<h2>What should be collected every day?</h2><p class="place">Pick one or more. Facebook groups uses the groups you joined for each area.</p>
        <div class="sch-src">${srcs.map(x => `<label class="sch-opt ${W.sources.has(x.id) ? 'on' : ''}"><input type="checkbox" data-sch-src="${e(x.id)}" ${W.sources.has(x.id) ? 'checked' : ''}><span><b>${e(x.name || label(x.id))}</b><small>${e(x.id === 'facebook' ? 'Rental posts from your joined groups and public posts' : x.method === 'public_page' ? 'Public listing pages' : 'Needs partner feed or access; reported if unavailable')}</small></span></label>`).join('')}</div>
        ${err}<div class="row wz-actions"><button class="btn" data-discovery="schClose">Cancel</button><span class="grow"></span><button class="btn primary" data-discovery="schNext" ${W.sources.size ? '' : 'disabled'}>Next: choose areas →</button></div>`;
    } else if (W.step === 2) {
      const states = D.catalog?.states || [], known = [...new Set([...schSuggestions().map(a => a.locality), ...D.areas.map(a => a.location.locality)])].filter(a => !W.areas.some(x => normArea(x) === normArea(a)) && !schVisible().some(w => normArea(w.location.locality) === normArea(a)));
      body = `${steps}<h2>Which areas?</h2><p class="place">Add as many localities as you like. Each one becomes its own numbered schedule.</p>
        <div class="row sch-geo"><label class="field"><span class="lab">State</span><select data-sch="stateCode">${states.map(st => `<option value="${e(st.code)}" ${st.code === W.stateCode ? 'selected' : ''}>${e(st.name)}</option>`).join('')}</select></label><label class="field"><span class="lab">City</span><input data-sch="city" value="${e(W.city)}"></label></div>
        <div class="row sch-add"><label class="field grow"><span class="lab">Localities (type, or paste several separated by commas or new lines)</span><textarea rows="2" data-sch="input" placeholder="Gachibowli, Kondapur, Kokapet">${e(W.input)}</textarea></label><button class="btn" data-discovery="schAdd">${ic('plus')} Add</button></div>
        ${known.length ? `<div class="sch-quick"><span class="place">Quick add:</span>${known.slice(0, 16).map(a => `<button class="btn sch-qbtn" data-discovery="schQuick" data-area="${e(a)}">${ic('plus')} ${e(a)}</button>`).join('')}</div>` : ''}
        <div class="sch-picked">${W.areas.length ? W.areas.map((a, i) => `<span class="sch-pchip">${ic('map-pin')} ${e(a)}<button class="btn link" data-discovery="schRemove" data-i="${i}" aria-label="Remove">✕</button></span>`).join('') : '<span class="place">No areas added yet.</span>'}</div>
        ${err}<div class="row wz-actions"><button class="btn" data-discovery="schBack">← Back</button><span class="grow"></span><button class="btn primary" data-discovery="schNext">Next: review →</button></div>`;
    } else if (W.step === 3) {
      body = `${steps}<h2>Create ${W.areas.length} daily schedule${W.areas.length === 1 ? '' : 's'}?</h2>
        <div class="sch-sum"><p><b>Collect:</b> ${[...W.sources].map(label).map(e).join(', ')}</p><p><b>When:</b> every day, 9:00 AM India time</p><p><b>Areas (${W.areas.length}):</b> ${W.areas.map(a => e(a) + ', ' + e(W.city)).join(' · ')}</p></div>
        ${W.sources.has('facebook') ? '<p class="place">Tip: for each area, use “Discover and join matching groups” so Facebook has groups to read.</p>' : ''}
        ${err}<div class="row wz-actions"><button class="btn" data-discovery="schBack">← Back</button><span class="grow"></span><button class="btn primary" data-discovery="schCreate">${ic('calendar-check')} Create schedules</button></div>`;
    } else {
      body = `${steps}<h2>${W.step === 4 ? 'Creating schedules…' : 'Schedules created'}</h2><div class="sch-log">${W.log.map(r => `<div class="sch-logrow ${r.state}"><b>${e(r.area)}</b><span>${r.state === 'ok' ? '✓ ' : r.state === 'bad' ? '✕ ' : ''}${e(r.msg)}</span></div>`).join('')}</div>
        ${W.step === 5 ? '<div class="row wz-actions"><span class="grow"></span><button class="btn primary" data-discovery="schClose">Done</button></div>' : ''}`;
    }
    return `<div class="wz-overlay" data-discovery="schBackdrop"><div class="wz-card" role="dialog" aria-modal="true">${body}</div></div>`;
  }
  function discoveredAreasHtml() {
    return `<section class="panel discovery-area-run"><div class="row"><div><b>${D.areas.length} discovered ${D.areas.length===1 ? 'area' : 'areas'}</b><p class="place">Fetches previously searched and saved areas using their selected sources. Saves leads with usable contact numbers and refreshes existing source records. Accessible source coverage may be incomplete.</p></div></div>
      ${D.areaBusy ? '<button class="btn" data-discovery="areasStop">Pause area collection</button>' : ''}
      ${D.areaNotice ? `<p role="status" aria-live="polite">${e(D.areaNotice)}</p>` : ''}
      ${D.areas.length ? `<details ${D.areaResults.length ? 'open' : ''}><summary>Included areas and results</summary>${D.areas.map(area=>{
        const result = D.areaResults.find(r=>r.location.key===area.location.key);
        return `<div class="discovery-job"><div class="row"><b>${e(locationLabel(area.location))}</b><span class="grow"></span><button class="btn" data-discovery="areaOpen" data-key="${e(area.location.key)}" ${D.busy || D.browserBusy ? 'disabled' : ''}>Show leads</button></div><p class="place">${area.sources.map(label).map(e).join(' · ')}</p>${result ? `<p>${e(status(result.status))} · ${result.created} new · ${result.updated} refreshed · ${result.withoutContact} without usable contact skipped</p>${result.messages.length ? `<p class="place">${result.messages.map(e).join(' ')}</p>` : ''}` : '<p class="place">Ready to fetch.</p>'}</div>`;
      }).join('')}</details>` : '<p class="place">Search an area below to include it here. Saved daily areas are included too.</p>'}</section>`;
  }
  function view() {
    if (!FB.admin) return '<div class="empty"><h1>Area discovery</h1><p>This workspace is available to desk admins.</p></div>';
    const sources = D.catalog?.sources || [], states = D.catalog?.states || [];
    const disabled = D.busy ? 'disabled' : '';
    const results = D.records.filter(r => (D.kind === 'all' || r.kind === D.kind) && (D.sourceFilter === 'all' || r.sourceId === D.sourceFilter));
    return `<div class="head discovery-heading"><div><h1>Area discovery</h1><p class="sub">Collect listings and tenant requests for your discovered areas.</p></div><button class="btn primary" data-discovery="areasRun" ${!D.catalog || D.busy || D.browserBusy ? 'disabled' : ''}>Fetch leads from discovered areas</button></div>
      <div class="discovery-message" role="status" aria-live="polite">${D.busy ? e(D.busy) : e(D.notice)}</div>
      ${D.error ? `<p class="msg-err" role="alert">${e(D.error)}</p>` : ''}
      ${D.catalog?.contactNumberRequired ? '<p class="place">Only leads with a usable enquiry contact number are saved. Posts without a number, masked numbers and contact-reveal-only listings are skipped.</p>' : ''}
      ${D.catalog ? discoveredAreasHtml() : ''}
      ${!D.catalog ? `<section class="panel"><p>${D.loading ? 'Loading sources…' : 'Discovery needs its server connection.'}</p>${!D.loading ? '<button class="btn" data-discovery="retry">Retry connection</button>' : ''}</section>` : `
      <section class="panel area-sch"><div class="row"><div><h2>1. Area search &amp; daily schedules</h2><p class="place">Search an area once, or schedule it to be searched every day. All scheduled searches are listed below.</p></div></div><form id="discovery-search"><div class="discovery-location">
        <label class="field"><span class="lab">State or union territory</span><select data-discovery-field="stateCode">${states.map(s => `<option value="${s.code}" ${s.code === D.stateCode ? 'selected' : ''}>${e(s.name)}</option>`).join('')}</select></label>
        <label class="field"><span class="lab">City or district</span><input data-discovery-field="city" value="${e(D.city)}" required minlength="2" maxlength="100" placeholder="${D.stateCode === 'DL' ? 'e.g. Delhi' : 'e.g. Hyderabad'}" autocomplete="address-level2"></label>
        <label class="field"><span class="lab">Locality / place name</span><input data-discovery-field="locality" value="${e(D.locality)}" required minlength="2" maxlength="120" placeholder="${D.stateCode === 'DL' ? 'e.g. Mayur Vihar Phase 3' : 'e.g. Gachibowli'}" autocomplete="off"></label></div>
        <p class="place">State + city + locality keep places with the same name separate. Use the city name in City or district; put neighbourhoods and pockets in Locality / place name.</p>
        <div class="row area-btns"><button type="button" class="btn" data-discovery="places" ${disabled}>${ic('map-pin')} Find matching places</button><button type="submit" class="btn primary" ${disabled}>${ic('search')} Search this area now</button><button type="button" class="btn sch-resume" data-discovery="schThis" ${disabled || (D.busy || D.browserBusy ? 'disabled' : '')}>${ic('calendar-plus')} Schedule this area daily</button></div></form>
        ${D.places.length ? `<div class="discovery-places">${D.places.map((p, i) => `<button class="btn" data-discovery="place" data-index="${i}" ${disabled}><b>${e(p.displayName?.text)}</b><small>${e(p.formattedAddress)}</small></button>`).join('')}</div>` : ''}
        ${D.placeAddress ? `<p class="place">Selected place: ${e(D.placeAddress)}</p>` : ''}
        ${D.catalog ? watchesHtml() : ''}
      </section>
      <section class="panel"><div class="row"><h2>2. Select sources to search</h2><span class="grow"></span>${(() => {const avail = sources.filter(x => x.searchable ?? x.connected), all = avail.length && avail.every(x => D.sources.includes(x.id)); return `<button class="btn" data-discovery="srcAll" data-on="${all ? '0' : '1'}" ${D.busy ? 'disabled' : ''}>${all ? 'Clear all' : 'Select all'}</button>`;})()}<button class="btn" data-discovery="checkSources" ${D.busy ? 'disabled' : ''}>Check all source access</button></div><p class="place">Search collects from available public-page bots and feeds, and reports access requirements for the other selected platforms. Sources needing sign-in or permission are reported separately from empty results.</p><div class="discovery-sources">${sources.map(s => `<label class="discovery-source"><span><input type="checkbox" data-discovery-source="${s.id}" ${D.sources.includes(s.id) ? 'checked' : ''} ${!(s.searchable ?? s.connected) || D.busy ? 'disabled' : ''}> <b>${e(s.name)}</b></span><span class="tag">${s.connected ? s.method === 'public_page' ? 'Public-page bot' : 'Feed connected' : s.searchable ? 'Access check' : 'Import only'}</span><small>${e(s.access)}${s.termsUrl ? ' <a href="'+e(s.termsUrl)+'" target="_blank" rel="noopener noreferrer">Source terms</a>' : ''}</small>${D.catalog.sourceChecks?.[s.id] ? `<p class="discovery-source-status">${e(D.catalog.sourceChecks[s.id].status.replaceAll('_', ' '))} · ${e(timestamp(D.catalog.sourceChecks[s.id].checkedAt))}<small>${e(D.catalog.sourceChecks[s.id].message)}</small></p>` : ''}</label>`).join('')}</div></section>
      <section class="panel"><h2>3. Import an authorized export</h2><p class="place">Use a JSON array or {"records": […]}, up to 100 records / 1 MB. Each row needs kind, sourceUrl, location (stateCode, city, locality), a valid mobile number in phone and contactConsent: true. Only confirm consent when the contact actually agreed to this enquiry. <a href="/examples/discovery-import.json" download>Download a sample</a>.</p>
        <div class="fgrid"><label class="field"><span class="lab">Source of this export</span><select data-discovery-field="importSource">${sources.map(s => `<option value="${s.id}" ${D.importSource === s.id ? 'selected' : ''}>${e(s.name)}</option>`).join('')}</select></label><label class="field"><span class="lab">Permission / export reference</span><input data-discovery-field="reference" value="${e(D.reference)}" maxlength="300" placeholder="e.g. Partner licence or owned export reference"></label></div>
        <label class="discovery-check"><input type="checkbox" data-discovery-field="authorized" ${D.authorized ? 'checked' : ''}> I am authorized to collect and store this export.</label>
        <label class="discovery-check"><input type="checkbox" data-discovery-field="media" ${D.media ? 'checked' : ''}> I have rights to store and display the included image URLs.</label>
        <div class="row"><label class="btn">Choose JSON export<input type="file" id="discovery-file" accept="application/json,.json" class="sr" ${disabled}></label><span class="place">${D.rows ? e(D.filename) + ' · ' + D.rows.length + ' records' : 'No export selected'}</span><button class="btn primary" data-discovery="import" ${!D.rows || !D.authorized || D.reference.trim().length < 5 || D.busy ? 'disabled' : ''}>Import into review queue</button></div>
        ${D.importResult?.errors.length ? `<ul class="discovery-warning">${D.importResult.errors.map(error => `<li>Row ${error.row}: ${e(error.message)}</li>`).join('')}</ul>` : ''}
      </section>`}
      ${D.catalog ? `<section class="panel"><div class="row"><h2>Facebook browser agent</h2><span class="tag">${D.browserReady ? 'Connected' : 'One-time setup needed'}${D.browserVersion ? ' · ' + e(D.browserVersion) : ''}</span><span class="grow"></span>${D.browserBusy ? `<button class="btn" data-discovery="agentStop" ${D.browserStop ? 'disabled' : ''}>${D.browserStop ? 'Pausing…' : 'Pause Facebook search'}</button>` : ''}<button class="btn" data-discovery="agentCheck" ${D.browserBusy ? 'disabled' : ''}>Check connection</button></div><p class="place">Search public posts and groups, plus the joined groups you explicitly select below. All discovered and selected groups are queued. Feeds continue until no new visible results appear. Longer scans save progress in nine-minute / 1,000-post segments; use Continue saved scan to keep working. Facebook search remains incomplete. Contact-reveal controls and member directories are excluded.</p>${!queueCapable() ? '<p role="status">Update to collector 0.4.0 for saved scan progress and the full matching-group queue. Reload the extension, then refresh staging.</p>' : ''}${D.browserNotice ? `<p role="status">${e(D.browserNotice)}</p>` : ''}<details><summary>Install or update the browser companion</summary><p>Download and extract <a href="/downloads/rentaldesk-browser-agent.zip" download>Rental Desk Browser Collector</a>. Open <b>chrome://extensions</b>, enable Developer mode, select <b>Load unpacked</b>, and choose the extracted folder. For an existing installation from D:\\Rental Desk\\browser-agent, click its Reload button. Use the Chrome profile where Facebook and this staging desk are signed in, then refresh this page.</p><p class="place">The companion manages the group memberships you request and reads rental posts you can access. It does not receive your Firebase sign-in token, cookies or passwords.</p></details></section>${facebookGroupsHtml()}` : ''}
      ${D.catalog ? captureHtml(sources) : ''}
      ${D.location ? `<section class="panel"><div class="row"><div><h2>Review: ${e(locationLabel(D.location))}</h2><p class="place">${D.records.length} loaded · ${D.records.filter(r => r.kind === 'property').length} properties · ${D.records.filter(r => r.kind === 'tenant').length} tenant requests${D.nextCursor ? ' · More records available' : ''}</p></div><span class="grow"></span><button class="btn" data-discovery="refresh" ${disabled}>Refresh results</button></div>
        <div class="tools"><label>Show <select class="filter" data-discovery-field="kind">${[['all', 'Both types'], ['property', 'Properties'], ['tenant', 'Tenant requests']].map(([id, name]) => `<option value="${id}" ${D.kind === id ? 'selected' : ''}>${name}</option>`).join('')}</select></label><label>Source <select class="filter" data-discovery-field="sourceFilter"><option value="all">All sources</option>${sources.map(s => `<option value="${s.id}" ${D.sourceFilter === s.id ? 'selected' : ''}>${e(s.name)}</option>`).join('')}</select></label><label class="chk"><input type="checkbox" data-discovery-field="showImages" ${D.showImages ? 'checked' : ''}>Load source images</label></div>
        <p class="place">Collection covers the public pages fetched, connected feeds and imported exports. Unknown listing dates remain unknown. Image URLs are stored as references; source availability may change.</p>
        ${results.length ? `<div class="discovery-records">${results.map(recordCard).join('')}</div>` : '<div class="empty"><h3>No records to show</h3><p>Connect an authorized source or import its export for this area.</p></div>'}
        ${D.nextCursor ? `<button class="btn" data-discovery="more" ${disabled}>Load next 50 records</button>` : ''}
      </section>${jobsHtml()}` : ''}${wizardHtml()}`;
  }

  function onRender() {
    if (S.view !== 'discovery' || !FB.admin) { clearTimeout(D.timer); D.timer = null; return; }
    if (!D.catalog && !D.error) setTimeout(loadCatalog, 0);
    if (!D.browserChecked) {
      D.browserChecked = true;
      agentRequest('ping', undefined, 2000).then(response => {D.browserReady = true; D.browserVersion = response.version || D.browserVersion; redraw();}).catch(() => {});
    }
    if (!D.timer) schedulePoll();
  }

  document.addEventListener('change', event => {
    if (event.target.dataset.schSrc !== undefined && D.sch) {const id = event.target.dataset.schSrc; event.target.checked ? D.sch.sources.add(id) : D.sch.sources.delete(id); redraw(); return;}
    if (event.target.dataset.sch && D.sch) {D.sch[event.target.dataset.sch] = event.target.value; return;}
    if (event.target.dataset.wizPick !== undefined && D.wiz) {const u = event.target.dataset.wizPick; event.target.checked ? D.wiz.sel.add(u) : D.wiz.sel.delete(u); const st = D.wiz.scroll = document.querySelector('.wz-list')?.scrollTop; redraw(); const l = document.querySelector('.wz-list'); if (l) l.scrollTop = st || 0; return;}
    if (event.target.dataset.facebookGroup === undefined) return;
    const group = D.facebookGroups[Number(event.target.dataset.facebookGroup)];
    if (group && !D.busy && !D.browserBusy) {group.selected = event.target.checked; D.groupDirty = true; redraw();}
  });

  document.addEventListener('submit', event => {
    if (event.target.id === 'discovery-search') { event.preventDefault(); search(); }
  });
  document.addEventListener('input', event => {
    if (event.target.dataset.sch && D.sch) {D.sch[event.target.dataset.sch] = event.target.value; return;}
    if (event.target.dataset.wiz && D.wiz) {D.wiz[event.target.dataset.wiz] = event.target.value; const sm = event.target.parentElement.querySelector('small'); if (sm) {if (event.target.dataset.wiz === 'keywords') {const n = wizKeywords().length; sm.textContent = n + ' search' + (n === 1 ? '' : 'es') + '. Up to 10. Society names and nearby localities work well.';} else {const n = wizRefLinks().length; sm.textContent = n ? n + ' reference group' + (n > 1 ? 's' : '') + '. We search for groups named like these and include them.' : 'We will look for groups with similar names.';}} return;}
    if (event.target.dataset.reviewField) {
      const draft = D.reviewDrafts[event.target.dataset.reviewId];
      if (draft) draft[event.target.dataset.reviewField] = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
      return;
    }
    if (event.target.dataset.postField) {
      D.post[event.target.dataset.postField] = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
      if (!['reference', 'authorized'].includes(event.target.dataset.postField)) D.postPreview = null;
      const button = document.querySelector('[data-discovery="capturePost"]');
      if (button) button.disabled = !D.postPreview?.phone || !D.post.authorized || D.post.reference.length < 5 || Boolean(D.busy);
      return;
    }
    const field = event.target.dataset.discoveryField;
    if (!field || event.target.tagName === 'SELECT' || event.target.type === 'checkbox') return;
    D[field] = event.target.value;
    if (field === 'groupUrlDraft') { const n = new Set([...String(D.groupUrlDraft).matchAll(/facebook\.com\/groups\/([\w.-]+)/gi)].map(m => m[1])).size; const sm = event.target.parentElement.querySelector('small'); if (sm) sm.textContent = n ? n + ' group link' + (n > 1 ? 's' : '') + ' found' : 'Links are picked out automatically; duplicates are ignored.'; }
    if (['city', 'locality'].includes(field)) { D.placeId = ''; D.placeAddress = ''; D.places = []; }
    // Enable the import action without replacing the text input's caret/focus.
    const button = document.querySelector('[data-discovery="import"]');
    if (button) button.disabled = !D.rows || !D.authorized || D.reference.trim().length < 5 || Boolean(D.busy);
  });
  document.addEventListener('change', event => {
    const target = event.target;
    if (target.dataset.reviewField) {
      const draft = D.reviewDrafts[target.dataset.reviewId];
      if (draft) draft[target.dataset.reviewField] = target.type === 'checkbox' ? target.checked : target.value;
      return;
    }
    if (target.dataset.postField) {
      D.post[target.dataset.postField] = target.type === 'checkbox' ? target.checked : target.value;
      if (!['reference', 'authorized'].includes(target.dataset.postField)) D.postPreview = null;
      if (target.tagName === 'SELECT' || target.type === 'checkbox') redraw();
      return;
    }
    if (target.id === 'discovery-file' && target.files[0]) { readFile(target.files[0]); return; }
    if (target.dataset.discoverySource) {
      const selected = new Set(D.sources);
      if (target.checked) selected.add(target.dataset.discoverySource); else selected.delete(target.dataset.discoverySource);
      D.sources = [...selected]; return;
    }
    const field = target.dataset.discoveryField;
    if (!field) return;
    if (target.tagName !== 'SELECT' && target.type !== 'checkbox') return;
    D[field] = target.type === 'checkbox' ? target.checked : target.value;
    if (field === 'stateCode') { D.placeId = ''; D.placeAddress = ''; D.places = []; }
    redraw();
  });
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-discovery]');
    if (!button || D.busy && !['agentStop', 'groupStop', 'areasStop', 'groupAdd', 'wizStop', 'wizBackdrop', 'wizClose', 'schClose'].includes(button.dataset.discovery)) return;
    switch (button.dataset.discovery) {
    case 'retry': D.error = ''; loadCatalog(); break;
    case 'agentCheck': agentRequest('ping', undefined, 2000).then(response => {D.browserReady = true; D.browserVersion = response.version || D.browserVersion; D.browserNotice = 'Browser agent connected. Facebook will be included in your next area search.'; redraw();}).catch(error => {D.browserReady = false; D.browserNotice = error.message; redraw();}); break;
    case 'agentStop': D.browserStop = true; D.browserNotice += ' Pausing after the current batch; collected records and scan progress will be kept.'; redraw(); break;
    case 'groupStop': D.groupStop = true; D.groupNotice += ' Pausing after this group batch…'; redraw(); break;
    case 'groupContinue': task('Continuing saved scan…', async () => {if (!D.location) return; await loadFacebookGroups(D.location); const groups = await saveFacebookGroupSelection(D.location); void collectInBrowser(D.location, groups, {backfill: true});}); break;
    case 'groupDiscover': manageFacebookGroups('discoverGroups'); break;
    case 'schOpen': schOpen(); break;
    case 'schThis': {
      if (String(D.city || '').trim().length < 2 || String(D.locality || '').trim().length < 2) {D.watchNotice = 'Type the city and locality above first.'; redraw(); break;}
      schOpen(D.locality.trim()); D.sch.stateCode = D.stateCode || 'TS'; D.sch.city = D.city.trim(); redraw(); break;
    }
    case 'schSuggest': schOpen(button.dataset.area); if (D.sch) D.sch.step = 1; break;
    case 'schClose': D.sch = null; redraw(); break;
    case 'schBackdrop': if (event.target === button && D.sch && D.sch.step !== 4) {D.sch = null; redraw();} break;
    case 'schNext': {const W = D.sch; W.error = ''; if (W.step === 2) {schAddInput(); if (!W.areas.length) {W.error = 'Add at least one locality.'; redraw(); break;} if (String(W.city).trim().length < 2) {W.error = 'Type the city.'; redraw(); break;}} W.step++; redraw(); break;}
    case 'schBack': D.sch.step--; D.sch.error = ''; redraw(); break;
    case 'schAdd': schAddInput(); redraw(); break;
    case 'schQuick': if (!D.sch.areas.includes(button.dataset.area)) D.sch.areas.push(button.dataset.area); redraw(); break;
    case 'schRemove': D.sch.areas.splice(Number(button.dataset.i), 1); redraw(); break;
    case 'schCreate': schCreate(); break;
    case 'schDelete': {
      const w = D.watches.find(x => x.id === button.dataset.id); if (!w) break;
      const n = SCH.meta?.nums?.[w.id];
      if (D.schDelArm !== w.id) {D.schDelArm = w.id; D.watchNotice = `Click “Confirm delete” to remove schedule #${n || ''} (${locationLabel(w.location)}). It stops running; leads already collected stay.`; redraw(); clearTimeout(D.schDelT); D.schDelT = setTimeout(() => {if (D.schDelArm === w.id) {D.schDelArm = null; D.watchNotice = ''; redraw();}}, 8000); break;}
      D.schDelArm = null;
      task('Deleting schedule…', async () => {
        if (w.enabled) D.watches = (await call({action: 'saveDailyWatch', location: w.location, sources: w.sources, enabled: false})).watches;
        await schMeta(); SCH.meta.deleted[w.id] = true; await schSave();
        D.watchNotice = `Schedule #${n || ''} (${locationLabel(w.location)}) deleted.`;
      });
      break;
    }
    case 'groupDiscoverJoin': wizOpen(); break;
    case 'wizBackdrop': if (event.target === button && D.wiz && !['finding', 'joining'].includes(D.wiz.step)) {D.wiz = null; redraw();} break;
    case 'wizClose': D.wiz = null; redraw(); break;
    case 'wizReset': D.wiz.keywords = wizDefaults(); redraw(); break;
    case 'wizFind': wizFind(); break;
    case 'wizBack': D.wiz.step = 'ask'; D.wiz.error = ''; redraw(); break;
    case 'wizBackPick': D.wiz.step = 'pick'; D.wiz.error = ''; D.wiz.found = D.wiz.found.map(g => ({...g, ...(D.facebookGroups.find(x => x.url === g.url) || {})})); redraw(); break;
    case 'wizHide': D.wiz.hideJoined = !D.wiz.hideJoined; redraw(); break;
    case 'wizAll': {const list = D.wiz.found.filter(g => !D.wiz.hideJoined || !['member', 'pending'].includes(g.membership)); const on = !list.every(g => D.wiz.sel.has(g.url)); for (const g of list) on ? D.wiz.sel.add(g.url) : D.wiz.sel.delete(g.url); redraw(); break;}
    case 'wizJoin': wizJoin([...D.wiz.sel].filter(u => D.wiz.found.some(g => g.url === u && (!D.wiz.hideJoined || !['member', 'pending'].includes(g.membership))))); break;
    case 'wizStop': D.wiz.stop = true; break;
    case 'wizRetryOne': if (D.wiz) wizJoin([button.dataset.url]); break;
    case 'wizRetry': wizJoin((D.groupReport?.rows || []).filter(r => r.cat === 'failed').map(r => r.url)); break;
    case 'groupAdd': {
      const ta = document.querySelector('[data-discovery-field="groupUrlDraft"]'); if (ta) D.groupUrlDraft = ta.value;
      if (!/facebook\.com\/groups\//i.test(D.groupUrlDraft || '')) {D.error = 'Paste one or more Facebook group links (facebook.com/groups/…).'; redraw(); break;}
      if (D.groupAddQueued) break;
      // Another task (fetching, syncing) may be running: wait for it, then start, instead of ignoring the click.
      D.groupAddQueued = true; D.groupNotice = (D.busy || D.browserBusy) ? `Group links received. Waiting for the running task to finish: ${D.busy || 'Facebook collection in Chrome'}.` : 'Starting…'; redraw();
      const go = () => { if (D.busy || D.browserBusy) return setTimeout(go, 1500); D.groupAddQueued = false; manageFacebookGroups('addGroup'); };
      go(); break;
    }
    case 'srcAll': {
      const avail = (D.catalog?.sources || []).filter(x => x.searchable ?? x.connected).map(x => x.id);
      D.sources = button.dataset.on === '1' ? [...new Set([...D.sources, ...avail])] : []; redraw(); break;
    }
    case 'grpAll': {
      if (D.busy || D.browserBusy) break;
      const on = !D.facebookGroups.every(g => g.selected);
      D.facebookGroups = D.facebookGroups.map(g => ({...g, selected: on})); D.groupDirty = true; redraw(); break;
    }
    case 'groupReportClose': D.groupReport = null; redraw(); break;
    case 'groupRetryFailed': case 'groupRetryOne': {
      const urls = button.dataset.discovery === 'groupRetryOne' ? [button.dataset.url] : (D.groupReport?.rows || []).filter(r => r.cat === 'failed').map(r => r.url);
      if (!urls.length) break;
      const keep = (D.groupReport?.rows || []).filter(r => !urls.includes(r.url));
      D.groupUrlDraft = urls.join('\n');
      const after = () => { if (D.groupReport && keep.length) { D.groupReport.rows = [...keep, ...D.groupReport.rows]; D.groupReport.total = D.groupReport.rows.length; D.groupReport.done = D.groupReport.total; redraw(); } };
      const go = () => { if (D.busy || D.browserBusy) return setTimeout(go, 1500); manageFacebookGroups('addGroup').then(after); };
      go(); break;
    }
    case 'groupJoinPasted': {
      const urls = new Set((D.groupReport?.rows || []).filter(r => r.cat === 'needJoin').map(r => r.url));
      if (!urls.size) break;
      D.facebookGroups = D.facebookGroups.map(g => ({...g, selected: urls.has(g.url) || (g.selected && g.membership === 'member')}));
      D.groupDirty = true; manageFacebookGroups('joinGroups'); break;
    }
    case 'groupSave': manageFacebookGroups('save'); break;
    case 'groupJoin': manageFacebookGroups('joinGroups'); break;
    case 'groupInspect': manageFacebookGroups('inspectGroups'); break;
    case 'watchSave': saveWatch(); break;
    case 'areasRun': runDiscoveredAreas(); break;
    case 'areasStop': D.areaStop = true; D.browserStop = true; D.areaNotice = 'Pausing after the current source batch. Portal jobs already queued will continue.'; redraw(); break;
    case 'areaOpen': {
      const area = D.areas.find(a=>a.location.key===button.dataset.key);
      if (area) {D.stateCode=area.location.stateCode;D.city=area.location.city;D.locality=area.location.locality;D.sources=[...area.sources];search(false);}
      break;
    }
    case 'watchRun': runDailyWatches(); break;
    case 'watchToggle': {const watch = D.watches.find(w => w.id === button.dataset.id); if (watch) saveWatch(watch); break;}
    case 'watchOpen': {
      const watch = D.watches.find(w => w.id === button.dataset.id);
      if (watch) {D.stateCode = watch.location.stateCode; D.city = watch.location.city; D.locality = watch.location.locality; D.sources = watch.sources; search(false);}
      break;
    }
    case 'places': findPlaces(); break;
    case 'place': {
      const place = D.places[Number(button.dataset.index)];
      if (!place) break;
      const parts = place.addressComponents || [], part = (...types) => types.map(t => parts.find(p => p.types?.includes(t))?.longText).find(Boolean);
      D.city = part('locality', 'administrative_area_level_3', 'administrative_area_level_2') || D.city;
      D.locality = part('sublocality_level_2', 'sublocality_level_1', 'neighborhood') || place.displayName?.text || D.locality;
      D.placeId = place.id; D.placeAddress = place.formattedAddress; D.places = []; redraw(); break;
    }
    case 'import': importRows(); break;
    case 'checkSources': checkSourceAccess(); break;
    case 'toggleCapture': D.captureOpen = !D.captureOpen; redraw(); break;
    case 'previewPost': capturePost(); break;
    case 'capturePost': capturePost(true); break;
    case 'review': D.reviewId = button.dataset.id; redraw(); break;
    case 'closeReview': D.reviewId = null; redraw(); break;
    case 'saveReview': saveReview(button.dataset.id); break;
    case 'enrich': collectDetails(button.dataset.id); break;
    case 'duplicates': findDuplicates(button.dataset.id); break;
    case 'promote': promote(button.dataset.id); break;
    case 'deskimport': task('Adding to desk…', async () => { const record = D.records.find(r => r.id === button.dataset.id); if (record) { record.deskLeadId = await window.deskImportDiscovery(record); D.notice = 'Added to this desk as an unverified lead.'; } }); break;
    case 'refresh': task('Refreshing results…', () => refresh()); break;
    case 'more': task('Loading records…', () => refresh(true)); break;
    }
  });

  window.AreaDiscovery = {view, onRender, state: () => ({busy: D.busy, browserBusy: D.browserBusy, browserNotice: D.browserNotice, queued: D.groupAddQueued})};
})();
