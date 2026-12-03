import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LuSearch, LuStar, LuMapPin, LuX, LuGlobe, LuPhone, LuExternalLink, LuChevronLeft, LuChevronRight, LuImageOff, LuTriangleAlert, LuRotateCcw, LuBedDouble, LuSearchX, LuLoaderCircle, LuInfo, LuHeart, LuLocateFixed, LuCalendarCheck, LuBuilding2, LuUsers, LuTag } from 'react-icons/lu';
import { getHealth, searchHotels, getHotel } from './api.js';
import { setPriceServer, loadStay, saveStay, nightsOf, stayKey, money, fetchPrices } from './prices.js';
import { suggestCities, getPosition, geoPermission, reverseCity, nearbyCities } from './geo.js';

const cx = (...a) => a.filter(Boolean).join(' ');
const DESTINATIONS = ['Warsaw', 'Paris', 'Rome', 'Lisbon', 'Kraków', 'Barcelona'].map(name => ({ name }));
const fmtCount = n => new Intl.NumberFormat('en-GB').format(n);

// ---- Saved hotels (stored only in this browser) ----
const SAVED_KEY = 'stayscout-saved';
const loadSaved = () => { try { const v = JSON.parse(localStorage.getItem(SAVED_KEY)); return Array.isArray(v) ? v : []; } catch { return []; } };
const snapshot = (h, city) => ({ id: h.id, city: h.city || city || null, source: h.source, name: h.name, address: h.address, shortAddress: h.shortAddress, type: h.type, stars: h.stars ?? null, rating: h.rating ?? null, reviewCount: h.reviewCount ?? null, priceLevel: h.priceLevel ?? null, location: h.location, distanceKm: h.distanceKm ?? null, website: h.website || null, mapsUrl: h.mapsUrl || null, osmUrl: h.osmUrl || null, wikidataUrl: h.wikidataUrl || null, phone: h.phone || null, photos: (h.photos || []).slice(0, 4), photoCount: h.photoCount || (h.photos || []).length, savedAt: Date.now() });

// Where "Book" leads: the hotel's own website when we know it, otherwise a web search for booking options.
export function bookingLink(h) {
  if (!h || h.id?.startsWith('demo-')) return null;
  if (h.website && /^https?:\/\//i.test(h.website)) return { url: h.website, label: 'Book on hotel site', own: true };
  const city = (h.address || '').split(',').slice(-2).join(' ');
  return { url: `https://www.google.com/search?q=${encodeURIComponent(`${h.name} ${city} book`)}`, label: 'Find booking options', own: false };
}

export default function App() {
  const params = new URLSearchParams(location.search);
  const [health, setHealth] = useState(null);
  const [demo, setDemo] = useState(false);
  const [view, setView] = useState(() => location.hash === '#saved' ? 'saved' : 'search');
  const [input, setInput] = useState(() => params.get('q') || '');
  const [query, setQuery] = useState('');
  const [state, setState] = useState({ status: 'idle', hotels: [], next: null, error: null, mode: null });
  const [more, setMore] = useState(false);
  const [sort, setSort] = useState('relevance');
  const [open, setOpen] = useState(null);
  const [saved, setSaved] = useState(loadSaved);
  const [me, setMe] = useState(null);          // { lat, lng, name, label }
  const [geo, setGeo] = useState({ status: 'idle', error: null });
  const [chips, setChips] = useState(DESTINATIONS);
  const [chipsNearby, setChipsNearby] = useState(false);
  const [stay, setStayRaw] = useState(loadStay);
  const [prices, setPrices] = useState({});
  const [priceErr, setPriceErr] = useState(null);
  const priceRef = useRef({});
  const setStay = s => { setStayRaw(s); saveStay(s); };
  const reqId = useRef(0);
  const shownRef = useRef(0);
  const lastRun = useRef(null);

  useEffect(() => { getHealth().then(h => { setPriceServer(h.server); setHealth(h); }); }, []);
  useEffect(() => { try { localStorage.setItem(SAVED_KEY, JSON.stringify(saved)); } catch { } }, [saved]);
  useEffect(() => { const f = () => setView(location.hash === '#saved' ? 'saved' : 'search'); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  const go = v => { history.replaceState(null, '', v === 'saved' ? '#saved' : location.pathname + location.search); setView(v); window.scrollTo({ top: 0 }); };

  const isSaved = id => saved.some(x => x.id === id);
  const toggleSave = h => setSaved(list => list.some(x => x.id === h.id) ? list.filter(x => x.id !== h.id) : [snapshot(h, query), ...list]);

  const run = useCallback(async (q, useDemo, point, keepView = false) => {
    q = q.trim(); if (q.length < 2) { setState(s => ({ ...s, status: 'error', error: { code: 'BAD_QUERY', message: 'Type at least 2 characters.' } })); return; }
    const id = ++reqId.current;
    lastRun.current = { q, point };
    setQuery(q); setState(s => ({ ...s, status: 'loading', error: null }));
    const u = new URL(location.href); u.searchParams.set('q', q); if (!keepView) u.hash = ''; history.replaceState(null, '', u);
    if (!keepView) setView('search');
    try {
      const onUpdate = async () => {
        if (id !== reqId.current) return;
        try {
          const shown = shownRef.current, pages = Math.max(1, Math.ceil(shown / 12)); let hotels = [], last;
          for (let p = 0; p < pages; p++) { last = await searchHotels(q, { pageToken: p ? String(p) : undefined, provider: health?.provider, point }); hotels = hotels.concat(last.hotels); }
          if (id === reqId.current) setState(s => ({ ...s, hotels, next: last.nextPageToken, total: last.total, enriched: true }));
        } catch { /* keep the first results */ }
      };
      const r = await searchHotels(q, { demo: useDemo, provider: health?.provider, onUpdate, point });
      if (id !== reqId.current) return;
      setState({ status: r.hotels.length ? 'done' : 'empty', hotels: r.hotels, next: r.nextPageToken, error: null, mode: r.mode, place: r.place, total: r.total, notFound: r.place === null });
    } catch (e) { if (id === reqId.current) setState({ status: 'error', hotels: [], next: null, error: e, mode: null }); }
  }, [health]);

  // Location: find the user's city, nearby big cities and hotels around them.
  const locate = useCallback(async ({ silent = false, search = true } = {}) => {
    setGeo({ status: 'loading', error: null });
    try {
      const pos = await getPosition();
      let place = { ...pos, name: 'your location', label: 'Near you' };
      try { const c = await reverseCity(pos); place = { ...pos, name: c.name, label: c.label }; } catch { }
      setMe(place); setGeo({ status: 'ready', error: null });
      if (search) { setInput(place.name); run(place.name, demo, place, silent); }
      nearbyCities(pos).then(list => {
        const own = list.some(c => c.name.toLowerCase() === place.name.toLowerCase()) ? [] : [{ name: place.name, lat: pos.lat, lng: pos.lng }];
        const all = [...own, ...list].slice(0, 6);
        if (all.length) { setChips(all); setChipsNearby(true); }
      }).catch(() => { });
      return place;
    } catch (e) {
      setGeo({ status: 'error', error: silent ? null : e });
      return null;
    }
  }, [run, demo]);

  // First load: a city from the link, else hotels near the user (only if location was already allowed), else Warsaw.
  useEffect(() => {
    if (!health) return;
    (async () => {
      if (input) { run(input, demo, undefined, true); if ((await geoPermission()) === 'granted') locate({ silent: true, search: false }); return; }
      if ((await geoPermission()) === 'granted' && await locate({ silent: true })) return;
      setInput('Warsaw'); run('Warsaw', demo, undefined, true);
    })();
  }, [health]); // eslint-disable-line

  useEffect(() => { if (health && lastRun.current) run(lastRun.current.q, demo, lastRun.current.point, true); }, [demo]); // eslint-disable-line

  const loadMore = async () => {
    setMore(true);
    try { const r = await searchHotels(query, { pageToken: state.next, demo, provider: health?.provider, point: lastRun.current?.point }); setState(s => ({ ...s, hotels: [...s.hotels, ...r.hotels.filter(h => !s.hotels.some(x => x.id === h.id))], next: r.nextPageToken })); }
    catch (e) { setState(s => ({ ...s, moreError: e.message })); }
    setMore(false);
  };

  shownRef.current = state.hotels.length;
  const hotels = useMemo(() => {
    const a = [...state.hotels];
    if (sort === 'rating') a.sort((x, y) => ((y.rating ?? y.stars ?? -1) - (x.rating ?? x.stars ?? -1)));
    if (sort === 'reviews') a.sort((x, y) => (y.reviewCount ?? -1) - (x.reviewCount ?? -1));
    if (sort === 'distance') a.sort((x, y) => (x.distanceKm ?? 1e9) - (y.distanceKm ?? 1e9));
    if (sort === 'price') { const k = stayKey(stay), p = h => prices[k + '|' + h.id]?.min ?? 1e12; a.sort((x, y) => p(x) - p(y)); }
    return a;
  }, [state.hotels, sort, sort === 'price' && prices, stay]); // eslint-disable-line

  // Prices for the hotels on screen (in batches of 12, per city), for the chosen dates and guests.
  const visible = useMemo(() => view === 'saved' ? saved : (state.status === 'done' && state.mode !== 'demo' ? state.hotels : []), [view, saved, state.status, state.mode, state.hotels]);
  useEffect(() => {
    if (!health || priceErr?.code === 'PRICES_NOT_CONFIGURED') return;
    const sk = stayKey(stay), groups = {};
    for (const h of visible) {
      if (h.id.startsWith('demo-') || !h.location || (sk + '|' + h.id) in priceRef.current) continue;
      const c = h.city || query; if (c) (groups[c] ||= []).push(h);
    }
    for (const [city, hs] of Object.entries(groups)) for (let i = 0; i < hs.length; i += 12) {
      const batch = hs.slice(i, i + 12);
      batch.forEach(h => { priceRef.current[sk + '|' + h.id] = 'loading'; });
      fetchPrices(batch, city, stay)
        .then(r => { batch.forEach(h => { priceRef.current[sk + '|' + h.id] = r.results?.[h.id] ?? null; }); setPriceErr(null); },
          e => { batch.forEach(h => { priceRef.current[sk + '|' + h.id] = null; }); setPriceErr(e); })
        .finally(() => setPrices({ ...priceRef.current }));
    }
    setPrices({ ...priceRef.current });
  }, [visible, stay, health]); // eslint-disable-line
  const priceOf = h => prices[stayKey(stay) + '|' + h.id];

  const showingDemo = state.mode === 'demo';
  const pick = c => { setInput(c.name); run(c.name, demo, c.lat != null ? { lat: c.lat, lng: c.lng, name: c.name, label: c.region ? `${c.name}, ${c.region}` : c.name } : undefined); };
  const cardProps = h => ({ h, onOpen: () => setOpen(h), saved: isSaved(h.id), onSave: () => toggleSave(h), price: priceOf(h), currency: stay.currency, nights: nightsOf(stay) });

  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-ink-900 text-white relative">
        <div className="absolute inset-0 overflow-hidden pointer-events-none"><div className="absolute inset-0 opacity-70 bg-[radial-gradient(900px_420px_at_85%_-10%,#ff7a5944,transparent_60%),radial-gradient(700px_380px_at_0%_120%,#1f8a7a66,transparent_60%)]" /></div>
        <div className="relative max-w-6xl mx-auto px-4 sm:px-6">
          <nav className="flex items-center justify-between gap-3 h-16">
            <a href="./" className="flex items-center gap-2.5 font-extrabold tracking-[0.12em] text-[15px]">
              <span className="size-8 rounded-[10px] bg-coral-500 grid place-items-center shadow-[0_6px_20px_-6px_#ff7a59]"><LuMapPin className="size-[18px] text-ink-900" /></span><span className="max-sm:hidden">STAYSCOUT</span>
            </a>
            <div className="flex items-center gap-2 sm:gap-3">
              <div className="flex rounded-full bg-white/10 p-1" role="tablist" aria-label="Views">
                <button role="tab" aria-selected={view === 'search'} onClick={() => go('search')} className={cx('h-8 px-3.5 rounded-full text-[13px] font-semibold cursor-pointer transition-colors', view === 'search' ? 'bg-white text-ink-900' : 'text-white/80 hover:text-white')}>Search</button>
                <button role="tab" aria-selected={view === 'saved'} onClick={() => go('saved')} className={cx('h-8 px-3.5 rounded-full text-[13px] font-semibold cursor-pointer transition-colors inline-flex items-center gap-1.5', view === 'saved' ? 'bg-white text-ink-900' : 'text-white/80 hover:text-white')}><LuHeart className={cx('size-3.5', saved.length && 'fill-coral-500 text-coral-500')} />Saved{saved.length > 0 && <span data-testid="saved-count" className="num">{saved.length}</span>}</button>
              </div>
              <ModeBadge health={health} demo={demo} setDemo={setDemo} />
            </div>
          </nav>
          {view === 'search' && <div className="pt-8 pb-10 sm:pt-12 sm:pb-14 max-w-3xl">
            <h1 className="text-[34px] sm:text-5xl font-extrabold tracking-tight leading-[1.05]">Find your next stay, <span className="text-coral-400">anywhere.</span></h1>
            <p className="text-white/70 mt-3 text-[16px] sm:text-lg max-w-xl">Real hotels with photos, star ratings and addresses — search any city in the world.</p>
            <SearchBox value={input} onChange={setInput} onSubmit={() => run(input, demo)} onPick={pick} loading={state.status === 'loading'} bias={me} />
            <div className="flex flex-wrap items-center gap-2 mt-4">
              <button onClick={() => locate()} disabled={geo.status === 'loading'} className="h-9 px-3.5 rounded-full text-[13px] font-semibold border border-coral-400/60 text-coral-400 hover:bg-coral-500/10 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60">
                {geo.status === 'loading' ? <LuLoaderCircle className="size-4 animate-spin" /> : <LuLocateFixed className="size-4" />}Near me
              </button>
              {chipsNearby && <span className="text-[12px] text-white/50 ml-1">Big cities near you:</span>}
              {chips.map(c => <button key={c.name} onClick={() => pick(c)} className={cx('h-9 px-3.5 rounded-full text-[13px] font-semibold border transition-colors cursor-pointer', query === c.name ? 'bg-white text-ink-900 border-white' : 'border-white/25 text-white/85 hover:bg-white/10')}>{c.name}</button>)}
            </div>
            {geo.error && <p role="alert" className="mt-3 text-[13px] text-coral-400">{geo.error.message}</p>}
          </div>}
          {view === 'saved' && <div className="pt-8 pb-10"><h1 className="text-[34px] sm:text-5xl font-extrabold tracking-tight leading-[1.05]">Saved hotels</h1><p className="text-white/70 mt-3">Your shortlist, stored in this browser.</p></div>}
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8">
        {!showingDemo && <StayBar stay={stay} setStay={setStay} />}
        {priceErr && !showingDemo && <p role="status" className="-mt-3 mb-5 text-[13px] text-ink-500 flex items-center gap-1.5"><LuInfo className="size-4" />{priceErr.code === 'PRICES_NOT_CONFIGURED' ? 'Live prices are not switched on for this copy of the site.' : priceErr.code === 'PRICES_QUOTA' ? 'The free monthly price quota is used up — prices are back next month.' : 'Prices are unavailable right now. Hotels and booking links still work.'}</p>}
        {view === 'saved' ? <SavedView saved={saved} cardProps={cardProps} onSearch={() => go('search')} onClear={() => setSaved([])} /> : <>
          {showingDemo && state.status !== 'loading' && <DemoNotice />}
          {state.status === 'loading' && <Skeletons />}
          {state.status === 'error' && <ErrorBox error={state.error} onRetry={() => run(lastRun.current?.q || input, demo, lastRun.current?.point)} />}
          {state.status === 'empty' && <div className="text-center py-16 animate-fade">
            <div className="size-14 mx-auto rounded-2xl bg-sand-100 grid place-items-center text-ink-500 mb-4"><LuSearchX className="size-6" /></div>
            <h2 className="text-xl font-bold">{state.notFound ? <>We couldn’t find “{query}”</> : <>No hotels found in “{query}”</>}</h2>
            <p className="text-ink-500 mt-1">{state.notFound ? 'Check the spelling or pick a city from the suggestions.' : 'Try a larger city nearby.'}</p>
            <div className="flex flex-wrap justify-center gap-2 mt-5">{chips.slice(0, 3).map(c => <button key={c.name} onClick={() => pick(c)} className="h-9 px-4 rounded-full border border-sand-200 bg-white hover:border-ink-300 text-sm font-semibold cursor-pointer">{c.name}</button>)}</div>
          </div>}
          {state.status === 'done' && <div className="animate-fade">
            <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
              <div><h2 className="text-2xl font-extrabold tracking-tight">Hotels in {query}</h2><p className="text-ink-500 text-sm mt-0.5">{state.total ? `Showing ${hotels.length} of ${state.total}` : `${hotels.length} ${hotels.length === 1 ? 'property' : 'properties'}${state.next ? ' · more available' : ''}`}{state.place ? ` · ${state.place.split(',').slice(0, 3).join(',')}` : ''}</p></div>
              <label className="flex items-center gap-2 text-sm text-ink-500">Sort by
                <select value={sort} onChange={e => setSort(e.target.value)} className="h-10 rounded-xl border border-sand-200 bg-white px-3 text-ink-900 font-semibold cursor-pointer">
                  <option value="relevance">Relevance</option>{!showingDemo && !priceErr && <option value="price">Lowest price</option>}<option value="rating">Highest rated</option>{state.mode !== 'osm' && <option value="reviews">Most reviewed</option>}{state.mode === 'osm' && <option value="distance">Closest to centre</option>}
                </select>
              </label>
            </div>
            <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {hotels.map(h => <li key={h.id}><HotelCard {...cardProps(h)} /></li>)}
            </ul>
            {state.next && <div className="text-center mt-8"><button onClick={loadMore} disabled={more} className="h-11 px-6 rounded-xl border border-sand-200 bg-white hover:border-ink-300 font-semibold cursor-pointer inline-flex items-center gap-2 disabled:opacity-60">{more && <LuLoaderCircle className="size-4 animate-spin" />}Show more hotels</button>{state.moreError && <p className="text-sm text-coral-600 mt-2">{state.moreError}</p>}</div>}
          </div>}
        </>}
      </main>

      <footer className="border-t border-sand-200 text-[13px] text-ink-500">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 flex flex-wrap gap-x-6 gap-y-2 justify-between">
          <span>{state.mode === 'live' ? <>Hotel data, photos and reviews from <b className="text-ink-700">Google Maps</b> via Places API (New).</> : state.mode === 'osm' ? <>Hotel data © <a className="underline hover:text-ink-900" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a> (ODbL) and Wikidata (CC0) · Photos: Wikimedia Commons · Search by Nominatim · City suggestions by Photon</> : 'DEMO MODE: fictional sample hotels and illustrations.'}</span>
          <span>STAYSCOUT · portfolio project by <a className="underline hover:text-ink-900" href="https://ditalik54.github.io/">ditalik54</a></span>
        </div>
      </footer>
      {open && <Details stub={open} onClose={() => setOpen(null)} saved={isSaved(open.id)} onSave={toggleSave} price={priceOf(open)} stay={stay} />}
    </div>
  );
}

// Destination input with a dropdown of matching cities (keyboard and mouse).
function SearchBox({ value, onChange, onSubmit, onPick, loading, bias }) {
  const [items, setItems] = useState([]);
  const [openList, setOpenList] = useState(false);
  const [active, setActive] = useState(-1);
  const [busy, setBusy] = useState(false);
  const typed = useRef(false);
  const box = useRef(null);
  useEffect(() => {
    if (!typed.current) return;
    const q = value.trim();
    if (q.length < 2) { setItems([]); return; }
    const ctrl = new AbortController();
    setBusy(true);
    const t = setTimeout(() => suggestCities(q, ctrl.signal, bias).then(list => { setItems(list); setActive(-1); setOpenList(true); }).catch(() => { }).finally(() => setBusy(false)), 250);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [value]); // eslint-disable-line
  useEffect(() => { const f = e => { if (box.current && !box.current.contains(e.target)) setOpenList(false); }; document.addEventListener('pointerdown', f); return () => document.removeEventListener('pointerdown', f); }, []);
  const choose = c => { typed.current = false; setOpenList(false); setItems([]); onPick(c); };
  const show = openList && items.length > 0;
  return (
    <div ref={box} className="relative mt-7 z-30">
      <form className="flex gap-2 bg-white rounded-2xl p-2 shadow-[0_20px_60px_-20px_#000a]" role="search" onSubmit={e => { e.preventDefault(); if (show && active >= 0) return choose(items[active]); typed.current = false; setOpenList(false); onSubmit(); }}>
        <label className="flex-1 flex items-center gap-3 pl-3 min-w-0">
          <LuSearch className="size-5 text-ink-500 shrink-0" />
          <input value={value} onChange={e => { typed.current = true; onChange(e.target.value); }} placeholder="Where are you going? e.g. Paris" aria-label="Destination" maxLength={80} autoComplete="off"
            role="combobox" aria-expanded={show} aria-controls="city-list" aria-autocomplete="list" aria-activedescendant={active >= 0 ? `city-${active}` : undefined}
            onFocus={() => items.length && setOpenList(true)}
            onKeyDown={e => {
              if (!show) return;
              if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => (i + 1) % items.length); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => (i - 1 + items.length) % items.length); }
              else if (e.key === 'Escape') setOpenList(false);
            }}
            className="w-full h-11 bg-transparent outline-none text-ink-900 text-[16px] placeholder:text-ink-300" />
          {busy && <LuLoaderCircle className="size-4 text-ink-300 animate-spin shrink-0" />}
        </label>
        <button className="h-12 px-5 sm:px-7 rounded-xl bg-coral-500 hover:bg-coral-600 text-ink-900 font-bold transition-colors cursor-pointer disabled:opacity-60" disabled={loading}>
          {loading ? <LuLoaderCircle className="size-5 animate-spin" /> : 'Search'}
        </button>
      </form>
      {show && <ul id="city-list" role="listbox" aria-label="City suggestions" className="absolute left-0 right-0 mt-2 rounded-2xl bg-white text-ink-900 shadow-[0_24px_60px_-20px_#000c] border border-sand-200 overflow-hidden animate-fade">
        {items.map((c, i) => (
          <li key={c.name + c.region} id={`city-${i}`} role="option" aria-selected={i === active}
            onPointerDown={e => { e.preventDefault(); choose(c); }} onPointerEnter={() => setActive(i)}
            className={cx('flex items-center gap-3 px-4 py-3 cursor-pointer', i === active && 'bg-sand-100')}>
            <span className="size-9 rounded-xl bg-sand-100 grid place-items-center text-ink-500 shrink-0"><LuBuilding2 className="size-4" /></span>
            <span className="min-w-0"><span className="block font-semibold"><Highlight text={c.name} q={value} /></span>{c.region && <span className="block text-[13px] text-ink-500 truncate">{c.region}</span>}</span>
          </li>
        ))}
        <li className="px-4 py-2 text-[11px] text-ink-300 border-t border-sand-100">Suggestions by Photon · © OpenStreetMap</li>
      </ul>}
    </div>
  );
}

function Highlight({ text, q }) {
  const n = q.trim().length;
  if (!n || !text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').startsWith(q.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''))) return text;
  return <><b className="text-coral-600">{text.slice(0, n)}</b>{text.slice(n)}</>;
}

function SavedView({ saved, cardProps, onSearch, onClear }) {
  if (!saved.length) return (
    <div className="text-center py-16 animate-fade">
      <div className="size-14 mx-auto rounded-2xl bg-sand-100 grid place-items-center text-coral-500 mb-4"><LuHeart className="size-6" /></div>
      <h2 className="text-xl font-bold">No saved hotels yet</h2>
      <p className="text-ink-500 mt-1">Tap the heart on any hotel to keep it here for later.</p>
      <button onClick={onSearch} className="mt-5 h-10 px-5 rounded-xl bg-ink-900 text-white font-semibold cursor-pointer">Search hotels</button>
    </div>
  );
  return (
    <div className="animate-fade">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
        <div><h2 className="text-2xl font-extrabold tracking-tight">{saved.length} saved {saved.length === 1 ? 'hotel' : 'hotels'}</h2><p className="text-ink-500 text-sm mt-0.5">Saved only in this browser.</p></div>
        <button onClick={onClear} className="h-10 px-4 rounded-xl border border-sand-200 bg-white hover:border-ink-300 text-sm font-semibold cursor-pointer">Clear all</button>
      </div>
      <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{saved.map(h => <li key={h.id}><HotelCard {...cardProps(h)} /></li>)}</ul>
    </div>
  );
}

function SaveButton({ saved, onSave, name, className }) {
  return (
    <button onClick={e => { e.stopPropagation(); onSave(); }} aria-pressed={saved} aria-label={saved ? `Remove ${name} from saved` : `Save ${name}`}
      className={cx('size-10 rounded-full grid place-items-center shadow cursor-pointer transition-transform active:scale-90', saved ? 'bg-coral-500 text-white' : 'bg-white/90 text-ink-700 hover:text-coral-600', className)}>
      <LuHeart className={cx('size-[18px]', saved && 'fill-white')} />
    </button>
  );
}

function BookButton({ h, className }) {
  const b = bookingLink(h);
  if (!b) return null;
  return <a href={b.url} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()} title={b.own ? 'Opens the hotel’s own website' : 'No website listed — opens a search for booking options'}
    className={cx('inline-flex items-center justify-center gap-1.5 rounded-xl bg-coral-500 hover:bg-coral-600 text-ink-900 font-bold text-sm transition-colors', className)}>
    <LuCalendarCheck className="size-4" />{b.own ? 'Book' : 'Find booking'}<LuExternalLink className="size-3.5 opacity-70" /></a>;
}

function ModeBadge({ health, demo, setDemo }) {
  if (!health) return <span className="h-8 w-28 rounded-full bg-white/10 animate-pulse" />;
  const [label, source] = demo ? ['DEMO', ' MODE'] : ['LIVE', health.provider === 'google' ? ' · Google Places' : ' · OpenStreetMap'];
  return (
    <div className="flex items-center gap-3">
      <label className="hidden sm:flex items-center gap-2 text-[13px] text-white/75 cursor-pointer select-none">
        <input type="checkbox" checked={demo} onChange={e => setDemo(e.target.checked)} className="accent-coral-500 size-4" />Show demo data
      </label>
      <span data-testid="mode" className={cx('inline-flex items-center gap-2 h-8 px-3 rounded-full text-[12px] font-bold tracking-wide whitespace-nowrap', !demo ? 'bg-emerald-400/15 text-emerald-300' : 'bg-amber-300/15 text-amber-200')}>
        <i className={cx('size-2 rounded-full', !demo ? 'bg-emerald-400' : 'bg-amber-300')} />{label}<span className="max-sm:sr-only">{source}</span>
      </span>
    </div>
  );
}

function DemoNotice() {
  return (
    <div className="mb-6 flex gap-3 rounded-2xl border border-amber-300/60 bg-amber-50 p-4 text-[14px] text-ink-700">
      <LuInfo className="size-5 text-amber-600 shrink-0 mt-0.5" />
      <p>You are viewing <b>fictional sample hotels</b> (DEMO MODE). Untick “Show demo data” to see real hotels.</p>
    </div>
  );
}

function Stars({ value, size = 'size-4' }) {
  return <span className="inline-flex" aria-hidden="true">{[1, 2, 3, 4, 5].map(i => <LuStar key={i} className={cx(size, i <= Math.round(value) ? 'fill-coral-500 text-coral-500' : 'text-sand-200 fill-sand-200')} />)}</span>;
}

function Rating({ h, big }) {
  if (h.rating == null && h.stars) return <span className="inline-flex items-center gap-1.5" aria-label={`${h.stars}-star hotel`}><Stars value={h.stars} size={big ? 'size-4' : 'size-3.5'} /><span className="text-[13px] text-ink-500">{h.stars}-star hotel</span></span>;
  if (h.rating == null) return h.source === 'osm' ? (h.distanceKm != null ? <span className="text-[13px] text-ink-500 num">{h.distanceKm.toFixed(1)} km from centre</span> : null) : <span className="text-[13px] text-ink-500">No rating yet</span>;
  return (
    <span className="inline-flex items-center gap-1.5" aria-label={`Rated ${h.rating} out of 5 from ${h.reviewCount ?? 0} reviews`}>
      <span className={cx('inline-flex items-center gap-1 rounded-lg bg-ink-900 text-white font-bold num', big ? 'px-2.5 py-1 text-[15px]' : 'px-2 py-0.5 text-[13px]')}><LuStar className="size-3.5 fill-coral-400 text-coral-400" />{h.rating.toFixed(1)}</span>
      {h.reviewCount != null && <span className="text-[13px] text-ink-500 num">({fmtCount(h.reviewCount)} reviews)</span>}
    </span>
  );
}

function Photo({ p, className, alt, eager }) {
  const [err, setErr] = useState(false);
  const [loaded, setLoaded] = useState(false);
  if (!p || err) return <div className={cx('grid place-items-center bg-sand-100 text-ink-300', className)}><div className="text-center"><LuImageOff className="size-7 mx-auto" /><p className="text-[12px] mt-1">{p ? 'Photo unavailable' : 'No photos yet'}</p></div></div>;
  return (
    <div className={cx('relative overflow-hidden bg-sand-100', className)}>
      {!loaded && <div className="absolute inset-0 skeleton" />}
      <img src={p.url} alt={alt} loading={eager ? 'eager' : 'lazy'} onLoad={() => setLoaded(true)} onError={() => setErr(true)} className={cx('size-full object-cover transition-opacity duration-300', loaded ? 'opacity-100' : 'opacity-0')} />
    </div>
  );
}

function HotelCard({ h, onOpen, saved, onSave, price, currency, nights }) {
  return (
    <article className="group h-full flex flex-col rounded-2xl bg-white border border-sand-200 overflow-hidden hover:shadow-[0_18px_40px_-18px_#0f2a2a55] hover:-translate-y-0.5 transition">
      <div className="relative">
        <button onClick={onOpen} className="block w-full cursor-pointer" aria-label={`Open ${h.name}`}>
          <Photo p={h.photos[0]} alt={h.name} className="aspect-[4/3] w-full" />
        </button>
        <span className="absolute top-3 left-3 rounded-full bg-white/90 backdrop-blur px-2.5 py-1 text-[12px] font-semibold text-ink-700 pointer-events-none">{h.type}</span>
        <SaveButton saved={saved} onSave={onSave} name={h.name} className="absolute top-2.5 right-2.5" />
        {h.photoCount > 1 && <span className="absolute bottom-3 right-3 rounded-full bg-ink-900/75 text-white px-2.5 py-1 text-[12px] font-semibold num pointer-events-none">{h.photoCount} photos</span>}
      </div>
      <div className="p-4 flex flex-col gap-2 flex-1">
        <h3 className="font-bold text-[17px] leading-snug">{h.name}</h3>
        <p className="text-[13.5px] text-ink-500 flex gap-1.5"><LuMapPin className="size-4 shrink-0 mt-0.5" /><span className="line-clamp-2">{h.shortAddress || h.address}</span></p>
        <div className="flex items-center justify-between gap-2 mt-auto pt-2">
          <Rating h={h} />
          {price ? <PriceTag p={price} currency={currency} nights={nights} /> : price === 'loading' ? <span data-testid="price-loading" className="h-5 w-20 rounded skeleton" /> : h.priceLevel != null && <span className="text-[13px] font-semibold text-ink-700" aria-label={`Price level ${h.priceLevel} of 4`}>{'€'.repeat(Math.max(1, h.priceLevel))}<span className="text-sand-200">{'€'.repeat(4 - Math.max(1, h.priceLevel))}</span></span>}
        </div>
        <div className="flex gap-2 mt-2">
          <button onClick={onOpen} className="flex-1 h-10 rounded-xl bg-sand-100 hover:bg-ink-900 hover:text-white font-semibold text-sm transition-colors cursor-pointer">View details</button>
          <BookButton h={h} className="flex-1 h-10 px-3" />
        </div>
      </div>
    </article>
  );
}

function Details({ stub, onClose, saved, onSave, price, stay }) {
  const [h, setH] = useState(null);
  const [err, setErr] = useState(null);
  const [i, setI] = useState(0);
  const load = useCallback(() => { setErr(null); setH(null); getHotel(stub.id).then(setH, e => e?.code === 'NOT_FOUND' && stub.savedAt ? setH({ ...stub, summary: null, reviews: [] }) : setErr(e)); }, [stub.id]); // saved hotels open from their stored copy
  useEffect(load, [load]);
  useEffect(() => {
    const k = e => { if (e.key === 'Escape') onClose(); if (h && e.key === 'ArrowRight') setI(x => (x + 1) % h.photos.length); if (h && e.key === 'ArrowLeft') setI(x => (x - 1 + h.photos.length) % h.photos.length); };
    addEventListener('keydown', k); document.body.style.overflow = 'hidden';
    return () => { removeEventListener('keydown', k); document.body.style.overflow = ''; };
  }, [h, onClose]);
  const d = h || stub, ph = h ? h.photos : stub.photos, cur = ph[i];
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-6" role="dialog" aria-modal="true" aria-label={d.name}>
      <div className="absolute inset-0 bg-ink-900/60 backdrop-blur-sm animate-fade" onClick={onClose} />
      <div className="relative w-full sm:max-w-3xl max-h-[94vh] overflow-y-auto bg-sand-50 rounded-t-3xl sm:rounded-3xl shadow-2xl animate-fade">
        <button onClick={onClose} aria-label="Close" className="absolute top-3 right-3 z-10 size-10 rounded-full bg-white/90 grid place-items-center shadow cursor-pointer hover:bg-white"><LuX className="size-5" /></button>
        <div className="relative">
          <Photo key={cur?.url} p={cur} alt={`${d.name} — photo ${i + 1}`} className="aspect-[16/10] w-full" eager />
          {ph.length > 1 && <>
            <button onClick={() => setI(x => (x - 1 + ph.length) % ph.length)} aria-label="Previous photo" className="absolute left-3 top-1/2 -translate-y-1/2 size-10 rounded-full bg-white/90 grid place-items-center shadow cursor-pointer"><LuChevronLeft className="size-5" /></button>
            <button onClick={() => setI(x => (x + 1) % ph.length)} aria-label="Next photo" className="absolute right-3 top-1/2 -translate-y-1/2 size-10 rounded-full bg-white/90 grid place-items-center shadow cursor-pointer"><LuChevronRight className="size-5" /></button>
            <span className="absolute bottom-3 right-3 rounded-full bg-ink-900/75 text-white px-2.5 py-1 text-[12px] font-semibold num">{i + 1} / {ph.length}</span>
          </>}
        </div>
        {cur?.attributions?.length > 0 && <p className="px-5 pt-2 text-[12px] text-ink-500">Photo: {cur.attributions.map((a, k) => <span key={k}>{k > 0 && ', '}{a.uri ? <a href={a.uri} target="_blank" rel="noopener noreferrer" className="underline hover:text-ink-900">{a.name}</a> : a.name}</span>)}</p>}
        {ph.length > 1 && <div className="flex gap-2 px-5 pt-3 overflow-x-auto">{ph.map((p, k) => <button key={k} onClick={() => setI(k)} aria-label={`Photo ${k + 1}`} className={cx('shrink-0 w-20 h-14 rounded-lg overflow-hidden border-2 cursor-pointer', k === i ? 'border-coral-500' : 'border-transparent opacity-70 hover:opacity-100')}><Photo p={p} alt="" className="size-full" /></button>)}</div>}
        <div className="p-5 sm:p-7 grid gap-5">
          <div>
            <p className="text-[13px] font-semibold text-sea-500">{d.type}</p>
            <h2 className="text-2xl sm:text-[28px] font-extrabold tracking-tight leading-tight mt-1">{d.name}</h2>
            <div className="mt-2"><Rating h={d} big /></div>
            <div className="flex flex-wrap gap-2 mt-4">
              <BookButton h={h || d} className="h-11 px-5" />
              <button onClick={() => onSave(h || d)} aria-pressed={saved} className={cx('h-11 px-4 rounded-xl border font-semibold text-sm inline-flex items-center gap-2 cursor-pointer transition-colors', saved ? 'border-coral-500 bg-coral-500/10 text-coral-600' : 'border-sand-200 bg-white hover:border-ink-300')}><LuHeart className={cx('size-4', saved && 'fill-coral-500 text-coral-500')} />{saved ? 'Saved' : 'Save'}</button>
            </div>
          </div>
          {err ? <ErrorBox error={err} onRetry={load} compact /> : !h ? <div className="grid gap-3">{[1, 2, 3].map(k => <div key={k} className="h-5 rounded skeleton" style={{ width: `${90 - k * 15}%` }} />)}</div> : <>
            {price && price !== 'loading' && price.offers?.length > 0 && <Offers p={price} stay={stay} />}
            {h.summary && <p className="text-ink-700 leading-relaxed">{h.summary}</p>}
            <ul className="grid sm:grid-cols-2 gap-3 text-[14px]">
              <li className="flex gap-3 rounded-xl bg-white border border-sand-200 p-3"><LuMapPin className="size-5 text-coral-500 shrink-0" /><span>{h.address}{h.wikidataUrl && <a href={h.wikidataUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 mt-1 font-semibold text-sea-500 hover:underline">View on Wikidata<LuExternalLink className="size-3.5" /></a>}{h.osmUrl && <a href={h.osmUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 mt-1 font-semibold text-sea-500 hover:underline">View on OpenStreetMap<LuExternalLink className="size-3.5" /></a>}{h.mapsUrl && <a href={h.mapsUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 mt-1 font-semibold text-sea-500 hover:underline">Open in Google Maps<LuExternalLink className="size-3.5" /></a>}</span></li>
              {h.phone && <li className="flex gap-3 rounded-xl bg-white border border-sand-200 p-3"><LuPhone className="size-5 text-coral-500 shrink-0" /><a href={`tel:${h.phone.replace(/\s/g, '')}`} className="hover:underline">{h.phone}</a></li>}
              {h.website && <li className="flex gap-3 rounded-xl bg-white border border-sand-200 p-3 min-w-0"><LuGlobe className="size-5 text-coral-500 shrink-0" /><a href={h.website} target="_blank" rel="noopener noreferrer" className="hover:underline truncate">{h.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</a></li>}
            </ul>
            {h.source === 'osm' && h.location?.lat != null && <iframe title={`Map of ${h.name}`} loading="lazy" className="w-full h-56 rounded-2xl border border-sand-200 bg-sand-100" src={`https://www.openstreetmap.org/export/embed.html?bbox=${h.location.lng - 0.006},${h.location.lat - 0.004},${h.location.lng + 0.006},${h.location.lat + 0.004}&layer=mapnik&marker=${h.location.lat},${h.location.lng}`} />}
            <section>
              <h3 className="font-bold text-lg mb-3">Guest reviews</h3>
              {h.reviews.length ? <ul className="grid gap-3">{h.reviews.map((r, k) => (
                <li key={k} className="rounded-2xl bg-white border border-sand-200 p-4">
                  <div className="flex items-center gap-3">
                    {r.author.photo ? <img src={r.author.photo} alt="" className="size-9 rounded-full" referrerPolicy="no-referrer" /> : <span className="size-9 rounded-full bg-sand-100 grid place-items-center font-bold text-ink-500">{r.author.name[0]}</span>}
                    <div className="min-w-0 flex-1">{r.author.uri ? <a href={r.author.uri} target="_blank" rel="noopener noreferrer" className="font-semibold hover:underline">{r.author.name}</a> : <span className="font-semibold">{r.author.name}</span>}<p className="text-[12px] text-ink-500">{r.when}</p></div>
                    {r.rating != null && <Stars value={r.rating} size="size-3.5" />}
                  </div>
                  {r.text && <p className="text-[14px] text-ink-700 mt-3 leading-relaxed line-clamp-5">{r.text}</p>}
                </li>))}</ul> : <p className="text-ink-500 text-[14px]">{h.id.startsWith('demo-') ? 'Demo hotels have no reviews — real hotels are shown when demo data is off.' : h.source === 'osm' ? 'Open data sources do not include guest reviews. Ratings and reviews are available with the Google Places data source.' : 'No reviews available for this property.'}</p>}
              {h.source !== 'osm' && !h.id.startsWith('demo-') && h.reviews.length > 0 && <p className="text-[12px] text-ink-500 mt-3">Reviews from Google Maps.</p>}
            </section>
          </>}
        </div>
      </div>
    </div>
  );
}

function ErrorBox({ error, onRetry, compact }) {
  return (
    <div role="alert" className={cx('rounded-2xl border border-coral-400/50 bg-[#fff3ef] flex gap-3 animate-fade', compact ? 'p-4' : 'p-5 sm:p-6 my-4')}>
      <LuTriangleAlert className="size-6 text-coral-600 shrink-0" />
      <div className="flex-1">
        <p className="font-bold">{error?.message || 'Something went wrong.'}</p>
        {error?.hint && <p className="text-[14px] text-ink-700 mt-1">{error.hint}</p>}
        {error?.code && <p className="text-[12px] text-ink-500 mt-1 font-mono">Code: {error.code}</p>}
        <button onClick={onRetry} className="mt-3 h-9 px-4 rounded-lg bg-ink-900 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"><LuRotateCcw className="size-4" />Try again</button>
      </div>
    </div>
  );
}

function Skeletons() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 6000); return () => clearTimeout(t); }, []);
  return (
    <div aria-busy="true" aria-label="Loading hotels">
      <div className="h-7 w-56 rounded-lg skeleton mb-6" />
      <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: 6 }, (_, i) => (
        <li key={i} className="rounded-2xl bg-white border border-sand-200 overflow-hidden"><div className="aspect-[4/3] skeleton" /><div className="p-4 grid gap-2.5"><div className="h-5 w-3/4 rounded skeleton" /><div className="h-4 w-full rounded skeleton" /><div className="h-4 w-1/3 rounded skeleton" /></div></li>
      ))}</ul>
      <p className="sr-only">Loading…</p>
      <div className="flex justify-center mt-6 text-ink-500 text-sm gap-2 items-center text-center"><LuBedDouble className="size-4 shrink-0" />{slow ? 'Still searching — free public map servers can take up to 30 seconds for big cities. Results are cached afterwards.' : 'Searching hotels…'}</div>
    </div>
  );
}

function PriceTag({ p, currency, nights }) {
  if (p === 'loading' || !p) return null;
  if (p.min == null) return <span className="text-[12.5px] text-ink-500">No price for these dates</span>;
  return (
    <span className="text-right leading-tight" data-testid="price">
      <span className="text-[12px] text-ink-500">from </span><b className="text-[17px] num">{money(p.min, currency)}</b><span className="text-[12px] text-ink-500"> /night</span>
      <span className="block text-[11.5px] text-ink-500 truncate max-w-[160px]">{p.source}{nights > 1 ? ` · ${money(p.min * nights, currency)} total` : ''}</span>
    </span>
  );
}

function Offers({ p, stay }) {
  const n = nightsOf(stay), fmt = d => new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return (
    <section>
      <h3 className="font-bold text-lg mb-1 flex items-center gap-2"><LuTag className="size-5 text-coral-600" />Prices</h3>
      <p className="text-[13px] text-ink-500 mb-3">{fmt(stay.chkIn)} – {fmt(stay.chkOut)} · {n} {n === 1 ? 'night' : 'nights'} · {stay.adults} {stay.adults === 1 ? 'adult' : 'adults'} · per room per night</p>
      <ul className="rounded-2xl border border-sand-200 divide-y divide-sand-200 overflow-hidden">
        {p.offers.map((o, i) => <li key={o.code + i} className={cx('flex items-center justify-between px-4 py-2.5 text-[14px]', i === 0 && 'bg-emerald-50')}><span className="font-semibold">{o.name}{i === 0 && <span className="ml-2 text-[11px] font-bold text-emerald-700 uppercase tracking-wide">Lowest</span>}</span><span className="num font-bold">{money(o.rate, stay.currency)}</span></li>)}
      </ul>
      <p className="text-[12px] text-ink-500 mt-2">Live rates from Tripadvisor partners via Xotelo. Taxes and fees may be extra; the final price is set by the booking site.{p.tripadvisorUrl && <> <a className="underline hover:text-ink-900" href={p.tripadvisorUrl} target="_blank" rel="noopener noreferrer">Compare on Tripadvisor</a></>}</p>
    </section>
  );
}

function StayBar({ stay, setStay }) {
  const today = new Date(); today.setMinutes(today.getMinutes() - today.getTimezoneOffset());
  const min = today.toISOString().slice(0, 10);
  const plus = (d, k) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + k); return x.toISOString().slice(0, 10); };
  const setIn = v => { if (!v) return; const out = stay.chkOut > v && nightsOf({ chkIn: v, chkOut: stay.chkOut }) <= 30 ? stay.chkOut : plus(v, 1); setStay({ ...stay, chkIn: v, chkOut: out }); };
  const setOut = v => { if (v && v > stay.chkIn && nightsOf({ chkIn: stay.chkIn, chkOut: v }) <= 30) setStay({ ...stay, chkOut: v }); };
  const field = 'h-10 rounded-xl border border-sand-200 bg-white px-3 text-[14px] font-semibold text-ink-900 cursor-pointer';
  return (
    <div className="mb-6 flex flex-wrap items-end gap-3" aria-label="Dates and guests">
      <label className="text-[12px] font-semibold text-ink-500">Check-in<input type="date" aria-label="Check-in" value={stay.chkIn} min={min} onChange={e => setIn(e.target.value)} className={cx(field, 'block mt-1')} /></label>
      <label className="text-[12px] font-semibold text-ink-500">Check-out<input type="date" aria-label="Check-out" value={stay.chkOut} min={plus(stay.chkIn, 1)} max={plus(stay.chkIn, 30)} onChange={e => setOut(e.target.value)} className={cx(field, 'block mt-1')} /></label>
      <label className="text-[12px] font-semibold text-ink-500">Guests<span className="flex items-center mt-1 relative"><LuUsers className="size-4 absolute left-3 text-ink-500 pointer-events-none" /><select aria-label="Guests" value={stay.adults} onChange={e => setStay({ ...stay, adults: +e.target.value })} className={cx(field, 'pl-9')}>{[1, 2, 3, 4, 5, 6].map(n => <option key={n} value={n}>{n} {n === 1 ? 'adult' : 'adults'}</option>)}</select></span></label>
      <label className="text-[12px] font-semibold text-ink-500">Currency<select aria-label="Currency" value={stay.currency} onChange={e => setStay({ ...stay, currency: e.target.value })} className={cx(field, 'block mt-1')}>{['EUR', 'USD', 'GBP', 'CHF'].map(c => <option key={c}>{c}</option>)}</select></label>
      <span className="text-[13px] text-ink-500 pb-2.5 num">{nightsOf(stay)} {nightsOf(stay) === 1 ? 'night' : 'nights'}</span>
    </div>
  );
}
