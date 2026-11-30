/* Local work checkpoints and a single unacknowledged capture batch. No auth data. */
const rentalDeskQueue = (() => {
  const key = (area, scope, kind = 'scan') => 'rentaldesk:' + kind + ':' + scope + ':' + (area.key || JSON.stringify([area.stateCode, area.city, area.locality]).toLowerCase());
  const encode = state => JSON.stringify(state, (_key, value) => value instanceof Set ? {__set: [...value]} : value instanceof Map ? {__map: [...value]} : value);
  const decode = value => JSON.parse(value, (_key, item) => item?.__set ? new Set(item.__set) : item?.__map ? new Map(item.__map) : item);
  async function get(name) {const value = (await chrome.storage.local.get(name))[name]; return value ? decode(value) : null;}
  async function put(state) {
    state.savedAt = Date.now();
    await chrome.storage.local.set({[state.key]: encode(state)});
  }
  async function remove(name) {await chrome.storage.local.remove(name);}
  async function postKey(url) {const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url)); return [...new Uint8Array(bytes).slice(0, 16)].map(b=>b.toString(16).padStart(2, '0')).join('');}
  return {key, get, put, remove, postKey};
})();
