// Hotel search, details and photo services built on Places API (New).
import { placesRequest, ApiError } from './places.js';
import { SEARCH_FIELDS, DETAILS_FIELDS, PAGE_SIZE, LANGUAGE, PHOTO_MAX_WIDTH } from './config.js';

const PRICE = { PRICE_LEVEL_FREE: 0, PRICE_LEVEL_INEXPENSIVE: 1, PRICE_LEVEL_MODERATE: 2, PRICE_LEVEL_EXPENSIVE: 3, PRICE_LEVEL_VERY_EXPENSIVE: 4 };
const PHOTO_NAME = /^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/;
const PLACE_ID = /^[A-Za-z0-9_-]{10,300}$/;

const photoUrl = (name, w) => `api/photo?name=${encodeURIComponent(name)}&w=${w}`;
const photo = (p, w) => ({
  url: photoUrl(p.name, w),
  width: p.widthPx, height: p.heightPx,
  // Google requires showing these attributions wherever the photo is displayed.
  attributions: (p.authorAttributions || []).map(a => ({ name: a.displayName, uri: a.uri })),
});

export function normalizePlace(p, { photos = 1, photoWidth = 800 } = {}) {
  return {
    id: p.id,
    name: p.displayName?.text || 'Unnamed property',
    address: p.formattedAddress || p.shortFormattedAddress || '',
    shortAddress: p.shortFormattedAddress || p.formattedAddress || '',
    type: p.primaryTypeDisplayName?.text || 'Hotel',
    rating: typeof p.rating === 'number' ? p.rating : null,
    reviewCount: typeof p.userRatingCount === 'number' ? p.userRatingCount : null,
    priceLevel: p.priceLevel in PRICE ? PRICE[p.priceLevel] : null,
    location: p.location ? { lat: p.location.latitude, lng: p.location.longitude } : null,
    mapsUrl: p.googleMapsUri || null,
    website: p.websiteUri || null,
    photos: (p.photos || []).slice(0, photos).map(x => photo(x, photoWidth)),
    photoCount: (p.photos || []).length,
  };
}

export async function searchHotels({ query, pageToken }) {
  const q = String(query || '').trim();
  if (q.length < 2 || q.length > 80) throw new ApiError(400, 'BAD_QUERY', 'Enter a destination between 2 and 80 characters.');
  const data = await placesRequest('/places:searchText', {
    method: 'POST',
    fieldMask: SEARCH_FIELDS,
    body: {
      textQuery: `hotels in ${q}`,
      includedType: 'lodging',
      languageCode: LANGUAGE,
      pageSize: PAGE_SIZE,
      ...(pageToken ? { pageToken } : {}),
    },
  });
  return {
    query: q,
    hotels: (data.places || []).map(p => normalizePlace(p, { photos: 1, photoWidth: 800 })),
    nextPageToken: data.nextPageToken || null,
  };
}

export async function getHotelDetails(id) {
  if (!PLACE_ID.test(String(id || ''))) throw new ApiError(400, 'BAD_ID', 'Invalid hotel id.');
  const p = await placesRequest(`/places/${id}`, { fieldMask: DETAILS_FIELDS, query: { languageCode: LANGUAGE } });
  return {
    ...normalizePlace(p, { photos: 8, photoWidth: 1200 }),
    website: p.websiteUri || null,
    phone: p.internationalPhoneNumber || null,
    summary: p.editorialSummary?.text || null,
    reviews: (p.reviews || []).slice(0, 5).map(r => ({
      rating: r.rating,
      text: r.text?.text || r.originalText?.text || '',
      when: r.relativePublishTimeDescription || '',
      author: { name: r.authorAttribution?.displayName || 'Google user', uri: r.authorAttribution?.uri || null, photo: r.authorAttribution?.photoUri || null },
    })),
  };
}

// Returns a short-lived public image URL (googleusercontent.com). The key stays on the server.
export async function getPhotoUri(name, width) {
  if (!PHOTO_NAME.test(String(name || ''))) throw new ApiError(400, 'BAD_PHOTO', 'Invalid photo name.');
  const w = Math.min(PHOTO_MAX_WIDTH, Math.max(100, Number(width) || 800));
  const data = await placesRequest(`/${name}/media`, { query: { maxWidthPx: w, skipHttpRedirect: true }, keyInQuery: true });
  if (!data.photoUri) throw new ApiError(502, 'NO_PHOTO', 'Google did not return a photo URL.');
  return data.photoUri;
}
