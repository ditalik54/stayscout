// Live hotel prices from Xotelo (rates collected from TripAdvisor's booking partners).
//  • /api/rates and /api/list on data.xotelo.com are free and need no key.
//  • Finding a city's TripAdvisor code needs Xotelo's search, which is only on RapidAPI
//    (free Basic plan, hard limit). It is called once per city and cached.
// The RapidAPI key lives only on the server (RAPIDAPI_KEY). Xotelo does not allow browser
// requests from other sites (no CORS), which is why this runs on the server.

const XOTELO = (process.env.XOTELO_BASE_URL || 'https://data.xotelo.com/api').replace(/\/$/, '');
const RAPID_HOST = process.env.XOTELO_RAPIDAPI_HOST || 'xotelo-hotel-prices.p.rapidapi.com';
const RAPID_BASE = (process.env.XOTELO_RAPIDAPI_BASE_URL || `https://${RAPID_HOST}`).replace(/\/$/, '');
export const rapidKey = () => (process.env.RAPIDAPI_KEY || '').trim();
export const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'CAD', 'AUD', 'JPY', 'CNY', 'INR', 'THB', 'BRL', 'HKD'];

export class PriceError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

// Small TTL cache (per server instance).
const store = new Map();
async function cached(key, ttlMs, fn) {
  const hit = store.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return hit.v;
  const v = await fn();
  if (store.size > 3000) store.clear();
  store.set(key, { t: Date.now(), v });
  return v;
}

async function getJson(url, headers = {}) {
  let res;
  try { res = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(12000) }); }
  catch (e) { throw new PriceError(504, 'PRICES_TIMEOUT', 'The price service did not answer in time.'); }
  let body = null; try { body = await res.json(); } catch { }
  if (res.status === 429) throw new PriceError(429, 'PRICES_QUOTA', 'The free monthly price quota is used up.');
  if (res.status === 401 || res.status === 403) throw new PriceError(502, 'PRICES_AUTH', 'The price service rejected the server key.');
  if (!res.ok || body?.error) throw new PriceError(502, 'PRICES_UPSTREAM', body?.error?.message || `Price service error (${res.status}).`);
  return body?.result;
}

export const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/&/g, ' and ');
const STOP = new Set(['hotel', 'hotels', 'the', 'and', 'by', 'a', 'an', 'of', 'de', 'la', 'le', 'il', 'des', 'du', 'del', 'i', 'w', 'and', 'apartments', 'apartment', 'hostel', 'resort', 'spa', 'suites', 'inn']);
const tokens = s => new Set(fold(s).split(/[^a-z0-9]+/).filter(t => (t.length > 1 || /\d/.test(t)) && !STOP.has(t)));
export function similarity(a, b) {
  const A = tokens(a), B = tokens(b);
  const nA = [...A].filter(t => /\d/.test(t)), nB = [...B].filter(t => /\d/.test(t));
  if (nA.length && nB.length && !nA.some(t => B.has(t))) return 0; // "Hotel 21" is not "Hotel 22"
  if (!A.size || !B.size) return fold(a).replace(/\W/g, '') === fold(b).replace(/\W/g, '') ? 1 : 0;
  let n = 0; for (const t of A) if (B.has(t)) n++;
  return n / Math.min(A.size, B.size);
}
export function km(a, b) {
  const R = 6371, r = x => x * Math.PI / 180, dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// TripAdvisor location code ("g274856") for a city, via Xotelo search on RapidAPI.
export async function cityKey(city) {
  const name = String(city || '').trim();
  if (!name) throw new PriceError(400, 'BAD_CITY', 'City is required.');
  if (!rapidKey()) throw new PriceError(503, 'PRICES_NOT_CONFIGURED', 'Prices are not set up on this server yet.');
  return cached('geo:' + fold(name), 30 * 864e5, async () => {
    const r = await getJson(`${RAPID_BASE}/api/search?${new URLSearchParams({ query: name, location_type: 'geo' })}`, { 'x-rapidapi-key': rapidKey(), 'x-rapidapi-host': RAPID_HOST });
    const list = r?.list || [];
    const best = list.find(x => fold(x.name) === fold(name)) || list[0];
    const key = best && (best.location_key || /\b(g\d+)\b/.exec(best.url || best.hotel_key || '')?.[1]);
    return key && /^g\d+$/.test(key) ? key : null;
  });
}

// Up to 300 of the city's most popular properties, with coordinates (free endpoint).
export function cityHotels(locationKey) {
  return cached('list:' + locationKey, 12 * 36e5, async () => {
    const out = [];
    for (let offset = 0; offset < 300; offset += 100) {
      const r = await getJson(`${XOTELO}/list?${new URLSearchParams({ location_key: locationKey, limit: '100', offset: String(offset), sort: 'popularity' })}`);
      const list = r?.list || [];
      for (const h of list) if (h.key && h.geo) out.push({ key: h.key, name: h.name, lat: +h.geo.latitude, lng: +h.geo.longitude, url: h.url || null, rating: h.review_summary?.rating ?? null, reviews: h.review_summary?.count ?? null });
      if (list.length < 100 || offset + 100 >= (r?.total_count || 0)) break;
    }
    return out;
  });
}

// Same hotel = close together and similar names (or practically the same spot).
export function matchHotel(h, list) {
  let best = null, bestScore = 0;
  for (const c of list) {
    const d = km(h, c); if (d > 0.6) continue;
    const s = similarity(h.name, c.name);
    const ok = (d < 0.04 && s >= 0.25) || (d < 0.25 && s >= 0.5) || (d < 0.6 && s >= 0.8);
    const score = s - d;
    if (ok && score > bestScore) { best = c; bestScore = score; }
  }
  return best;
}

export function rates(key, { chkIn, chkOut, currency, adults }) {
  return cached(`rates:${key}:${chkIn}:${chkOut}:${currency}:${adults}`, 36e5, async () => {
    const r = await getJson(`${XOTELO}/rates?${new URLSearchParams({ hotel_key: key, chk_in: chkIn, chk_out: chkOut, currency, adults: String(adults), rooms: '1' })}`);
    return (r?.rates || []).filter(x => Number(x.rate) > 0).map(x => ({ name: x.name, code: x.code, rate: Math.round(Number(x.rate)) })).sort((a, b) => a.rate - b.rate);
  });
}

const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
export function parseQuery(q) {
  const chkIn = String(q.chk_in || ''), chkOut = String(q.chk_out || '');
  if (!isDate(chkIn) || !isDate(chkOut)) throw new PriceError(400, 'BAD_DATES', 'Choose check-in and check-out dates.');
  const nights = (Date.parse(chkOut) - Date.parse(chkIn)) / 864e5;
  const today = Date.parse(new Date().toISOString().slice(0, 10));
  if (Date.parse(chkIn) < today - 864e5) throw new PriceError(400, 'BAD_DATES', 'Check-in cannot be in the past.');
  if (nights < 1 || nights > 30) throw new PriceError(400, 'BAD_DATES', 'Stays can be 1 to 30 nights.');
  if (Date.parse(chkIn) > today + 500 * 864e5) throw new PriceError(400, 'BAD_DATES', 'Choose dates within the next 500 days.');
  const currency = CURRENCIES.includes(String(q.currency || 'EUR').toUpperCase()) ? String(q.currency || 'EUR').toUpperCase() : 'EUR';
  const adults = Math.min(8, Math.max(1, parseInt(q.adults, 10) || 2));
  let hotels;
  try { hotels = JSON.parse(String(q.hotels || '[]')); } catch { hotels = null; }
  if (!Array.isArray(hotels) || hotels.length < 1 || hotels.length > 12) throw new PriceError(400, 'BAD_HOTELS', 'Send 1 to 12 hotels.');
  hotels = hotels.map(h => ({ id: String(h.id || '').slice(0, 120), name: String(h.name || '').slice(0, 160), lat: Number(h.lat), lng: Number(h.lng) }))
    .filter(h => h.id && h.name && Number.isFinite(h.lat) && Number.isFinite(h.lng) && Math.abs(h.lat) <= 90 && Math.abs(h.lng) <= 180);
  if (!hotels.length) throw new PriceError(400, 'BAD_HOTELS', 'Hotels need a name and coordinates.');
  const city = String(q.city || '').trim().slice(0, 80);
  if (city.length < 2) throw new PriceError(400, 'BAD_CITY', 'City is required.');
  return { chkIn, chkOut, nights, currency, adults, hotels, city };
}

// Limit parallel requests to Xotelo.
async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

export async function hotelPrices(q) {
  const p = parseQuery(q);
  const loc = await cityKey(p.city);
  if (!loc) return { currency: p.currency, chkIn: p.chkIn, chkOut: p.chkOut, nights: p.nights, adults: p.adults, cityFound: false, results: Object.fromEntries(p.hotels.map(h => [h.id, null])) };
  const list = await cityHotels(loc);
  const results = {};
  await pool(p.hotels, 4, async h => {
    const m = matchHotel(h, list);
    if (!m) { results[h.id] = null; return; }
    try {
      const offers = await rates(m.key, p);
      results[h.id] = offers.length ? { min: offers[0].rate, source: offers[0].name, offers: offers.slice(0, 8), tripadvisorUrl: m.url } : { min: null, offers: [], tripadvisorUrl: m.url };
    } catch { results[h.id] = null; }
  });
  return { currency: p.currency, chkIn: p.chkIn, chkOut: p.chkOut, nights: p.nights, adults: p.adults, cityFound: true, results };
}
