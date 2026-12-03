// Hotel prices for chosen dates, via our server's /api/prices (Xotelo). On GitHub Pages there is no
// server, so the page calls the same code deployed on Vercel. Keys never reach the browser.
export const REMOTE_API = 'https://stayscout-ditalik54.vercel.app/';
let base = null;
export const setPriceServer = sameOrigin => { base = sameOrigin ? '' : REMOTE_API; };

const iso = d => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
export function defaultStay() {
  const a = new Date(); a.setDate(a.getDate() + 1);
  const b = new Date(a); b.setDate(b.getDate() + 1);
  return { chkIn: iso(a), chkOut: iso(b), adults: 2, currency: 'EUR' };
}
export function loadStay() {
  const d = defaultStay();
  try {
    const s = JSON.parse(localStorage.getItem('stayscout-stay'));
    if (s && s.chkIn >= d.chkIn && s.chkOut > s.chkIn) return { ...d, ...s };
    if (s) return { ...d, adults: s.adults || 2, currency: s.currency || 'EUR' };
  } catch { }
  return d;
}
export const saveStay = s => { try { localStorage.setItem('stayscout-stay', JSON.stringify(s)); } catch { } };
export const nightsOf = s => Math.round((Date.parse(s.chkOut) - Date.parse(s.chkIn)) / 864e5);
export const stayKey = s => `${s.chkIn}|${s.chkOut}|${s.adults}|${s.currency}`;
export const money = (n, cur) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(n);

export async function fetchPrices(hotels, city, stay) {
  const list = hotels.filter(h => h.location?.lat != null).slice(0, 12).map(h => ({ id: h.id, name: h.name, lat: +h.location.lat.toFixed(5), lng: +h.location.lng.toFixed(5) }));
  if (!list.length) return { results: {} };
  const url = new URL('api/prices', base == null || base === '' ? location.href : base);
  url.search = new URLSearchParams({ hotels: JSON.stringify(list), city, chk_in: stay.chkIn, chk_out: stay.chkOut, adults: String(stay.adults), currency: stay.currency });
  let res;
  try { res = await fetch(url, { signal: AbortSignal.timeout(40000) }); } catch { throw { code: 'PRICES_OFFLINE', message: 'Prices are unavailable right now.' }; }
  let body = null; try { body = await res.json(); } catch { }
  if (!res.ok) throw body?.error || { code: `HTTP_${res.status}`, message: 'Prices are unavailable right now.' };
  return body;
}
