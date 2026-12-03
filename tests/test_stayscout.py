"""Automated checks for STAYSCOUT.

Runs the real server code against tests/mock-google.mjs (a local stand-in that follows the
documented Places API (New) request/response formats). This verifies our integration code,
error handling and UI. It does NOT replace a check against the real Google API — for that,
run `npm run check` with a real key in .env.local.

Run from the project root:  python tests/test_stayscout.py
"""
import json, os, subprocess, time, urllib.request, urllib.error
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MOCK = 'http://localhost:3201/v1'
SERVERS = {  # port: extra env
    3100: {},                                                            # no key -> DEMO
    3110: {'GOOGLE_MAPS_API_KEY': 'test-key-valid', 'PLACES_API_BASE_URL': MOCK},
    3111: {'GOOGLE_MAPS_API_KEY': 'test-key-wrong', 'PLACES_API_BASE_URL': MOCK},
    3112: {'GOOGLE_MAPS_API_KEY': 'test-key-disabled', 'PLACES_API_BASE_URL': MOCK},
    3113: {'GOOGLE_MAPS_API_KEY': 'test-key-valid', 'PLACES_API_BASE_URL': MOCK, 'STAYSCOUT_FORCE_DEMO': 'true'},
}
procs, ok, bad = [], [], []
def check(name, cond):
    (ok if cond else bad).append(name); print(('✓ ' if cond else '✗ ') + name)

def get(port, path, follow=True):
    req = urllib.request.Request(f'http://localhost:{port}{path}')
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a, **k): return None
    opener = urllib.request.build_opener() if follow else urllib.request.build_opener(NoRedirect)
    try:
        r = opener.open(req); return r.status, r.headers, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read().decode()

try:
    procs.append(subprocess.Popen(['node', 'tests/mock-google.mjs'], cwd=ROOT, stdout=subprocess.DEVNULL))
    for port, env in SERVERS.items():
        e = {k: v for k, v in os.environ.items() if k not in ('GOOGLE_MAPS_API_KEY', 'STAYSCOUT_FORCE_DEMO', 'PLACES_API_BASE_URL')}
        e.update(env, PORT=str(port))
        procs.append(subprocess.Popen(['node', 'server.mjs'], cwd=ROOT, env=e, stdout=subprocess.DEVNULL))
    time.sleep(1.5)

    print('— API —')
    check('health: no key → demo', json.loads(get(3100, '/api/health')[2])['mode'] == 'demo')
    check('health: key → live', json.loads(get(3110, '/api/health')[2])['mode'] == 'live')
    check('health: forced demo', json.loads(get(3113, '/api/health')[2])['mode'] == 'demo')
    s, _, b = get(3110, '/api/hotels/search?q=Warsaw'); d = json.loads(b)
    check('live search Warsaw returns hotels', s == 200 and d['mode'] == 'live' and len(d['hotels']) == 3)
    h = d['hotels'][0]
    check('hotel has name, address, rating, review count', h['name'] and h['address'] and h['rating'] and h['reviewCount'])
    check('photo URL points to our proxy, not Google', h['photos'][0]['url'].startswith('/api/photo?name=places%2F'))
    check('missing rating is null, not 0', d['hotels'][1]['rating'] is None)
    s, hd, _ = get(3110, h['photos'][0]['url'], follow=False)
    check('photo proxy redirects (302) to image URL', s == 302 and hd['Location'].startswith('http://localhost:3201/img/'))
    check('photo redirect does not leak the key', 'key=' not in hd['Location'])
    check('invalid photo name rejected', get(3110, '/api/photo?name=../../etc')[0] == 400)
    s, _, b = get(3110, f"/api/hotels/details?id={h['id']}"); dd = json.loads(b)['hotel']
    check('details: photos, phone, website, reviews', len(dd['photos']) == 3 and dd['phone'] and dd['website'] and len(dd['reviews']) == 1)
    check('details: photo author attribution kept', dd['photos'][0]['attributions'][0]['name'] == 'Photographer 0')
    s, _, b = get(3110, '/api/hotels/search?q=Nowhereland')
    check('no results → empty list (200)', s == 200 and json.loads(b)['hotels'] == [])
    s, _, b = get(3110, '/api/hotels/search?q=x')
    check('too-short query → 400 BAD_QUERY', s == 400 and json.loads(b)['error']['code'] == 'BAD_QUERY')
    s, _, b = get(3110, '/api/hotels/search?q=Rome'); r1 = json.loads(b)
    s, _, b = get(3110, f"/api/hotels/search?q=Rome&pageToken={r1['nextPageToken']}")
    check('pagination with nextPageToken', r1['nextPageToken'] == 'tok2' and json.loads(b)['hotels'][0]['name'] == 'Second Page Test Hotel')
    s, _, b = get(3111, '/api/hotels/search?q=Paris'); e = json.loads(b)['error']
    check('invalid key → clear error + hint', s == 400 and e['code'] == 'API_KEY_INVALID' and 'not valid' in e['hint'])
    s, _, b = get(3112, '/api/hotels/search?q=Paris'); e = json.loads(b)['error']
    check('API disabled → 403 with hint', s == 403 and e['code'] == 'SERVICE_DISABLED' and 'not enabled' in e['hint'])
    check('mode=demo forces demo data on live server', json.loads(get(3110, '/api/hotels/search?q=Paris&mode=demo')[2])['mode'] == 'demo')
    check('bad details id rejected', get(3110, '/api/hotels/details?id=%3Cscript%3E')[0] == 400)
    leaked = any('test-key' in get(3110, p)[2] for p in ['/', '/app.js', '/api/health', '/api/hotels/search?q=Warsaw'])
    check('API key never appears in pages, bundle or API responses', not leaked)

    print('— UI —')
    with sync_playwright() as p:
        b = p.chromium.launch(); errs = []
        pg = b.new_page(viewport={'width': 1280, 'height': 900}); pg.on('pageerror', lambda x: errs.append(str(x)))
        pg.goto('http://localhost:3110/?q=Warsaw'); pg.wait_for_selector('article'); pg.wait_for_timeout(800)
        check('LIVE badge shown', 'LIVE' in pg.inner_text('[data-testid=mode]'))
        for city, n in [('Warsaw', 3), ('Paris', 2), ('Rome', 3)]:
            pg.fill('input[aria-label=Destination]', city); pg.click('button:has-text("Search")'); pg.wait_for_selector(f'h2:has-text("Hotels in {city}")'); pg.wait_for_timeout(600)
            check(f'{city}: {n} hotel cards', pg.locator('article').count() == n)
            w = pg.evaluate("Math.max(...[...document.querySelectorAll('article img')].map(i=>i.naturalWidth))")
            check(f'{city}: photos load in the browser', w > 0)
            t = pg.inner_text('main')
            check(f'{city}: names, addresses and ratings visible', 'Test Street' in t and 'reviews)' in t)
        check('hotel without rating shows “No rating yet”', 'No rating yet' in pg.inner_text('main'))
        check('hotel without photos shows placeholder', 'No photos yet' in pg.inner_text('main'))
        pg.locator('button:has-text("Show more hotels")').click(); pg.wait_for_timeout(600)
        check('“Show more” loads next page', 'Second Page Test Hotel' in pg.inner_text('main'))
        pg.locator('article button:has-text("View details")').first.click(); pg.wait_for_selector('[role=dialog] h3:has-text("Guest reviews")')
        t = pg.inner_text('[role=dialog]')
        check('details: review, phone, website, Maps link, photo credit', 'Mock Reviewer' in t and '+48' in t and 'example.com' in t and 'Open in Google Maps' in t and 'Photographer' in t)
        pg.click('[aria-label="Next photo"]'); check('details: photo gallery navigation', '2 / 3' in pg.inner_text('[role=dialog]'))
        pg.keyboard.press('Escape')
        pg.fill('input[aria-label=Destination]', 'Nowhereland'); pg.click('button:has-text("Search")'); pg.wait_for_selector('text=No hotels found')
        check('empty results state', True)
        pg.check('text=Show demo data'); pg.wait_for_timeout(800)
        check('switch LIVE → DEMO in the UI', 'DEMO MODE' in pg.inner_text('[data-testid=mode]') and pg.locator('article').count() > 0 and 'Untick' in pg.inner_text('main'))
        pg.uncheck('text=Show demo data'); pg.wait_for_timeout(800)
        check('switch DEMO → LIVE in the UI', 'LIVE' in pg.inner_text('[data-testid=mode]'))
        # error UI
        e2 = b.new_page(); e2.goto('http://localhost:3111/?q=Paris'); e2.wait_for_selector('[role=alert]')
        t = e2.inner_text('[role=alert]')
        check('error UI explains invalid key and offers retry', 'not valid' in t and 'Try again' in t)
        # demo server
        d2 = b.new_page(viewport={'width': 390, 'height': 844}); d2.goto('http://localhost:3100/?q=Rome'); d2.wait_for_selector('article'); d2.wait_for_timeout(500)
        check('no key → DEMO badge + notice', 'DEMO MODE' in d2.inner_text('[data-testid=mode]') and 'fictional sample hotels' in d2.inner_text('main'))
        check('mobile: no horizontal scroll', d2.evaluate('document.documentElement.scrollWidth') <= 390)
        d2.locator('article button:has-text("View details")').first.click(); d2.wait_for_selector('text=Guest reviews from Google appear in LIVE MODE')
        check('demo details: no fake reviews', True)
        pg.goto('http://localhost:3110/?q=Rome'); pg.wait_for_selector('article'); pg.screenshot(path='/tmp/ss_live.png', full_page=True)
        d2.keyboard.press('Escape'); d2.screenshot(path='/tmp/ss_mobile.png')
        check('no JavaScript errors', not errs)
        b.close()
finally:
    for pr in procs: pr.terminate()
print(f'\n{len(ok)} passed, {len(bad)} failed', bad)
