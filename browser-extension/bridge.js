/* No Firebase tokens, cookies or passwords cross this bridge. */
(() => {
  const channel = 'rentaldesk-browser-agent-v1';
  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin || event.data?.channel !== channel || event.data.direction !== 'request') return;
    const {id, action, location: area, sessionId, groups, confirmJoin, scope, batchId, daily, restart, keywords} = event.data;
    if (!/^[\w-]{16,80}$/.test(id || '') || !['ping', 'collect', 'continue', 'cancel', 'ack', 'pause', 'ackDiscovery', 'discoverGroups', 'inspectGroups', 'joinGroups'].includes(action)) return;
    chrome.runtime.sendMessage({action, location: area, sessionId, groups, confirmJoin, scope, batchId, daily, restart, keywords}, response => {
      const error = chrome.runtime.lastError;
      window.postMessage({channel, direction: 'response', id, ...(error ? {error: error.message} : response)}, location.origin);
    });
  });
  window.postMessage({channel, direction: 'ready', version: rentalDeskConfig.version}, location.origin);
})();
