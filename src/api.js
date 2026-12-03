// Frontend data layer. Three sources, chosen automatically:
//  • Google Places API (New) — when our server is running with GOOGLE_MAPS_API_KEY (key stays on the server)
//  • OpenStreetMap — free live data, called directly from the browser (no key needed)
//  • Demo — fictional sample hotels
import { osmSearch, osmDetails } from './osm.js';
import { demoSearch, demoDetails } from '../lib/demo.js';

async function get(path, params) {
  const url = new URL(path, location.href);
  for (const [k, v] of Object.entries(params || {})) if (v != null && v !== '') url.searchParams.set(k, v);
  let res;
  try { res = await fetch(url); } catch { throw { code: 'OFFLINE', message: 'Could not reach the STAYSCOUT server. Check your connection.' }; }
  let body = null; try { body = await res.json(); } catch { }
  if (!res.ok) throw body?.error || { code: `HTTP_${res.status}`, message: `Request failed (${res.status}).` };
  return body;
}

export async function getHealth() {
  try {
    const h = await get('api/health');
    if (h && h.mode === 'live') return { provider: 'google', server: true };
    return { provider: 'osm', server: true, keyConfigured: !!h?.keyConfigured };
  } catch { return { provider: 'osm', server: false }; }
}

export function searchHotels(q, { pageToken, demo, provider, onUpdate, point }) {
  if (demo) { const query = q.trim(); if (query.length < 2) return Promise.reject({ code: 'BAD_QUERY', message: 'Enter a destination between 2 and 80 characters.' }); return Promise.resolve({ mode: 'demo', ...demoSearch({ query, pageToken }) }); }
  if (provider === 'google') return get('api/hotels/search', { q, pageToken });
  return osmSearch(q, Number(pageToken) || 0, onUpdate, point);
}

export function getHotel(id) {
  if (id.startsWith('demo-')) { const h = demoDetails(id); return h ? Promise.resolve(h) : Promise.reject({ code: 'NOT_FOUND', message: 'Hotel not found.' }); }
  if (id.startsWith('osm-')) return osmDetails(id);
  return get('api/hotels/details', { id }).then(r => r.hotel);
}
