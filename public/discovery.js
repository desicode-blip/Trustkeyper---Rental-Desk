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
    if (event.data.direction === 'ready') {
      const v = event.data.version || '';
      // The extension was updated while this tab was open: the old bridge is still in the page. Refresh once when idle.
      if (D.browserVersion && v && v !== D.browserVersion) {D.extStale = true; const go = () => (D.busy || D.browserBusy || D.bulk?.running) ? setTimeout(go, 5000) : location.reload(); setTimeout(go, 1500);}
      D.browserReady = true; D.browserVersion = v; redraw(); return;}
    if (event.data.direction !== 'response') return;
    const pending = agentRequests.get(event.data.id);
    if (!pending) return;
    clearTimeout(pending.timer); agentRequests.delete(event.data.id);
    if (event.data.error && /EXTENSION_RELOADED|context invalidated/i.test(event.data.error)) {D.extStale = true; D.browserReady = false; redraw(); {const go = () => (D.busy || D.browserBusy || D.bulk?.running) ? setTimeout(go, 5000) : location.reload(); setTimeout(go, 3000);} pending.reject(new Error('The Chrome extension was updated. Refresh this page to reconnect.')); return;}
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
        const kwW = D.watches.find(x => x.location?.key === location.key), kws = options.keywords || (kwW && searchMeta(kwW.id).keywords?.length ? searchMeta(kwW.id).keywords : kwW ? kwDefault(location.locality, location.city, searchMeta(kwW.id).lookFor || 'both') : null) || [];
        const {result} = await agentRequest(sessionId ? 'continue' : 'collect', location, 90000, {sessionId, groups, daily: options.daily === true, keywords: kws, maxAgeDays: (D.fs || FS_DEF).maxAgeOn ? Number((D.fs || FS_DEF).maxAgeDays) || 7 : 60});
        try {window.deskNotePostAreas?.(result.posts || []);} catch (err) {}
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

  // ---- Bulk: assign many joined groups to areas, schedule each area daily, then collect ----
  async function bulkAssign(plan, opts = {}) {
    if (D.busy || D.browserBusy) throw new Error('Another task is running');
    const B = D.bulk = {at: Date.now(), running: true, areas: plan.map(a => ({label: a.locality + ', ' + (a.city || 'Hyderabad'), total: a.groups.length, read: 0, joined: 0, pending: 0, notJoined: 0, failed: 0, reasons: {}, status: 'waiting', num: ''})), note: ''};
    const cache = new Map(); D.dtab = 'areas';
    try {
      const all = [...new Map(plan.flatMap(a => a.groups).map(g => [g.url, g])).values()];
      const first = await call({action: 'resolve', location: {stateCode: plan[0].stateCode || 'TS', city: plan[0].city || 'Hyderabad', locality: plan[0].locality}});
      for (let i = 0; i < all.length; i += 3) {
        if (D.bulkStop) break;
        D.busy = `Reading Facebook groups ${Math.min(i + 3, all.length)} of ${all.length}…`; redraw();
        const batch = all.slice(i, i + 3);
        try {
          const r = (await agentRequest('inspectGroups', first.location, 150000, {groups: batch})).result || {};
          for (const g of r.groups || []) cache.set(g.url, g);
          if (r.batchId) await agentRequest('ackDiscovery', first.location, 15000, {batchId: r.batchId}).catch(() => {});
          if ((r.groups || []).some(g => ['login_required', 'access_blocked'].includes(g.status) || ['login_required', 'access_blocked'].includes(g.membership))) {B.note = 'Facebook asked you to sign in or passed a security check. Sign in to Facebook in Chrome, then run this again.'; break;}
        } catch (err) {for (const g of batch) cache.set(g.url, {...g, status: 'unavailable', membership: 'unknown', message: err.message});}
      }
      await schMeta();
      for (const [k, a] of plan.entries()) {
        const row = B.areas[k]; row.status = 'saving'; D.busy = `Saving groups and schedule for ${row.label}…`; redraw();
        try {
          const {location} = await call({action: 'resolve', location: {stateCode: a.stateCode || 'TS', city: a.city || 'Hyderabad', locality: a.locality}});
          const seen = a.groups.map(g => cache.get(g.url)).filter(Boolean).map(g => ({...g, name: g.name && g.name !== 'Selected group' ? g.name : 'Facebook group ' + g.url.split('/groups/')[1].replace(/\/$/, '')}));
          for (const g of seen) {const o = groupOutcome(g); row.read++; if (o.cat === 'joined') row.joined++; else if (o.cat === 'pending') row.pending++; else if (o.cat === 'needJoin') row.notJoined++; else {row.failed++; row.reasons[o.reason] = (row.reasons[o.reason] || 0) + 1;}}
          row.read = seen.length;
          let groups = (await call({action: 'facebookGroups', location})).groups || [];
          for (let k = 0; k < seen.length; k += 100) groups = (await call({action: 'observeFacebookGroups', location, groups: seen.slice(k, k + 100)})).groups;
          const want = new Set([...groups.filter(g => g.selected).map(g => g.url), ...seen.filter(g => ['member', 'pending'].includes(g.membership) || /public/i.test(g.visibility || '')).map(g => g.url)]);
          groups = (await call({action: 'selectFacebookGroups', location, urls: [...want].filter(u => groups.some(g => g.url === u))})).groups;
          const old = D.watches.find(w => w.location?.key === location.key);
          const sources = [...new Set([...(old?.sources || []), 'facebook'])];
          D.watches = (await call({action: 'saveDailyWatch', location, sources, enabled: true})).watches;
          await rememberArea(location, sources).catch(() => {});
          const w = D.watches.find(x => x.location?.key === location.key), M = SCH.meta;
          if (w) {if (M.deleted[w.id]) {delete M.deleted[w.id]; delete M.nums[w.id];} if (!M.nums[w.id]) M.nums[w.id] = M.next++; row.num = M.nums[w.id];}
          row.selected = groups.filter(g => g.selected).length; row.status = 'done';
        } catch (err) {row.status = 'error'; row.error = err.message;}
        redraw();
      }
      await schSave();
    } finally {B.running = false; D.busy = ''; redraw();}
    if (opts.collect && !D.bulkStop) runDailyWatches();
    return B;
  }
  function bulkHtml() {
    const B = D.bulk; if (!B) return '';
    return `<section class="panel fl-panel"><div class="row"><h2>${ic('layers')} Your group list, area by area</h2><span class="grow"></span>${B.running ? '<button class="btn" data-discovery="bulkStop">' + ic('pause') + ' Pause</button>' : '<button class="btn link" data-discovery="bulkClose">Hide</button>'}</div>
      <p class="place">Groups from your sheet, sorted into areas by their names. City-wide groups go to “Hyderabad”. Each area is saved as a daily schedule and collected with the same rules as automatic groups.</p>${B.note ? `<div class="fl-banner warn">${ic('alert-triangle')} ${e(B.note)}</div>` : ''}
      <div class="fl-table">${B.areas.map(a => `<div class="fl-trow"><div><b>${a.num ? '#' + a.num + ' ' : ''}${e(a.label)}</b><small>${a.total} groups · ${a.read} read · <span class="fl-ok">${a.joined} joined</span>${a.pending ? ' · ' + a.pending + ' waiting approval' : ''}${a.notJoined ? ' · ' + a.notJoined + ' not joined' : ''}${a.failed ? ' · ' + a.failed + ' could not read (' + Object.entries(a.reasons).map(([k, v]) => e(k) + ' ×' + v).join(', ') + ')' : ''}${a.selected != null ? ' · ' + a.selected + ' collecting' : ''}</small>${a.error ? `<small class="fl-warn-t">${e(a.error)}</small>` : ''}</div><span class="fl-pill ${a.status === 'done' ? 'ok' : a.status === 'error' ? 'bad' : 'info'}">${a.status === 'done' ? ic('calendar-check') + ' Scheduled' : a.status === 'error' ? 'Error' : a.status === 'saving' ? 'Saving…' : 'Waiting'}</span></div>`).join('')}</div></section>`;
  }

  // Select every readable group of an area (joined, pending or public) and optionally collect it now.
  async function selectReadable(loc, collect) {
    const {location} = await call({action: 'resolve', location: loc});
    let groups = (await call({action: 'facebookGroups', location})).groups || [];
    const urls = groups.filter(g => g.selected || ['member', 'pending'].includes(g.membership) || /public/i.test(g.visibility || '')).map(g => g.url);
    groups = (await call({action: 'selectFacebookGroups', location, urls})).groups;
    const picked = groups.filter(g => g.selected);
    D.notice = `${picked.length} of ${groups.length} groups in ${locationLabel(location)} are now collected (joined + public).`; redraw();
    if (collect) {D.dtab = 'leads'; D.location = location; await collectInBrowser(location, picked.map(g => ({url: g.url, name: g.name})), {backfill: queueCapable()}); await refresh().catch(() => {});}
    return {total: groups.length, selected: picked.length, public: groups.filter(g => /public/i.test(g.visibility || '')).length, member: groups.filter(g => g.membership === 'member').length};
  }

  // ---- Collection rules + zero-token auto-run timer (runs only while this desk tab is open) ----
  const FS_DEF = {maxAgeOn: true, maxAgeDays: 7, autoOn: true, autoHours: 3, eveningHour: 18};
  const eveHour = F => Math.min(23, Math.max(12, Number(F.eveningHour) || 18));
  const eveLabel = F => {const h = eveHour(F); return (h > 12 ? h - 12 : h) + ':00 PM';};
  function fsInit() {
    if (D.fsInit || typeof fdb === 'undefined') return; D.fsInit = true;
    window.fbSettings = {...FS_DEF};
    fdb.doc('config/fbAutoRun').onSnapshot(d => {D.autoRun = d.exists ? d.data() : null; redraw();}, () => {});
    fdb.doc('config/fbSettings').onSnapshot(d => {D.fs = {...FS_DEF, ...(d.exists ? d.data() : {})}; window.fbSettings = D.fs; redraw();}, () => {});
    setInterval(autoTick, 5 * 60000); setTimeout(autoTick, 60000);
    setInterval(waTick, 5 * 60000); setTimeout(waTick, 3 * 60000);
    try {fdb.doc('config/waRun').onSnapshot(d => {D.waLast = d.exists ? d.data() : null; redraw();}, () => {}); D.waWatch = true;} catch (err) {}
  }
  // WhatsApp has its own schedule and switch (Aman, 29 Dec: Lead generation > WhatsApp leads is the command center for it),
  // so it runs even when the Facebook auto-run is off. Defaults: 9 AM and the Facebook evening hour. It waits while a Facebook run is busy.
  const waAm = F => Math.min(12, Math.max(5, Number(F.waAm) || 9));
  const waPm = F => Math.min(23, Math.max(13, Number(F.waPm) || eveHour(F)));
  const hLabel = h => (h > 12 ? h - 12 : h) + ':00 ' + (h >= 12 ? 'PM' : 'AM');
  async function waTick() {
    const F = D.fs || FS_DEF; if (F.waOn === false || F.waVia === 'app' || !FB.admin || D.busy || D.browserBusy || D.fbAuto || D.waBusy || D.bulk?.running || !D.browserReady || D.extStale) return;
    if (!D.browserVersion || /^0\.4\./.test(D.browserVersion)) return;
    const am = new Date(); am.setHours(waAm(F), 0, 0, 0); const pm = new Date(); pm.setHours(waPm(F), 0, 0, 0);
    const slot = Date.now() >= pm.getTime() ? pm.getTime() : Date.now() >= am.getTime() ? am.getTime() : 0; if (!slot) return;
    let R = {}; try {R = (await fdb.doc('config/waRun').get()).data() || {};} catch (err) {return;}
    if ((R.okAt || 0) >= slot) return;
    if ((R.startedAt || 0) >= slot && Date.now() - R.startedAt < (R.ok === false && /did not respond/i.test(R.error || '') ? 5 : 30) * 60000) return; // retry a failed read after 30 min (5 if Chrome had restarted)
    try {await fdb.doc('config/waRun').set({startedAt: Date.now()}, {merge: true});} catch (err) {return;}
    await agentRequest('quiet', undefined, 15000, {on: true}).catch(() => {});
    try {await waRun(false);} finally {await agentRequest('quiet', undefined, 15000, {on: false}).catch(() => {});}
  }
  async function fsSave(patch) {D.fs = {...(D.fs || FS_DEF), ...patch}; window.fbSettings = D.fs; redraw(); try {await fdb.doc('config/fbSettings').set(patch, {merge: true});} catch (err) {D.error = 'Could not save setting: ' + err.message; redraw();}}
  async function autoTick() {
    const F = D.fs || FS_DEF; if (!F.autoOn || !FB.admin || D.busy || D.browserBusy || D.bulk?.running || !D.browserReady || D.extStale) return;
    let user = null; try {user = window.stageApp().auth().currentUser;} catch (err) {} if (!user) return;
    // Twice a day (Aman, 23 Dec): 9:00 AM and an evening run. The due slot is the latest of the two that has passed today.
    const nine = new Date(); nine.setHours(9, 0, 0, 0); const eve = new Date(); eve.setHours(eveHour(F), 0, 0, 0);
    const slot = Date.now() >= eve.getTime() ? eve.getTime() : Date.now() >= nine.getTime() ? nine.getTime() : 0;
    let last = 0, lastOk = true, okAt = 0, err0 = '', unfinished = false; try {const A = (await fdb.doc('config/fbAutoRun').get()).data() || {}; last = A.at || 0; lastOk = A.ok !== false || !A.doneAt; okAt = A.okAt || (A.ok && A.doneAt) || 0; err0 = A.error || ''; unfinished = !!last && (A.doneAt || 0) < last;} catch (err) {}
    // This timer IS the schedule: once a slot has passed and no run has finished well since it, the run is due now
    // (so a closed lid, a sleeping Mac or a Chrome restart only delays it until Chrome and this tab are back).
    if (!slot || okAt >= slot) return;
    // A failed run is retried soon: after 5 minutes when the browser agent simply did not answer (usually Chrome had just
    // restarted or crashed), otherwise after 30 minutes. A run that is still marked started but never finished (tab closed
    // or Chrome crashed mid-run) counts as failed after 90 minutes.
    const retryGap = /did not respond|took too long|not responding/i.test(err0) ? 5 * 60000 : 30 * 60000;
    const gap = last < slot ? 0 : unfinished ? 90 * 60000 : !lastOk ? retryGap : 0; // a full run takes about an hour, so only a run silent for 90 min counts as cut off
    if (Date.now() - last < gap) return;
    try {await fdb.doc('config/fbAutoRun').set({at: Date.now(), by: FB.user?.email || '', ...(okAt ? {okAt} : {})});} catch (err) {return;}
    D.fbAuto = true;
    D.autoNote = 'Auto-run started ' + new Date().toLocaleTimeString('en-IN', {hour: '2-digit', minute: '2-digit'});
    if (!D.catalog) await loadCatalog();
    let failed = '';
    // Extensions that crash Chrome (Careerflow, 61 of 72 crashes) are switched off by our extension for the run and back on after.
    await agentRequest('quiet', undefined, 15000, {on: true}).catch(() => {});
    try {
    for (const w of schVisible().filter(x => x.enabled && x.sources.includes('facebook'))) {
      if (D.busy || D.browserBusy) break;
      try {const groups = (await call({action: 'facebookGroups', location: w.location})).groups.filter(g => g.selected).map(g => ({url: g.url, name: g.name})); D.browserNotice = ''; await collectInBrowser(w.location, groups, {backfill: queueCapable()}); if (/^Facebook browser collection:/.test(D.browserNotice || '')) failed = failed || D.browserNotice.replace(/^Facebook browser collection:\s*/, '');} catch (err) {failed = failed || err.message; D.autoNote = 'Auto-run: ' + err.message;}
    }
    } finally {D.fbAuto = false; await agentRequest('quiet', undefined, 15000, {on: false}).catch(() => {});}
    try {await fdb.doc('config/fbAutoRun').set({doneAt: Date.now(), ok: !failed, error: failed ? String(failed).slice(0, 200) : '', ...(failed ? {} : {okAt: Date.now()})}, {merge: true});} catch (err) {}
    D.autoNote = (failed ? 'Last auto-run had a problem ' : 'Last auto-run finished ') + new Date().toLocaleTimeString('en-IN', {hour: '2-digit', minute: '2-digit'}); redraw();
  }

  function brokerLearnHtml() {
    const B = window.BL; if (!B) return '';
    if (!B.model && !B.loading) setTimeout(() => B.train().then(() => redraw()), 0);
    const M = B.model, c = M?.cnt || {broker: 0, original: 0}, start = Date.parse(B.start), live = Date.parse(B.live), pct = Math.max(0, Math.min(100, Math.round((Date.now() - start) / (live - start) * 100)));
    const ready = c.broker >= 30 && c.original >= 30;
    return `<section class="panel fl-panel"><div class="row"><h2>${ic('brain')} Agent pattern learning</h2><span class="grow"></span><span class="fl-pill ${B.isLive() ? 'ok' : 'info'}">${B.isLive() ? 'Labels on' : 'Learning · labels from ' + new Date(live).toLocaleDateString('en-IN', {day: 'numeric', month: 'short', year: 'numeric'})}</span></div>
      <p class="place">Every collected Facebook post is saved with its wording (phone numbers hidden). When your team calls a lead and marks it <b>agent</b>, or calls it without marking agent, that becomes a lesson. From 30 Mar 2027 new leads get a <b>Maybe agent</b> or <b>Maybe original</b> tag based on how the post is written. The tag is only a hint; the call decides.</p>
      <div class="gr-bar"><i style="width:${pct}%"></i></div><p class="place">${pct}% of the 4-month learning period done</p>
      <div class="fl-status" style="grid-template-columns:repeat(3,minmax(0,1fr))"><div class="fl-stat ok">${ic('file-text')}<span><small>Posts saved</small><b>${B.total ?? '…'}</b></span></div><div class="fl-stat warn">${ic('briefcase')}<span><small>Confirmed agents</small><b>${c.broker}</b></span></div><div class="fl-stat ok">${ic('user-check')}<span><small>Confirmed owners / tenants</small><b>${c.original}</b></span></div></div>
      <div class="row"><label class="fl-mini"><input type="checkbox" data-discovery="blPreview" ${S.blPreview ? 'checked' : ''}> Preview tags now (admins only${ready ? '' : '; needs 30 of each label first'})</label><span class="grow"></span><button class="btn" data-discovery="blRetrain">${ic('refresh-cw')} Update counts</button></div></section>`;
  }

  // Today's 9:00 AM run: did it happen (or was it caught up), or was it missed?
  function todayRun(list) {
    const now = new Date(), nine = new Date(); nine.setHours(9, 0, 0, 0);
    const t = x => new Date(x).toLocaleTimeString('en-IN', {hour: 'numeric', minute: '2-digit'});
    const isToday = x => x && new Date(x).toDateString() === now.toDateString();
    const on = list.filter(w => w.enabled); if (!on.length) return {tone: 'warn', text: 'None active'};
    if (now < nine) return {tone: 'ok', text: `${on.length} active · next today 9:00 AM`};
    const ran = on.map(w => w.lastRun?.startedAt).filter(isToday).sort().pop();
    const A = D.autoRun || {};
    const okT = A.okAt || (A.ok && A.doneAt);
    if (ran || isToday(okT)) return {tone: 'ok', text: `${on.length} active · ran today ${t(ran || okT)} · next tomorrow 9:00 AM`, ranToday: true};
    if (isToday(A.doneAt) && !A.ok) return {tone: 'bad', text: `Missed 9:00 AM · catch-up failed at ${t(A.doneAt)}`, missed: true, failed: A.error || ''};
    if (isToday(A.at) && D.browserBusy) return {tone: 'warn', text: `Missed 9:00 AM · catching up since ${t(A.at)}`, missed: true};
    return {tone: 'warn', text: `Missed 9:00 AM · ${(D.fs || FS_DEF).autoOn ? 'catches up while this tab is open' : 'auto-run is off'}`, missed: true};
  }
  function rulesHtml() {
    const F = D.fs || FS_DEF;
    return `<section class="panel fl-panel"><h2>${ic('sliders-horizontal')} Collection rules</h2>
      <div class="fl-rule"><label class="fl-switch"><input type="checkbox" data-fs="maxAgeOn" ${F.maxAgeOn ? 'checked' : ''}><span></span></label><div><b>Only fresh leads</b><small>The Chrome extension drops posts made more than this many days before the day they are collected; the desk applies the same rule when importing. Newest first.</small></div><label class="fl-num"><input type="number" min="1" max="60" data-fs="maxAgeDays" value="${e(F.maxAgeDays)}" ${F.maxAgeOn ? '' : 'disabled'}> days</label></div>
      <div class="fl-rule"><label class="fl-switch"><input type="checkbox" data-fs="autoOn" ${F.autoOn ? 'checked' : ''}><span></span></label><div><b>Auto-run twice a day</b><small>Runs all active searches at 9:00 AM and in the evening. If the Mac was asleep or Chrome was closed, it runs as soon as they are back. While it runs, extensions known to crash Chrome (Careerflow) are switched off and turned back on after. Free: runs in your Chrome, no AI credits.</small></div><label class="fl-num">evening at <input type="number" min="12" max="23" data-fs="eveningHour" value="${e(eveHour(F))}" ${F.autoOn ? '' : 'disabled'}>:00</label></div>
      ${D.autoNote ? `<p class="fl-note">${ic('clock')} ${e(D.autoNote)}</p>` : ''}</section>`;
  }
  // Send join requests for many groups (explicitly authorised by an admin). Groups that ask questions are left open in Chrome tabs.
  async function joinMany(loc, urls, gap = 20000) {
    const {location} = await call({action: 'resolve', location: loc});
    const out = {joined: 0, pending: 0, questions: [], failed: [], done: 0, total: urls.length}; window.__join = out;
    D.busy = 'Sending join requests…'; redraw();
    try {
      for (const url of urls) {
        if (D.joinStop) break;
        D.busy = `Sending join requests ${out.done + 1} of ${urls.length}…`; redraw();
        try {
          const r = (await agentRequest('joinGroups', location, 120000, {groups: [{url, name: 'Selected group'}], confirmJoin: true})).result || {};
          const g = (r.groups || [])[0] || {};
          if (r.groups?.length) {try {await call({action: 'observeFacebookGroups', location, groups: r.groups});} catch (err) {}}
          if (r.requiresAction || g.status === 'questions_required') out.questions.push(url);
          else if (g.membership === 'member') out.joined++;
          else if (g.membership === 'pending') out.pending++;
          else out.failed.push([url, g.status || g.membership || 'unknown']);
          if (['login_required', 'access_blocked'].includes(g.status)) {out.stopped = g.status; break;}
        } catch (err) {out.failed.push([url, err.message]); if (/finish the current|already running/i.test(err.message)) await new Promise(r => setTimeout(r, 20000));}
        out.done++;
        if (out.done < urls.length) await new Promise(r => setTimeout(r, gap + Math.random() * gap));
      }
    } finally {D.busy = ''; redraw();}
    return out;
  }

  // ---- Agent inbox: ChatGPT/Codex drops gpt-*.json files in a folder on this Mac; the desk imports them by itself (no AI). ----
  const INBOX = {handle: null, state: 'none', last: null};
  const idb = () => new Promise((res, rej) => {const r = indexedDB.open('rd-inbox', 1); r.onupgradeneeded = () => r.result.createObjectStore('h'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);});
  async function idbGet() {try {const db = await idb(); return await new Promise(r => {const q = db.transaction('h').objectStore('h').get('dir'); q.onsuccess = () => r(q.result || null); q.onerror = () => r(null);});} catch (err) {return null;}}
  async function idbPut(v) {const db = await idb(); await new Promise(r => {const t = db.transaction('h', 'readwrite'); t.objectStore('h').put(v, 'dir'); t.oncomplete = r; t.onerror = r;});}
  async function inboxInit() {
    if (INBOX.inited) return; INBOX.inited = true;
    try {fdb.doc('config/macImporter').onSnapshot(d => {INBOX.mac = d.exists ? d.data() : null; redraw();}, () => {});} catch (err) {}
    INBOX.handle = await idbGet(); INBOX.state = INBOX.handle ? (await INBOX.handle.queryPermission({mode: 'readwrite'})) : 'none'; redraw();
    setInterval(() => inboxScan().catch(() => {}), 10 * 60000); setTimeout(() => inboxScan().catch(() => {}), 20000);
  }
  async function inboxConnect(again) {
    try {
      if (again && INBOX.handle) {INBOX.state = await INBOX.handle.requestPermission({mode: 'readwrite'});}
      else {INBOX.handle = await window.showDirectoryPicker({id: 'rd-inbox', mode: 'readwrite'}); await idbPut(INBOX.handle); INBOX.state = 'granted';}
      redraw(); await inboxScan(true);
    } catch (err) {if (err.name !== 'AbortError') {D.error = 'Inbox folder: ' + err.message; redraw();}}
  }
  function inboxLead(x, file, fileTime) {
    const ph = typeof phone === 'function' ? phone(x.phone) : (String(x.phone || '').replace(/\D/g, '').slice(-10));
    if (!ph || !/^[6-9]\d{9}$/.test(String(ph).replace(/\D/g, '').slice(-10))) return {skip: 'no valid phone'};
    if (!['tenant', 'owner'].includes(x.kind)) return {skip: 'kind'};
    if (x.city && !/hyderabad|secunderabad|cyberabad/i.test(x.city)) return {skip: 'outside Hyderabad'};
    const F = D.fs || FS_DEF, t = Date.parse(x.postedAt || '');
    if (F.maxAgeOn && t && t < (fileTime || Date.now()) - Number(F.maxAgeDays || 7) * 864e5) return {skip: 'older than ' + F.maxAgeDays + ' days'}; // counted from when the file was saved, so a backlog that waited for import is not dropped
    const digits = String(ph).replace(/\D/g, '').slice(-10);
    const rent0 = String(x.rent || '').replace(/\D/g, ''), soc0 = String(x.society || '').trim().toLowerCase();
    const samePhone = l => !l.deletedAt && l.kind === x.kind && String(l.phone || '').replace(/\D/g, '').slice(-10) === digits;
    // Owners/brokers often post several homes from one number: only a home with the same society and rent is a duplicate (same rule as the Facebook import).
    const dup = x.kind === 'owner' ? S.leads.find(l => samePhone(l) && String(l.society || '').trim().toLowerCase() === soc0 && String(l.amountText || '').replace(/\D/g, '') === rent0) : S.leads.find(samePhone);
    const same = dup || (x.sourceUrl && S.leads.find(l => !l.deletedAt && l.sourceUrl === x.sourceUrl));
    if (same) return {skip: 'already on the desk', repost: same, when: t ? new Date(t).toISOString() : new Date(fileTime || Date.now()).toISOString()};
    const l = newLead(x.kind);
    const req = [x.bhk, x.furnishing, x.kind === 'tenant' && x.moveIn ? 'move-in ' + x.moveIn : '', x.kind === 'owner' && x.availableFrom ? 'available ' + x.availableFrom : ''].filter(Boolean).join(' · ');
    const brokerText = /\b(broker|brokerage|commission|agent|realtor|consultant)\b/i.test(x.notes || '') && !/no brokerage|without broker|no broker/i.test(x.notes || '');
    Object.assign(l, {name: String(x.name || '').slice(0, 80), phone: digits, society: String(x.society || '').slice(0, 120), locality: String(x.locality || '').slice(0, 80), requirement: req.slice(0, 160),
      amountText: x.rent ? '₹' + Number(x.rent).toLocaleString('en-IN') + (x.kind === 'tenant' ? ' budget' : '') : '', source: x.sourceLabel ? String(x.sourceLabel).slice(0, 80) : 'ChatGPT inbox · ' + String(x.sourceName || 'web').slice(0, 60), sourceUrl: String(x.sourceUrl || '').slice(0, 500),
      notes: String(x.notes || '').slice(0, 400), listedAt: t ? new Date(t).toISOString() : null, inboxFile: file, isBroker: x.isBroker === true || brokerText || undefined, posterType: x.isBroker === true || brokerText ? 'agent' : undefined});
    if (l.isBroker === undefined) delete l.isBroker; if (!l.posterType) delete l.posterType;
    return {lead: l};
  }
  // ---- WhatsApp groups, read by our own Chrome extension on WhatsApp Web (no AI). Replaces GPT's WhatsApp reading (Aman, 29 Dec). ----
  // The extension opens only chats whose title exactly matches a name below, reads the new messages, and this code turns
  // owner and tenant posts with a phone number into leads, with the same rules and duplicate checks as the inbox import.
  const WA_DEF = ['Hyderabad buddies - 5', 'PHF URGENT LIFE NEEDS', 'Chatter Box - Prestige', 'PHF daily necessities and queries'];
  // Editable in Lead generation > WhatsApp leads > Groups (Aman, 29 Dec). Stored in config/fbSettings.waGroups as [{name, on}].
  const waList = () => {const g = (D.fs || {}).waGroups; return (Array.isArray(g) && g.length ? g : WA_DEF).map(x => typeof x === 'string' ? {name: x, on: true, phone: ''} : {name: String(x.name || ''), on: x.on !== false, phone: String(x.phone || '')}).filter(x => x.name);};
  // Which WhatsApp number the groups are read with (Aman, 29 Dec). Each group can say which number it was joined with;
  // WhatsApp Web shows one number at a time, so only groups joined with the number set here are read.
  const digits = v => String(v || '').replace(/\D/g, '').slice(-10);
  const waPhone = () => digits((D.fs || {}).waPhone);
  const waGroupPhone = g => digits(g.phone) || waPhone();
  const waMine = g => !waPhone() || waGroupPhone(g) === waPhone();
  const fmtPh = v => {const d = digits(v); return d.length === 10 ? '+91 ' + d.slice(0, 5) + ' ' + d.slice(5) : (v || '');};
  const waGroups = () => waList().filter(x => x.on && waMine(x)).map(x => x.name);
  const waDays = () => Math.min(30, Math.max(1, Number((D.fs || {}).waDays) || 7));
  const waSaveList = list => fsSave({waGroups: list});
  const HOME_W = '(flat|house|home|apartment|villa|room|accommodation|\\d(?:\\.5)?\\s*bhk|1\\s*rk|studio|duplex|penthouse)';
  function waParse(m, group) {
    const text = String(m.text || '').replace(/\s+/g, ' ').trim(); if (text.length < 25) return null;
    const tenant = new RegExp('\\b(looking for|need(ed)?|require[ds]?|requirement|want(ed)?|searching( for)?|in search of)\\b[^.]{0,50}\\b' + HOME_W, 'i').test(text) || /\b(flat|room|house)\s+(required|wanted|needed)\b/i.test(text);
    const owner = new RegExp('\\b(available|for rent|to[- ]?let|on rent|rent out|vacant|ready to move|for lease)\\b', 'i').test(text) && new RegExp(HOME_W, 'i').test(text);
    if (!tenant && !owner) return null;
    if (/\b(for sale|sell(ing)?|resale|plot|maid|cook|driver|tailor|car|bike|furniture|sofa|fridge)\b/i.test(text) && !/\b(rent|lease|tenant)\b/i.test(text)) return null;
    // "flatmate/roommate needed" or "looking for a flatmate" is someone offering a room, so it is an owner-side room offer.
    const flatmate = /\b(flat ?mate|room ?mate|room ?partner|replacement)\b/i.test(text);
    const kind = tenant && !flatmate && !/\bavailable for rent\b/i.test(text) ? 'tenant' : 'owner';
    const sender = (/\]\s*([^:]+):\s*$/.exec(m.pre || '') || [])[1] || '';
    const ph = ((text.match(/(?:\+?91[\s-]?)?[6-9](?:[\s-]?\d){9}(?!\d)/g) || [])[0]) || (/^\+?[\d\s-]{10,}$/.test(sender.trim()) ? sender : '');
    const bhk = (/(\d(?:\.5)?)\s*bhk/i.exec(text) || [])[1];
    let amt = 0; const a = /(?:rent|budget|₹|rs\.?|inr)\s*[:\-]?\s*(?:of\s*)?(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|l|lakh|lac)?/i.exec(text) || /\b(\d{2,3}(?:\.\d)?)\s*(k)\b/i.exec(text);
    if (a) {amt = Number(String(a[1]).replace(/,/g, '')); if (/^k|thousand/i.test(a[2] || '')) amt *= 1000; if (/^l/i.test(a[2] || '')) amt *= 100000; if (amt < 3000 || amt > 1000000) amt = 0;}
    const loc = (window.localityFromText && window.localityFromText(text)) || '';
    const soc = (/\b(?:in|at|@)\s+([A-Z][\w&'.-]*(?:\s+[A-Z][\w&'.-]*){0,3})/.exec(text) || [])[1] || '';
    return {kind, name: /^\+?[\d\s-]+$/.test(sender) ? '' : sender.slice(0, 60), phone: ph, bhk: bhk ? bhk + ' BHK' : '', rent: amt || '', society: soc && soc.toLowerCase() !== loc.toLowerCase() ? soc : '', locality: loc, city: 'Hyderabad',
      postedAt: m.at ? new Date(m.at).toISOString() : '', notes: text.slice(0, 400), sourceLabel: 'WhatsApp · ' + group, sourceUrl: 'whatsapp:' + group + '#' + (m.id || '').slice(-40)};
  }
  async function waRun(manual) {
    if (!FB.admin || D.waBusy || !D.browserReady) return {skipped: true};
    if ((D.fs || {}).waOn === false && !manual) return {skipped: true, off: true};
    if ((D.fs || {}).waVia === 'app') {if (manual) {D.notice = 'Reading is set to the WhatsApp app, which our Chrome extension cannot read. Switch to WhatsApp Web in WhatsApp leads › Groups.'; redraw();} return {skipped: true, app: true};}
    D.waBusy = true; redraw();
    const sum = {at: Date.now(), groups: [], added: 0, skipped: 0, reposted: 0, read: 0, ok: true, error: ''};
    try {
      let since = {}; try {since = ((await fdb.doc('config/waRun').get()).data() || {}).since || {};} catch (err) {}
      // Catch-up rule: a new group, or one not read for a while (Mac off, paused), is read back at most waDays days.
      const floor = Date.now() - waDays() * 864e5; for (const g of waGroups()) since[g] = Math.max(Number(since[g]) || 0, floor);
      if (!waGroups().length) throw new Error(waList().some(x => x.on) ? 'No group is joined with the WhatsApp number set here (' + fmtPh(waPhone()) + ').' : 'No groups are switched on.');
      const {result} = await agentRequest('whatsappRead', undefined, 15 * 60000, {groups: waGroups(), since, phone: waPhone()});
      if (result.me) sum.me = result.me;
      if (result.wrongNumber) throw new Error('WhatsApp Web in this Chrome is linked to ' + fmtPh(result.me) + ', not ' + fmtPh(waPhone()) + '. Link the right number in WhatsApp Web, or change the number in WhatsApp leads.');
      for (const g of result.groups || []) {
        const row = {group: g.group, status: g.status, read: (g.messages || []).length, added: 0, skipped: 0, reposted: 0};
        for (const m of g.messages || []) {
          const x = waParse(m, g.group); if (!x) continue;
          const r = inboxLead(x, 'whatsapp-extension', Date.now());
          if (r.lead) {if (await writeLead(r.lead)) {row.added++;}} else {row.skipped++; if (r.repost && await window.deskBumpRepost?.(r.repost, r.when)) row.reposted++;}
        }
        if (g.status === 'ok') since[g.group] = Math.max(...(g.messages || []).map(m => m.at || 0), Number(since[g.group]) || 0, Date.now() - 864e5) - 30 * 60000; // overlap 30 min; duplicates are skipped
        else sum.ok = false, sum.error = sum.error || g.group + ': ' + g.status;
        sum.read += row.read; sum.added += row.added; sum.skipped += row.skipped; sum.reposted += row.reposted; sum.groups.push(row);
      }
      sum.since = since;
    } catch (err) {sum.ok = false; sum.error = String(err.message || err).slice(0, 200);}
    try {await fdb.doc('config/waRun').set({...sum, doneAt: Date.now(), by: FB.user?.email || '', ...(sum.ok ? {okAt: Date.now()} : {})}, {merge: true});} catch (err) {}
    D.waLast = {...(D.waLast || {}), ...sum, doneAt: Date.now(), ...(sum.ok ? {okAt: Date.now()} : {})}; D.waBusy = false; redraw(); // keep doneAt so the 'Last read' card shows it
    if (manual) D.notice = `WhatsApp groups: ${sum.read} messages read, ${sum.added} new leads, ${sum.reposted} reposts${sum.ok ? '' : ' · problem: ' + sum.error}`;
    return sum;
  }
  window.deskWaRun = waRun;
  async function inboxScan(manual) {
    if (!FB.admin || INBOX.busy) return;
    if (!manual && INBOX.mac?.lastRun && Date.now() - INBOX.mac.lastRun < 30 * 60000) return; // the Mac background importer is doing it
    if (!INBOX.handle) {inboxHealth({state: 'none'}); return;}
    INBOX.state = await INBOX.handle.queryPermission({mode: 'readwrite'}); if (INBOX.state !== 'granted') {inboxHealth({state: INBOX.state}); redraw(); return;}
    INBOX.busy = true; const sum = {files: 0, added: 0, skipped: 0, at: Date.now(), reasons: {}};
    try {
      const done = await INBOX.handle.getDirectoryHandle('done', {create: true});
      const files = []; for await (const [name, h] of INBOX.handle.entries()) if (h.kind === 'file' && /^gpt-.*\.json$/i.test(name)) files.push([name, h]);
      files.sort((a, b) => a[0].localeCompare(b[0]));
      for (const [name, h] of files) {
        let rows = [], fileTime = 0; try {const fl = await h.getFile(); fileTime = fl.lastModified || 0; const j = JSON.parse(await fl.text()); rows = Array.isArray(j) ? j : (j.leads || []);} catch (err) {sum.reasons['bad file ' + name] = 1; sum.bad = (sum.bad || 0) + 1; continue;}
        sum.files++; const out = {file: name, importedAt: new Date().toISOString(), added: 0, skipped: []};
        let failedWrites = 0;
        for (const x of rows.slice(0, 300)) {const r = inboxLead(x || {}, name, fileTime); if (r.lead) {if (await writeLead(r.lead)) {out.added++; sum.added++;} else {failedWrites++; out.skipped.push([x.phone, 'write failed']);}} else {if (r.repost && await window.deskBumpRepost?.(r.repost, r.when)) {out.reposted = (out.reposted || 0) + 1; sum.reposted = (sum.reposted || 0) + 1;} out.skipped.push([x?.sourceUrl || x?.phone || '', r.skip]); sum.skipped++; sum.reasons[r.skip] = (sum.reasons[r.skip] || 0) + 1;}}
        // A save failed: leave the file in the inbox so the next scan retries it (rows already added are skipped as duplicates).
        if (failedWrites) {sum.retry = (sum.retry || 0) + 1; sum.reasons['save failed, will retry'] = (sum.reasons['save failed, will retry'] || 0) + failedWrites; continue;}
        const copy = await done.getFileHandle(name, {create: true}); const w = await copy.createWritable(); await w.write(await (await h.getFile()).text()); await w.close();
        const rep = await done.getFileHandle(name.replace(/\.json$/i, '.result.json'), {create: true}); const w2 = await rep.createWritable(); await w2.write(JSON.stringify(out, null, 1)); await w2.close();
        await INBOX.handle.removeEntry(name);
      }
      INBOX.last = sum; inboxHealth({state: 'granted', files: sum.files, added: sum.added, skipped: sum.skipped, retry: sum.retry || 0, ...(sum.files ? {lastImportAt: sum.at} : {})});
    } catch (err) {INBOX.last = {error: err.message, at: Date.now()}; inboxHealth({state: 'error', error: String(err.message).slice(0, 200)});}
    INBOX.busy = false; redraw();
  }
  // ---- Health: every scan (even a skipped one) is recorded in config/agentInbox, and admins get a red bar on every page when imports stop ----
  async function inboxHealth(patch) {INBOX.health = {...(INBOX.health || {}), ...patch, lastScan: Date.now()}; try {await fdb.doc('config/agentInbox').set({...patch, lastScan: Date.now(), by: FB.user?.email || ''}, {merge: true});} catch (err) {}}
  function healthHtml() {
    if (!FB.admin) return '';
    inboxInit();
    const msgs = [], hrs = x => Math.round((Date.now() - x) / 36e5);
    const MI = INBOX.mac, macOk = MI && MI.lastRun && Date.now() - MI.lastRun < 30 * 60000; // Mac background importer (scripts/mac/inbox-importer) reported in the last 30 min
    if (macOk) {if (MI.retry) msgs.push(`${MI.retry} inbox file${MI.retry === 1 ? '' : 's'} had a save that failed on the Mac importer; it will be tried again.`);}
    else if (MI && MI.lastRun) msgs.push(`The Mac lead importer has not reported for ${hrs(MI.lastRun)} hours, so WhatsApp leads from ChatGPT may be waiting. Check that the Mac is awake.`);
    else if (!macOk && INBOX.last?.retry) msgs.push(`${INBOX.last.retry} inbox file${INBOX.last.retry === 1 ? '' : 's'} had a save that failed; ${INBOX.last.retry === 1 ? 'it stays' : 'they stay'} in the folder and will be tried again.`);
    let cu = null; try {cu = window.stageApp().auth().currentUser;} catch (err) {}
    const authReady = typeof STAGE_READY !== 'undefined' && STAGE_READY;
    if (authReady && !cu) msgs.push('The Facebook collector is signed out in this tab, so Facebook leads are not collected or copied to the desk. Open <b>Lead generation</b> and sign in to the collector.');
    else if (!D.browserReady && D.autoRun) msgs.push('The Rental Desk Chrome extension is not connected in this tab, so the Facebook auto-run cannot start.');
    const W = D.waLast; if ((D.fs || {}).waOn !== false && W?.doneAt && W.ok === false && hrs(W.doneAt) < 24) msgs.push('Last WhatsApp read had a problem: ' + e(W.error || 'unknown') + '. See <b>Lead generation › WhatsApp leads</b>.');
    const A = D.autoRun; if (A?.doneAt && A.ok === false && hrs(A.doneAt) < 24) msgs.push(/did not respond/i.test(A.error || '') ? 'The last Facebook auto-run was cut off (Chrome restarted or crashed during it). It tries again by itself in about 5 minutes.' : 'Last Facebook auto-run had a problem: ' + e(A.error || 'unknown'));
    if (A?.at && hrs(A.at) >= 12) msgs.push(`Facebook auto-run has not started for ${hrs(A.at)} hours. Keep a Rental Desk tab open in Chrome with the extension connected.`);
    return msgs.length ? `<div class="fl-banner warn" role="alert" style="margin:0 0 12px">${ic('alert-triangle')} <span><b>Leads are not flowing in.</b> ${msgs.join(' ')}</span></div>` : '';
  }
  function inboxHtml() {
    inboxInit();
    const L = INBOX.last, t = x => new Date(x).toLocaleTimeString('en-IN', {hour: 'numeric', minute: '2-digit'});
    return `<section class="panel fl-panel"><div class="row"><h2>${ic('inbox')} ChatGPT lead inbox</h2><span class="grow"></span><span class="fl-pill ${INBOX.state === 'granted' ? 'ok' : INBOX.state === 'none' ? 'warn' : 'bad'}">${INBOX.state === 'granted' ? 'Connected' : INBOX.state === 'none' ? 'Not connected' : 'Needs permission'}</span></div>
      <p class="place">ChatGPT (Codex on this Mac) saves the leads it finds as <b>gpt-…json</b> files in <b>Documents › RentalDesk-Inbox</b>, several times a day. This desk reads that folder every 10 minutes while a tab is open, adds new leads with a valid phone (same 7-day and duplicate rules), and moves each file to <b>done</b> with a result note. No AI credits are used for this.</p>
      <div class="row">${INBOX.state === 'granted' ? `<button class="btn" data-discovery="inboxScan">${ic('refresh-cw')} Check the folder now</button>` : INBOX.handle ? `<button class="btn primary" data-discovery="inboxAgain">${ic('key-round')} Allow access again</button>` : `<button class="btn primary" data-discovery="inboxConnect">${ic('folder-open')} Connect the inbox folder</button>`}<span class="place">${INBOX.handle ? 'When Chrome asks, choose <b>Allow on every visit</b>.' : 'Pick Documents › RentalDesk-Inbox. When Chrome asks, choose <b>Allow on every visit</b>.'}</span></div>
      ${L ? `<p class="fl-note">${L.error ? 'Last check failed: ' + e(L.error) : `Last check ${t(L.at)}: ${L.files} file${L.files === 1 ? '' : 's'}, ${L.added} new lead${L.added === 1 ? '' : 's'} added, ${L.skipped} skipped${Object.keys(L.reasons || {}).length ? ' (' + Object.entries(L.reasons).map(([k, v]) => e(k) + ' ×' + v).join(', ') + ')' : ''}.`}</p>` : ''}</section>`;
  }
  function ensureGroups() {
    const area = String(D.city || '').trim().length > 1 && String(D.locality || '').trim().length > 1;
    if (!area || D.busy) return;
    if (D.groupLocation && D.groupLocation.locality.toLowerCase() === D.locality.trim().toLowerCase() && D.groupLocation.city.toLowerCase() === D.city.trim().toLowerCase()) return;
    task('Loading groups for ' + D.locality + '…', async () => {const {location} = await call({action: 'resolve', location: currentLocation()}); await loadFacebookGroups(location);});
  }
  function prefillArea() {
    if (D.prefilled || D.city || D.locality || !D.watches.length) return;
    const list = schVisible(), city = list.find(x => x.enabled && normArea(x.location.locality) === normArea(x.location.city));
    const w = city || list.find(x => x.enabled) || list[0]; if (!w) return;
    D.prefilled = true; D.stateCode = w.location.stateCode; D.city = w.location.city; D.locality = w.location.locality; D.sources = [...w.sources];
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
    const membership = value => ({unknown: 'Not checked', not_joined: 'Not joined', pending: 'Waiting for approval', member: 'Joined', questions_required: 'Answer questions', unavailable: 'Unavailable', login_required: 'Sign in to Facebook', access_blocked: 'Facebook check needed'}[value] || value);
    const tone = v => v === 'member' ? 'ok' : v === 'pending' ? 'info' : ['login_required', 'access_blocked', 'unavailable'].includes(v) ? 'bad' : v === 'unknown' || !v ? '' : 'warn';
    const G = D.facebookGroups, f = D.groupFilter || 'all';
    const known = ['member', 'pending', 'not_joined', 'unknown'], mb = g => g.membership || 'unknown', match = (g, k) => k === 'all' || (k === 'other' ? !known.includes(mb(g)) : mb(g) === k);
    const cnt = k => G.filter(g => match(g, k)).length;
    const shown = G.map((g, i) => [g, i]).filter(([g]) => match(g, f));
    const lists = schVisible(), curKey = D.groupLocation?.key, M = SCH.meta || {nums: {}};
    return `<div class="fl-area-ctx">${ic('layers')} Group list: ${lists.map(w => `<button class="fl-chipbtn ${w.location.key === curKey ? 'on' : ''}" data-discovery="grpList" data-key="${e(w.location.key)}">#${M.nums[w.id] || ''} ${e(normArea(w.location.locality) === normArea(w.location.city) ? w.location.city + ' (whole city)' : w.location.locality)}</button>`).join('')}<span class="place">· groups are saved per list and kept until you remove them</span></div>
      ${!groupCapable() ? `<div class="fl-banner warn">${ic('plug')} Connect the Chrome extension first. <button class="btn link" data-discovery="tab" data-tab="setup">How to set it up</button></div>` : ''}
      <div class="fl-cards2">
        <div class="fl-card"><div class="fl-card-ic blue">${ic('search')}</div><div><h3>Find and join groups</h3><p class="place">Tell us keywords or a few groups you like. We find matching groups; you tick the ones to join.</p><button class="btn primary" data-discovery="groupDiscoverJoin" ${disabled}>${ic('sparkles')} Find groups</button></div></div>
        <div class="fl-card"><div class="fl-card-ic green">${ic('link')}</div><div class="grow"><h3>Add groups from links</h3><textarea rows="3" data-discovery-field="groupUrlDraft" placeholder="Paste one link or a whole list from Sheets, Docs or Word">${e(D.groupUrlDraft)}</textarea><div class="row"><small class="place">${(() => {const n = new Set([...String(D.groupUrlDraft || '').matchAll(/facebook\.com\/groups\/([\w.-]+)/gi)].map(m => m[1])).size; return n ? n + ' group link' + (n > 1 ? 's' : '') + ' found' : 'Duplicates and other links are ignored.';})()}</small><span class="grow"></span><button class="btn primary" data-discovery="groupAdd" ${groupCapable() ? '' : 'disabled'}>${ic('plus')} ${D.groupAddQueued ? 'Starting soon…' : 'Add all groups'}</button></div></div></div>
      </div>
      ${D.groupNotice ? `<p role="status" class="${/^Could not start/.test(D.groupNotice) ? 'gr-alert' : 'fl-note'}">${e(D.groupNotice)}</p>` : ''}
      ${groupReportHtml()}
      <div class="fl-subhead"><h3>${ic('users')} Your groups (${G.length})</h3>${G.length ? `<div class="fl-filters">${[['all', 'All'], ['member', 'Joined'], ['not_joined', 'Not joined'], ['pending', 'Waiting'], ['unknown', 'Not checked'], ['other', 'Needs attention']].filter(([k]) => k === 'all' || cnt(k)).map(([k, t]) => `<button class="fl-chipbtn ${f === k ? 'on' : ''}" data-discovery="grpFilter" data-f="${k}">${t} <b>${cnt(k)}</b></button>`).join('')}</div>` : ''}</div>
      ${G.length ? `<div class="row gr-selall"><label><input type="checkbox" data-discovery="grpAll" ${G.every(g => g.selected) ? 'checked' : ''} ${disabled}> <b>Select all ${G.length}</b></label><span class="place">${G.filter(g => g.selected).length} selected for daily collection${D.groupDirty ? ' · <b class="fl-warn-t">not saved yet</b>' : ''}</span></div>
      <div class="fl-groups">${shown.map(([group, index]) => `<label class="fl-group ${group.selected ? 'on' : ''}"><input type="checkbox" data-facebook-group="${index}" ${group.selected ? 'checked' : ''} ${disabled}><span class="fl-gname"><b>${e(group.name)}</b><small>${e(group.visibility || '')} group${group.message ? ' · ' + e(group.message) : ''}</small></span><span class="fl-pill ${tone(group.membership)}">${e(membership(group.membership))}</span><a href="${e(group.url)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">${ic('external-link')}</a></label>`).join('')}</div>
      <div class="fl-actionbar"><button class="btn" data-discovery="groupSave" ${disabled}>${ic('save')} Save selection</button><button class="btn fl-b-blue" data-discovery="groupInspect" ${disabled}>${ic('shield-check')} Check access &amp; collect now</button>${queueCapable() && D.location ? `<button class="btn" data-discovery="groupContinue" ${disabled}>${ic('step-forward')} Continue saved scan</button>` : ''}<span class="grow"></span><button class="btn primary" data-discovery="groupJoin" ${disabled}>${ic('user-plus')} Join selected &amp; collect</button></div>` : `<div class="fl-empty">${ic('users')}<p>No groups for this area yet. Use <b>Find groups</b> or paste links above.</p></div>`}`;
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
        <div class="sch-main"><div class="row"><b>${e(locationLabel(w.location))}</b><span class="sch-tag ${w.enabled ? 'on' : 'off'}">${w.enabled ? ic('clock') + ' Daily · 9:00 AM' : ic('pause') + ' Paused'}</span>${w.enabled && new Date().getHours() >= 9 && !(w.lastRun?.startedAt && new Date(w.lastRun.startedAt).toDateString() === new Date().toDateString()) && !((D.autoRun?.okAt || (D.autoRun?.ok && D.autoRun?.doneAt)) && new Date(D.autoRun.okAt || D.autoRun.doneAt).toDateString() === new Date().toDateString()) ? `<span class="sch-tag missed">${ic('calendar-x')} Missed today</span>` : ''}</div>
          <p class="place">${w.sources.map(label).map(e).join(' · ')}</p>
          ${w.lastRun ? `<p class="place">Last run ${e(timestamp(w.lastRun.startedAt))} · ${e(status(w.lastRun.status))}${w.sources.includes('facebook') && w.lastRun.finishedAt ? ` · ${w.lastRun.created || 0} new, ${w.lastRun.updated || 0} refreshed` : ''}</p>` : '<p class="place">Waiting for its first run.</p>'}</div>
        <div class="sch-acts"><button class="btn sch-view" data-discovery="watchOpen" data-id="${e(w.id)}" ${disabled}>${ic('eye')} View area</button><button class="btn ${w.enabled ? 'sch-pause' : 'sch-resume'}" data-discovery="watchToggle" data-id="${e(w.id)}" ${disabled}>${w.enabled ? ic('pause') + ' Pause' : ic('play') + ' Resume'}</button><button class="btn sch-del ${D.schDelArm === w.id ? 'armed' : ''}" data-discovery="schDelete" data-id="${e(w.id)}" ${disabled}>${ic('trash-2')} ${D.schDelArm === w.id ? 'Confirm delete' : 'Delete'}</button></div>
      </div>`).join('')}</div>` : '<p class="place">No schedules yet. Fill the area above and click “Schedule this area daily”, or schedule several areas at once.</p>'}</div>${schWizardHtml()}`;
  }
  // Schedule wizard: 1 what to collect → 2 which areas → 3 confirm
  // ---- Searches: one card per saved search = where + where to look + keywords + when ----
  const LOOK = {both: ['Everything', 'Homes for rent and people looking for one'], owner: ['Homes for rent', 'Owners, flats, rooms and flatmate replacements on offer'], tenant: ['People looking for a home', 'Tenants and families asking for a flat, room or PG']};
  const kwDefault = (loc, city, look = 'both') => {const at = normArea(loc) === normArea(city) ? city : loc;
    const own = [`flat for rent ${at}`, `to let ${at}`, `flatmate replacement ${at}`];
    // Tenant posts are rare (about 5% of collected posts, 23-29 Dec), so the default mix leans on tenant phrases.
    const ten = [`looking for flat ${at}`, `need 2bhk ${at}`, `need 3bhk ${at}`, `looking for 1bhk ${at}`, `room required ${at}`, `family looking for house ${at}`, `flat required ${at}`];
    return look === 'owner' ? own : look === 'tenant' ? ten : [own[0], ...ten.slice(0, 6), `flatmates ${at}`];};
  window.searchLookFor = key => {const w = D.watches.find(x => x.location?.key === key); return (w && searchMeta(w.id).lookFor) || 'both';};
  function searchMeta(id) {return (SCH.meta?.search || {})[id] || {};}
  function schOpen(prefill, edit) {
    const avail = (D.catalog?.sources || []).filter(x => x.searchable ?? x.connected).map(x => x.id);
    if (edit) {const w = D.watches.find(x => x.id === edit); if (!w) return; const m = searchMeta(w.id);
      D.sch = {edit: w.id, step: 2, whole: normArea(w.location.locality) === normArea(w.location.city), stateCode: w.location.stateCode, city: w.location.city, areas: [w.location.locality], input: '', sources: new Set(w.sources), keywords: (m.keywords || []).join('\n'), name: m.name || '', look: m.lookFor || 'both', log: [], error: ''}; redraw(); return;}
    D.sch = {step: 1, whole: !prefill, stateCode: 'TS', city: 'Hyderabad', input: '', areas: prefill ? [prefill] : [], sources: new Set(avail.includes('facebook') ? ['facebook'] : avail.slice(0, 1)), keywords: '', name: '', look: 'both', log: [], error: ''};
    redraw();
  }
  function schAddInput() {
    const parts = String(D.sch.input || '').split(/\n|,|;/).map(x => x.replace(/\s+/g, ' ').trim()).filter(x => x.length >= 2);
    for (const p of parts) if (!D.sch.areas.some(a => normArea(a) === normArea(p))) D.sch.areas.push(p);
    D.sch.input = '';
  }
  async function schCreate() {
    const W = D.sch, places = W.whole ? [W.city.trim()] : W.areas; W.step = 5; W.log = places.map(a => ({area: a, state: 'waiting', msg: 'Waiting'})); D.busy = W.edit ? 'Saving search…' : 'Creating searches…'; redraw();
    await schMeta(); const M = SCH.meta; M.search = M.search || {};
    const kws = [...new Set(String(W.keywords || '').split(/\n|,|;/).map(k => k.replace(/\s+/g, ' ').trim()).filter(k => k.length >= 3))].slice(0, 10);
    for (const row of W.log) {
      row.state = 'run'; row.msg = 'Saving…'; redraw();
      try {
        const {location} = await call({action: 'resolve', location: {stateCode: W.stateCode, city: W.city.trim(), locality: row.area}});
        const sources = [...W.sources];
        D.watches = (await call({action: 'saveDailyWatch', location, sources, enabled: true})).watches;
        await rememberArea(location, sources).catch(() => {});
        const w = D.watches.find(x => x.location?.key === location.key) || D.watches.find(x => normArea(x.location?.locality) === normArea(location.locality));
        if (w) {if (M.deleted[w.id]) {delete M.deleted[w.id]; delete M.nums[w.id];} if (!M.nums[w.id]) M.nums[w.id] = M.next++; M.search[w.id] = {keywords: kws, name: String(W.name || '').trim().slice(0, 60), lookFor: W.look || 'both'};}
        row.state = 'ok'; row.msg = w ? (W.edit ? `Search #${M.nums[w.id]} saved` : `Saved as search #${M.nums[w.id]}`) : 'Saved';
      } catch (err) {row.state = 'bad'; row.msg = /10|limit/i.test(err.message) ? 'Limit reached: up to 10 searches. Delete one first.' : err.message;}
      redraw();
    }
    await schSave(); W.step = 6; D.busy = ''; redraw();
  }
  function schWizardHtml() {
    const W = D.sch; if (!W) return '';
    const steps = `<div class="wz-steps">${['Where', 'Look in', 'What to find', 'Confirm'].map((t, i) => `<span class="${i + 1 === Math.min(W.step, 4) ? 'on' : i + 1 < W.step ? 'done' : ''}"><b>${i + 1}</b> ${t}</span>`).join('')}</div>`;
    const err = W.error ? `<p class="gr-alert">${e(W.error)}</p>` : '';
    const srcs = (D.catalog?.sources || []).filter(x => x.searchable ?? x.connected);
    const places = W.whole ? [W.city] : W.areas, first = places[0] || W.city;
    const back = W.step > (W.edit ? 2 : 1) ? '<button class="btn" data-discovery="schBack">← Back</button>' : '<button class="btn" data-discovery="schClose">Cancel</button>';
    let body = '';
    if (W.step === 1) {
      const states = D.catalog?.states || [], known = [...new Set([...schSuggestions().map(a => a.locality), ...D.areas.map(a => a.location.locality)])].filter(a => normArea(a) !== normArea(W.city) && !W.areas.some(x => normArea(x) === normArea(a)));
      body = `${steps}<h2>Where should we look?</h2>
        <div class="row sch-geo"><label class="field"><span class="lab">State</span><select data-sch="stateCode">${states.map(st => `<option value="${e(st.code)}" ${st.code === W.stateCode ? 'selected' : ''}>${e(st.name)}</option>`).join('')}</select></label><label class="field"><span class="lab">City</span><input data-sch="city" value="${e(W.city)}"></label></div>
        <label class="sch-opt ${W.whole ? 'on' : ''}"><input type="radio" name="schwhere" data-discovery="schWhole" data-v="1" ${W.whole ? 'checked' : ''}><span><b>The whole city</b><small>Recommended. One search for all of ${e(W.city)}; each lead is tagged with the area its post mentions, and team members see only their areas.</small></span></label>
        <label class="sch-opt ${W.whole ? '' : 'on'}"><input type="radio" name="schwhere" data-discovery="schWhole" data-v="0" ${W.whole ? '' : 'checked'}><span><b>Only certain localities</b><small>One search per locality.</small></span></label>
        ${W.whole ? '' : `<div class="row sch-add"><label class="field grow"><span class="lab">Localities (comma or new line)</span><textarea rows="2" data-sch="input" placeholder="Gachibowli, Kondapur, Kokapet">${e(W.input)}</textarea></label><button class="btn" data-discovery="schAdd">${ic('plus')} Add</button></div>
        ${known.length ? `<div class="sch-quick"><span class="place">Quick add:</span>${known.slice(0, 14).map(a => `<button class="btn sch-qbtn" data-discovery="schQuick" data-area="${e(a)}">${ic('plus')} ${e(a)}</button>`).join('')}</div>` : ''}
        <div class="sch-picked">${W.areas.length ? W.areas.map((a, i) => `<span class="sch-pchip">${ic('map-pin')} ${e(a)}<button class="btn link" data-discovery="schRemove" data-i="${i}" aria-label="Remove">✕</button></span>`).join('') : '<span class="place">No localities added yet.</span>'}</div>`}
        ${err}<div class="row wz-actions">${back}<span class="grow"></span><button class="btn primary" data-discovery="schNext">Next: where to look →</button></div>`;
    } else if (W.step === 2) {
      body = `${steps}<h2>${W.edit ? 'Edit search: ' + e(first) : 'Where should it look for posts?'}</h2>
        <div class="sch-src">${srcs.map(x => `<label class="sch-opt ${W.sources.has(x.id) ? 'on' : ''}"><input type="checkbox" data-sch-src="${e(x.id)}" ${W.sources.has(x.id) ? 'checked' : ''}><span><b>${e(x.name || label(x.id))}</b><small>${e(x.id === 'facebook' ? 'Your Facebook group list for this search, plus public Facebook posts found with the keywords on the next step' : x.method === 'public_page' ? 'Public listing pages of this site' : 'Needs a partner feed; reported if unavailable')}</small></span></label>`).join('')}</div>
        <p class="place">${ic('info')} WhatsApp groups are not searched here.</p>
        ${err}<div class="row wz-actions">${back}<span class="grow"></span><button class="btn primary" data-discovery="schNext" ${W.sources.size ? '' : 'disabled'}>Next: keywords →</button></div>`;
    } else if (W.step === 3) {
      body = `${steps}<h2>What should this search find?</h2>
        <div class="sch-src">${Object.entries(LOOK).map(([k, [t, d]]) => `<label class="sch-opt ${(W.look || 'both') === k ? 'on' : ''}"><input type="radio" name="schlook" data-discovery="schLook" data-v="${k}" ${(W.look || 'both') === k ? 'checked' : ''}><span><b>${ic(k === 'owner' ? 'house' : k === 'tenant' ? 'user-search' : 'layers')} ${t}</b><small>${d}</small></span></label>`).join('')}</div>
        <h3 class="sch-h3">Keywords to search on Facebook</h3><p class="place">Each line is searched in public Facebook posts on every run, on top of your group list. Leave empty to use the automatic ones.</p>
        <label class="field"><span class="lab">Keywords (one per line, up to 10)</span><textarea rows="5" data-sch="keywords" placeholder="${e(kwDefault(first, W.city, W.look).join('\n'))}">${e(W.keywords)}</textarea></label>
        <p class="place">Automatic: “${e(first)} ${normArea(first) === normArea(W.city) ? '' : e(W.city) + ' '}rent”. ${D.browserVersion && !/^0\.4\.([5-9]|\d\d)|^0\.[5-9]|^[1-9]/.test(D.browserVersion) ? '<b class="fl-warn-t">Your own keywords start working after the Chrome extension is reloaded to 0.4.5.</b>' : ''}</p>
        <label class="field"><span class="lab">Name for this search (optional)</span><input data-sch="name" value="${e(W.name)}" placeholder="e.g. Premium 3BHK west Hyderabad"></label>
        ${err}<div class="row wz-actions">${back}<span class="grow"></span><button class="btn primary" data-discovery="schNext">Next: review →</button></div>`;
    } else if (W.step === 4) {
      const kws = String(W.keywords || '').split(/\n|,|;/).map(k => k.trim()).filter(k => k.length >= 3);
      body = `${steps}<h2>${W.edit ? 'Save changes?' : places.length > 1 ? `Create ${places.length} searches?` : 'Create this search?'}</h2>
        <div class="sch-sum"><p>${ic('map-pin')} <b>Where:</b> ${W.whole ? 'Whole ' + e(W.city) : places.map(a => e(a) + ', ' + e(W.city)).join(' · ')}</p><p>${ic('layers')} <b>Look in:</b> ${[...W.sources].map(label).map(e).join(', ')}</p><p>${ic('target')} <b>Finds:</b> ${e(LOOK[W.look || 'both'][0])}</p><p>${ic('search')} <b>Keywords:</b> ${kws.length ? kws.map(e).join(' · ') : 'automatic'}</p><p>${ic('clock')} <b>When:</b> every day at 9:00 AM and ${e(eveLabel(D.fs || FS_DEF))}</p></div>
        ${W.sources.has('facebook') && !W.edit ? '<p class="place">Next: add Facebook groups to this search on the <b>Facebook groups</b> tab (paste links or Find groups).</p>' : ''}
        ${err}<div class="row wz-actions">${back}<span class="grow"></span><button class="btn primary" data-discovery="schCreate">${ic('calendar-check')} ${W.edit ? 'Save changes' : 'Create'}</button></div>`;
    } else {
      body = `${steps}<h2>${W.step === 5 ? 'Saving…' : 'Done'}</h2><div class="sch-log">${W.log.map(r => `<div class="sch-logrow ${r.state}"><b>${e(r.area)}</b><span>${r.state === 'ok' ? '✓ ' : r.state === 'bad' ? '✕ ' : ''}${e(r.msg)}</span></div>`).join('')}</div>
        ${W.step === 6 ? '<div class="row wz-actions"><span class="grow"></span><button class="btn primary" data-discovery="schClose">Done</button></div>' : ''}`;
    }
    return `<div class="wz-overlay" data-discovery="schBackdrop"><div class="wz-card" role="dialog" aria-modal="true">${body}</div></div>`;
  }
  // Group counts per search (loaded lazily)
  function gcount(w) {
    D.gcount = D.gcount || {}; const k = w.location.key, c = D.gcount[k];
    if (!c && !D.gcountLoading?.[k]) {D.gcountLoading = {...(D.gcountLoading || {}), [k]: true}; call({action: 'facebookGroups', location: w.location}).then(r => {const g = r.groups || []; D.gcount[k] = {n: g.length, joined: g.filter(x => x.membership === 'member').length, sel: g.filter(x => x.selected).length}; redraw();}).catch(() => {});}
    return c;
  }
  function searchesHtml() {
    if (!SCH.meta) schMeta();
    const list = schVisible(), M = SCH.meta || {nums: {}}, sug = schSuggestions(), dis = D.busy || D.browserBusy ? 'disabled' : '';
    const other = w => w.sources.filter(x => x !== 'facebook').map(label);
    const R = todayRun(list), F = D.fs || FS_DEF;
    return `<section class="panel fl-panel"><div class="row sch-headrow"><div><h2>${ic('search')} Your searches (${list.length})</h2><p class="place">Each search runs every day at 9:00 AM and ${e(eveLabel(F))}, and catches up when Chrome is back. Only leads from the last ${e(F.maxAgeDays)} days with a phone number are added. <button class="btn link" data-discovery="tab" data-tab="setup">Change</button></p></div><span class="grow"></span><button class="btn" data-discovery="watchRun" ${dis}>${ic('play')} Run all now</button><button class="btn primary" data-discovery="schOpen" ${dis}>${ic('plus')} New search</button></div>
      ${R.missed ? `<div class="fl-banner ${R.tone === 'bad' ? 'bad' : 'warn'}">${ic('calendar-x')}<span class="grow"><b>${e(R.text)}.</b> ${R.tone === 'bad' ? (/did not respond/i.test(R.failed || '') ? 'Chrome restarted or crashed during the run; it tries again by itself in about 5 minutes. ' : 'Reason: ' + e(R.failed || 'unknown') + '. ') : ''}Missed posts are read on the next run (up to the ${e(F.maxAgeDays)}-day limit).</span><button class="btn" data-discovery="watchRun" ${dis}>${ic('play')} Run now</button></div>` : ''}
      ${sug.length ? `<div class="sch-sug"><b>${ic('sparkles')} Areas your team works in, not searched yet</b><div class="sch-chips">${sug.map(a => `<span class="sch-chip">${e(a.locality)} <small>· ${e([...new Set(a.who)].join(', '))}</small><button class="btn link" data-discovery="schSuggest" data-area="${e(a.locality)}">${ic('plus')} Add search</button></span>`).join('')}</div></div>` : ''}
      ${D.watchNotice ? `<p role="status" class="fl-note">${e(D.watchNotice)}</p>` : ''}
      ${list.length ? `<div class="srch-list">${list.map(w => {
        const m = searchMeta(w.id), c = w.sources.includes('facebook') ? gcount(w) : null, whole = normArea(w.location.locality) === normArea(w.location.city);
        const kws = m.keywords?.length ? m.keywords : null, today = w.lastRun?.startedAt && new Date(w.lastRun.startedAt).toDateString() === new Date().toDateString();
        return `<article class="srch ${w.enabled ? '' : 'off'}"><div class="srch-top"><span class="sch-num">#${M.nums[w.id] || '–'}</span><div class="grow"><h3>${e(m.name || (whole ? 'Whole ' + w.location.city : w.location.locality + ', ' + w.location.city))}</h3>
          <span class="sch-tag ${w.enabled ? 'on' : 'off'}">${w.enabled ? ic('clock') + ' Daily · 9:00 AM' : ic('pause') + ' Paused'}</span>${w.enabled && new Date().getHours() >= 9 && !today && !((D.autoRun?.okAt || (D.autoRun?.ok && D.autoRun?.doneAt)) && new Date(D.autoRun.okAt || D.autoRun.doneAt).toDateString() === new Date().toDateString()) ? ` <span class="sch-tag missed">${ic('calendar-x')} Missed today</span>` : ''}</div>
          <div class="sch-acts"><button class="btn fl-b-green" data-discovery="srchRun" data-id="${e(w.id)}" ${dis || (w.enabled ? '' : 'disabled')}>${ic('play')} Run now</button><button class="btn sch-view" data-discovery="watchOpen" data-id="${e(w.id)}" ${dis}>${ic('inbox')} Leads</button><button class="btn" data-discovery="srchEdit" data-id="${e(w.id)}" ${dis}>${ic('pencil')} Edit</button><button class="btn ${w.enabled ? 'sch-pause' : 'sch-resume'}" data-discovery="watchToggle" data-id="${e(w.id)}" ${dis}>${w.enabled ? ic('pause') + ' Pause' : ic('play') + ' Resume'}</button><button class="btn sch-del ${D.schDelArm === w.id ? 'armed' : ''}" data-discovery="schDelete" data-id="${e(w.id)}" ${dis}>${ic('trash-2')} ${D.schDelArm === w.id ? 'Confirm delete' : 'Delete'}</button></div></div>
          <dl class="srch-facts">
            <dt>${ic('map-pin')} Where</dt><dd>${whole ? `All of ${e(w.location.city)} · leads are tagged by the area the post mentions` : `${e(w.location.locality)}, ${e(w.location.city)}`}</dd>
            <dt>${ic('target')} Finds</dt><dd>${e(LOOK[m.lookFor || 'both'][0])} <span class="place">· ${e(LOOK[m.lookFor || 'both'][1].toLowerCase())}</span></dd>
            ${w.sources.includes('facebook') ? `<dt>${ic('users')} Facebook groups</dt><dd>${c ? `${c.sel} of ${c.n} groups read (${c.joined} joined)` : 'Loading…'} · <button class="btn link" data-discovery="grpListOpen" data-key="${e(w.location.key)}">Manage this group list</button></dd>
            <dt>${ic('search')} Facebook keywords</dt><dd>${kws ? kws.map(k => `<span class="srch-kw">${e(k)}</span>`).join('') : `${kwDefault(w.location.locality, w.location.city, m.lookFor || 'both').map(k => `<span class="srch-kw auto">${e(k)}</span>`).join('')} <span class="place">automatic</span>`}</dd>` : ''}
            <dt>${ic('globe')} Other sites</dt><dd>${other(w).length ? other(w).map(e).join(', ') : '<span class="place">None</span>'}</dd>
            <dt>${ic('history')} Last run</dt><dd>${w.lastRun ? `${e(timestamp(w.lastRun.startedAt))} · ${e(status(w.lastRun.status))}${w.lastRun.finishedAt ? ` · ${w.lastRun.created || 0} new, ${w.lastRun.updated || 0} refreshed` : ''}` : '<span class="place">Not run yet</span>'}</dd>
          </dl></article>`;
      }).join('')}</div>` : `<div class="fl-empty">${ic('search')}<p>No searches yet. Click <b>New search</b>.</p></div>`}
      ${discoveredAreasHtml()}</section>${schWizardHtml()}`;
  }
  async function runOneSearch(id) {
    const w = D.watches.find(x => x.id === id); if (!w) return;
    if (!w.sources.includes('facebook')) {D.watchNotice = 'This search has no Facebook source; use Run all now for other sites.'; redraw(); return;}
    try {const groups = (await call({action: 'facebookGroups', location: w.location})).groups.filter(g => g.selected).map(g => ({url: g.url, name: g.name})); D.watchNotice = ''; await collectInBrowser(w.location, groups, {backfill: queueCapable()});} catch (err) {D.error = err.message; redraw();}
  }
  function discoveredAreasHtml() {
    if (!D.areas.length) return '';
    const sched = new Set(schVisible().map(w => w.location.key));
    return `<details class="fl-sub" ${D.areaResults.length ? 'open' : ''}><summary>${ic('history')} Areas searched before (${D.areas.length})</summary>
      <div class="fl-table">${D.areas.map(area => {
        const r = D.areaResults.find(x => x.location.key === area.location.key);
        return `<div class="fl-trow"><div><b>${e(locationLabel(area.location))}</b><small>${area.sources.map(label).map(e).join(' · ')}</small>${r ? `<small class="fl-ok">${e(status(r.status))} · ${r.created} new · ${r.updated} refreshed${r.withoutContact ? ` · ${r.withoutContact} skipped (no phone)` : ''}</small>` : ''}</div>
          <div class="fl-acts">${sched.has(area.location.key) ? `<span class="fl-pill ok">${ic('calendar-check')} Scheduled</span>` : `<button class="btn fl-b-green" data-discovery="schArea" data-key="${e(area.location.key)}" ${D.busy ? 'disabled' : ''}>${ic('calendar-plus')} Schedule</button>`}<button class="btn fl-b-blue" data-discovery="areaOpen" data-key="${e(area.location.key)}" ${D.busy || D.browserBusy ? 'disabled' : ''}>${ic('inbox')} See leads</button></div></div>`;
      }).join('')}</div></details>`;
  }
  function extHtml() {
    const ver = D.browserVersion, extOk = D.browserReady, extOld = extOk && !wizCapable();
    return `<section class="panel fl-panel"><div class="row"><h2>${ic('puzzle')} Chrome extension</h2><span class="fl-pill ${extOk ? (extOld ? 'warn' : 'ok') : 'bad'}">${extOk ? (extOld ? 'Update needed' : 'Connected') : 'Not connected'}${ver ? ' · ' + e(ver) : ''}</span><span class="grow"></span><button class="btn" data-discovery="agentCheck" ${D.browserBusy ? 'disabled' : ''}>${ic('plug-zap')} Check connection</button></div>
        <p class="place">The extension reads Facebook and WhatsApp Web with your own signed-in Chrome. It never receives your passwords.</p>
        ${extOk && !/^0\.4\.([4-9]|\d\d)|^0\.[5-9]|^[1-9]/.test(ver) ? `<div class="fl-banner warn">${ic('rotate-cw')}<span class="grow">A newer extension is on this computer. Open <b>chrome://extensions</b> and click reload ↻ on “TrustKeyper Rental Desk browser agent” once. After that, updates install from here.</span></div>` : extOk ? `<div class="row"><button class="btn" data-discovery="agentReload">${ic('rotate-cw')} Apply extension update</button><span class="place">Reloads the extension from its folder, then this page.</span></div>` : ''}
        <ol class="fl-list"><li>Open <b>chrome://extensions</b> and switch on <b>Developer mode</b>.</li><li>Click <b>Load unpacked</b> and choose the folder <b>rental-desk-deploy › browser-extension</b> in your home folder.</li><li>Use the Chrome profile where Facebook is signed in, then refresh this page.</li></ol>
        ${D.browserNotice && !D.browserBusy ? `<p class="fl-note">${e(D.browserNotice)}</p>` : ''}</section>`;
  }
  // ---- Lead generation (Aman, 29 Dec): one page with two sources, Facebook leads and WhatsApp leads. Each is the
  // command center for what our Chrome extension does on this computer for that source. ----
  const srcNow = () => D.src || (() => {try {return localStorage.getItem('rd.leadSrc') || 'fb';} catch (err) {return 'fb';}})();
  function srcTop(src, bigBtn) {
    const F = D.fs || FS_DEF, nWa = waGroups().length, nFb = D.catalog ? schVisible().filter(w => w.enabled).length : 0;
    const item = (id, label, icon, sub) => `<button role="tab" aria-selected="${src === id}" class="${src === id ? 'on' : ''}" data-discovery="src" data-src="${id}">${ic(icon)}<span><b>${label}</b><small>${sub}</small></span></button>`;
    return `<div class="head fl-head"><div><h1>${ic('radar')} Lead generation</h1><p class="sub">Where new leads come from. Our Chrome extension does the reading on this computer; what you set here tells it what to read and when.</p></div>${bigBtn}</div>
      <nav class="lg-src" role="tablist">${item('fb', 'Facebook leads', 'facebook', F.autoOn ? (nFb ? nFb + ' search' + (nFb === 1 ? '' : 'es') + ' · ' : '') + 'auto 9 AM & ' + eveLabel(F) : 'Auto-run off')}${item('wa', 'WhatsApp leads', 'message-circle', F.waOn === false ? 'Auto-read off' : nWa + ' group' + (nWa === 1 ? '' : 's') + ' · auto ' + hLabel(waAm(F)) + ' & ' + hLabel(waPm(F)))}</nav>`;
  }
  function waLeads() {
    const all = (typeof S !== 'undefined' && (S.allLeads || S.leads)) || [];
    // Same rule as the Source filter on Tenants/Properties (sourceGroup in index.html), so the counts match.
    return all.filter(l => !l.deletedAt && !l.archivedAt && (typeof sourceGroup === 'function' ? sourceGroup(l) === 'WhatsApp' : /^whatsapp/i.test(l.source || ''))).sort((a, b) => String(b.addedAt || b.postedAt || '').localeCompare(String(a.addedAt || a.postedAt || '')));
  }
  function waView() {
    if (!D.waWatch && typeof fdb !== 'undefined') {D.waWatch = true; try {fdb.doc('config/waRun').onSnapshot(d => {D.waLast = d.exists ? d.data() : null; redraw();}, () => {});} catch (err) {}}
    const F = D.fs || FS_DEF, L = D.waLast, on = F.waOn !== false, list = waList(), nOn = list.filter(g => g.on).length;
    const ver = D.browserVersion, extOk = D.browserReady, can = extOk && ver && !/^0\.4\./.test(ver);
    const t = x => x ? new Date(x).toLocaleString('en-IN', {day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'}) : '';
    const tab = D.wtab || 'groups', leads = waLeads(), weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();
    const lastRes = !L || !L.doneAt ? 'Not read yet' : L.ok ? `${t(L.doneAt)} · ${L.added || 0} new` : 'Problem · ' + t(L.doneAt);
    const big = `<button class="btn primary fl-big" data-discovery="waRun" ${can && !D.waBusy ? '' : 'disabled'}>${ic('refresh-cw')} ${D.waBusy ? 'Reading…' : 'Read the groups now'}</button>`;
    const head = srcTop('wa', big) + `<p class="sub lg-sub">Reads your WhatsApp groups on WhatsApp Web in this Chrome and turns posts with a phone number into Tenants and Properties. It opens only the groups listed here, never a private chat, and never types or sends anything. No AI.</p>
      <div class="fl-status">
        <button class="fl-stat ${extOk ? (can ? 'ok' : 'warn') : 'bad'}" data-discovery="wtab" data-tab="setup">${ic(extOk ? 'plug-zap' : 'plug')}<span><small>Chrome extension</small><b>${extOk ? (can ? 'Connected · ' + e(ver) : 'Update needed · ' + e(ver)) : 'Not connected'}</b></span></button>
        <button class="fl-stat ${on ? 'ok' : 'warn'}" data-discovery="wtab" data-tab="rules">${ic(on ? 'calendar-clock' : 'calendar-x')}<span><small>Auto-read</small><b>${on ? 'On · ' + hLabel(waAm(F)) + ' & ' + hLabel(waPm(F)) : 'Off'}</b></span></button>
        <button class="fl-stat ${!L || !L.doneAt ? 'warn' : L.ok ? 'ok' : 'bad'}" data-discovery="wtab" data-tab="groups" title="${e(L?.error || '')}">${ic('history')}<span><small>Last read</small><b>${e(lastRes)}</b></span></button>
        <button class="fl-stat ${nOn ? 'ok' : 'warn'}" data-discovery="wtab" data-tab="leads">${ic('users')}<span><small>Leads from WhatsApp</small><b>${leads.filter(l => String(l.addedAt || '') >= weekAgo).length} this week · ${leads.length} total</b></span></button>
      </div>
      ${D.waBusy ? `<div class="fl-banner run"><span class="fl-spin"></span><span class="grow">Reading WhatsApp groups in Chrome… Keep the WhatsApp Web tab open.</span></div>` : D.notice ? `<div class="fl-banner info">${ic('info')}<span class="grow">${e(D.notice)}</span></div>` : ''}
      ${L && L.doneAt && L.ok === false ? `<div class="fl-banner bad" role="alert">${ic('alert-triangle')}<span class="grow">Last read had a problem: ${e(L.error || 'unknown')}. ${/whatsapp web|not open|no tab|pane/i.test(L.error || '') ? 'Open web.whatsapp.com in this Chrome (one tab only) and keep it signed in.' : 'It tries again by itself.'}</span></div>` : ''}
      ${F.waVia === 'app' ? `<div class="fl-banner bad">${ic('alert-triangle')}<span class="grow">Set to the WhatsApp app, so <b>no WhatsApp leads are being collected</b>. Our Chrome extension can only read WhatsApp Web.</span><button class="btn" data-discovery="waWeb">Use WhatsApp Web</button></div>` : ''}
      ${!on ? `<div class="fl-banner warn">${ic('pause')}<span class="grow">Auto-read is off. Groups are read only when you press <b>Read the groups now</b>.</span><button class="btn" data-discovery="waOnNow">Turn it on</button></div>` : ''}
      <details class="fl-how"><summary>${ic('help-circle')} How this works</summary><ol class="fl-steps">
        <li><span>${ic('users')}</span><b>Join the group yourself</b><small>On your phone, then add its exact name here</small></li>
        <li><span>${ic('message-circle')}</span><b>Keep WhatsApp Web open</b><small>One tab of web.whatsapp.com in this Chrome</small></li>
        <li><span>${ic('calendar-clock')}</span><b>It reads by itself</b><small>${e(hLabel(waAm(F)))} and ${e(hLabel(waPm(F)))}, only new messages; catches up when Chrome is back</small></li>
        <li><span>${ic('phone')}</span><b>Leads land in the desk</b><small>Posts with a phone number; reposts move the old lead up</small></li></ol></details>
      <nav class="fl-tabs" role="tablist">${[['groups', 'Groups', 'users', nOn], ['leads', 'Leads found', 'inbox', leads.length], ['rules', 'Schedule & rules', 'sliders-horizontal', 0], ['setup', 'Setup', 'settings', can ? 0 : '!']].map(([id, n, i, c]) => `<button role="tab" aria-selected="${tab === id}" class="${tab === id ? 'on' : ''}" data-discovery="wtab" data-tab="${id}">${ic(i)} ${n}${c ? ` <b class="${c === '!' ? 'alert' : ''}">${c}</b>` : ''}</button>`).join('')}</nav>`;
    let body = '';
    if (tab === 'groups') {
      const since = L?.since || {};
      const via = F.waVia === 'app' ? 'app' : 'web', W = D.waWho, linked = (W && W.me) || L?.me || '', ph = waPhone();
      const match = !ph || !linked ? '' : digits(linked) === ph ? `<span class="fl-pill ok">${ic('check')} WhatsApp Web is on this number</span>` : `<span class="fl-pill bad">${ic('alert-triangle')} WhatsApp Web is on ${e(fmtPh(linked))}</span>`;
      body = `<section class="panel fl-panel"><h2>${ic('smartphone')} Reading with</h2>
        <div class="wa-with"><label class="field"><span class="lab">WhatsApp number</span><input data-wa-set="waPhone" inputmode="tel" value="${e(ph ? fmtPh(ph) : '')}" placeholder="+91 98xxx xxxxx"><small class="place">The number whose groups are read. Groups joined with another number are skipped.</small></label>
          <div class="field"><span class="lab">Read through</span>
            <label class="fl-mini"><input type="radio" name="wa-via" data-wa-via="1" value="web" ${via === 'web' ? 'checked' : ''}> <b>WhatsApp Web in Chrome</b> <span class="fl-pill ok">Working</span></label>
            <label class="fl-mini"><input type="radio" name="wa-via" data-wa-via="1" value="app" ${via === 'app' ? 'checked' : ''}> <b>WhatsApp app on the Mac</b></label>
            <small class="wa-warn">${ic('alert-triangle')} If you choose the app, no leads are collected from WhatsApp. Our tool is a Chrome extension, so it can only read WhatsApp Web open in Chrome.</small>
            <small class="place">You can keep using the WhatsApp app too: the same number can be open in the app and in WhatsApp Web at the same time.</small></div></div>
        <div class="row">${match || (linked ? `<span class="place">WhatsApp Web is on ${e(fmtPh(linked))}</span>` : '<span class="place">Linked number not checked yet.</span>')}<span class="grow"></span><button class="btn" data-discovery="waWho" ${can ? '' : 'disabled'}>${ic('scan-search')} Check WhatsApp Web</button></div>
        ${W?.error ? `<p class="fl-note">${e(W.error)}</p>` : W && !W.open ? '<p class="fl-note">No WhatsApp Web tab is open in this Chrome.</p>' : W?.tabs > 1 ? `<p class="fl-note">${W.tabs} WhatsApp Web tabs are open. Keep one.</p>` : ''}</section>
        <section class="panel fl-panel"><div class="row"><h2>${ic('users')} Groups to read (${nOn} of ${list.length} on)</h2></div>
        <p class="place">Type the name exactly as WhatsApp shows it. You must already be a member. Untick a group to pause it without removing it.</p>
        <div class="fl-table">${list.map((g, i) => {const r = (L?.groups || []).find(x => x.group === g.name);
          return `<div class="fl-trow"><label class="fl-mini wa-name"><input type="checkbox" data-wa-on="${i}" ${g.on ? 'checked' : ''}> <b>${e(g.name)}</b></label><label class="fl-mini wa-ph" title="The WhatsApp number this group was joined with">Joined with <input data-wa-ph="${i}" inputmode="tel" value="${e(fmtPh(waGroupPhone(g)))}" placeholder="${e(fmtPh(waPhone()) || 'number')}"></label><span class="place">${!g.on ? 'Paused' : !waMine(g) ? 'Not read: joined with another number' : r ? (r.status === 'ok' ? `Last run: ${r.read} read, ${r.added} new${r.reposted ? ', ' + r.reposted + ' reposts' : ''}` : 'Problem: ' + e(r.status)) : 'Not read yet'}${since[g.name] ? ' · read up to ' + e(t(since[g.name])) : ''}</span><div class="fl-acts"><button class="btn link" data-discovery="waDel" data-i="${i}">${ic('trash-2')} Remove</button></div></div>`;}).join('') || '<p class="place">No groups yet. Add one below.</p>'}</div>
        <div class="row" style="margin-top:12px"><input id="wa-new" placeholder="Exact WhatsApp group name" style="flex:1;min-width:220px"><button class="btn primary" data-discovery="waAdd">${ic('plus')} Add group</button></div>
        <p class="place">A new group is read back ${waDays()} days the first time (change it in Schedule &amp; rules).</p></section>`;
    } else if (tab === 'leads') {
      const k = D.waKind || 'all', rows = leads.filter(l => k === 'all' || (k === 'tenant' ? l.kind === 'tenant' : l.kind !== 'tenant')).slice(0, 60);
      body = `<section class="panel fl-panel"><div class="row"><h2>${ic('inbox')} Leads from WhatsApp <small class="place">· newest first</small></h2></div>
        <div class="fl-filters">${[['all', 'All'], ['owner', 'Properties'], ['tenant', 'Tenants']].map(([id, n]) => `<button class="fl-chipbtn ${k === id ? 'on' : ''}" data-discovery="waKind" data-k="${id}">${n}</button>`).join('')}</div>
        ${rows.length ? `<div class="fl-table">${rows.map(l => `<div class="fl-trow"><span class="fl-pill ${l.kind === 'tenant' ? 'warn' : 'ok'}">${typeof isBroker === 'function' && isBroker(l) ? 'Agent' : l.kind === 'tenant' ? 'Tenant' : 'Property'}</span>${l.status === 'closed' ? '<span class="fl-pill">Closed</span>' : ''}<b class="wa-name">${e(l.name || l.phone || 'No name')}</b><span class="place">${e([l.bhk || l.requirement, l.amountText, l.locality || l.society, String(l.source || '').replace(/^WhatsApp\\s*·\\s*/i, '')].filter(Boolean).join(' · '))}${l.addedAt ? ' · added ' + e(t(l.addedAt)) : ''}</span><div class="fl-acts"><button class="btn fl-b-blue" data-discovery="waOpen" data-id="${e(l.id)}">${ic('external-link')} Open</button></div></div>`).join('')}</div>` : `<div class="fl-empty">${ic('inbox')}<p>No WhatsApp leads yet. Press <b>Read the groups now</b> or wait for the next auto-read.</p></div>`}</section>`;
    } else if (tab === 'rules') {
      body = `<section class="panel fl-panel"><h2>${ic('sliders-horizontal')} Schedule &amp; rules</h2>
        <div class="fl-rule"><label class="fl-switch"><input type="checkbox" data-fs="waOn" ${on ? 'checked' : ''}><span></span></label><div><b>Read the groups automatically</b><small>Twice a day at the times on the right. Separate from the Facebook auto-run, so either can be off. If Chrome or the Mac was off, it reads as soon as they are back. While it reads, extensions known to crash Chrome (Careerflow) are paused and turned back on after.</small></div><span class="fl-num">at <input type="number" min="5" max="12" data-fs="waAm" value="${e(waAm(F))}" ${on ? '' : 'disabled'}> AM and <input type="number" min="13" max="23" data-fs="waPm" value="${e(waPm(F))}" ${on ? '' : 'disabled'}>:00</span></div>
        <div class="fl-rule"><span class="fl-switch-ph">${ic('history')}</span><div><b>How far back to read</b><small>For a new group, or one not read for a while. After that, each read picks up only messages since the last one.</small></div><label class="fl-num">back <input type="number" min="1" max="30" data-fs="waDays" value="${e(waDays())}"> days</label></div>
        <div class="fl-rule"><span class="fl-switch-ph">${ic('filter')}</span><div><b>What becomes a lead</b><small>A post with a phone number that offers a home or room (to-let, available, flatmate or replacement wanted: added to Properties) or asks for one (looking for, need, required: added to Tenants). Sale, furniture, maid and similar posts are skipped. The same phone posting again moves the old lead up instead of adding a copy. Leads older than the Facebook "last N days" rule are skipped too.</small></div></div>
        <div class="fl-rule"><span class="fl-switch-ph">${ic('shield-check')}</span><div><b>What it never does</b><small>Never opens a private chat or a group that is not on the list, never types, sends, reacts, joins or leaves. If a title does not match exactly, it closes the chat and reads nothing.</small></div></div></section>`;
    } else {
      body = extHtml() + `<section class="panel fl-panel"><h2>${ic('message-circle')} WhatsApp Web</h2><ol class="fl-list"><li>Open <a href="https://web.whatsapp.com" target="_blank" rel="noopener">web.whatsapp.com</a> in this Chrome and link your phone once.</li><li>Keep exactly one WhatsApp Web tab. If WhatsApp shows "Use here" in a second tab, close that tab without clicking the button.</li><li>Keep a Rental Desk tab open too; the reading starts from here.</li></ol></section>
        <details class="panel fl-panel"><summary>${ic('archive')} Old: ChatGPT lead inbox (paused since 29 Dec)</summary>${inboxHtml()}</details>`;
    }
    return head + body;
  }
  function view() {
    if (!FB.admin) return '<div class="empty"><h1>Lead generation</h1><p>This workspace is available to desk admins.</p></div>';
    fsInit();
    if (srcNow() === 'wa') return waView();
    const sources = D.catalog?.sources || [], states = D.catalog?.states || [];
    const disabled = D.busy ? 'disabled' : '';
    const when = r => String(r.listedAt || r.firstSeenAt || r.createdAt || r.lastSeenAt || '');
    const results = D.records.filter(r => (D.kind === 'all' || r.kind === D.kind) && (D.sourceFilter === 'all' || r.sourceId === D.sourceFilter)).sort((a, b) => when(b).localeCompare(when(a)));
    if (D.catalog) prefillArea();
    fsInit(); inboxInit();
    const tab = D.dtab || 'areas';
    const scheds = D.catalog ? schVisible() : [], active = scheds.filter(w => w.enabled).length;
    const user = (() => {try {return window.stageApp().auth().currentUser?.email || '';} catch (err) {return '';}})();
    const ver = D.browserVersion, extOk = D.browserReady, extOld = extOk && !wizCapable();
    const running = D.busy || (D.browserBusy ? (D.browserNotice || 'Collecting from Facebook in Chrome…') : '') || (D.areaBusy ? D.areaNotice : '');
    const stopBtn = D.areaBusy ? '<button class="btn" data-discovery="areasStop">' + ic('pause') + ' Pause</button>' : D.browserBusy ? `<button class="btn" data-discovery="agentStop" ${D.browserStop ? 'disabled' : ''}>${ic('pause')} ${D.browserStop ? 'Pausing…' : 'Pause'}</button>` : D.groupManaging ? '<button class="btn" data-discovery="groupStop">' + ic('pause') + ' Pause</button>' : '';
    const TR = todayRun(scheds);
    const tabs = [['areas', 'Searches', 'search', active], ['groups', 'Facebook groups', 'users', D.facebookGroups.filter(g => g.membership === 'member').length], ['leads', 'Leads found', 'inbox', D.records.length], ['manual', 'Add manually', 'file-plus-2', 0], ['setup', 'Setup', 'settings', extOk && !extOld ? 0 : '!']];
    const head = srcTop('fb', `<button class="btn primary fl-big" data-discovery="areasRun" ${!D.catalog || D.busy || D.browserBusy ? 'disabled' : ''}>${ic('refresh-cw')} Fetch new leads now</button>`) + `<p class="sub lg-sub">Finds rental leads in Facebook groups and property sites for your areas, every day. Leads with a phone number go straight into Tenants, Properties or Agents.</p>
      <div class="fl-status">
        <button class="fl-stat ${extOk ? (extOld ? 'warn' : 'ok') : 'bad'}" data-discovery="tab" data-tab="setup">${ic(extOk ? 'plug-zap' : 'plug')}<span><small>Chrome extension</small><b>${extOk ? (extOld ? 'Update needed · ' + e(ver) : 'Connected · ' + e(ver)) : 'Not connected'}</b></span></button>
        <button class="fl-stat ${user ? 'ok' : 'bad'}" data-discovery="tab" data-tab="setup">${ic('user-round-check')}<span><small>Collector account</small><b>${e(user || 'Not signed in')}</b></span></button>
        <button class="fl-stat ${TR.tone}" data-discovery="tab" data-tab="areas" title="${e(TR.failed || '')}">${ic(TR.missed ? 'calendar-x' : 'calendar-clock')}<span><small>Daily schedules</small><b>${e(TR.text)}</b></span></button>
        <button class="fl-stat ${D.facebookGroups.some(g => g.membership === 'member') ? 'ok' : 'warn'}" data-discovery="tab" data-tab="groups">${ic('users')}<span><small>Groups ${D.groupLocation ? 'in ' + e(D.groupLocation.locality) : ''}</small><b>${D.facebookGroups.length ? `${D.facebookGroups.filter(g => g.membership === 'member').length} joined · ${D.facebookGroups.filter(g => g.selected).length} collecting` : 'Choose an area'}</b></span></button>
      </div>
      ${running ? `<div class="fl-banner run"><span class="fl-spin"></span><span class="grow">${e(running)}</span>${stopBtn}</div>` : D.notice ? `<div class="fl-banner info">${ic('info')}<span class="grow">${e(D.notice)}</span></div>` : ''}
      ${D.extStale ? `<div class="fl-banner warn">${ic('rotate-cw')}<span class="grow">The Chrome extension was updated. Refresh this page to reconnect.</span><button class="btn" onclick="location.reload()">${ic('rotate-cw')} Refresh</button></div>` : ''}
      ${D.error ? `<div class="fl-banner bad" role="alert">${ic('alert-triangle')}<span class="grow">${e(D.error)}</span><button class="btn link" data-discovery="errClose">Dismiss</button></div>` : ''}
      <details class="fl-how" ${D.howOpen ? 'open' : ''}><summary>${ic('help-circle')} How this works</summary><ol class="fl-steps">
        <li><span>${ic('search')}</span><b>Create a search</b><small>Where to look, which sources, keywords</small></li>
        <li><span>${ic('users')}</span><b>Join Facebook groups</b><small>Find, paste or pick groups; you choose what to join</small></li>
        <li><span>${ic('calendar-clock')}</span><b>It runs by itself</b><small>9:00 AM and ${e(eveLabel(D.fs || FS_DEF))} daily, and catches up when Chrome is back</small></li>
        <li><span>${ic('phone')}</span><b>Leads land in the desk</b><small>Only posts with a phone number; property agents flagged</small></li></ol></details>
      <nav class="fl-tabs" role="tablist">${tabs.map(([id, t, i, n]) => `<button role="tab" aria-selected="${tab === id}" class="${tab === id ? 'on' : ''}" data-discovery="tab" data-tab="${id}">${ic(i)} ${t}${n ? ` <b class="${n === '!' ? 'alert' : ''}">${n}</b>` : ''}</button>`).join('')}</nav>`;
    if (!D.catalog) return head + `<section class="panel"><p>${D.loading ? 'Loading…' : 'Could not reach the collector.'}</p>${!D.loading ? '<button class="btn" data-discovery="retry">' + ic('rotate-cw') + ' Retry</button>' : ''}</section>${wizardHtml()}`;
    const avail = sources.filter(x => x.searchable ?? x.connected);
    let body = '';
    if (tab === 'areas') body = bulkHtml() + searchesHtml() + `<details class="panel fl-panel fl-oneoff" ${D.places.length || D.placeAddress ? 'open' : ''}><summary>${ic('search-check')} Search an area once (not saved)</summary>
        <form id="discovery-search"><div class="discovery-location">
          <label class="field"><span class="lab">State</span><select data-discovery-field="stateCode">${states.map(st => `<option value="${st.code}" ${st.code === D.stateCode ? 'selected' : ''}>${e(st.name)}</option>`).join('')}</select></label>
          <label class="field"><span class="lab">City</span><input data-discovery-field="city" value="${e(D.city)}" required minlength="2" maxlength="100" placeholder="e.g. Hyderabad" autocomplete="address-level2"></label>
          <label class="field"><span class="lab">Locality</span><input data-discovery-field="locality" value="${e(D.locality)}" required minlength="2" maxlength="120" placeholder="e.g. Gachibowli" autocomplete="off"></label></div>
          <div class="fl-srcline"><span class="lab">Search in</span>${avail.map(x => `<label class="fl-chipbtn ${D.sources.includes(x.id) ? 'on' : ''}"><input type="checkbox" class="sr" data-discovery-source="${x.id}" ${D.sources.includes(x.id) ? 'checked' : ''} ${D.busy ? 'disabled' : ''}>${D.sources.includes(x.id) ? ic('check') : ''} ${e(x.name)}</label>`).join('')}<button type="button" class="btn link" data-discovery="srcAll" data-on="${avail.every(x => D.sources.includes(x.id)) ? '0' : '1'}">${avail.every(x => D.sources.includes(x.id)) ? 'Clear all' : 'Select all'}</button></div>
          <div class="row area-btns"><button type="button" class="btn" data-discovery="places" ${disabled}>${ic('locate')} Check place name</button><span class="grow"></span><button type="submit" class="btn fl-b-blue" ${disabled}>${ic('search')} Search once now</button></div></form>
        ${D.places.length ? `<div class="discovery-places">${D.places.map((pl, i) => `<button class="btn" data-discovery="place" data-index="${i}" ${disabled}><b>${e(pl.displayName?.text)}</b><small>${e(pl.formattedAddress)}</small></button>`).join('')}</div>` : ''}
        ${D.placeAddress ? `<p class="place">${ic('check')} Using: ${e(D.placeAddress)}</p>` : ''}
      </details>`;
    else if (tab === 'groups') body = `<section class="panel fl-panel">${facebookGroupsHtml()}</section>`;
    else if (tab === 'leads') body = D.location ? `<section class="panel fl-panel"><div class="row"><div><button class="btn link" data-discovery="leadsBack">${ic('arrow-left')} All areas</button><h2>${ic('inbox')} Leads in ${e(locationLabel(D.location))} <small class="place">· newest first</small></h2><p class="place">${D.records.length} loaded · ${D.records.filter(r => r.kind === 'property').length} homes · ${D.records.filter(r => r.kind === 'tenant').length} tenant requests${D.nextCursor ? ' · more available' : ''}. These are all posts collected, including ones with no phone number, property agents and reposts of the same ad. Only posts with a phone number become leads in Tenants, Properties or Agents, and a repost moves the existing lead up instead of adding a copy, so those lists show fewer.</p></div><span class="grow"></span><button class="btn" data-discovery="refresh" ${disabled}>${ic('refresh-cw')} Refresh</button></div>
        <div class="fl-filters">${[['all', 'All'], ['property', 'Homes'], ['tenant', 'Tenants']].map(([id, n]) => `<button class="fl-chipbtn ${D.kind === id ? 'on' : ''}" data-discovery="kindF" data-k="${id}">${n}</button>`).join('')}<span class="grow"></span><label class="fl-mini">Source <select class="filter" data-discovery-field="sourceFilter"><option value="all">All</option>${sources.map(x => `<option value="${x.id}" ${D.sourceFilter === x.id ? 'selected' : ''}>${e(x.name)}</option>`).join('')}</select></label><label class="fl-mini"><input type="checkbox" data-discovery-field="showImages" ${D.showImages ? 'checked' : ''}> Photos</label></div>
        ${results.length ? `<div class="discovery-records">${results.map(recordCard).join('')}</div>` : `<div class="fl-empty">${ic('inbox')}<p>No leads here yet. Run <b>Fetch new leads now</b> or wait for the daily schedule.</p></div>`}
        ${D.nextCursor ? `<button class="btn" data-discovery="more" ${disabled}>${ic('chevrons-down')} Load 50 more</button>` : ''}</section>${jobsHtml()}`
      : `<section class="panel fl-panel"><h2>${ic('inbox')} Leads found</h2><p class="place">Pick an area to see what was collected there.</p><div class="fl-table">${[...new Map([...scheds.map(w => [w.location.key, w.location]), ...D.areas.map(a => [a.location.key, a.location])]).values()].map(l => `<div class="fl-trow"><b>${e(locationLabel(l))}</b><div class="fl-acts"><button class="btn fl-b-blue" data-discovery="areaOpenKey" data-key="${e(l.key)}">${ic('inbox')} See leads</button></div></div>`).join('') || '<p class="place">No areas yet. Start in Areas &amp; schedules.</p>'}</div></section>`;
    else if (tab === 'manual') body = `<section class="panel fl-panel"><h2>${ic('clipboard-paste')} Add one post by hand</h2>${captureHtml(sources).replace('<section class="panel">', '').replace(/<\/section>$/, '')}</section>
      <section class="panel fl-panel"><h2>${ic('file-json')} Import a file</h2><p class="place">JSON export, up to 100 records / 1 MB. Each row needs a valid phone number and the contact's consent. <a href="/examples/discovery-import.json" download>Download a sample</a>.</p>
        <div class="fgrid"><label class="field"><span class="lab">Source</span><select data-discovery-field="importSource">${sources.map(x => `<option value="${x.id}" ${D.importSource === x.id ? 'selected' : ''}>${e(x.name)}</option>`).join('')}</select></label><label class="field"><span class="lab">Permission reference</span><input data-discovery-field="reference" value="${e(D.reference)}" maxlength="300" placeholder="e.g. partner licence"></label></div>
        <label class="discovery-check"><input type="checkbox" data-discovery-field="authorized" ${D.authorized ? 'checked' : ''}> I am authorized to collect and store this export.</label>
        <label class="discovery-check"><input type="checkbox" data-discovery-field="media" ${D.media ? 'checked' : ''}> I have rights to store the included image links.</label>
        <div class="row"><label class="btn">${ic('upload')} Choose file<input type="file" id="discovery-file" accept="application/json,.json" class="sr" ${disabled}></label><span class="place">${D.rows ? e(D.filename) + ' · ' + D.rows.length + ' records' : 'No file chosen'}</span><span class="grow"></span><button class="btn primary" data-discovery="import" ${!D.rows || !D.authorized || D.reference.trim().length < 5 || D.busy ? 'disabled' : ''}>${ic('upload')} Import</button></div>
        ${D.importResult?.errors.length ? `<ul class="discovery-warning">${D.importResult.errors.map(er => `<li>Row ${er.row}: ${e(er.message)}</li>`).join('')}</ul>` : ''}</section>`;
    else body = rulesHtml() + brokerLearnHtml() + extHtml() + `<section class="panel fl-panel"><div class="row"><h2>${ic('user-round-check')} Collector account</h2><span class="grow"></span><button class="btn" data-act="sgout">${ic('log-out')} Switch account</button></div><p class="place">Signed in as <b>${e(user || '—')}</b>. Groups and schedules are saved under this account.</p></section>
      <section class="panel fl-panel"><div class="row"><h2>${ic('database')} Sources</h2><span class="grow"></span><button class="btn" data-discovery="checkSources" ${disabled}>${ic('shield-check')} Check access</button></div><p class="place">Which sites can be searched. Sites that need a partner feed are reported, not scraped.</p>
        <div class="discovery-sources">${sources.map(x => `<div class="discovery-source"><b>${e(x.name)}</b><span class="fl-pill ${x.id === 'facebook' ? (D.browserReady ? 'ok' : 'bad') : x.connected ? 'ok' : x.searchable ? 'warn' : ''}">${x.id === 'facebook' ? 'Via Chrome extension' : x.connected ? x.method === 'public_page' ? 'Public pages' : 'Feed connected' : x.searchable ? 'Needs access' : 'Import only'}</span><small>${e(x.access)}${x.termsUrl ? ' <a href="' + e(x.termsUrl) + '" target="_blank" rel="noopener noreferrer">Terms</a>' : ''}</small>${D.catalog.sourceChecks?.[x.id] ? `<small>${e(D.catalog.sourceChecks[x.id].status.replaceAll('_', ' '))} · ${e(timestamp(D.catalog.sourceChecks[x.id].checkedAt))}</small>` : ''}</div>`).join('')}</div></section>`;
    return head + body + wizardHtml();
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
    if (event.target.dataset.waPh !== undefined) {const list = waList(), i = Number(event.target.dataset.waPh); if (list[i]) {const d = digits(event.target.value); list[i].phone = d && d !== waPhone() ? d : ''; waSaveList(list);} return;}
    if (event.target.dataset.waSet === 'waPhone') {const d = digits(event.target.value); if (!d || d.length === 10) fsSave({waPhone: d}); else {D.notice = 'Type a 10-digit WhatsApp number.'; redraw();} return;}
    if (event.target.dataset.waVia) {fsSave({waVia: event.target.value}); return;}
    if (event.target.dataset.waOn !== undefined) {const list = waList(), i = Number(event.target.dataset.waOn); if (list[i]) {list[i].on = event.target.checked; waSaveList(list);} return;}
    if (event.target.dataset.fs) {const k = event.target.dataset.fs; fsSave({[k]: event.target.type === 'checkbox' ? event.target.checked : Math.max(1, Number(event.target.value) || 1)}); return;}
    if (event.target.dataset.schSrc !== undefined && D.sch) {const id = event.target.dataset.schSrc; event.target.checked ? D.sch.sources.add(id) : D.sch.sources.delete(id); redraw(); return;}
    if (event.target.dataset.sch && D.sch) {D.sch[event.target.dataset.sch] = event.target.value; return;}
    if (event.target.dataset.wizPick !== undefined && D.wiz) {const u = event.target.dataset.wizPick; event.target.checked ? D.wiz.sel.add(u) : D.wiz.sel.delete(u); const st = D.wiz.scroll = document.querySelector('.wz-list')?.scrollTop; redraw(); const l = document.querySelector('.wz-list'); if (l) l.scrollTop = st || 0; return;}
    if (event.target.dataset.facebookGroup === undefined) return;
    const group = D.facebookGroups[Number(event.target.dataset.facebookGroup)];
    if (group && !D.busy && !D.browserBusy) {group.selected = event.target.checked; D.groupDirty = true; redraw();}
  });

  document.addEventListener('submit', event => {
    if (event.target.id === 'discovery-search') { event.preventDefault(); D.dtab = 'leads'; search(); }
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
      D.sources = [...selected]; redraw(); return;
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
    if (!button || D.busy && !['agentStop', 'groupStop', 'areasStop', 'groupAdd', 'wizStop', 'wizBackdrop', 'wizClose', 'schClose', 'bulkStop'].includes(button.dataset.discovery)) return;
    switch (button.dataset.discovery) {
    case 'retry': D.error = ''; loadCatalog(); break;
    case 'agentCheck': agentRequest('ping', undefined, 2000).then(response => {D.browserReady = true; D.browserVersion = response.version || D.browserVersion; D.browserNotice = 'Browser agent connected. Facebook will be included in your next area search.'; redraw();}).catch(error => {D.browserReady = false; D.browserNotice = error.message; redraw();}); break;
    case 'agentStop': D.browserStop = true; D.browserNotice += ' Pausing after the current batch; collected records and scan progress will be kept.'; redraw(); break;
    case 'groupStop': D.groupStop = true; D.groupNotice += ' Pausing after this group batch…'; redraw(); break;
    case 'groupContinue': task('Continuing saved scan…', async () => {if (!D.location) return; await loadFacebookGroups(D.location); const groups = await saveFacebookGroupSelection(D.location); void collectInBrowser(D.location, groups, {backfill: true});}); break;
    case 'groupDiscover': manageFacebookGroups('discoverGroups'); break;
    case 'schOpen': schOpen(); break;
    case 'srchEdit': schOpen(null, button.dataset.id); break;
    case 'srchRun': runOneSearch(button.dataset.id); break;
    case 'schWhole': D.sch.whole = button.dataset.v === '1'; redraw(); break;
    case 'schLook': D.sch.look = button.dataset.v; redraw(); break;
    case 'grpListOpen': {const w = schVisible().find(x => x.location.key === button.dataset.key); if (w) {D.dtab = 'groups'; D.stateCode = w.location.stateCode; D.city = w.location.city; D.locality = w.location.locality; D.groupLocation = null; D.facebookGroups = []; redraw(); ensureGroups();} break;}
    case 'tab': D.dtab = button.dataset.tab; redraw(); if (D.dtab === 'groups') ensureGroups(); break;
    case 'src': D.src = button.dataset.src; try {localStorage.setItem('rd.leadSrc', D.src);} catch (err) {} D.notice = ''; redraw(); window.scrollTo(0, 0); break;
    case 'wtab': D.wtab = button.dataset.tab; redraw(); break;
    case 'waKind': D.waKind = button.dataset.k; redraw(); break;
    case 'waOnNow': fsSave({waOn: true}); break;
    case 'waWeb': fsSave({waVia: 'web'}); break;
    case 'waWho': agentRequest('whatsappWho', undefined, 20000).then(r => {D.waWho = {...r.result, at: Date.now()}; redraw();}).catch(err => {D.waWho = {error: /did not respond|unknown|not allowed/i.test(err.message) ? 'Needs extension 0.5.2 (Apply extension update in Setup).' : err.message, at: Date.now()}; redraw();}); break;
    case 'waOpen': if (typeof goLead === 'function') goLead(button.dataset.id); break;
    case 'errClose': D.error = ''; redraw(); break;
    case 'inboxConnect': inboxConnect(false); break;
    case 'inboxAgain': inboxConnect(true); break;
    case 'inboxScan': inboxScan(true); break;
    case 'waRun': waRun(true); break;
    case 'waAdd': {const v = String(document.getElementById('wa-new')?.value || '').replace(/\s+/g, ' ').trim(); if (v && !waList().some(g => g.name.toLowerCase() === v.toLowerCase())) waSaveList([...waList(), {name: v.slice(0, 100), on: true}]); break;}
    case 'waDel': {const i = Number(button.dataset.i); const list = waList(); if (list[i]) {list.splice(i, 1); waSaveList(list);} break;}
    case 'blPreview': S.blPreview = !S.blPreview; redraw(); break;
    case 'blRetrain': window.BL && (window.BL.model = null, window.BL.train().then(() => redraw())); break;
    case 'agentReload': agentRequest('reloadAgent', undefined, 5000).catch(() => {}).finally(() => setTimeout(() => location.reload(), 2500)); break;
    case 'bulkStop': D.bulkStop = true; break;
    case 'bulkClose': D.bulk = null; redraw(); break;
    case 'leadsBack': D.location = null; D.records = []; D.jobs = []; D.nextCursor = null; redraw(); break;
    case 'grpList': {const w = schVisible().find(x => x.location.key === button.dataset.key); if (w) {D.stateCode = w.location.stateCode; D.city = w.location.city; D.locality = w.location.locality; D.groupLocation = null; D.facebookGroups = []; redraw(); ensureGroups();} break;}
    case 'grpFilter': D.groupFilter = button.dataset.f; redraw(); break;
    case 'kindF': D.kind = button.dataset.k; redraw(); break;
    case 'schArea': {const a = D.areas.find(x => x.location.key === button.dataset.key); if (a) {schOpen(a.location.locality); D.sch.stateCode = a.location.stateCode; D.sch.city = a.location.city; D.sch.sources = new Set(a.sources); redraw();} break;}
    case 'areaOpenKey': {const l = [...schVisible().map(w => w.location), ...D.areas.map(a => a.location)].find(x => x.key === button.dataset.key); const a = D.areas.find(x => x.location.key === button.dataset.key), w = schVisible().find(x => x.location.key === button.dataset.key); if (l) {D.dtab = 'leads'; D.stateCode = l.stateCode; D.city = l.city; D.locality = l.locality; D.sources = [...(a?.sources || w?.sources || D.sources)]; search(false);} break;}
    case 'schThis': {
      if (String(D.city || '').trim().length < 2 || String(D.locality || '').trim().length < 2) {D.watchNotice = 'Type the city and locality above first.'; redraw(); break;}
      schOpen(D.locality.trim()); D.sch.stateCode = D.stateCode || 'TS'; D.sch.city = D.city.trim(); redraw(); break;
    }
    case 'schSuggest': schOpen(button.dataset.area); if (D.sch) D.sch.step = 1; break;
    case 'schClose': D.sch = null; redraw(); break;
    case 'schBackdrop': if (event.target === button && D.sch && D.sch.step !== 4) {D.sch = null; redraw();} break;
    case 'schNext': {const W = D.sch; W.error = ''; if (W.step === 1) {if (String(W.city).trim().length < 2) {W.error = 'Type the city.'; redraw(); break;} if (!W.whole) {schAddInput(); if (!W.areas.length) {W.error = 'Add at least one locality, or choose the whole city.'; redraw(); break;}}} W.step++; redraw(); break;}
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
      if (area) {D.dtab='leads';D.stateCode=area.location.stateCode;D.city=area.location.city;D.locality=area.location.locality;D.sources=[...area.sources];search(false);}
      break;
    }
    case 'watchRun': runDailyWatches(); break;
    case 'watchToggle': {const watch = D.watches.find(w => w.id === button.dataset.id); if (watch) saveWatch(watch); break;}
    case 'watchOpen': {
      const watch = D.watches.find(w => w.id === button.dataset.id);
      if (watch) {D.dtab = 'leads'; D.stateCode = watch.location.stateCode; D.city = watch.location.city; D.locality = watch.location.locality; D.sources = watch.sources; search(false);}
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

  window.AreaDiscovery = {view, onRender, inboxInit: () => {inboxInit(); try {fsInit();} catch (err) {}}, healthHtml: () => {try {return healthHtml();} catch (err) {return '';}}, releaseAgent: async loc => {const {location} = await call({action: 'resolve', location: loc}); try {const r = (await agentRequest('collect', location, 90000, {groups: []})).result || {}; if (r.sessionId) await agentRequest('pause', location, 15000, {sessionId: r.sessionId}); return 'paused ' + (r.sessionId || 'none');} catch (err) {return 'err ' + err.message;}}, groupsFor: loc => call({action: 'resolve', location: loc}).then(({location}) => call({action: 'facebookGroups', location})).then(r => (window.__groups = r.groups)), joinMany: (loc, urls, gap) => {joinMany(loc, urls, gap).then(r => (window.__join = r), err => (window.__join = {error: err.message})); return 'started';}, selectReadable: (loc, collect) => selectReadable(loc, collect).then(r => (window.__sel = r), err => (window.__sel = {error: err.message})) && 'started', bulkAssign: (plan, opts) => {bulkAssign(plan, opts).catch(err => {D.error = err.message; redraw();}); return 'started';}, state: () => ({bulk: D.bulk, busy: D.busy, browserBusy: D.browserBusy, browserNotice: D.browserNotice, queued: D.groupAddQueued})};
})();
