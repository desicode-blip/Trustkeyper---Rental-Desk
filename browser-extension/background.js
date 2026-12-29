importScripts('config.js', 'extract.js', 'plan.js', 'groups.js', 'queue.js', 'whatsapp.js');
const deskOrigins = new Set(rentalDeskConfig.deskOrigins);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let session = null, busy = false, groupBusy = false, busyAt = 0;
const stopped = status => ['login_required', 'access_blocked', 'private_group'].includes(status);
async function extract(tabId, route) {
  if (route.mode === 'membership') {
    const result = await chrome.scripting.executeScript({target: {tabId}, func: rentalDeskGroup, args: [{}]}); return result[0]?.result || {status: 'unavailable'};
  }
  if (route.mode === 'posts') {
    const expanded = await chrome.scripting.executeScript({target: {tabId}, func: rentalDeskExpand});
    if (expanded[0]?.result) await pause(400);
  }
  const values = await chrome.scripting.executeScript({target: {tabId}, func: rentalDeskExtract, args: [{mode: route.mode, publicOnly: route.publicOnly, includePrivate: route.includePrivate, allowMember: route.allowMember}]});
  return values[0]?.result || {status: 'unavailable'};
}
async function load(tabId, route) {
  await chrome.tabs.update(tabId, {url: route.url});
  for (let i = 0; i < 12; i++) {
    await pause(1000);
    const tab = await chrome.tabs.get(tabId);
    if (!tab.url?.startsWith('https://www.facebook.com/')) return {status: 'access_blocked', message: 'Facebook navigated outside the expected host.'};
    if (tab.status !== 'complete') continue;
    const result = await extract(tabId, route);
    if (stopped(result.status)) return result;
    if (result.status !== 'loading' && (i >= 2 || result.posts?.length || result.groups?.length || result.status === 'public')) return result;
  }
  return {status: 'unavailable', message: 'Facebook did not render the expected group or post content in time.'};
}
function addGroup(s, group) {
  if (s.groups.has(group.url)) return;
  s.groups.add(group.url); s.queue.push(...rentalDeskPlan.groupRoutes(group, s.area));
}
async function closeSession(s, clear = true) {if (session === s) session = null; await chrome.tabs.remove(s.tabId).catch(() => {}); if (clear && s.key) await rentalDeskQueue.remove(s.key);}
function finishRoute(s, reason) {
  const c = s.current;
  c.coverage.status = ['access_blocked', 'login_required', 'private_group', 'unavailable', 'pending', 'not_joined', 'questions_required', 'unknown'].includes(reason) ? reason : 'checked';
  c.coverage.stopReason = reason; c.coverage.scrolls = c.scrolls;
  s.coverage.push(c.coverage); s.coverage = s.coverage.slice(-80); s.routesChecked++; s.current = null;
}
async function runBatch(s) {
  const posts = [], deadline = Date.now() + 35000, drainOnly = s.pending.length > 0;
  while (s.pending.length && posts.length < 50) posts.push(s.pending.shift());
  while (!drainOnly && !s.ownerGone && Date.now() < deadline && posts.length < 40 && Date.now() - s.startedAt < rentalDeskPlan.limits.milliseconds && s.segmentPosts < rentalDeskPlan.limits.segmentPosts) {
    if (!s.current) {
      const route = s.queue.shift(); if (!route) break;
      if (route.groupUrl && s.blockedGroups.has(route.groupUrl)) continue;
      s.current = {route, loaded: false, scrolls: 0, unchanged: 0, seen: new Set(), coverage: {sourceUrl: route.url, sourceType: route.type, groupUrl: route.groupUrl || '', groupName: route.name, status: 'scanning', postsRead: 0}};
    }
    const c = s.current, route = c.route;
    if (route.groupUrl && !s.publicGroups.has(route.groupUrl)) {
      const check = {url: route.groupUrl, mode: route.memberAllowed ? 'membership' : 'visibility'};
      const visibility = c.loaded ? await extract(s.tabId, check) : await load(s.tabId, check);
      if (route.memberAllowed && visibility.name) s.groupObservations.set(route.groupUrl, {...visibility, url: route.groupUrl});
      const memberAccess = route.memberAllowed && visibility.membership === 'member';
      if (visibility.status !== 'public' && visibility.visibility !== 'public' && !memberAccess) {
        c.coverage.message = visibility.message || (route.memberAllowed ? visibility.membership === 'pending' ? 'Membership is awaiting group-admin approval. No private posts were collected.' : 'Join this selected group and check membership before collecting its private posts.' : 'Public group visibility could not be confirmed.');
        if (['login_required', 'access_blocked'].includes(visibility.status)) {s.stopped = visibility.status; break;}
        s.blockedGroups.add(route.groupUrl); s.deferredGroups.add(route.groupUrl); finishRoute(s, visibility.status);
        continue;
      }
      s.groupAccess.set(route.groupUrl, {member: memberAccess && visibility.visibility === 'private', observedAt: new Date().toISOString()});
      s.publicGroups.add(route.groupUrl);
    }
    const access = route.groupUrl && s.groupAccess.get(route.groupUrl);
    route.allowMember = access?.member === true;
    let result;
    if (!c.loaded) {result = await load(s.tabId, route); c.loaded = true; c.loadedUrl = (await chrome.tabs.get(s.tabId)).url;}
    else {
      await chrome.scripting.executeScript({target: {tabId: s.tabId}, func: () => window.scrollBy(0, innerHeight)});
      await pause(1200); c.scrolls++; if (c.replayRemaining > 0) c.replayRemaining--; result = await extract(s.tabId, route);
    }
    if (result.status !== 'ok') {
      c.coverage.message = result.message || 'Expected content was not available.';
      if (['login_required', 'access_blocked'].includes(result.status)) {s.stopped = result.status; break;}
      finishRoute(s, result.status);
      continue;
    }
    let added = 0;
    c.renderedSeen ||= new Set();
    for (const token of result.visibleTokens || []) if (!c.renderedSeen.has(token)) {c.renderedSeen.add(token); added++;}
    while (c.renderedSeen.size > 5000) c.renderedSeen.delete(c.renderedSeen.values().next().value);
    if (route.mode === 'groups') {
      for (const group of result.groups || []) {
        if (c.seen.has(group.url)) continue; c.seen.add(group.url); added++;
        if (rentalDeskPlan.matches(group.name, s.area)) addGroup(s, group);
      }
      c.coverage.groupsFound = c.seen.size;
    } else {
      for (const post of result.posts || []) {
        const postKey = await rentalDeskQueue.postKey(post.sourceUrl);
        if (!c.seen.has(postKey)) {c.seen.add(postKey); added++; c.postCount = (c.postCount || 0) + 1;}
        if (post.groupUrl && route.publicOnly) addGroup(s, {url: post.groupUrl, name: post.groupName || 'Public group found in area search'});
        if (s.seen.has(postKey)) continue;
        s.seen.add(postKey); s.segmentPosts++; s.totalPosts++;
        while (s.seen.size > 5000) s.seen.delete(s.seen.values().next().value);
        while (c.seen.size > 5000) c.seen.delete(c.seen.values().next().value);
        s.pending.push({...post, capturedAt: new Date().toISOString(), ...(route.groupUrl ? {groupUrl: route.groupUrl, groupName: route.name, visibility: access?.member ? 'member_group' : 'public',
          ...(access?.member ? {membership: 'member', membershipObservedAt: access.observedAt} : {})} : {})});
      }
      c.coverage.postsRead = c.postCount || 0; c.coverage.unlinkedPosts = result.unlinkedPosts || 0; c.coverage.nonPublicPosts = result.nonPublicPosts || 0;
    }
    c.unchanged = added ? 0 : c.unchanged + 1;
    while (s.pending.length && posts.length < 50) posts.push(s.pending.shift());
    if (!c.replayRemaining && c.unchanged >= 3) finishRoute(s, 'no_new_visible_results');
  }
  while (s.pending.length && posts.length < 50) posts.push(s.pending.shift());
  const limited = Date.now() - s.startedAt >= rentalDeskPlan.limits.milliseconds || s.segmentPosts >= rentalDeskPlan.limits.segmentPosts;
  const exhausted = Boolean(!s.current && !s.queue.length && !s.pending.length);
  const done = exhausted || !s.pending.length && (limited || Boolean(s.stopped || s.ownerGone)), resumable = done && !exhausted;
  // Freshness rule: keep only posts made within the last maxAgeDays (default 7). Posts whose date cannot be read are kept; the desk checks them again.
  const cutoff = Date.now() - (Number(s.maxAgeDays) || 7) * 864e5, before = posts.length;
  for (let i = posts.length - 1; i >= 0; i--) {const t = Date.parse(posts[i]?.listedAt || ''); if (t && t < cutoff) posts.splice(i, 1);}
  s.staleSkipped = (s.staleSkipped || 0) + before - posts.length;
  const result = {posts, observedAt: posts[0]?.capturedAt || new Date().toISOString(), coverage: [...s.coverage, ...(s.current ? [s.current.coverage] : [])],
    sessionId: s.id, batchId: crypto.randomUUID(), done, resumable, staleSkipped: s.staleSkipped || 0,
    progress: {groupsDiscovered: s.groups.size, routesChecked: s.routesChecked, routesRemaining: s.queue.length + (s.current ? 1 : 0), postsRead: s.totalPosts},
    groupObservations: [...s.groupObservations.values()].slice(0, 100), partial: true, stopReason: s.stopped || (s.ownerGone ? 'owner_closed' : limited ? 'segment_limit' : exhausted ? 'visible_search_finished' : 'batch'), limits: rentalDeskPlan.limits};
  // Replay the same batch until the authenticated dashboard confirms ingestion.
  s.outbox = result; s.paused = done;
  await rentalDeskQueue.put(s);
  return result;
}
async function handle(message, sender) {
  // Watchdog (0.4.8): an operation stuck for over 8 minutes (e.g. a Facebook tab that never finished loading) no longer blocks every later run.
  if ((busy || groupBusy) && Date.now() - (busyAt || 0) > 8 * 60000) {busy = false; groupBusy = false;}
  if (busy || groupBusy) throw new Error('A browser operation is already running.');
  busy = true; busyAt = Date.now();
  try {
    const scope = /^[a-f0-9]{32}$/.test(message.scope || '') ? message.scope : 'tab-' + sender.tab.id;
    const stateKey = message.location && rentalDeskQueue.key(message.location, scope, message.daily ? 'daily' : 'scan');
    if (!session && stateKey && ['continue', 'ack', 'pause'].includes(message.action)) session = await rentalDeskQueue.get(stateKey);
    if (session && session.scope !== scope) throw new Error('The browser search session expired for this operator.');
    if (message.action === 'ack') {
      if (!session || session.id !== message.sessionId || session.owner !== sender.tab.id || session.outbox?.batchId !== message.batchId) throw new Error('The capture acknowledgement does not belong to this browser batch.');
      const s = session, delivered = s.outbox; s.outbox = null;
      for (const group of delivered.groupObservations || []) s.groupObservations.delete(group.url);
      if (delivered.done && !delivered.resumable) await closeSession(s);
      else {await rentalDeskQueue.put(s); if (delivered.done) session = null;}
      return {acknowledged: true};
    }
    if (message.action === 'pause') {
      if (session?.id === message.sessionId && session.owner === sender.tab.id) {const s = session; s.paused = true; await rentalDeskQueue.put(s); session = null;}
      return {paused: true};
    }
    if (message.action === 'cancel') {
      if (session?.id === message.sessionId && session.owner === sender.tab.id) await closeSession(session);
      return {cancelled: true};
    }
    if (message.action === 'collect') {
      if (session && (session.owner !== sender.tab.id || session.key !== stateKey)) throw new Error('Another staging tab has a browser collection in progress.');
      const plan = rentalDeskPlan.create(message.location), chosen = validGroups(message.groups || []);
      // Search-specific keywords (desk 'Searches'): each becomes an extra public post search.
      for (const kw of (Array.isArray(message.keywords) ? message.keywords : []).map(k => String(k || '').replace(/\s+/g, ' ').trim()).filter(k => k.length >= 3 && k.length <= 80).slice(0, 10)) plan.routes.push({url: 'https://www.facebook.com/search/posts/?q=' + encodeURIComponent(kw), type: 'public_post_search', mode: 'posts', publicOnly: true, name: 'Keyword: ' + kw});
      let saved = session || await rentalDeskQueue.get(stateKey);
      // A fresh scan must first deliver any batch whose server acknowledgement was lost.
      if (saved && (message.restart === true || message.daily === true) && !saved.outbox) {await closeSession(saved); saved = null;}
      if (saved && saved.owner !== sender.tab.id && !saved.paused && Date.now() - saved.savedAt < 120000) {
        const previousOwner = await chrome.tabs.get(saved.owner).catch(() => null);
        if (previousOwner) throw new Error('Another staging tab has this area in progress. Pause it before continuing here.');
      }
      if (saved) {
        session = saved; session.owner = sender.tab.id;
        if (saved.outbox) {await rentalDeskQueue.put(saved); return saved.outbox;}
        const tab = await chrome.tabs.get(saved.tabId).catch(() => null);
        if (!tab || saved.current && tab.url !== (saved.current.loadedUrl || saved.current.route.url)) {
          if (tab) await chrome.tabs.remove(saved.tabId).catch(() => {});
          saved.tabId = (await chrome.tabs.create({url: 'https://www.facebook.com/', active: false})).id;
          if (saved.current) {saved.current.replayRemaining = saved.current.scrolls; saved.current.scrolls = 0; saved.current.loaded = false; saved.current.unchanged = 0;}
        }
        session.publicGroups = new Set(); session.groupAccess = new Map(); session.blockedGroups = new Set(); session.groupObservations = new Map();
        const chosenUrls = new Set(chosen.map(group=>group.url));
        for (const route of session.queue) if (route.groupUrl) route.memberAllowed = chosenUrls.has(route.groupUrl);
        if (session.current?.route.groupUrl) session.current.route.memberAllowed = chosenUrls.has(session.current.route.groupUrl);
        for (const group of chosen) {
          if (session.deferredGroups.has(group.url)) {session.queue.push(...rentalDeskPlan.groupRoutes({...group, memberAllowed: true}, session.area)); session.deferredGroups.delete(group.url);}
          else addGroup(session, {...group, memberAllowed: true});
        }
        session.startedAt = Date.now(); session.segmentPosts = 0; session.paused = false; session.ownerGone = false; session.stopped = '';
      } else {
        const tab = await chrome.tabs.create({url: 'https://www.facebook.com/', active: false});
        session = {id: crypto.randomUUID(), key: stateKey, scope, owner: sender.tab.id, tabId: tab.id, area: message.location, queue: [], groups: new Set(), publicGroups: new Set(), groupAccess: new Map(), groupObservations: new Map(), blockedGroups: new Set(), deferredGroups: new Set(), seen: new Set(), pending: [], coverage: [], routesChecked: 0, totalPosts: 0, segmentPosts: 0, startedAt: Date.now(), current: null};
        for (const group of chosen) addGroup(session, {...group, memberAllowed: true});
        session.queue.push(...plan.routes);
        for (const group of plan.seeds) addGroup(session, group);
      }
      session.maxAgeDays = Math.min(60, Math.max(1, Number(message.maxAgeDays) || 7));
      await rentalDeskQueue.put(session);
    } else if (!session || session.id !== message.sessionId || session.owner !== sender.tab.id) throw new Error('The browser search session expired. Search again to continue with deduplication.');
    const s = session;
    if (s.outbox) return s.outbox;
    try {return await runBatch(s);} catch (error) {s.paused = true; await rentalDeskQueue.put(s).catch(() => {}); session = null; throw error;}
  } finally {busy = false;}
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  let origin; try {origin = new URL(sender.tab?.url).origin;} catch {return false;}
  if (!deskOrigins.has(origin)) return false;
  // Lets the desk apply an updated extension from disk without opening chrome://extensions.
  if (message.action === 'reloadAgent') {respond({result: {reloading: true}}); setTimeout(() => chrome.runtime.reload(), 300); return false;}
  if (message.action === 'quiet') {setQuiet(message.on === true).then(result => respond({result})).catch(error => respond({error: error.message})); return true;}
  if (message.action === 'whatsappWho') {whatsappWho().then(result => respond({result})).catch(error => respond({error: error.message})); return true;}
  if (message.action === 'whatsappRead') {whatsappRead(message).then(result => respond({result})).catch(error => respond({error: error.message})); return true;}
  if (message.action === 'ping') {respond({ready: true, version: rentalDeskConfig.version, features: ['broad_search', 'batches', 'group_membership', 'saved_queue', 'group_keywords', 'post_keywords', 'fresh_days', 'whatsapp_groups']}); return false;}
  if (['collect', 'continue', 'ack', 'pause', 'discoverGroups', 'ackDiscovery'].includes(message.action) && !/^[a-f0-9]{32}$/.test(message.scope || '')) {
    respond({error: 'Refresh the staging page to activate the acknowledged queue protocol before collecting.'}); return false;
  }
  if (['discoverGroups', 'inspectGroups', 'joinGroups'].includes(message.action)) {
    manageGroups(message, sender).then(result => respond({result})).catch(error => respond({error: error.message})); return true;
  }
  if (message.action === 'ackDiscovery') {
    acknowledgeDiscovery(message, sender).then(result => respond({result})).catch(error => respond({error: error.message})); return true;
  }
  if (!['collect', 'continue', 'cancel', 'ack', 'pause'].includes(message.action)) return false;
  handle(message, sender).then(result => respond({result})).catch(error => respond({error: error.message})); return true;
});
chrome.tabs.onRemoved?.addListener(id => {if (session?.owner === id) session.ownerGone = true;});

function validGroups(raw) {
  if (!Array.isArray(raw) || JSON.stringify(raw).length > 1024 * 1024) throw new Error('Keep a group batch under 1 MB.');
  return raw.map(group => {const url = new URL(group.url); if (url.username || url.password || url.origin !== 'https://www.facebook.com' || !/^\/groups\/[\w.-]+\/?$/.test(url.pathname)) throw new Error('Use a Facebook group URL.');
    return {url: url.origin + url.pathname.replace(/\/$/, '') + '/', name: String(group.name || 'Selected rental group').slice(0, 160)};});
}
function discoveryKey(message, sender) {return rentalDeskQueue.key(message.location, /^[a-f0-9]{32}$/.test(message.scope || '') ? message.scope : 'tab-' + sender.tab.id, 'groups');}
async function acknowledgeDiscovery(message, sender) {
  const s = await rentalDeskQueue.get(discoveryKey(message, sender));
  if (!s || s.owner !== sender.tab.id || s.outbox?.batchId !== message.batchId) throw new Error('The discovery acknowledgement does not belong to this batch.');
  const result = s.outbox; s.outbox = null;
  if (result.done && !result.resumable) {await chrome.tabs.remove(s.tabId).catch(() => {}); await rentalDeskQueue.remove(s.key);}
  else await rentalDeskQueue.put(s);
  return {acknowledged: true};
}
async function discoverAllGroups(message, sender) {
  const key = discoveryKey(message, sender), keywords = Array.isArray(message.keywords) ? message.keywords.slice(0, 10).map(String) : [], plan = rentalDeskPlan.create(message.location, keywords);
  let s = await rentalDeskQueue.get(key);
  if (s && JSON.stringify(s.keywords || []) !== JSON.stringify(keywords)) {if (s.tabId) await chrome.tabs.remove(s.tabId).catch(() => {}); await rentalDeskQueue.remove(key); s = null;}
  if (s && s.owner !== sender.tab.id && !s.paused && Date.now() - s.savedAt < 120000 && await chrome.tabs.get(s.owner).catch(() => null)) throw new Error('Another staging tab is discovering groups for this area.');
  if (!s) {
    s = {key, owner: sender.tab.id, tabId: (await chrome.tabs.create({url: 'https://www.facebook.com/', active: false})).id, queue: plan.routes.filter(r=>r.type === 'group_discovery'), seen: new Set(), pending: plan.seeds, current: null, startedAt: Date.now(), total: 0, keywords};
    for (const group of plan.seeds) s.seen.add(group.url);
  }
  s.owner = sender.tab.id;
  if (s.outbox) return s.outbox;
  if (s.paused) {s.startedAt = Date.now(); s.paused = false;}
  const existing = await chrome.tabs.get(s.tabId).catch(() => null);
  if (!existing || s.current && existing.url !== (s.current.loadedUrl || s.current.route.url)) {
    if (existing) await chrome.tabs.remove(s.tabId).catch(() => {});
    s.tabId = (await chrome.tabs.create({url: 'https://www.facebook.com/', active: false})).id;
    if (s.current) {s.current.replayRemaining = s.current.scrolls; s.current.scrolls = 0; s.current.loaded = false; s.current.unchanged = 0;}
  }
  let blocked = '', deadline = Date.now() + 35000;
  while (Date.now() < deadline && Date.now() - s.startedAt < rentalDeskPlan.limits.milliseconds && s.pending.length < 80) {
    if (!s.current) {const route = s.queue.shift(); if (!route) break; s.current = {route, loaded: false, seen: new Set(), unchanged: 0, scrolls: 0};}
    const c = s.current, route = {...c.route, includePrivate: true};
    let found;
    if (!c.loaded) {found = await load(s.tabId, route); c.loaded = true; c.loadedUrl = (await chrome.tabs.get(s.tabId)).url;}
    else {await chrome.scripting.executeScript({target: {tabId: s.tabId}, func: () => window.scrollBy(0, innerHeight)}); await pause(1200); c.scrolls++; if (c.replayRemaining > 0) c.replayRemaining--; found = await extract(s.tabId, route);}
    if (stopped(found.status)) {blocked = found.message || found.status; break;}
    if (found.status !== 'ok') {blocked = found.message || 'Group search did not render. Continue after checking Facebook.'; break;}
    let added = 0;
    for (const group of found.groups || []) {
      if (!c.seen.has(group.url)) {c.seen.add(group.url); added++;}
      if (s.seen.has(group.url) || !rentalDeskPlan.matches(group.name, message.location, s.keywords || keywords)) continue;
      s.seen.add(group.url); s.pending.push(group); s.total++;
    }
    c.unchanged = added ? 0 : c.unchanged + 1;
    if (!c.replayRemaining && c.unchanged >= 3) s.current = null;
  }
  const groups = s.pending.splice(0, 100), exhausted = !s.current && !s.queue.length && !s.pending.length;
  const limited = Date.now() - s.startedAt >= rentalDeskPlan.limits.milliseconds;
  s.outbox = {groups, batchId: crypto.randomUUID(), done: exhausted || limited || Boolean(blocked), resumable: !exhausted && (limited || Boolean(blocked)), blocked: Boolean(blocked), message: blocked || (limited ? 'Group discovery paused with saved progress. Continue discovery to check remaining results.' : ''), total: s.seen.size};
  s.paused = s.outbox.done; await rentalDeskQueue.put(s); return s.outbox;
}
async function manageGroups(message, sender = {tab: {id: 0}}) {
  if (busy || session || groupBusy) throw new Error('Finish the current browser collection before managing group membership.');
  if (message.action === 'joinGroups' && message.confirmJoin !== true) throw new Error('Select the groups and explicitly request joining them first.');
  const groups = message.action === 'discoverGroups' ? [] : validGroups(message.groups);
  if (groups.length > 3) throw new Error('Manage at most three groups per browser batch.');
  groupBusy = true; busyAt = Date.now(); let tab, keepOpen = false;
  try {
    if (message.action === 'discoverGroups') return await discoverAllGroups(message, sender);
    tab = await chrome.tabs.create({url: 'https://www.facebook.com/', active: false});
    const observations = new Map();
    {
      for (const group of groups) {
        let status = await load(tab.id, {url: group.url, mode: 'membership'});
        if (message.action === 'joinGroups' && status.membership === 'not_joined') {
          const clicked = await chrome.scripting.executeScript({target: {tabId: tab.id}, func: rentalDeskGroup, args: [{join: true}]});
          status = clicked[0]?.result || {status: 'unavailable'};
          for (let attempt = 0; status.status === 'join_clicked' || status.membership === 'not_joined' || status.membership === 'unknown'; attempt++) {
            if (attempt >= 6) break;
            await pause(1000); status = await extract(tab.id, {mode: 'membership'});
          }
        }
        observations.set(group.url, {...group, ...status, url: group.url, membership: status.membership || 'unknown'});
        if (status.status === 'questions_required') {keepOpen = true; await chrome.tabs.update(tab.id, {active: true}); break;}
        if (stopped(status.status)) break;
        await pause(2000);
      }
    }
    return {groups: [...observations.values()], requiresAction: keepOpen, ...(keepOpen ? {tabId: tab.id} : {})};
  } finally {if (tab && !keepOpen) await chrome.tabs.remove(tab.id).catch(() => {}); groupBusy = false;}
}

// After an install or update, desk tabs that were already open still run the old bridge, which throws
// "Extension context invalidated". Put the new bridge into those tabs; the desk then sees the new version and refreshes itself.
chrome.runtime.onInstalled.addListener(async () => {
  try {
    const tabs = await chrome.tabs.query({url: rentalDeskConfig.deskOrigins.map(o => o + '/*')});
    for (const t of tabs) await chrome.scripting.executeScript({target: {tabId: t.id}, files: ['config.js', 'bridge.js']}).catch(() => {});
  } catch (e) {}
});

// Quiet mode (0.4.9): while the desk's twice-daily auto-run collects, extensions that are known to crash Chrome are switched
// off and switched back on afterwards. Careerflow's job-site tracker made Chrome abort itself in 61 of 72 crash reports
// (Nov-Dec 2026), taking the desk tab and the run with it. Only extensions this one switched off are switched back on.
// If the desk never says "done" (tab closed, Chrome crashed), an alarm turns them back on after 45 minutes, and so does a restart.
const QUIET_NAMES = [/careerflow/i];
async function setQuiet(on) {
  const {quietIds = []} = await chrome.storage.local.get('quietIds');
  if (on) {
    const all = await chrome.management.getAll();
    const ids = all.filter(x => x.id !== chrome.runtime.id && x.enabled && x.type === 'extension' && QUIET_NAMES.some(r => r.test(x.name))).map(x => x.id);
    for (const id of ids) await chrome.management.setEnabled(id, false).catch(() => {});
    const keep = [...new Set([...quietIds, ...ids])];
    await chrome.storage.local.set({quietIds: keep});
    await chrome.alarms.create('quietRestore', {delayInMinutes: 45});
    return {off: keep.length};
  }
  for (const id of quietIds) await chrome.management.setEnabled(id, true).catch(() => {});
  await chrome.storage.local.set({quietIds: []});
  await chrome.alarms.clear('quietRestore');
  return {on: quietIds.length};
}
chrome.alarms.onAlarm.addListener(a => {if (a.name === 'quietRestore') setQuiet(false).catch(() => {});});
chrome.runtime.onStartup.addListener(() => {setQuiet(false).catch(() => {});});

// WhatsApp Web group reading (0.5.0). Reuses an open WhatsApp Web tab (WhatsApp allows only one), or opens one in the background.
// The desk sends the exact group names; whatsapp.js only reads a chat whose header matches one of them exactly.
let waBusy = false;
// 0.5.2: the phone number WhatsApp Web is linked to, read from WhatsApp Web's own storage ("last-wid-md" = "<number>:<device>@c.us").
// Only the number is read; nothing is opened or changed.
async function waLinkedNumber(tabId) {
  const [r] = await chrome.scripting.executeScript({target: {tabId}, func: () => {try {const v = localStorage.getItem('last-wid-md') || localStorage.getItem('last-wid') || ''; const m = /(\d{8,15})/.exec(String(v).replace(/"/g, '')); return m ? m[1] : '';} catch (e) {return '';}}}).catch(() => [{}]);
  return r?.result || '';
}
async function waPickTab() {
  const waTabs = await chrome.tabs.query({url: 'https://web.whatsapp.com/*'}); let tab = null;
  for (const t of waTabs) {const [r] = await chrome.scripting.executeScript({target: {tabId: t.id}, func: () => !!document.querySelector('#pane-side')}).catch(() => [{}]); if (r?.result) {tab = t; break;}}
  return {tab: tab || waTabs[0] || null, count: waTabs.length};
}
async function whatsappWho() {
  const {tab, count} = await waPickTab();
  if (!tab) return {open: false, tabs: 0, me: ''};
  return {open: true, tabs: count, me: await waLinkedNumber(tab.id)};
}
async function whatsappRead(message) {
  const groups = (Array.isArray(message.groups) ? message.groups : []).map(g => String(g || '').trim()).filter(Boolean).slice(0, 12);
  if (!groups.length) throw new Error('No WhatsApp groups given.');
  if (waBusy) throw new Error('WhatsApp reading is already running.');
  waBusy = true;
  try {
    // 0.5.1: WhatsApp Web works in one tab at a time; with several open, use the one that shows the chat list.
    const waTabs = await chrome.tabs.query({url: 'https://web.whatsapp.com/*'}); let tab = waTabs[0], created = false;
    for (const t of waTabs) {const [r] = await chrome.scripting.executeScript({target: {tabId: t.id}, func: () => !!document.querySelector('#pane-side')}).catch(() => [{}]); if (r?.result) {tab = t; break;}}
    if (!tab) {tab = await chrome.tabs.create({url: 'https://web.whatsapp.com/', active: false}); created = true;}
    for (let i = 0; i < 60; i++) {const t = await chrome.tabs.get(tab.id); if (t.status === 'complete') break; await pause(1000);}
    const me = await waLinkedNumber(tab.id);
    // The desk can say which number this account must be; if WhatsApp Web is linked to another one, read nothing.
    const want = String(message.phone || '').replace(/\D/g, '').slice(-10);
    if (want && me && me.slice(-10) !== want) return {groups: [], created, me, wrongNumber: true};
    const sinceMs = Date.now() - 7 * 864e5; // first read of a group goes back 7 days; later reads start where the last one ended
    const out = [];
    for (const group of groups) {
      try {
        const [r] = await chrome.scripting.executeScript({target: {tabId: tab.id}, func: rentalDeskWhatsApp, args: [{group, sinceMs: Number((message.since || {})[group]) || sinceMs}]});
        out.push({group, ...(r?.result || {status: 'no_result', messages: []})});
        if (['login_required', 'not_loaded'].includes(r?.result?.status)) break;
      } catch (e) {out.push({group, status: 'error', error: String(e.message || e).slice(0, 200), messages: []});}
      await pause(1500);
    }
    return {groups: out, created, me};
  } finally {waBusy = false;}
}
