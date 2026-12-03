// Local stand-in for Google Places API (New), used ONLY in automated tests.
// Request and response shapes follow Google's documentation for places:searchText,
// places/{id} (Place Details) and places/{id}/photos/{ref}/media.
// It lets us test the LIVE code path without a real key. It does NOT prove the real API works.
import http from 'node:http';

const PORT = Number(process.env.MOCK_PORT) || 3201;
const VALID = 'test-key-valid';
export const calls = [];

const err = (res, code, status, reason, message) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { code, message, status, details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'googleapis.com' }] } })); };
const cities = { warsaw: ['Hotel Bristol Test', 'Raffles Test Warsaw', 'PURO Test'], paris: ['Hôtel Test Lutetia', 'Le Test Marais'], rome: ['Hotel Test Artemide', 'Roma Test Suites', 'Villa Test'] };
const place = (city, name, i) => ({
  name: `places/${city}${i}AAAAAAAAAA`, id: `${city}${i}AAAAAAAAAA`,
  displayName: { text: name, languageCode: 'en' },
  formattedAddress: `${i + 1} Test Street, ${city[0].toUpperCase() + city.slice(1)}`,
  shortFormattedAddress: `${i + 1} Test Street`,
  location: { latitude: 50 + i, longitude: 20 + i },
  ...(i === 1 ? {} : { rating: 4.1 + i / 10, userRatingCount: 1000 + i * 37 }), // second hotel has no rating: tests "No rating yet"
  priceLevel: 'PRICE_LEVEL_EXPENSIVE',
  primaryTypeDisplayName: { text: 'Hotel', languageCode: 'en' },
  googleMapsUri: `https://maps.google.com/?cid=${i}`,
  photos: i === 2 ? undefined : [0, 1, 2].map(k => ({ name: `places/${city}${i}AAAAAAAAAA/photos/ref${city}${i}x${k}`, widthPx: 1600, heightPx: 1066, authorAttributions: [{ displayName: `Photographer ${k}`, uri: 'https://maps.google.com/maps/contrib/1', photoUri: '' }] })),
});

http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname.startsWith('/img/')) { res.writeHead(200, { 'Content-Type': 'image/svg+xml' }); return res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="#3a7"/><text x="20" y="160" font-size="28" fill="#fff">mock photo</text></svg>'); }
  let body = '';
  req.on('data', c => body += c);
  req.on('end', () => {
    const key = req.headers['x-goog-api-key'] || url.searchParams.get('key');
    calls.push({ method: req.method, path: url.pathname, mask: req.headers['x-goog-fieldmask'], key: !!key });
    if (!key) return err(res, 403, 'PERMISSION_DENIED', 'API_KEY_MISSING', 'The request is missing a valid API key.');
    if (key === 'test-key-disabled') return err(res, 403, 'PERMISSION_DENIED', 'SERVICE_DISABLED', 'Places API (New) has not been used in project 123 before or it is disabled.');
    if (key !== VALID) return err(res, 400, 'INVALID_ARGUMENT', 'API_KEY_INVALID', 'API key not valid. Please pass a valid API key.');
    if (req.method === 'POST' && url.pathname === '/v1/places:searchText') {
      if (!req.headers['x-goog-fieldmask']) return err(res, 400, 'INVALID_ARGUMENT', 'FIELD_MASK', 'FieldMask is a required parameter.');
      const b = JSON.parse(body || '{}');
      if (!b.textQuery) return err(res, 400, 'INVALID_ARGUMENT', 'BAD_REQUEST', 'textQuery is required.');
      const city = Object.keys(cities).find(c => b.textQuery.toLowerCase().includes(c));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (!city) return res.end('{}'); // Google returns an empty object when nothing matches
      const list = cities[city].map((n, i) => place(city, n, i));
      return res.end(JSON.stringify(b.pageToken ? { places: [place(city, 'Second Page Test Hotel', 7)] } : { places: list, ...(city === 'rome' ? { nextPageToken: 'tok2' } : {}) }));
    }
    let m = /^\/v1\/places\/([A-Za-z0-9_-]+)\/photos\/([A-Za-z0-9_-]+)\/media$/.exec(url.pathname);
    if (m) {
      if (!url.searchParams.get('maxWidthPx') && !url.searchParams.get('maxHeightPx')) return err(res, 400, 'INVALID_ARGUMENT', 'BAD_REQUEST', 'maxWidthPx or maxHeightPx is required.');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ name: `places/${m[1]}/photos/${m[2]}/media`, photoUri: `http://localhost:${PORT}/img/${m[2]}.svg` }));
    }
    m = /^\/v1\/places\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
    if (m && req.method === 'GET') {
      const city = Object.keys(cities).find(c => m[1].startsWith(c));
      if (!city) return err(res, 404, 'NOT_FOUND', 'NOT_FOUND', 'Requested entity was not found.');
      const i = Number(m[1].slice(city.length, city.length + 1));
      const p = place(city, cities[city][i] || 'Test', i);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ...p, websiteUri: 'https://example.com/', internationalPhoneNumber: '+48 22 000 00 00', editorialSummary: { text: 'Test summary from mock.' }, reviews: [{ name: 'r1', relativePublishTimeDescription: 'a week ago', rating: 5, text: { text: 'Mock review text for testing layout.' }, authorAttribution: { displayName: 'Mock Reviewer', uri: 'https://maps.google.com/maps/contrib/2', photoUri: '' } }] }));
    }
    err(res, 404, 'NOT_FOUND', 'NOT_FOUND', 'Not found');
  });
}).listen(PORT, () => console.log(`mock Google Places API on :${PORT}`));
