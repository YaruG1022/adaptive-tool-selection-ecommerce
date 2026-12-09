(() => {
  'use strict';

  async function request(path = '', options) {
    const response = await fetch(`/api/runs${path}`, {
      cache: 'no-store',
      ...options,
      headers: { Accept: 'application/json', ...options?.headers },
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload) {
      throw new Error(payload?.error || `Run service returned HTTP ${response.status}.`);
    }
    return payload;
  }

  globalThis.LittleSignalWeb = Object.freeze({
    isAvailable: ['http:', 'https:'].includes(location.protocol),
    list: () => request(),
    start: payload => request('', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
    get: id => request(`/${encodeURIComponent(id)}`),
    events: (id, after = 0) => request(`/${encodeURIComponent(id)}/events?after=${encodeURIComponent(after)}`),
  });
})();
