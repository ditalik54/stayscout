// LIVE data without a key: OpenStreetMap (hotels) + Wikidata/Wikimedia Commons (photos).
// Usage policies respected:
//  • Nominatim: max 1 request/second for the whole app, identified by the browser's Referer,
//    results cached, OSM attribution shown (https://operations.osmfoundation.org/policies/nominatim/).
//  • Overpass API: one query per search, results cached for 24 h.
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
// Public Overpass instances, tried in order. overpass-api.de is retried once with a pause (its own advice when at capacity).
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const WIKIDATA = 'https://www.wikidata.org/w/api.php';
const WDQS = 'https://query.wikidata.org/sparql';
const TTL = 24 * 3600 * 1000;
const PAGE = 12;

const VERSION = 'v3';
const store = {
  get(k) { try { const v = JSON.parse(localStorage.getItem(k)); return v && Date.now() - v.t < TTL ? v.d : null; } catch { return null; } },
  set(k, d) { try { localStorage.setItem(k, JSON.stringify({ t: Date.now(), d })); } catch { /* storage full or blocked */ } },
};
const mem = new Map(); // element cache for details: id -> hotel

let lastNominatim = 0;
export async function nominatimThrottle() {
  const wait = lastNominatim + 1100 - Date.now();
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastNominatim = Date.now();
}

async function fetchJSON(url, opts, what, timeoutMs = 20000) {
  let res;
  const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), timeoutMs);
  try { res = await fetch(url, { ...opts, signal: ctrl.signal }); }
  catch (e) { throw e.name === 'AbortError' ? { code: 'BUSY', message: `${what} took too long to respond.`, hint: 'Public map servers are busy. Try again in a moment.' } : { code: 'NETWORK', message: `Could not reach ${what}. Check your connection and try again.` }; }
  finally { clearTimeout(t); }
  if (res.status === 429 || res.status === 504 || res.status === 503) throw { code: 'BUSY', status: res.status, message: `${what} is busy right now.`, hint: 'Public map services limit traffic. Wait a few seconds and try again.' };
  if (!res.ok) throw { code: `HTTP_${res.status}`, status: res.status, message: `${what} returned an error (${res.status}).` };
  try { return await res.json(); } catch { throw { code: 'BAD_RESPONSE', message: `${what} sent an unexpected response.` }; }
}

export async function geocode(q) {
  const key = 'ss-geo:' + q.toLowerCase();
  const hit = store.get(key); if (hit) return hit;
  await nominatimThrottle();
  const url = `${NOMINATIM}?${new URLSearchParams({ q, format: 'jsonv2', limit: '1', 'accept-language': 'en', featureType: 'settlement' })}`;
  let r = await fetchJSON(url, {}, 'OpenStreetMap search');
  if (!r.length) {
    await nominatimThrottle();
    r = await fetchJSON(`${NOMINATIM}?${new URLSearchParams({ q, format: 'jsonv2', limit: '1', 'accept-language': 'en' })}`, {}, 'OpenStreetMap search');
  }
  if (!r.length) return null;
  const p = r[0], lat = +p.lat, lng = +p.lon;
  let [s, n, w, e] = p.boundingbox.map(Number);
  const R = 0.09; // ~10 km around the centre: faster queries, central hotels first
  s = Math.max(s, lat - R); n = Math.min(n, lat + R); w = Math.max(w, lng - R * 1.5); e = Math.min(e, lng + R * 1.5);
  const g = { name: p.name || q, label: p.display_name, lat, lng, bbox: [s, w, n, e] };
  store.set(key, g);
  return g;
}

function address(t, city) {
  const street = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ');
  const town = [t['addr:postcode'], t['addr:city'] || city].filter(Boolean).join(' ');
  return { full: t['addr:full'] || (street ? [street, town].filter(Boolean).join(', ') : ''), short: street || t['addr:full'] || '' };
}
const commonsFile = v => { if (!v) return null; const m = /(?:File:|\/wiki\/File:)([^?#]+)$/i.exec(decodeURIComponent(v)); return m ? m[1].replace(/_/g, ' ') : null; };
export const commonsPhoto = (file, w = 800) => ({
  url: `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file.replace(/ /g, '_'))}?width=${w}`,
  attributions: [{ name: 'Wikimedia Commons', uri: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file.replace(/ /g, '_'))}` }],
});

function normalize(el, city) {
  const t = el.tags || {};
  const id = `osm-${el.type[0]}${el.id}`;
  const a = address(t, city);
  const stars = parseFloat(t.stars);
  const file = commonsFile(t.wikimedia_commons) || commonsFile(t.image);
  return {
    id, source: 'osm',
    name: t.name, address: a.full || '', shortAddress: a.short || '',
    type: 'Hotel',
    stars: stars >= 1 && stars <= 7 ? stars : null,
    rating: null, reviewCount: null, priceLevel: null,
    location: { lat: el.lat ?? el.center?.lat, lng: el.lon ?? el.center?.lon },
    website: t.website || t['contact:website'] || null,
    phone: t.phone || t['contact:phone'] || null,
    rooms: t.rooms ? Number(t.rooms) || null : null,
    wheelchair: t.wheelchair || null, internet: t.internet_access || null,
    wikidata: /^Q\d+$/.test(t.wikidata || '') ? t.wikidata : null,
    osmUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
    photos: file ? [commonsPhoto(file)] : [], photoCount: file ? 1 : 0,
    _score: (t.wikidata ? 3 : 0) + (file ? 3 : 0) + (stars ? 2 : 0) + (a.short ? 1 : 0) + (t.website ? 1 : 0),
  };
}

async function overpass(bbox) {
  const [s, w, n, e] = bbox.map(x => x.toFixed(5));
  const bb = `(${s},${w},${n},${e})`;
  // Hotels with a Wikidata link (photos) first, then classified hotels, then any named hotel.
  const q = `[out:json][timeout:20];nwr["tourism"="hotel"]["name"]["wikidata"]${bb}->.a;nwr["tourism"="hotel"]["name"]["stars"]${bb}->.b;nwr["tourism"="hotel"]["name"]${bb}->.c;.a out center tags 80;.b out center tags 80;.c out center tags 60;`;
  let lastErr;
  const attempts = OVERPASS.slice(0, 2);
  for (const url of attempts) {
    try {
      const d = await fetchJSON(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, 'The OpenStreetMap hotel service', 15000);
      if (!Array.isArray(d.elements)) throw { code: 'BAD_RESPONSE', message: 'The OpenStreetMap hotel service sent an unexpected response.' };
      return d;
    } catch (e) {
      lastErr = e;
      if (e.status === 400) break; // our query is wrong: another server will not help
    }
  }
  if (lastErr && lastErr.code !== 'BUSY') lastErr = { code: 'BUSY', message: 'All public OpenStreetMap hotel servers are busy right now.', hint: 'This free service has limited capacity. Please try again in a minute, or switch on “Show demo data”.' };
  throw lastErr;
}

// Adds Wikimedia Commons photos via Wikidata (P18) for hotels that have a wikidata tag.
async function addPhotos(list) {
  const need = list.filter(h => h.wikidata && !h.photos.length);
  if (!need.length) return;
  const ids = [...new Set(need.map(h => h.wikidata))].slice(0, 50);
  try {
    const r = await fetchJSON(`${WIKIDATA}?${new URLSearchParams({ action: 'wbgetentities', ids: ids.join('|'), props: 'claims', format: 'json', origin: '*' })}`, {}, 'Wikidata');
    for (const h of need) {
      const files = (r.entities?.[h.wikidata]?.claims?.P18 || []).map(c => c.mainsnak?.datavalue?.value).filter(Boolean);
      if (files.length) { h.photos = files.slice(0, 4).map(f => commonsPhoto(f)); h.photoCount = files.length; }
    }
  } catch { /* photos are optional: cards fall back to a placeholder */ }
}

// Notable hotels from Wikidata within ~9 km of the centre: reliable public endpoint, many with photos.
async function wikidataHotels(g) {
  const q = `SELECT ?item ?itemLabel (SAMPLE(?coord) AS ?c) (SAMPLE(?image) AS ?img) (SAMPLE(?address) AS ?addr) (SAMPLE(?website) AS ?web) (MIN(?dist) AS ?d) WHERE {
  SERVICE wikibase:around { ?item wdt:P625 ?coord. bd:serviceParam wikibase:center "Point(${g.lng} ${g.lat})"^^geo:wktLiteral. bd:serviceParam wikibase:radius "9". bd:serviceParam wikibase:distance ?dist. }
  ?item wdt:P31/wdt:P279* wd:Q27686.
  OPTIONAL { ?item wdt:P18 ?image } OPTIONAL { ?item wdt:P6375 ?address } OPTIONAL { ?item wdt:P856 ?website }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,pl,fr,it,de,es,pt,uk". ?item rdfs:label ?itemLabel. }
} GROUP BY ?item ?itemLabel ORDER BY ?d LIMIT 200`;
  const r = await fetchJSON(`${WDQS}?format=json&query=${encodeURIComponent(q)}`, { headers: { Accept: 'application/sparql-results+json' } }, 'Wikidata', 20000);
  return (r.results?.bindings || []).map(b => {
    const id = b.item.value.split('/').pop(), name = b.itemLabel?.value;
    const m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(b.c?.value || '');
    const file = b.img ? decodeURIComponent(b.img.value.split('/Special:FilePath/')[1] || '') : null;
    return {
      id: `osm-q${id.slice(1)}`, source: 'osm', name, wikidata: id,
      address: b.addr?.value || '', shortAddress: b.addr?.value || '',
      type: 'Hotel', stars: null, rating: null, reviewCount: null, priceLevel: null,
      location: m ? { lat: +m[2], lng: +m[1] } : null, distanceKm: b.d ? +b.d.value : null,
      website: b.web?.value || null, phone: null, rooms: null, wheelchair: null, internet: null,
      osmUrl: null, wikidataUrl: b.item.value.replace('http:', 'https:'),
      photos: file ? [commonsPhoto(file)] : [], photoCount: file ? 1 : 0,
    };
  }).filter(h => h.name && !/^Q\d+$/.test(h.name) && h.location);
}

const norm = n => n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
// Combine Wikidata (photos) with OpenStreetMap (addresses, star class, phone); same hotel is matched by Wikidata id or name.
function merge(wd, osm, g) {
  const byQ = new Map(), byName = new Map(), out = [];
  for (const h of wd) { byQ.set(h.wikidata, h); byName.set(norm(h.name), h); out.push(h); }
  for (const o of osm) {
    const m = (o.wikidata && byQ.get(o.wikidata)) || byName.get(norm(o.name));
    if (m) {
      Object.assign(m, { address: m.address || o.address, shortAddress: m.shortAddress || o.shortAddress, stars: o.stars, phone: o.phone, website: m.website || o.website, rooms: o.rooms, wheelchair: o.wheelchair, internet: o.internet, osmUrl: o.osmUrl });
      if (!m.photos.length && o.photos.length) { m.photos = o.photos; m.photoCount = o.photoCount; }
    } else { byName.set(norm(o.name), o); out.push(o); }
  }
  const dist = h => Math.hypot(h.location.lat - g.lat, (h.location.lng - g.lng) * Math.cos(g.lat * Math.PI / 180)) * 111;
  for (const h of out) {
    h.distanceKm = h.distanceKm ?? dist(h);
    if (!h.address) { h.address = `${h.distanceKm.toFixed(1)} km from the centre of ${g.name}`; h.shortAddress = h.address; }
    h._score = (h.photos.length ? 4 : 0) + (h.stars ? 2 : 0) + (h.osmUrl ? 1 : 0) + (h.website ? 1 : 0);
  }
  return out.sort((a, b) => (b._score - a._score) || (a.distanceKm - b.distanceKm));
}

// A place picked from suggestions or from geolocation already has coordinates: no geocoding needed.
export function placeFromPoint({ lat, lng, name, label }) {
  const R = 0.09;
  return { name, label: label || name, lat, lng, bbox: [lat - R, lng - R * 1.5, lat + R, lng + R * 1.5] };
}

export async function osmSearch(q, page = 0, onUpdate, point) {
  q = q.trim();
  if (q.length < 2 || q.length > 80) throw { code: 'BAD_QUERY', message: 'Enter a destination between 2 and 80 characters.' };
  const key = `ss-osm-${VERSION}:` + (point ? `${point.lat.toFixed(2)},${point.lng.toFixed(2)}` : q.toLowerCase());
  let all = store.get(key);
  let city;
  if (!all) {
    const g = point ? placeFromPoint(point) : await geocode(q);
    if (!g) return { mode: 'osm', query: q, place: null, hotels: [], nextPageToken: null };
    const seen = new Set();
    const toOsm = data => (data.elements || []).filter(el => el.tags?.name).map(el => normalize(el, g.name))
      .filter(h => h.location.lat != null && !seen.has(norm(h.name)) && seen.add(norm(h.name)));
    let osDone = null;
    const osP = overpass(g.bbox).then(v => (osDone = { ok: true, v }), e => (osDone = { ok: false, e }));
    const [wdRes] = await Promise.allSettled([wikidataHotels(g)]);
    const wdList = wdRes.status === 'fulfilled' ? wdRes.value : [];
    const fresh = () => wdList.map(h => ({ ...h, photos: [...h.photos] })); // merge() fills in fields, so work on copies
    let partial = false;
    if (!osDone && wdList.length) {
      // Show Wikidata hotels now; add OpenStreetMap details in the background when they arrive.
      partial = true;
      osP.then(() => {
        if (!osDone.ok) return;
        const merged = merge(fresh(), toOsm(osDone.v), g);
        store.set(key, { all: merged, place: g.label, city: g.name });
        onUpdate?.();
      });
    } else {
      await osP;
      if (!osDone.ok && !wdList.length) throw wdRes.status === 'rejected' && wdRes.reason.code !== 'BUSY' ? osDone.e : (wdRes.reason?.code === 'BUSY' ? wdRes.reason : osDone.e);
      partial = !osDone.ok;
    }
    all = merge(fresh(), osDone?.ok && !partial ? toOsm(osDone.v) : [], g);
    if (!partial) store.set(key, { all, place: g.label, city: g.name });
    all = { all, place: g.label, city: g.name };
  }
  const slice = all.all.slice(page * PAGE, page * PAGE + PAGE);
  await addPhotos(slice);
  for (const h of slice) mem.set(h.id, h);
  return { mode: 'osm', query: q, place: all.place, hotels: slice, total: all.all.length, nextPageToken: (page + 1) * PAGE < all.all.length ? String(page + 1) : null };
}

export async function osmDetails(id) {
  const h = mem.get(id);
  if (!h) throw { code: 'NOT_FOUND', message: 'Hotel details are no longer available. Search again.' };
  const summaryBits = [h.stars && `${h.stars}-star hotel`, h.rooms && `${h.rooms} rooms`, h.wheelchair === 'yes' && 'wheelchair accessible', h.internet && h.internet !== 'no' && 'internet access'].filter(Boolean);
  return { ...h, summary: summaryBits.length ? summaryBits.join(' · ').replace(/^./, c => c.toUpperCase()) + '.' : null, reviews: [] };
}
