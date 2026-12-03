// Google Places API (New) configuration — server-side only. Never import this file in frontend code.

export const PLACES_BASE_URL = process.env.PLACES_API_BASE_URL || 'https://places.googleapis.com/v1'; // override is used only by the local mock in tests/

export const getApiKey = () => (process.env.GOOGLE_MAPS_API_KEY || '').trim();
export const forceDemo = () => /^(1|true|yes)$/i.test(process.env.STAYSCOUT_FORCE_DEMO || '');
export const isLive = () => !forceDemo() && getApiKey().length > 0;
export const DAILY_LIMIT = Number(process.env.STAYSCOUT_DAILY_LIMIT) || 300;

export const REQUEST_TIMEOUT_MS = 8000;
export const PAGE_SIZE = 12;
export const LANGUAGE = 'en';

// Field masks: ask only for what the UI shows (fields decide the billed SKU).
// rating + userRatingCount make Text Search bill as "Text Search Enterprise".
export const SEARCH_FIELDS = [
  'places.id', 'places.displayName', 'places.formattedAddress', 'places.shortFormattedAddress',
  'places.location', 'places.rating', 'places.userRatingCount', 'places.priceLevel',
  'places.photos', 'places.primaryTypeDisplayName', 'places.googleMapsUri', 'places.websiteUri', 'nextPageToken',
].join(',');

export const DETAILS_FIELDS = [
  'id', 'displayName', 'formattedAddress', 'location', 'rating', 'userRatingCount', 'priceLevel',
  'photos', 'primaryTypeDisplayName', 'googleMapsUri', 'websiteUri', 'internationalPhoneNumber',
  'editorialSummary', 'reviews',
].join(',');

export const PHOTO_MAX_WIDTH = 1600;
