// WhatsApp Web group reader (0.5.0). Runs inside web.whatsapp.com, injected by background.js.
// Safety, enforced in code (Aman, 29 Dec 2026, after GPT kept opening private chats):
// - only a chat whose header title is EXACTLY the requested group name is read;
// - any other chat that opens is closed at once and nothing in it is read;
// - read only: it never types in the message box, never sends, reacts, joins or leaves.
// Returns {status, messages: [{id, pre, text}]} for messages newer than sinceMs.
async function rentalDeskWhatsApp({group, sinceMs, maxScrolls = 30}) {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const norm = s => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const want = norm(group);
  const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true}));
  const side = () => document.querySelector('#pane-side');
  for (let i = 0; i < 45 && !side(); i++) await sleep(1000);
  if (!side()) return {status: document.querySelector('canvas[aria-label], [data-ref]') ? 'login_required' : 'not_loaded', messages: []};

  const headerTitle = () => {
    const h = document.querySelector('#main header'); if (!h) return '';
    const t = h.querySelector('span[title]') || h.querySelector('[dir="auto"]');
    return t ? (t.getAttribute('title') || t.textContent) : '';
  };
  const rowFor = () => [...side().querySelectorAll('span[title]')].find(s => norm(s.getAttribute('title')) === want);
  const open = el => {
    const row = el.closest('[role="listitem"], [role="row"], [tabindex]') || el;
    for (const type of ['mousedown', 'mouseup', 'click']) row.dispatchEvent(new MouseEvent(type, {bubbles: true, cancelable: true, view: window}));
  };

  let found = norm(headerTitle()) === want;
  if (!found) {
    let el = rowFor();
    if (!el) {
      // Search by the exact group title. Only the chat list's title spans are matched; message previews are never clicked.
      const box = document.querySelector('#side [contenteditable="true"]');
      if (!box) return {status: 'no_search_box', messages: []};
      box.focus(); document.execCommand('selectAll', false); document.execCommand('insertText', false, group);
      for (let i = 0; i < 8 && !(el = rowFor()); i++) await sleep(700);
    }
    if (!el) {escape(); return {status: 'group_not_found', messages: []};}
    open(el);
    for (let i = 0; i < 10 && !found; i++) {await sleep(600); found = norm(headerTitle()) === want;}
  }
  if (!found) {
    // A different chat opened: close it and read nothing.
    escape(); await sleep(300); escape();
    return {status: headerTitle() ? 'wrong_chat_closed' : 'did_not_open', messages: []};
  }

  // Read the open group. data-pre-plain-text looks like "[10:32 am, 28/12/2026] Name or +91 …: ".
  const when = pre => {
    const m = /\[([^\]]+)\]/.exec(pre || ''); if (!m) return 0;
    const [time, date] = m[1].split(',').map(s => s.trim());
    const d = /(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/.exec(date || ''); if (!d) return 0;
    const t = /(\d{1,2}):(\d{2})\s*([ap]\.?m\.?)?/i.exec(time || '') || [];
    let h = Number(t[1] || 0); const pm = /p/i.test(t[3] || ''); if (t[3]) h = (h % 12) + (pm ? 12 : 0);
    const y = Number(d[3]) < 100 ? 2000 + Number(d[3]) : Number(d[3]);
    return new Date(y, Number(d[2]) - 1, Number(d[1]), h, Number(t[2] || 0)).getTime(); // day/month order (India)
  };
  const read = () => [...document.querySelectorAll('#main [data-pre-plain-text]')].map(el => {
    const row = el.closest('[data-id]');
    const textEl = el.querySelector('.selectable-text') || el;
    return {id: row?.getAttribute('data-id') || '', pre: el.getAttribute('data-pre-plain-text') || '', text: (textEl.innerText || '').slice(0, 3000)};
  });
  const scroller = () => {
    let el = document.querySelector('#main [data-pre-plain-text]');
    while (el && el !== document.body) {if (el.scrollHeight > el.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el; el = el.parentElement;}
    return null;
  };
  await sleep(1200);
  for (let i = 0; i < maxScrolls; i++) {
    if (norm(headerTitle()) !== want) {escape(); return {status: 'chat_changed', messages: []};}
    const msgs = read(); const oldest = Math.min(...msgs.map(m => when(m.pre)).filter(Boolean));
    if (!msgs.length || (oldest && oldest < sinceMs)) break;
    const sc = scroller(); if (!sc) break;
    const before = sc.scrollHeight; sc.scrollTop = 0; await sleep(1500);
    if (sc.scrollHeight === before) {await sleep(1500); if (sc.scrollHeight === before) break;}
  }
  if (norm(headerTitle()) !== want) {escape(); return {status: 'chat_changed', messages: []};}
  const seen = new Set();
  const messages = read().filter(m => {const t = when(m.pre); if (!t || t < sinceMs || !m.text.trim()) return false; const k = m.id || m.pre + m.text.slice(0, 40); if (seen.has(k)) return false; seen.add(k); m.at = t; return true;});
  // Leave the chat list as it was: clear the search box (never the message box).
  const box = document.querySelector('#side [contenteditable="true"]');
  if (box && box.textContent) {box.focus(); document.execCommand('selectAll', false); document.execCommand('delete', false);}
  return {status: 'ok', messages};
}
