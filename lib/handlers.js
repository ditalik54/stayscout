// Framework-agnostic route handlers shared by the Vercel functions (api/) and the local server (server.mjs).
import { isLive, getApiKey, forceDemo } from './config.js';
import { searchHotels, getHotelDetails, getPhotoUri } from './hotels.js';
import { demoSearch, demoDetails } from './demo.js';
import { ApiError } from './places.js';

const json = (status, body, headers = {}) => ({ status, body, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
const useDemo = q => !isLive() || q.mode === 'demo';

// Per-instance rate limit: 120 API calls per minute per client.
const hits = new Map();
function limited(ip) {
  const now = Date.now(), w = hits.get(ip) || [];
  const recent = w.filter(t => now - t < 60_000); recent.push(now); hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > 120;
}

function fail(err) {
  if (err instanceof ApiError) {
    console.error(`[places] ${err.status} ${err.code}: ${err.message}`);
    return json(err.status, { error: { code: err.code, message: err.message, hint: err.hint || null } });
  }
  console.error('[places] unexpected', err);
  return json(500, { error: { code: 'INTERNAL', message: 'Something went wrong on the server.' } });
}

export function health() {
  return json(200, { mode: isLive() ? 'live' : 'demo', keyConfigured: getApiKey().length > 0, forcedDemo: forceDemo(), provider: 'Google Places API (New)' });
}

export async function search(q, ip) {
  if (limited(ip)) return json(429, { error: { code: 'RATE_LIMITED', message: 'Too many searches. Wait a minute and try again.' } });
  try {
    if (useDemo(q)) {
      const query = String(q.q || '').trim();
      if (query.length < 2) throw new ApiError(400, 'BAD_QUERY', 'Enter a destination between 2 and 80 characters.');
      return json(200, { mode: 'demo', ...demoSearch({ query, pageToken: q.pageToken }) });
    }
    return json(200, { mode: 'live', ...(await searchHotels({ query: q.q, pageToken: q.pageToken })) });
  } catch (e) { return fail(e); }
}

export async function details(q, ip) {
  if (limited(ip)) return json(429, { error: { code: 'RATE_LIMITED', message: 'Too many requests. Wait a minute and try again.' } });
  try {
    if (String(q.id || '').startsWith('demo-')) {
      const d = demoDetails(q.id);
      return d ? json(200, { mode: 'demo', hotel: d }) : json(404, { error: { code: 'NOT_FOUND', message: 'Hotel not found.' } });
    }
    if (!isLive()) return json(400, { error: { code: 'DEMO_MODE', message: 'Live hotel details need an API key.' } });
    return json(200, { mode: 'live', hotel: await getHotelDetails(q.id) });
  } catch (e) { return fail(e); }
}

// Redirects the browser to Google's short-lived photo URL, so the key is never exposed.
export async function photo(q, ip) {
  if (limited(ip)) return json(429, { error: { code: 'RATE_LIMITED', message: 'Too many requests.' } });
  try {
    if (!isLive()) return json(400, { error: { code: 'DEMO_MODE', message: 'Live photos need an API key.' } });
    const uri = await getPhotoUri(q.name, q.w);
    return { status: 302, body: null, headers: { Location: uri, 'Cache-Control': 'private, max-age=600' } };
  } catch (e) { return fail(e); }
}

// ---- Hotel prices (Xotelo). Also called from the GitHub Pages copy of the site, so it sends CORS headers
// for the allowed origins only (ALLOWED_ORIGINS, comma-separated; localhost is always allowed).
import { hotelPrices, PriceError, rapidKey } from './prices.js';
const ORIGINS = () => (process.env.ALLOWED_ORIGINS || 'https://ditalik54.github.io').split(',').map(s => s.trim()).filter(Boolean);
export function cors(origin) {
  const o = String(origin || '');
  const ok = ORIGINS().includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
  return ok ? { 'Access-Control-Allow-Origin': o, Vary: 'Origin' } : { Vary: 'Origin' };
}
const priceHits = new Map();
function priceLimited(ip) {
  const now = Date.now(), w = (priceHits.get(ip) || []).filter(t => now - t < 60_000); w.push(now); priceHits.set(ip, w);
  if (priceHits.size > 5000) priceHits.clear();
  return w.length > 30;
}
export async function prices(q, ip, origin) {
  const h = cors(origin);
  if (priceLimited(ip)) return json(429, { error: { code: 'RATE_LIMITED', message: 'Too many price requests. Wait a minute.' } }, h);
  try {
    return json(200, await hotelPrices(q), { ...h, 'Cache-Control': 'public, max-age=900' });
  } catch (e) {
    if (e instanceof PriceError) { console.error(`[prices] ${e.status} ${e.code}: ${e.message}`); return json(e.status, { error: { code: e.code, message: e.message } }, h); }
    console.error('[prices] unexpected', e);
    return json(500, { error: { code: 'INTERNAL', message: 'Something went wrong on the server.' } }, h);
  }
}
export function pricesHealth(origin) { return json(200, { prices: rapidKey() ? 'ready' : 'not-configured' }, cors(origin)); }
