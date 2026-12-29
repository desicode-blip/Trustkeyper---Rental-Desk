/* No Firebase tokens, cookies or passwords cross this bridge. */
(() => {
  const channel = 'rentaldesk-browser-agent-v1';
  const me = rentalDeskConfig.version; window.__rdBridge = me;
  window.addEventListener('message', event => {
    if (window.__rdBridge !== me) return; // a newer bridge was injected after an update
    if (event.source !== window || event.origin !== location.origin || event.data?.channel !== channel || event.data.direction !== 'request') return;
    const {id, action, location: area, sessionId, groups, confirmJoin, scope, batchId, daily, restart, keywords, maxAgeDays, on, since, phone} = event.data;
    if (!/^[\w-]{16,80}$/.test(id || '') || !['ping', 'collect', 'continue', 'cancel', 'ack', 'pause', 'ackDiscovery', 'discoverGroups', 'inspectGroups', 'joinGroups', 'reloadAgent', 'quiet', 'whatsappWho', 'whatsappRead'].includes(action)) return;
    // After the extension is reloaded, this old page script loses its connection; tell the page instead of throwing.
    const stale = () => window.postMessage({channel, direction: 'response', id, error: 'EXTENSION_RELOADED: The browser agent was updated. Refresh this page.'}, location.origin);
    if (!chrome.runtime?.id) {stale(); return;}
    try {
    chrome.runtime.sendMessage({action, location: area, sessionId, groups, confirmJoin, scope, batchId, daily, restart, keywords, maxAgeDays, on, since, phone}, response => {
      const error = chrome.runtime.lastError;
      window.postMessage({channel, direction: 'response', id, ...(error ? {error: error.message} : response)}, location.origin);
    });
    } catch (err) {stale();}
  });
  window.postMessage({channel, direction: 'ready', version: rentalDeskConfig.version}, location.origin);
})();
