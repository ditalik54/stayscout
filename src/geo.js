// Location helpers: city autocomplete (Photon), browser geolocation, reverse geocoding (Nominatim)
// and nearby big cities (Wikidata). All free, no keys. Nominatim is never used for autocomplete
// (its usage policy forbids that) — Photon is built for search-as-you-type.
import { nominatimThrottle } from './osm.js';

const PHOTON = 'https://photon.komoot.io/api/';
const NOMINATIM_REVERSE = 'https://nominatim.openstreetmap.org/reverse';
const WDQS = 'https://query.wikidata.org/sparql';

const cache = new Map();
const ls = {
  get(k, ttl) { try { const v = JSON.parse(localStorage.getItem(k)); return v && Date.now() - v.t < ttl ? v.d : null; } catch { return null; } },
  set(k, d) { try { localStorage.setItem(k, JSON.stringify({ t: Date.now(), d })); } catch { } },
};
export const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l');

// City suggestions while typing. Cities whose name starts with the typed letters come first.
export async function suggestCities(text, signal, bias) {
  const q = text.trim();
  if (q.length < 2) return [];
  const key = fold(q) + (bias ? `@${bias.lat.toFixed(1)},${bias.lng.toFixed(1)}` : '');
  if (cache.has(key)) return cache.get(key);
  const p = new URLSearchParams({ q, limit: '10', lang: 'en' });
  for (const l of ['city', 'locality']) p.append('layer', l);
  if (bias) { p.set('lat', bias.lat.toFixed(3)); p.set('lon', bias.lng.toFixed(3)); }
  const res = await fetch(`${PHOTON}?${p}`, { signal });
  if (!res.ok) throw new Error('Suggestions unavailable');
  const data = await res.json();
  const seen = new Set(), f = fold(q);
  const list = (data.features || []).map(ft => {
    const pr = ft.properties || {}, [lng, lat] = ft.geometry?.coordinates || [];
    return { name: pr.name, region: [pr.state, pr.country].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i && v !== pr.name).join(', '), country: pr.country, lat, lng };
  }).filter(c => c.name && c.lat != null && !seen.has(fold(c.name + c.country)) && seen.add(fold(c.name + c.country)))
    .sort((a, b) => Number(fold(b.name).startsWith(f)) - Number(fold(a.name).startsWith(f)))
    .slice(0, 6);
  cache.set(key, list);
  return list;
}

export function getPosition() {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject({ code: 'GEO_UNSUPPORTED', message: 'Your browser does not support location.' });
    navigator.geolocation.getCurrentPosition(
      p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      e => reject({ code: e.code === 1 ? 'GEO_DENIED' : 'GEO_UNAVAILABLE', message: e.code === 1 ? 'Location access was blocked. Allow it in your browser’s site settings, or type a city.' : 'We could not get your location. Try again or type a city.' }),
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 10 * 60 * 1000 });
  });
}

export async function geoPermission() {
  try { return (await navigator.permissions.query({ name: 'geolocation' })).state; } catch { return 'prompt'; }
}

export async function reverseCity({ lat, lng }) {
  const key = `ss-rev:${lat.toFixed(2)},${lng.toFixed(2)}`;
  const hit = ls.get(key, 7 * 864e5); if (hit) return hit;
  await nominatimThrottle();
  const res = await fetch(`${NOMINATIM_REVERSE}?${new URLSearchParams({ lat, lon: lng, format: 'jsonv2', zoom: '10', 'accept-language': 'en' })}`);
  if (!res.ok) throw { code: 'REVERSE', message: 'Could not find your city.' };
  const r = await res.json(), a = r.address || {};
  const name = a.city || a.town || a.village || a.municipality || a.county || a.state || r.name || 'your area';
  const out = { name, label: [name, a.state, a.country].filter(Boolean).join(', ') };
  ls.set(key, out);
  return out;
}

// Biggest cities within ~350 km, by population (Wikidata).
export async function nearbyCities({ lat, lng }) {
  const key = `ss-near:${lat.toFixed(1)},${lng.toFixed(1)}`;
  const hit = ls.get(key, 30 * 864e5); if (hit) return hit;
  const q = `SELECT ?city ?cityLabel (MAX(?pop) AS ?p) (SAMPLE(?coord) AS ?c) WHERE {
  SERVICE wikibase:around { ?city wdt:P625 ?coord. bd:serviceParam wikibase:center "Point(${lng} ${lat})"^^geo:wktLiteral. bd:serviceParam wikibase:radius "350". }
  ?city wdt:P31/wdt:P279* wd:Q515; wdt:P1082 ?pop. FILTER(?pop > 150000)
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". ?city rdfs:label ?cityLabel. }
} GROUP BY ?city ?cityLabel ORDER BY DESC(?p) LIMIT 12`;
  const res = await fetch(`${WDQS}?format=json&query=${encodeURIComponent(q)}`, { headers: { Accept: 'application/sparql-results+json' } });
  if (!res.ok) throw new Error('Nearby cities unavailable');
  const data = await res.json(), seen = new Set();
  const list = (data.results?.bindings || []).map(b => {
    const m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(b.c?.value || '');
    return { name: b.cityLabel?.value, lat: m ? +m[2] : null, lng: m ? +m[1] : null };
  }).filter(c => c.name && !/^Q\d+$/.test(c.name) && !/urban area|metropolitan|agglomeration|conurbation|voivodeship|county/i.test(c.name) && c.lat != null && !seen.has(fold(c.name)) && seen.add(fold(c.name))).slice(0, 6);
  ls.set(key, list);
  return list;
}
