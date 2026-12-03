// Frontend API client. Talks only to our own server routes — never to Google directly, never with a key.
async function get(path, params) {
  const url = new URL(path, location.origin);
  for (const [k, v] of Object.entries(params || {})) if (v != null && v !== '') url.searchParams.set(k, v);
  let res;
  try { res = await fetch(url); } catch { throw { code: 'OFFLINE', message: 'Could not reach the STAYSCOUT server. Check your connection.' }; }
  let body = null; try { body = await res.json(); } catch { }
  if (!res.ok) throw body?.error || { code: `HTTP_${res.status}`, message: `Request failed (${res.status}).` };
  return body;
}

export const getHealth = () => get('/api/health').catch(() => ({ mode: 'demo', keyConfigured: false, offline: true }));
export const searchHotels = (q, { pageToken, demo } = {}) => get('/api/hotels/search', { q, pageToken, mode: demo ? 'demo' : undefined });
export const getHotel = id => get('/api/hotels/details', { id }).then(r => r.hotel);
