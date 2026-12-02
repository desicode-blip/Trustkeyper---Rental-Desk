/* Rendered rental content; selected member groups require prior membership checks. */
function rentalDeskExpand() {
  let expanded = 0;
  for (const message of document.querySelectorAll('[data-ad-rendering-role="story_message"], [data-ad-preview="message"], [data-ad-comet-preview="message"]')) {
    if (!message.getClientRects().length) continue;
    for (const button of message.querySelectorAll('[role="button"], button')) {
      if (expanded >= 12) return expanded;
      if (button.getClientRects().length && /^see more$/i.test(button.innerText.trim())) {button.click(); expanded++;}
    }
  }
  return expanded;
}
function rentalDeskExtract({mode, publicOnly = false, includePrivate = false, allowMember = false}) {
  const clean = value => String(value || '').replace(/[\u034f\u200b-\u200f\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const shown = node => Boolean(node && node.getClientRects().length);
  const body = document.body?.innerText || '';
  if (/\/checkpoint|\/login/.test(location.pathname) || document.querySelector('input[type="password"]')) return {status: 'login_required', message: 'Log in to Facebook in this Chrome profile, then search again.'};
  if (/verify you are human|confirm you.re not a robot|temporarily blocked|security check/i.test(body.slice(0, 4000))) return {status: 'access_blocked', message: 'Facebook requires an access check. Collection stopped.'};
  if (mode !== 'groups' && !publicOnly && !allowMember && /\bPrivate group\b/i.test(body.slice(0, 5000)) && !/\bPublic group\b/i.test(body.slice(0, 5000))) return {status: 'private_group', message: 'Select this group and confirm membership before collecting its rental posts.'};
  if (mode === 'visibility') {
    const header = body.slice(0, 5000);
    if (/\bPrivate group\b/i.test(header)) return {status: 'private_group', message: 'This collector only reads public groups.'};
    return /\bPublic group\b/i.test(header) ? {status: 'public'} : {status: 'loading'};
  }
  if (mode === 'groups') {
    const groups = new Map();
    for (const a of document.querySelectorAll('a[href*="/groups/"]')) {
      if (!shown(a)) continue;
      const u = new URL(a.href);
      if (u.origin !== 'https://www.facebook.com' || !/^\/groups\/[\w.-]+\/?$/.test(u.pathname)) continue;
      const name = clean(a.innerText || a.getAttribute('aria-label') || a.querySelector('img')?.alt).replace(/^Profile photo of /i, '');
      let card = a;
      for (let i = 0; card && i < 6 && !/(?:Public|Private)\s*·/.test(card.innerText); i++) {
        card = card.parentElement;
        if (card && new Set([...card.querySelectorAll('a[href*="/groups/"]')].map(link => new URL(link.href).pathname.match(/^\/groups\/[^/]+/)?.[0]).filter(Boolean)).size > 1) {card = null; break;}
      }
      const visibility = card && /Public\s*·/.test(card.innerText) ? 'public' : card && /Private\s*·/.test(card.innerText) ? 'private' : 'unknown';
      if (name && card && (visibility === 'public' || includePrivate && visibility === 'private')) groups.set(u.origin + u.pathname.replace(/\/$/, '') + '/', {url: u.origin + u.pathname.replace(/\/$/, '') + '/', name, visibility, membership: 'unknown'});
    }
    return {status: 'ok', groups: [...groups.values()].slice(-50)};
  }
  const posts = [], visibleTokens = [], seen = new Set(); let unlinkedPosts = 0, nonPublicPosts = 0, renderedMessages = 0;
  for (const message of document.querySelectorAll('[data-ad-rendering-role="story_message"], [data-ad-preview="message"], [data-ad-comet-preview="message"]')) {
    if (!shown(message)) continue;
    renderedMessages++;
    let root = message;
    for (let i = 0; root && i < 15 && !root.querySelector('[data-ad-rendering-role="comment_button"], [aria-label^="Comment on"]'); i++) root = root.parentElement;
    if (!root || root.querySelectorAll('[data-ad-rendering-role="comment_button"], [aria-label^="Comment on"]').length > 2) continue;
    const publicMarker = [...root.querySelectorAll('[title], [aria-label], svg title')].some(n => /^Shared with Public(?: group)?$/i.test(clean(n.getAttribute('title') || n.getAttribute('aria-label') || n.textContent)));
    if (publicOnly && !publicMarker) {nonPublicPosts++; continue;}
    const text = clean(message.innerText).replace(/\bSee more\s*$/i, '');
    if (text.length < 15) continue;
    let token = 2166136261; for (const character of text) token = Math.imul(token ^ character.charCodeAt(0), 16777619);
    visibleTokens.push((token >>> 0).toString(16) + ':' + text.length);
    const anchors = [...root.querySelectorAll('a[href]')];
    const links = anchors.map(a => {try {return new URL(a.href);} catch {return null;}}).filter(Boolean);
    const groupLink = anchors.find(a => a.hostname === 'www.facebook.com' && /^\/groups\/[\w.-]+\/?$/.test(new URL(a.href).pathname));
    const groupPath = groupLink ? new URL(groupLink.href).pathname : location.pathname.match(/^\/groups\/[^/]+/)?.[0];
    let permalink = links.find(u => u.hostname === 'www.facebook.com' && (/\/groups\/[^/]+\/(?:posts|permalink)\/\d+/.test(u.pathname) || /^\/[\w.-]+\/posts\/[\w-]+\/?$/.test(u.pathname) || /\/(?:permalink|story)\.php$/.test(u.pathname) && u.searchParams.has('story_fbid')));
    if (!permalink) {
      const photo = links.find(u => u.hostname === 'www.facebook.com' && /^pcb\.\d+$/.test(u.searchParams.get('set') || ''));
      if (photo && groupPath) permalink = new URL(`https://www.facebook.com${groupPath.replace(/\/$/, '')}/posts/${photo.searchParams.get('set').slice(4)}/`);
    }
    if (!permalink) {unlinkedPosts++; continue;}
    for (const key of [...permalink.searchParams.keys()]) if (!['story_fbid', 'id'].includes(key)) permalink.searchParams.delete(key);
    permalink.hash = '';
    if (seen.has(permalink.href)) continue;
    seen.add(permalink.href);
    const images = [...root.querySelectorAll('img[src]')].filter(img => {try {return shown(img) && img.width >= 120 && /\.fbcdn\.net$/.test(new URL(img.src).hostname);} catch {return false;}}).slice(0, 5).map(img => img.src);
    const rawDate = root.querySelector('time[datetime]')?.getAttribute('datetime');
    let listedAt = rawDate && /^\d{4}-\d{2}-\d{2}(?:T.*(?:Z|[+-]\d{2}:\d{2}))?$/.test(rawDate) ? rawDate : null;
    // Facebook usually shows the post time as short text ("5h", "2d", "Yesterday at 4:10 PM", "28 November"). Turn it into a date.
    if (!listedAt) {
      const now = new Date(), MON = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
      const labels = [...root.querySelectorAll('a[href], span[aria-label], abbr')].slice(0, 40).map(x => (x.getAttribute('aria-label') || x.textContent || '').trim()).filter(t => t && t.length <= 40);
      for (const t0 of labels) {
        const t = t0.toLowerCase().replace(/\s+/g, ' ');
        let d = null, m;
        if (/^(just now|now)$/.test(t)) d = now;
        else if ((m = t.match(/^(\d{1,2})\s?(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|y|yr|yrs|year|years)( ago)?$/))) {
          const n = +m[1], u = m[2][0], ms = {m: 60e3, h: 36e5, d: 864e5, w: 6048e5, y: 31536e6}[u];
          d = new Date(now - n * ms);
        } else if (/^yesterday/.test(t)) d = new Date(now - 864e5);
        else if ((m = t.match(/^(\d{1,2}) ([a-z]{3})[a-z]*(?: (\d{4}))?/)) && MON.includes(m[2])) d = new Date(+(m[3] || now.getFullYear()), MON.indexOf(m[2]), +m[1], 12);
        else if ((m = t.match(/^([a-z]{3})[a-z]* (\d{1,2})(?:,? (\d{4}))?/)) && MON.includes(m[1])) d = new Date(+(m[3] || now.getFullYear()), MON.indexOf(m[1]), +m[2], 12);
        if (d && !isNaN(d)) {if (d > now) d.setFullYear(d.getFullYear() - 1); listedAt = d.toISOString(); break;}
      }
    }
    posts.push({sourceUrl: permalink.href, text: text.slice(0, 5000), sourceImageReferences: images, listedAt,
      ...(groupPath ? {groupUrl: 'https://www.facebook.com' + groupPath.replace(/\/$/, '') + '/', groupName: clean(groupLink?.innerText).slice(0, 160)} : {}),
      ...(publicOnly ? {visibility: 'public', contextUrl: location.href} : {})});
  }
  return {status: 'ok', posts: posts.slice(-40), visibleTokens: visibleTokens.slice(-50), renderedMessages, unlinkedPosts, nonPublicPosts};
}
if (typeof module !== 'undefined') module.exports = {rentalDeskExtract, rentalDeskExpand};
else {globalThis.rentalDeskExtract = rentalDeskExtract; globalThis.rentalDeskExpand = rentalDeskExpand;}
