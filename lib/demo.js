// DEMO MODE data: fictional hotels used when no API key is configured.
// Everything here is invented sample data and is labelled as such in the UI. No reviews are faked.

const CITIES = {
  warsaw: { label: 'Warsaw, Poland', street: ['Nowy Świat', 'Krakowskie Przedmieście', 'Mokotowska', 'Złota', 'Chmielna', 'Marszałkowska'], zip: '00-0', country: 'Poland', lat: 52.2297, lng: 21.0122 },
  paris: { label: 'Paris, France', street: ['Rue de Rivoli', 'Rue Saint-Honoré', 'Boulevard Haussmann', 'Rue du Bac', 'Rue de Turenne', 'Quai Voltaire'], zip: '7500', country: 'France', lat: 48.8566, lng: 2.3522 },
  rome: { label: 'Rome, Italy', street: ['Via del Corso', 'Via Margutta', 'Via Veneto', 'Via dei Coronari', 'Via Giulia', 'Via Condotti'], zip: '0018', country: 'Italy', lat: 41.9028, lng: 12.4964 },
};
const NAMES = ['Aurora House', 'The Linden', 'Maison Verre', 'Corte Lucia', 'Atelier Rooms', 'Hotel Meridian', 'Casa Ombra', 'The Quiet Arch', 'Halcyon Suites', 'Studio Nord', 'Villa Serena', 'The Paper Mill'];
const TYPES = ['Hotel', 'Boutique hotel', 'Hotel', 'Guest house', 'Hotel', 'Apartment hotel'];

function seeded(str) { let h = 2166136261; for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296; }

function cityFor(q) {
  const k = q.toLowerCase();
  if (/warsaw|warszaw/.test(k)) return ['warsaw', CITIES.warsaw];
  if (/paris|paryż/.test(k)) return ['paris', CITIES.paris];
  if (/rome|roma|rzym/.test(k)) return ['rome', CITIES.rome];
  const name = q.trim().replace(/\s+/g, ' ').replace(/^\w/, c => c.toUpperCase());
  return [k.replace(/[^a-z0-9]/g, '') || 'city', { label: name, street: ['Main Street', 'Market Square', 'Station Road', 'River Walk', 'Old Town Lane', 'Harbour Street'], zip: '', country: '', lat: 0, lng: 0 }];
}

function makeHotel(slug, c, i, r) {
  const n = 1 + Math.floor(r() * 120);
  const street = c.street[i % c.street.length];
  const address = `${street} ${n}${c.zip ? `, ${c.zip}${10 + i}` : ''} ${c.label.split(',')[0]}${c.country ? `, ${c.country}` : ''}`;
  const photos = [0, 1, 2, 3].map(k => ({ url: `/demo/${1 + ((i + k) % 8)}.svg`, width: 1200, height: 800, attributions: [{ name: 'STAYSCOUT demo illustration', uri: null }] }));
  return {
    id: `demo-${slug}-${i}`,
    name: `${NAMES[i % NAMES.length]} ${c.label.split(',')[0]}`,
    address, shortAddress: `${street} ${n}, ${c.label.split(',')[0]}`,
    type: TYPES[i % TYPES.length],
    rating: Math.round((3.9 + r() * 1.0) * 10) / 10,
    reviewCount: Math.floor(120 + r() * 2900),
    priceLevel: 1 + Math.floor(r() * 3),
    location: { lat: c.lat + (r() - .5) * .04, lng: c.lng + (r() - .5) * .06 },
    mapsUrl: null,
    photos: photos.slice(0, 1), photoCount: 4,
    _photos: photos,
  };
}

export function demoSearch({ query, pageToken }) {
  const q = String(query || '').trim();
  const [slug, c] = cityFor(q);
  const r = seeded(slug);
  const all = Array.from({ length: 12 }, (_, i) => makeHotel(slug, c, i, r));
  const page = pageToken === 'demo-2' ? all.slice(8) : all.slice(0, 8);
  return { query: q, hotels: page.map(({ _photos, ...h }) => h), nextPageToken: pageToken === 'demo-2' ? null : 'demo-2' };
}

export function demoDetails(id) {
  const m = /^demo-([a-z0-9]+)-(\d+)$/.exec(id || '');
  if (!m) return null;
  const [slug, c] = cityFor(m[1]);
  const r = seeded(slug);
  const all = Array.from({ length: 12 }, (_, i) => makeHotel(slug, c, i, r));
  const h = all[Number(m[2])]; if (!h) return null;
  const { _photos, ...rest } = h;
  return {
    ...rest, photos: _photos,
    website: null, phone: null,
    summary: `Sample property used in DEMO MODE. Connect a Google API key to see real hotels in ${c.label.split(',')[0]} with photos, ratings and guest reviews from Google.`,
    reviews: [],
  };
}
