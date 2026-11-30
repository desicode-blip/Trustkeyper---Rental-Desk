/* Normal group membership controls only. Questions/rules always stay with the user. */
function rentalDeskGroup({join = false} = {}) {
  const clean = value => String(value || '').replace(/[\u034f\u200b-\u200f\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const body = document.body?.innerText || '', path = location.pathname.match(/^\/groups\/[\w.-]+/);
  if (/\/checkpoint|\/login/.test(location.pathname) || document.querySelector('input[type="password"]')) return {status: 'login_required', membership: 'login_required', message: 'Sign in to Facebook in this profile.'};
  if (/verify you are human|confirm you.re not a robot|temporarily blocked|security check/i.test(body.slice(0, 4000))) return {status: 'access_blocked', membership: 'access_blocked', message: 'Facebook requires an access check. No further requests were submitted.'};
  if (!path) return {status: 'unavailable', membership: 'unavailable', message: 'The requested Facebook group did not open.'};
  const shown = node => node.getClientRects().length && !node.closest('[aria-hidden="true"],[hidden],[inert]') && getComputedStyle(node).visibility !== 'hidden';
  const groupHeading = [...document.querySelectorAll('h1')].find(h => shown(h) && !h.closest('[role="dialog"]'));
  const name = clean(groupHeading?.innerText), url = 'https://www.facebook.com' + path[0] + '/';
  const visibility = /\bPrivate group\b/i.test(body.slice(0, 5000)) ? 'private' : /\bPublic group\b/i.test(body.slice(0, 5000)) ? 'public' : 'unknown';
  const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter(shown);
  if (dialogs.some(d => /membership questions|answer.{0,30}questions|group rules|agree.{0,40}rules|request to join/i.test(d.innerText) && (d.querySelector('input,textarea,[role="checkbox"]') || /questions|rules/i.test(d.innerText)))) {
    return {status: 'questions_required', membership: 'questions_required', url, name, visibility, message: 'Complete the membership questions or group rules yourself in Facebook, then check membership again.'};
  }
  if (dialogs.length) return {status: 'questions_required', membership: 'questions_required', url, name, visibility, message: 'Complete or close the Facebook dialog yourself, then check membership again.'};
  const buttons = root => [...root.querySelectorAll('[role="button"],button')].filter(shown);
  const label = b => clean(b.getAttribute('aria-label') || b.innerText);
  const isMembership = b => /^(?:Join(?: Group)?|Joined|Member|Cancel request|Cancel request to join|Requested|Request sent|Pending)$/i.test(label(b));
  let header = null;
  // Real Facebook headers can place the membership row eight or more wrappers above h1.
  // Stop before entering the feed; a recommended group's Join button is not this group's.
  for (let node = groupHeading, depth = 0; node && depth < 16; node = node.parentElement, depth++) {
    if (node.querySelector('[data-ad-rendering-role="story_message"],[role="feed"]')) break;
    if (buttons(node).some(isMembership)) {header = node; break;}
  }
  const controls = header ? buttons(header).filter(isMembership) : [];
  let membership = controls.some(b => /^(?:Joined|Member)$/i.test(label(b))) ? 'member'
    : controls.some(b => /^(?:Cancel request|Cancel request to join|Requested|Request sent|Pending)$/i.test(label(b))) ? 'pending'
      : controls.some(b => /^Join(?: Group)?$/i.test(label(b))) ? 'not_joined' : 'unknown';
  if (!name || visibility === 'unknown') return {status: 'loading', membership, url, name, visibility};
  if (join && membership === 'not_joined') {
    controls.find(b => /^Join(?: Group)?$/i.test(label(b))).click();
    return {status: 'join_clicked', membership: 'unknown', url, name, visibility};
  }
  return {status: membership, membership, url, name, visibility, ...(membership === 'unknown' ? {message: 'The group header rendered, but its membership controls could not be identified. No join request was submitted.'} : {})};
}
if (typeof module !== 'undefined') module.exports = {rentalDeskGroup};
else globalThis.rentalDeskGroup = rentalDeskGroup;
