// Verifies the live Google Places API (New) integration with your key from .env.local.
// Usage: npm run check      (the key is read locally and never printed)
import fs from 'node:fs';
for (const line of (fs.existsSync('.env.local') ? fs.readFileSync('.env.local', 'utf8') : '').split(/\r?\n/)) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
}
const { isLive } = await import('../lib/config.js');
const { searchHotels, getHotelDetails, getPhotoUri } = await import('../lib/hotels.js');
if (!isLive()) { console.log('✗ No GOOGLE_MAPS_API_KEY in .env.local — the app runs in DEMO MODE.'); process.exit(1); }
let failed = 0;
const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) failed++; };
for (const city of ['Warsaw', 'Paris', 'Rome']) {
  try {
    const r = await searchHotels({ query: city });
    ok(r.hotels.length > 0, `${city}: ${r.hotels.length} hotels`);
    const h = r.hotels[0];
    if (h) {
      ok(!!h.name && !!h.address, `${city}: “${h.name}” — ${h.address}`);
      ok(h.rating !== null, `${city}: rating ${h.rating ?? '—'} (${h.reviewCount ?? 0} reviews)`);
      const d = await getHotelDetails(h.id);
      ok(d.photos.length > 0, `${city}: details loaded, ${d.photos.length} photos, ${d.reviews.length} reviews`);
      if (d.photos[0]) { const name = decodeURIComponent(d.photos[0].url.match(/name=([^&]+)/)[1]); const uri = await getPhotoUri(name, 400); ok(uri.startsWith('https://'), `${city}: photo URL resolved`); }
    }
  } catch (e) { ok(false, `${city}: ${e.code} — ${e.message}${e.hint ? ` (${e.hint})` : ''}`); }
}
try { await searchHotels({ query: 'x' }); ok(false, 'short query should be rejected'); } catch (e) { ok(e.code === 'BAD_QUERY', 'invalid query is rejected before calling Google'); }
console.log(failed ? `\n${failed} check(s) failed.` : '\nAll live checks passed.');
process.exit(failed ? 1 : 0);
