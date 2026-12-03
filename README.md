# STAYSCOUT — hotel search with Google Places API (New)

Search hotels in any city and see real photos, names, addresses, ratings and reviews from Google.
Portfolio project by [ditalik54](https://ditalik54.github.io/).

![STAYSCOUT](preview.png)

## How it works

```
Browser (public/)  ──►  /api/hotels/search    ──►  places:searchText        (Text Search New)
                   ──►  /api/hotels/details   ──►  places/{id}              (Place Details New)
                   ──►  /api/photo            ──►  places/{id}/photos/…/media (Place Photos New)
                                    ▲
                     GOOGLE_MAPS_API_KEY lives only here (server)
```

- The **API key never reaches the browser**. The frontend only calls our own `/api/*` routes.
  Photos are served by `/api/photo`, which asks Google for a short-lived image URL and redirects to it.
- **DEMO MODE** runs automatically when no key is set (fictional hotels, clearly labelled, no fake reviews).
  **LIVE MODE** turns on as soon as `GOOGLE_MAPS_API_KEY` is set. With a key, the UI can still switch to demo data.
- Field masks request only the fields the UI shows (they decide the billed SKU).
- Errors from Google (invalid key, API not enabled, billing, quota, timeouts) are turned into clear messages.
- Loading skeletons, empty results, “Show more” pagination, photo gallery with author attributions.

## Project structure

```
api/                  Vercel serverless routes (health, hotels/search, hotels/details, photo)
lib/config.js         Places API configuration, field masks, env variables
lib/places.js         HTTP client: auth header, timeouts, error mapping, daily safety limit
lib/hotels.js         Hotel search, hotel details and hotel photos services
lib/demo.js           DEMO MODE sample data
lib/handlers.js       Route logic shared by Vercel and the local server
server.mjs            Local server (no dependencies): serves public/ + /api
scripts/check-api.mjs Live check with your real key (Warsaw, Paris, Rome)
src/                  React + Tailwind frontend (built into public/)
tests/                Mock of Places API (New) + automated browser tests
.env.local.example    Template for your key
```

## Run locally

Requires Node.js 18+. No `npm install` needed.

```bash
cp .env.local.example .env.local     # then put your key after GOOGLE_MAPS_API_KEY=
node server.mjs                      # http://localhost:3000
npm run check                        # live test against Google with your key
```

Without a key the app starts in DEMO MODE.

## Deploy (Vercel)

Import the repository in Vercel, add the environment variable `GOOGLE_MAPS_API_KEY` in
*Project → Settings → Environment Variables*, and deploy. `public/` is prebuilt; `api/` becomes serverless functions.

## Google Cloud setup (summary)

1. Create a project: https://console.cloud.google.com/projectcreate (name: `STAYSCOUT`)
2. Link billing (required by Google Maps Platform): https://console.cloud.google.com/billing
3. Enable **Places API (New)**: https://console.cloud.google.com/apis/library/places.googleapis.com
4. Create an API key: https://console.cloud.google.com/apis/credentials → *Create credentials → API key*
5. Restrict the key: *API restrictions → Restrict key → Places API (New)*.
   This key is used only on the server, so do **not** use “Websites (HTTP referrers)” restrictions.
6. Protect your budget: set a daily request quota
   (https://console.cloud.google.com/apis/api/places.googleapis.com/quotas) and a budget alert
   (https://console.cloud.google.com/billing/budgets).

## Tests

```bash
python tests/test_stayscout.py
```

43 checks run the real server code against `tests/mock-google.mjs`, a local stand-in that follows the
documented request/response formats: search in Warsaw, Paris and Rome, photos, ratings, addresses,
details, pagination, empty results, invalid key, disabled API, DEMO/LIVE switching, mobile layout,
and that the key never appears in pages, the JS bundle or API responses.
These tests prove the integration code; the real Google API is verified separately with `npm run check`
or on the deployed app with a real key.

## Security

- `.env.local` is in `.gitignore` — never commit keys.
- Server-side key only, restricted to Places API (New).
- Input validation, per-client rate limit and a daily request cap (`STAYSCOUT_DAILY_LIMIT`).
