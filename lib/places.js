// Thin client for Google Places API (New). The API key is sent in the X-Goog-Api-Key header
// from the server; it never reaches the browser.
import { PLACES_BASE_URL, REQUEST_TIMEOUT_MS, getApiKey, DAILY_LIMIT } from './config.js';

export class ApiError extends Error {
  constructor(status, code, message, hint) { super(message); this.status = status; this.code = code; this.hint = hint; }
}

// Simple per-instance daily guard against runaway billing (set real quotas in Google Cloud too).
let day = '', used = 0;
function countRequest() {
  const d = new Date().toISOString().slice(0, 10);
  if (d !== day) { day = d; used = 0; }
  if (used >= DAILY_LIMIT) throw new ApiError(429, 'DAILY_LIMIT', 'The daily request limit for this demo has been reached. Try again tomorrow.');
  used++;
}

const HINTS = {
  API_KEY_INVALID: 'The API key is not valid. Check GOOGLE_MAPS_API_KEY.',
  API_KEY_HTTP_REFERRER_BLOCKED: 'The key is restricted to websites (HTTP referrers). Server keys must use “None” or IP restrictions.',
  API_KEY_SERVICE_BLOCKED: 'The key is not allowed to call Places API (New). Add it under “API restrictions”.',
  SERVICE_DISABLED: 'Places API (New) is not enabled in this Google Cloud project.',
  BILLING_DISABLED: 'Billing is not enabled for this Google Cloud project.',
  RATE_LIMIT_EXCEEDED: 'Too many requests. Wait a moment and try again.',
};

async function parseError(res) {
  let body = {};
  try { body = await res.json(); } catch { /* not JSON */ }
  const e = body.error || {};
  const reason = (e.details || []).map(d => d.reason).find(Boolean) || e.status || 'UNKNOWN';
  const status = res.status === 429 ? 429 : res.status >= 500 ? 502 : res.status;
  return new ApiError(status, reason, e.message || `Google Places API returned ${res.status}`, HINTS[reason] || (res.status === 403 ? 'Check that Places API (New) and billing are enabled and the key restrictions allow it.' : undefined));
}

export async function placesRequest(path, { method = 'GET', body, fieldMask, query, keyInQuery = false } = {}) {
  const key = getApiKey();
  if (!key) throw new ApiError(500, 'NO_API_KEY', 'GOOGLE_MAPS_API_KEY is not set.');
  countRequest();
  const url = new URL(PLACES_BASE_URL + path);
  for (const [k, v] of Object.entries(query || {})) if (v !== undefined) url.searchParams.set(k, String(v));
  if (keyInQuery) url.searchParams.set('key', key); // Place Photos (New) documents the key as a query parameter
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(url, {
      method,
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        ...(fieldMask ? { 'X-Goog-FieldMask': fieldMask } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    throw new ApiError(504, err.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK', err.name === 'AbortError' ? 'Google Places API did not respond in time.' : 'Could not reach Google Places API.');
  } finally { clearTimeout(t); }
  if (!res.ok) throw await parseError(res);
  return res.json();
}
