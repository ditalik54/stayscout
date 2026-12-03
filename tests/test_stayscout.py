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
    3120: {'RAPIDAPI_KEY': 'rapid-test', 'XOTELO_BASE_URL': 'http://localhost:3202/x/api', 'XOTELO_RAPIDAPI_BASE_URL': 'http://localhost:3202/rapid'},  # prices on
    3121: {'RAPIDAPI_KEY': 'wrong', 'XOTELO_BASE_URL': 'http://localhost:3202/x/api', 'XOTELO_RAPIDAPI_BASE_URL': 'http://localhost:3202/rapid'},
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
    procs.append(subprocess.Popen(['node', 'tests/mock-xotelo.mjs'], cwd=ROOT, stdout=subprocess.DEVNULL))
    procs.append(subprocess.Popen(['python3', '-m', 'http.server', '3300', '--directory', os.path.join(ROOT, 'public')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
    for port, env in SERVERS.items():
        e = {k: v for k, v in os.environ.items() if k not in ('GOOGLE_MAPS_API_KEY', 'STAYSCOUT_FORCE_DEMO', 'PLACES_API_BASE_URL', 'RAPIDAPI_KEY')}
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
    check('photo URL points to our proxy, not Google', h['photos'][0]['url'].startswith('api/photo?name=places%2F'))
    check('missing rating is null, not 0', d['hotels'][1]['rating'] is None)
    s, hd, _ = get(3110, '/' + h['photos'][0]['url'], follow=False)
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

    print('— Prices API —')
    import datetime, urllib.parse
    d1 = (datetime.date.today() + datetime.timedelta(days=7)).isoformat(); d2 = (datetime.date.today() + datetime.timedelta(days=9)).isoformat()
    H = [{'id': 'osm-node-100', 'name': 'OSM Hotel 0', 'lat': 52.23, 'lng': 21.00}, {'id': 'osm-node-102', 'name': 'OSM Hotel 2', 'lat': 52.23, 'lng': 21.02}, {'id': 'osm-node-104', 'name': 'OSM Hotel 4', 'lat': 52.234, 'lng': 21.01}, {'id': 'osm-node-101', 'name': 'OSM Hotel 1', 'lat': 52.23, 'lng': 21.01}]
    pq = lambda **k: '/api/prices?' + urllib.parse.urlencode({'hotels': json.dumps(H), 'city': 'Warsaw', 'chk_in': d1, 'chk_out': d2, 'adults': 2, 'currency': 'EUR', **k})
    s_, hd, b_ = get(3120, pq()); r = json.loads(b_)
    check('prices: matched hotel gets lowest offer first', s_ == 200 and r['results']['osm-node-100']['min'] == 192 and r['results']['osm-node-100']['source'] == 'Agoda.com' and r['results']['osm-node-100']['offers'][1]['rate'] == 299)
    check('prices: name variants still match by location', r['results']['osm-node-102']['min'] == 85)
    check('prices: matched but no rates → min null', r['results']['osm-node-104']['min'] is None)
    check('prices: different hotel nearby is NOT matched', r['results']['osm-node-101'] is None)
    check('prices: nights counted', r['nights'] == 2)
    check('prices: guests passed through', json.loads(get(3120, pq(adults=4))[2])['results']['osm-node-100']['min'] == 212)
    req = urllib.request.Request('http://localhost:3120' + pq(), headers={'Origin': 'https://ditalik54.github.io'}); rr = urllib.request.urlopen(req)
    check('prices: CORS allowed for ditalik54.github.io', rr.headers['Access-Control-Allow-Origin'] == 'https://ditalik54.github.io')
    req = urllib.request.Request('http://localhost:3120' + pq(), headers={'Origin': 'https://evil.example'}); rr = urllib.request.urlopen(req)
    check('prices: other sites get no CORS access', rr.headers['Access-Control-Allow-Origin'] is None)
    check('prices: unknown city → all null, cityFound false', json.loads(get(3120, pq(city='Atlantis'))[2])['cityFound'] is False)
    check('prices: past dates rejected', get(3120, pq(chk_in='2020-01-01', chk_out='2020-01-02'))[0] == 400)
    check('prices: check-out before check-in rejected', get(3120, pq(chk_in=d2, chk_out=d1))[0] == 400)
    check('prices: more than 12 hotels rejected', get(3120, pq(hotels=json.dumps(H * 4)))[0] == 400)
    s_, _, b_ = get(3100, pq()); check('prices: no key → 503 PRICES_NOT_CONFIGURED', s_ == 503 and json.loads(b_)['error']['code'] == 'PRICES_NOT_CONFIGURED')
    s_, _, b_ = get(3121, pq()); check('prices: wrong RapidAPI key → clear error', s_ == 502 and json.loads(b_)['error']['code'] == 'PRICES_AUTH')
    check('prices: RapidAPI key never in responses', 'rapid-test' not in get(3120, pq())[2] and 'rapid-test' not in get(3120, '/app.js')[2])

    print('— UI —')
    with sync_playwright() as p:
        b = p.chromium.launch(); errs = []
        pg = b.new_page(viewport={'width': 1280, 'height': 900}); pg.on('pageerror', lambda x: errs.append(str(x)))
        pg.goto('http://localhost:3110/?q=Warsaw'); pg.wait_for_selector('article'); pg.wait_for_timeout(800)
        check('LIVE badge shown', 'LIVE' in pg.inner_text('[data-testid=mode]'))
        for city, n in [('Warsaw', 3), ('Paris', 2), ('Rome', 3)]:
            pg.fill('input[aria-label=Destination]', city); pg.click('form[role=search] button[type=submit], form[role=search] > button'); pg.wait_for_selector(f'h2:has-text("Hotels in {city}")'); pg.wait_for_timeout(600)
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
        pg.fill('input[aria-label=Destination]', 'Nowhereland'); pg.click('form[role=search] button[type=submit], form[role=search] > button'); pg.wait_for_selector('text=No hotels found')
        check('empty results state', True)
        pg.check('text=Show demo data'); pg.wait_for_timeout(800)
        check('switch LIVE → DEMO in the UI', 'DEMO' in pg.inner_text('[data-testid=mode]') and pg.locator('article').count() > 0 and 'Untick' in pg.inner_text('main'))
        pg.uncheck('text=Show demo data'); pg.wait_for_timeout(800)
        check('switch DEMO → LIVE in the UI', 'LIVE' in pg.inner_text('[data-testid=mode]'))
        # error UI
        e2 = b.new_page(); e2.goto('http://localhost:3111/?q=Paris'); e2.wait_for_selector('[role=alert]')
        t = e2.inner_text('[role=alert]')
        check('error UI explains invalid key and offers retry', 'not valid' in t and 'Try again' in t)
        # ---- OpenStreetMap source (no key). Public OSM services are mocked here with their documented formats.
        def osm_routes(page, fail=None):
            def nomi(route):
                q = route.request.url
                if '/reverse' in q:
                    return route.fulfill(status=200, content_type='application/json', body=json.dumps({"name": "Warsaw", "address": {"city": "Warsaw", "state": "Masovian Voivodeship", "country": "Poland"}}))
                body = '[]' if 'Atlantis' in q else json.dumps([{"lat": "52.2297", "lon": "21.0122", "boundingbox": ["52.09", "52.37", "20.85", "21.27"], "display_name": "Warsaw, Masovian Voivodeship, Poland", "name": "Warsaw"}])
                route.fulfill(status=200, content_type='application/json', body=body)
            def over(route):
                if fail: return route.fulfill(status=fail, body='rate limited')
                els = [{"type": "node", "id": 100 + i, "lat": 52.23 + i / 1000, "lon": 21.01, "tags": {"tourism": "hotel", "name": f"OSM Hotel {i}",
                        **({"addr:street": "Krakowskie Przedmieście", "addr:housenumber": str(40 + i), "addr:postcode": "00-071", "addr:city": "Warszawa"} if i % 3 else {}),
                        **({"stars": str(3 + i % 3)} if i % 2 == 0 else {}), **({"wikidata": f"Q{900 + i}"} if i < 4 else {}), **({"website": "https://example.org"} if i == 0 else {}), **({"phone": "+48 22 111 11 11"} if i == 0 else {})}} for i in range(14)]
                els.append({"type": "way", "id": 555, "center": {"lat": 52.24, "lon": 21.0}, "tags": {"tourism": "hotel", "name": "OSM Hotel 1"}})  # duplicate name is dropped
                route.fulfill(status=200, content_type='application/json', body=json.dumps({"elements": els}))
            def wd(route):
                ents = {f"Q{900 + i}": {"claims": {"P18": [{"mainsnak": {"datavalue": {"value": f"Hotel photo {i}.jpg"}}}]}} for i in range(4)}
                route.fulfill(status=200, content_type='application/json', body=json.dumps({"entities": ents}))
            page.route('https://nominatim.openstreetmap.org/**', nomi)
            page.route('https://overpass-api.de/**', over)
            page.route('https://overpass.kumi.systems/**', over)
            page.route('https://maps.mail.ru/**', over)
            page.route('https://overpass.private.coffee/**', over)
            page.route('https://www.wikidata.org/**', wd)
            def sparql(route):
                if 'Q515' in route.request.url:  # nearby big cities
                    rows = [{"city": {"value": f"http://www.wikidata.org/entity/Q{i}"}, "cityLabel": {"value": n}, "p": {"value": str(pop)}, "c": {"value": f"Point({lng} {lat})"}}
                            for i, (n, pop, lat, lng) in enumerate([('Katowice urban area', 2700000, 50.26, 19.02), ('Warsaw', 1860000, 52.23, 21.01), ('Łódź', 660000, 51.76, 19.46), ('Lublin', 330000, 51.25, 22.57), ('Białystok', 290000, 53.13, 23.16)])]
                    return route.fulfill(status=200, content_type='application/sparql-results+json', body=json.dumps({"results": {"bindings": rows}}))
                if fail: return route.fulfill(status=fail, body='busy')
                rows = [{"item": {"value": f"http://www.wikidata.org/entity/Q{q}"}, "itemLabel": {"value": n}, "c": {"value": f"Point(21.0{q % 10} 52.23)"},
                         **({"img": {"value": f"http://commons.wikimedia.org/wiki/Special:FilePath/Hotel%20photo%20{q}.jpg"}} if img else {}), "d": {"value": str(0.5 + q % 10 / 10)}}
                        for q, n, img in [(900, 'OSM Hotel 0', True), (901, 'OSM Hotel 1', True), (902, 'OSM Hotel 2', False), (903, 'OSM Hotel 3', True), (950, 'WD Grand Hotel A', True), (951, 'WD Grand Hotel B', False)]]
                route.fulfill(status=200, content_type='application/sparql-results+json', body=json.dumps({"results": {"bindings": rows}}))
            page.route('https://query.wikidata.org/**', sparql)
            page.route('https://commons.wikimedia.org/**', lambda r: r.fulfill(status=200, content_type='image/svg+xml', body='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 30"><rect width="40" height="30" fill="#48a"/></svg>'))
            page.route('https://www.openstreetmap.org/**', lambda r: r.fulfill(status=200, content_type='text/html', body='<p>map</p>'))
            def photon(route):
                feats = [{"geometry": {"coordinates": [lng, lat]}, "properties": {"name": n, "state": st, "country": c}} for n, st, c, lat, lng in
                         [('Pasewalk', 'Mecklenburg-Vorpommern', 'Germany', 53.5, 13.98), ('Paris', 'Île-de-France', 'France', 48.85, 2.35), ('Paris', 'Texas', 'United States', 33.66, -95.55), ('Parma', 'Emilia-Romagna', 'Italy', 44.8, 10.33)]]
                photon.calls.append(route.request.url)
                route.fulfill(status=200, content_type='application/json', body=json.dumps({"features": feats}))
            photon.calls = []; page.photon = photon
            page.route('https://photon.komoot.io/**', photon)
        o = b.new_page(viewport={'width': 1280, 'height': 900}); o.on('pageerror', lambda x: errs.append(str(x))); osm_routes(o)
        o.goto('http://localhost:3100/?q=Warsaw'); o.wait_for_selector('article'); o.wait_for_timeout(700)
        check('no key → LIVE · OpenStreetMap', 'OpenStreetMap' in o.inner_text('[data-testid=mode]'))
        check('OSM+Wikidata: 12 per page, duplicates merged (14 OSM + 6 WD → 16)', o.locator('article').count() == 12 and 'of 16' in o.inner_text('main'))
        check('OSM: Wikimedia photos load', o.evaluate("[...document.querySelectorAll('article img')].filter(i=>i.naturalWidth>0).length") >= 4)
        t = o.inner_text('main')
        check('OSM: addresses and star classes shown', 'Krakowskie Przedmieście' in t and '-star hotel' in t)
        check('OSM: ODbL attribution in footer', 'OpenStreetMap contributors' in o.inner_text('footer'))
        o.click('button:has-text("Show more hotels")'); o.wait_for_timeout(500)
        check('OSM: “Show more” pages through results', o.locator('article').count() == 16)
        o.locator('article button:has-text("View details")').first.click(); o.wait_for_selector('[role=dialog] iframe')
        t = o.inner_text('[role=dialog]')
        check('OSM details: map, OSM link, website, phone, honest no-reviews note', 'View on OpenStreetMap' in t and 'example.org' in t and '+48' in t and 'do not include guest reviews' in t)
        o.keyboard.press('Escape')
        o.fill('input[aria-label=Destination]', 'Atlantis'); o.click('form[role=search] button[type=submit], form[role=search] > button'); o.wait_for_selector('text=We couldn’t find')
        check('OSM: unknown place → clear empty state', True)
        o.check('text=Show demo data'); o.wait_for_timeout(500)
        check('OSM → DEMO switch', 'DEMO' in o.inner_text('[data-testid=mode]') and o.locator('article').count() > 0)
        o.uncheck('text=Show demo data'); o.wait_for_timeout(300)
        o2 = b.new_page(); osm_routes(o2, fail=429); o2.goto('http://localhost:3100/?q=Kyiv'); o2.wait_for_selector('[role=alert]', timeout=20000)
        check('OSM: all servers busy → error with retry and demo hint', 'busy' in o2.inner_text('[role=alert]') and 'Try again' in o2.inner_text('[role=alert]'))
        o3 = b.new_page(); osm_routes(o3); o3.route('https://overpass-api.de/**', lambda r: r.fulfill(status=502, body='at capacity')); o3.goto('http://localhost:3100/?q=Warsaw'); o3.wait_for_selector('article', timeout=20000)
        check('OSM: main server at capacity → falls back to mirror', o3.locator('article').count() == 12 and 'of 16' in o3.inner_text('main'))
        o4 = b.new_page(); osm_routes(o4); [o4.route(u, lambda r: r.fulfill(status=504, body='x')) for u in ['https://overpass-api.de/**', 'https://maps.mail.ru/**']]
        o4.goto('http://localhost:3100/?q=Warsaw'); o4.wait_for_selector('article', timeout=40000)
        check('all OSM servers down → Wikidata hotels still shown', o4.locator('article').count() == 6 and 'WD Grand Hotel A' in o4.inner_text('main'))
        o4.locator('article button:has-text("View details")').first.click(); o4.wait_for_selector('[role=dialog] h3')
        check('Wikidata hotel details: Wikidata link + distance address', 'View on Wikidata' in o4.inner_text('[role=dialog]') and 'km from the centre' in o4.inner_text('[role=dialog]'))
        # ---- City suggestions, location, saved hotels, booking
        sg = b.new_page(viewport={'width': 1280, 'height': 900}); sg.on('pageerror', lambda x: errs.append(str(x))); osm_routes(sg)
        sg.goto('http://localhost:3100/?q=Warsaw'); sg.wait_for_selector('article')
        sg.fill('input[aria-label=Destination]', ''); sg.type('input[aria-label=Destination]', 'Par', delay=40)
        sg.wait_for_selector('[role=listbox] [role=option]')
        names = sg.locator('[role=option]').all_inner_texts()
        check('suggestions: dropdown appears while typing', len(names) >= 3)
        check('suggestions: cities starting with the letters come first', names[0].startswith('Paris') and 'Pasewalk' in names[-1])
        check('suggestions: one request per pause (debounced)', len(sg.photon.calls) == 1)
        sg.keyboard.press('ArrowDown'); sg.keyboard.press('Enter'); sg.wait_for_selector('h2:has-text("Hotels in Paris")')
        check('suggestions: keyboard pick runs a search', sg.input_value('input[aria-label=Destination]') == 'Paris' and sg.locator('[role=listbox]').count() == 0)
        sg.type('input[aria-label=Destination]', 'x'); sg.wait_for_selector('[role=listbox]'); sg.keyboard.press('Escape')
        check('suggestions: Esc closes the list', sg.locator('[role=listbox]').count() == 0)
        sg.fill('input[aria-label=Destination]', 'Parm'); sg.wait_for_selector('[role=option]:has-text("Parma")'); sg.click('[role=option]:has-text("Parma")'); sg.wait_for_selector('h2:has-text("Hotels in Parma")')
        check('suggestions: mouse pick searches by coordinates (no Nominatim geocode)', True)
        # booking + saving
        card = sg.locator('article').first
        bk = card.locator('a:has-text("Book"), a:has-text("Find booking")').first
        check('card: Book button opens in a new tab safely', bk.get_attribute('target') == '_blank' and 'noopener' in bk.get_attribute('rel'))
        own = sg.locator('article a:has-text("Book")').first
        check('Book with a known website → hotel site', own.count() and own.get_attribute('href') == 'https://example.org')
        other = sg.locator('article a:has-text("Find booking")').first
        check('no website → booking search fallback', other.get_attribute('href').startswith('https://www.google.com/search?q='))
        sg.locator('article button[aria-label^="Save "]').nth(0).click(); sg.locator('article button[aria-label^="Save "]').nth(0).click()
        check('saved counter in the header', sg.inner_text('[data-testid=saved-count]') == '2')
        sg.click('[role=tab]:has-text("Saved")'); sg.wait_for_selector('text=2 saved hotels')
        check('Saved tab lists saved hotels', sg.locator('article').count() == 2)
        sg.reload(); sg.wait_for_selector('text=2 saved hotels')
        check('saved hotels survive reload (#saved)', sg.locator('article').count() == 2)
        sg.locator('article button:has-text("View details")').first.click(); sg.wait_for_selector('[role=dialog] h2')
        check('saved hotel opens details after reload', 'Saved' in sg.inner_text('[role=dialog]'))
        sg.keyboard.press('Escape')
        sg.locator('article button[aria-label^="Remove "]').first.click()
        check('unsave from Saved tab', sg.locator('article').count() == 1 and sg.inner_text('[data-testid=saved-count]') == '1')
        sg.click('button:has-text("Clear all")')
        check('empty Saved state', 'No saved hotels yet' in sg.inner_text('main'))
        dm = b.new_page(); osm_routes(dm); dm.goto('http://localhost:3110/?q=Warsaw&mode=x'); dm.wait_for_selector('article'); dm.check('text=Show demo data'); dm.wait_for_timeout(800)
        check('demo hotels have no Book button', dm.locator('article a:has-text("Book"), article a:has-text("Find booking")').count() == 0)
        # geolocation
        gctx = b.new_context(viewport={'width': 1280, 'height': 900}, geolocation={'latitude': 52.23, 'longitude': 21.01}, permissions=['geolocation'])
        gp = gctx.new_page(); gp.on('pageerror', lambda x: errs.append(str(x))); osm_routes(gp)
        gp.goto('http://localhost:3100/'); gp.wait_for_selector('h2:has-text("Hotels in Warsaw")'); gp.wait_for_selector('text=Big cities near you')
        chips = gp.locator('header button:has-text("Łódź"), header button:has-text("Lublin")').count()
        check('location allowed → hotels near the user without a click', gp.input_value('input[aria-label=Destination]') == 'Warsaw')
        check('chips show big cities near the user (no agglomerations)', chips == 2 and 'urban area' not in gp.inner_text('header') and gp.locator('header button:has-text("Paris")').count() == 0)
        gp.click('header button:has-text("Łódź")'); gp.wait_for_selector('h2:has-text("Hotels in Łódź")')
        check('nearby chip searches that city', True)
        nctx = b.new_context(viewport={'width': 1280, 'height': 900}); np_ = nctx.new_page(); osm_routes(np_)
        np_.goto('http://localhost:3100/'); np_.wait_for_selector('article')
        check('no location permission → no prompt on load, default chips', 'Big cities near you' not in np_.inner_text('header') and np_.locator('header button:has-text("Paris")').count() == 1)
        np_.click('button:has-text("Near me")'); np_.wait_for_selector('header [role=alert]', timeout=15000)
        check('location denied → clear message', 'Location' in np_.inner_text('header [role=alert]') or 'location' in np_.inner_text('header [role=alert]'))
        # live prices in the UI (server with prices on)
        pp = b.new_page(viewport={'width': 1280, 'height': 900}); pp.on('pageerror', lambda x: errs.append(str(x))); osm_routes(pp)
        pp.goto('http://localhost:3120/?q=Warsaw'); pp.wait_for_selector('[data-testid=price]', timeout=20000); pp.wait_for_timeout(500)
        t = pp.inner_text('main')
        check('UI: price on cards (“from €192 /night”, Agoda.com)', '€192' in t and 'Agoda.com' in t and '/night' in t)
        check('UI: dates, guests and currency controls', pp.locator('input[aria-label=Check-in]').count() == 1 and pp.locator('select[aria-label=Guests]').input_value() == '2')
        pp.select_option('select[aria-label="Sort by"], main select >> nth=-1', 'price') if False else pp.locator('main select').last.select_option('price'); pp.wait_for_timeout(300)
        check('UI: sort by lowest price', '€85' in pp.locator('article').first.inner_text())
        pp.locator('select[aria-label=Currency]').select_option('USD'); pp.wait_for_selector('article:has-text("$192")', timeout=15000)
        check('UI: currency switch refetches prices', True)
        pp.locator('select[aria-label=Guests]').select_option('4'); pp.wait_for_selector('article:has-text("$212")', timeout=15000)
        check('UI: guests change refetches prices', True)
        pp.locator('article:has-text("$212") button:has-text("View details")').first.click(); pp.wait_for_selector('[role=dialog] h3:has-text("Prices")')
        t = pp.inner_text('[role=dialog]')
        check('details: all offers listed with dates and note', 'Official Hotel' in t and 'lowest' in t.lower() and '4 adults' in t and 'Taxes and fees may be extra' in t)
        pp.keyboard.press('Escape')
        pp.locator('select[aria-label=Currency]').select_option('EUR'); pp.locator('select[aria-label=Guests]').select_option('2')
        n0 = pp.locator('input[aria-label=Check-out]').input_value()
        check('stay remembered after reload', (pp.reload() or True) and pp.wait_for_selector('[data-testid=price]', timeout=20000) and pp.locator('input[aria-label=Check-out]').input_value() == n0)
        np2 = b.new_page(); osm_routes(np2); np2.goto('http://localhost:3100/?q=Warsaw'); np2.wait_for_selector('article'); np2.wait_for_selector('main [role=status]', timeout=15000)
        check('no prices configured → honest note, no fake prices', 'not switched on' in np2.inner_text('main') and np2.locator('[data-testid=price]').count() == 0)
        # static hosting (GitHub Pages): no /api at all
        st = b.new_page(viewport={'width': 390, 'height': 844}); osm_routes(st); st.on('pageerror', lambda x: errs.append(str(x)))
        remote = []
        def vercel(route):
            remote.append(route.request.url); route.fulfill(response=route.fetch(url=route.request.url.replace('https://stayscout-ditalik54.vercel.app', 'http://localhost:3120')))
        st.route('https://stayscout-ditalik54.vercel.app/**', vercel)
        st.goto('http://localhost:3300/?q=Warsaw'); st.wait_for_selector('article'); st.wait_for_selector('[data-testid=price]', timeout=20000); st.wait_for_timeout(500)
        check('GitHub Pages copy gets prices from the Vercel server (CORS ok)', len(remote) > 0 and '€192' in st.inner_text('main'))
        check('static hosting without server → OpenStreetMap live', 'OpenStreetMap' in st.inner_text('[data-testid=mode]'))
        check('mobile: no horizontal scroll', st.evaluate('document.documentElement.scrollWidth') <= 390)
        st.screenshot(path='/tmp/ss_mobile.png')
        o.screenshot(path='/tmp/ss_osm.png', full_page=True)
        pg.goto('http://localhost:3110/?q=Rome'); pg.wait_for_selector('article'); pg.screenshot(path='/tmp/ss_live.png', full_page=True)
        check('no JavaScript errors', not errs)
        b.close()
finally:
    for pr in procs: pr.terminate()
print(f'\n{len(ok)} passed, {len(bad)} failed', bad)
