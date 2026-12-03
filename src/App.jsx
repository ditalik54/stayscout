import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LuSearch, LuStar, LuMapPin, LuX, LuGlobe, LuPhone, LuExternalLink, LuChevronLeft, LuChevronRight, LuImageOff, LuTriangleAlert, LuRotateCcw, LuBedDouble, LuSearchX, LuLoaderCircle, LuInfo } from 'react-icons/lu';
import { getHealth, searchHotels, getHotel } from './api.js';

const cx = (...a) => a.filter(Boolean).join(' ');
const DESTINATIONS = ['Warsaw', 'Paris', 'Rome', 'Lisbon', 'Kraków', 'Barcelona'];
const fmtCount = n => new Intl.NumberFormat('en-GB').format(n);

export default function App() {
  const [health, setHealth] = useState(null);
  const [demo, setDemo] = useState(false);
  const [input, setInput] = useState(() => new URLSearchParams(location.search).get('q') || 'Warsaw');
  const [query, setQuery] = useState('');
  const [state, setState] = useState({ status: 'idle', hotels: [], next: null, error: null, mode: null });
  const [more, setMore] = useState(false);
  const [sort, setSort] = useState('relevance');
  const [open, setOpen] = useState(null);
  const reqId = useRef(0);
  const shownRef = useRef(0);

  useEffect(() => { getHealth().then(setHealth); }, []);

  const run = useCallback(async (q, useDemo) => {
    q = q.trim(); if (q.length < 2) { setState(s => ({ ...s, status: 'error', error: { code: 'BAD_QUERY', message: 'Type at least 2 characters.' } })); return; }
    const id = ++reqId.current;
    setQuery(q); setState(s => ({ ...s, status: 'loading', error: null }));
    const u = new URL(location.href); u.searchParams.set('q', q); history.replaceState(null, '', u);
    try {
      const onUpdate = async () => {
        if (id !== reqId.current) return;
        try {
          const shown = shownRef.current, pages = Math.max(1, Math.ceil(shown / 12)); let hotels = [], last;
          for (let p = 0; p < pages; p++) { last = await searchHotels(q, { pageToken: p ? String(p) : undefined, provider: health?.provider }); hotels = hotels.concat(last.hotels); }
          if (id === reqId.current) setState(s => ({ ...s, hotels, next: last.nextPageToken, total: last.total, enriched: true }));
        } catch { /* keep the first results */ }
      };
      const r = await searchHotels(q, { demo: useDemo, provider: health?.provider, onUpdate });
      if (id !== reqId.current) return;
      setState({ status: r.hotels.length ? 'done' : 'empty', hotels: r.hotels, next: r.nextPageToken, error: null, mode: r.mode, place: r.place, total: r.total, notFound: r.place === null });
    } catch (e) { if (id === reqId.current) setState({ status: 'error', hotels: [], next: null, error: e, mode: null }); }
  }, [health]);

  useEffect(() => { if (health) run(input, demo); }, [health, demo]); // eslint-disable-line

  const loadMore = async () => {
    setMore(true);
    try { const r = await searchHotels(query, { pageToken: state.next, demo, provider: health?.provider }); setState(s => ({ ...s, hotels: [...s.hotels, ...r.hotels.filter(h => !s.hotels.some(x => x.id === h.id))], next: r.nextPageToken })); }
    catch (e) { setState(s => ({ ...s, moreError: e.message })); }
    setMore(false);
  };

  shownRef.current = state.hotels.length;
  const hotels = useMemo(() => {
    const a = [...state.hotels];
    if (sort === 'rating') a.sort((x, y) => (y.rating ?? -1) - (x.rating ?? -1));
    if (sort === 'reviews') a.sort((x, y) => (y.reviewCount ?? -1) - (x.reviewCount ?? -1));
    return a;
  }, [state.hotels, sort]);

  const showingDemo = state.mode === 'demo';

  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-ink-900 text-white relative overflow-hidden">
        <div className="absolute inset-0 opacity-70 bg-[radial-gradient(900px_420px_at_85%_-10%,#ff7a5944,transparent_60%),radial-gradient(700px_380px_at_0%_120%,#1f8a7a66,transparent_60%)]" />
        <div className="relative max-w-6xl mx-auto px-4 sm:px-6">
          <nav className="flex items-center justify-between gap-3 h-16">
            <a href="./" className="flex items-center gap-2.5 font-extrabold tracking-[0.12em] text-[15px]">
              <span className="size-8 rounded-[10px] bg-coral-500 grid place-items-center shadow-[0_6px_20px_-6px_#ff7a59]"><LuMapPin className="size-[18px] text-ink-900" /></span>STAYSCOUT
            </a>
            <ModeBadge health={health} demo={demo} setDemo={setDemo} />
          </nav>
          <div className="pt-8 pb-10 sm:pt-12 sm:pb-14 max-w-3xl">
            <h1 className="text-[34px] sm:text-5xl font-extrabold tracking-tight leading-[1.05]">Find your next stay, <span className="text-coral-400">anywhere.</span></h1>
            <p className="text-white/70 mt-3 text-[16px] sm:text-lg max-w-xl">Real hotels with photos, star ratings and addresses — search any city in the world.</p>
            <form className="mt-7 flex gap-2 bg-white rounded-2xl p-2 shadow-[0_20px_60px_-20px_#000a]" onSubmit={e => { e.preventDefault(); run(input, demo); }} role="search">
              <label className="flex-1 flex items-center gap-3 pl-3 min-w-0">
                <LuSearch className="size-5 text-ink-500 shrink-0" />
                <input value={input} onChange={e => setInput(e.target.value)} placeholder="Where are you going? e.g. Paris" aria-label="Destination" maxLength={80}
                  className="w-full h-11 bg-transparent outline-none text-ink-900 text-[16px] placeholder:text-ink-300" />
              </label>
              <button className="h-12 px-5 sm:px-7 rounded-xl bg-coral-500 hover:bg-coral-600 text-ink-900 font-bold transition-colors cursor-pointer disabled:opacity-60" disabled={state.status === 'loading'}>
                {state.status === 'loading' ? <LuLoaderCircle className="size-5 animate-spin" /> : 'Search'}
              </button>
            </form>
            <div className="flex flex-wrap gap-2 mt-4">
              {DESTINATIONS.map(d => <button key={d} onClick={() => { setInput(d); run(d, demo); }} className={cx('h-9 px-3.5 rounded-full text-[13px] font-semibold border transition-colors cursor-pointer', query === d ? 'bg-white text-ink-900 border-white' : 'border-white/25 text-white/85 hover:bg-white/10')}>{d}</button>)}
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8">
        {showingDemo && state.status !== 'loading' && <DemoNotice />}
        {state.status === 'loading' && <Skeletons />}
        {state.status === 'error' && <ErrorBox error={state.error} onRetry={() => run(input, demo)} />}
        {state.status === 'empty' && <div className="text-center py-16 animate-fade">
          <div className="size-14 mx-auto rounded-2xl bg-sand-100 grid place-items-center text-ink-500 mb-4"><LuSearchX className="size-6" /></div>
          <h2 className="text-xl font-bold">{state.notFound ? <>We couldn’t find “{query}”</> : <>No hotels found in “{query}”</>}</h2>
          <p className="text-ink-500 mt-1">{state.notFound ? 'Check the spelling or try the city name in English.' : 'Try a larger city nearby.'}</p>
          <div className="flex flex-wrap justify-center gap-2 mt-5">{DESTINATIONS.slice(0, 3).map(d => <button key={d} onClick={() => { setInput(d); run(d, demo); }} className="h-9 px-4 rounded-full border border-sand-200 bg-white hover:border-ink-300 text-sm font-semibold cursor-pointer">{d}</button>)}</div>
        </div>}
        {state.status === 'done' && <div className="animate-fade">
          <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
            <div><h2 className="text-2xl font-extrabold tracking-tight">Hotels in {query}</h2><p className="text-ink-500 text-sm mt-0.5">{state.total ? `Showing ${hotels.length} of ${state.total}` : `${hotels.length} ${hotels.length === 1 ? 'property' : 'properties'}${state.next ? ' · more available' : ''}`}{state.place ? ` · ${state.place.split(',').slice(0, 3).join(',')}` : ''}</p></div>
            <label className="flex items-center gap-2 text-sm text-ink-500">Sort by
              <select value={sort} onChange={e => setSort(e.target.value)} className="h-10 rounded-xl border border-sand-200 bg-white px-3 text-ink-900 font-semibold cursor-pointer">
                <option value="relevance">Relevance</option><option value="rating">Highest rated</option><option value="reviews">Most reviewed</option>
              </select>
            </label>
          </div>
          <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {hotels.map(h => <li key={h.id}><HotelCard h={h} onOpen={() => setOpen(h)} /></li>)}
          </ul>
          {state.next && <div className="text-center mt-8"><button onClick={loadMore} disabled={more} className="h-11 px-6 rounded-xl border border-sand-200 bg-white hover:border-ink-300 font-semibold cursor-pointer inline-flex items-center gap-2 disabled:opacity-60">{more && <LuLoaderCircle className="size-4 animate-spin" />}Show more hotels</button>{state.moreError && <p className="text-sm text-coral-600 mt-2">{state.moreError}</p>}</div>}
        </div>}
      </main>

      <footer className="border-t border-sand-200 text-[13px] text-ink-500">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 flex flex-wrap gap-x-6 gap-y-2 justify-between">
          <span>{state.mode === 'live' ? <>Hotel data, photos and reviews from <b className="text-ink-700">Google Maps</b> via Places API (New).</> : state.mode === 'osm' ? <>Hotel data © <a className="underline hover:text-ink-900" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a> (ODbL) and Wikidata (CC0) · Photos: Wikimedia Commons · Search by Nominatim</> : 'DEMO MODE: fictional sample hotels and illustrations.'}</span>
          <span>STAYSCOUT · portfolio project by <a className="underline hover:text-ink-900" href="https://ditalik54.github.io/">ditalik54</a></span>
        </div>
      </footer>
      {open && <Details stub={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function ModeBadge({ health, demo, setDemo }) {
  if (!health) return <span className="h-8 w-28 rounded-full bg-white/10 animate-pulse" />;
  const label = demo ? 'DEMO MODE' : health.provider === 'google' ? 'LIVE · Google Places' : 'LIVE · OpenStreetMap';
  return (
    <div className="flex items-center gap-3">
      <label className="hidden sm:flex items-center gap-2 text-[13px] text-white/75 cursor-pointer select-none">
        <input type="checkbox" checked={demo} onChange={e => setDemo(e.target.checked)} className="accent-coral-500 size-4" />Show demo data
      </label>
      <span data-testid="mode" className={cx('inline-flex items-center gap-2 h-8 px-3 rounded-full text-[12px] font-bold tracking-wide whitespace-nowrap', !demo ? 'bg-emerald-400/15 text-emerald-300' : 'bg-amber-300/15 text-amber-200')}>
        <i className={cx('size-2 rounded-full', !demo ? 'bg-emerald-400' : 'bg-amber-300')} />{label}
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

function HotelCard({ h, onOpen }) {
  return (
    <article className="group h-full flex flex-col rounded-2xl bg-white border border-sand-200 overflow-hidden hover:shadow-[0_18px_40px_-18px_#0f2a2a55] hover:-translate-y-0.5 transition">
      <button onClick={onOpen} className="relative block cursor-pointer" aria-label={`Open ${h.name}`}>
        <Photo p={h.photos[0]} alt={h.name} className="aspect-[4/3] w-full" />
        <span className="absolute top-3 left-3 rounded-full bg-white/90 backdrop-blur px-2.5 py-1 text-[12px] font-semibold text-ink-700">{h.type}</span>
        {h.photoCount > 1 && <span className="absolute bottom-3 right-3 rounded-full bg-ink-900/75 text-white px-2.5 py-1 text-[12px] font-semibold num">{h.photoCount} photos</span>}
      </button>
      <div className="p-4 flex flex-col gap-2 flex-1">
        <h3 className="font-bold text-[17px] leading-snug">{h.name}</h3>
        <p className="text-[13.5px] text-ink-500 flex gap-1.5"><LuMapPin className="size-4 shrink-0 mt-0.5" /><span className="line-clamp-2">{h.shortAddress || h.address}</span></p>
        <div className="flex items-center justify-between gap-2 mt-auto pt-2">
          <Rating h={h} />
          {h.priceLevel != null && <span className="text-[13px] font-semibold text-ink-700" aria-label={`Price level ${h.priceLevel} of 4`}>{'€'.repeat(Math.max(1, h.priceLevel))}<span className="text-sand-200">{'€'.repeat(4 - Math.max(1, h.priceLevel))}</span></span>}
        </div>
        <button onClick={onOpen} className="mt-2 h-10 rounded-xl bg-sand-100 group-hover:bg-ink-900 group-hover:text-white font-semibold text-sm transition-colors cursor-pointer">View details</button>
      </div>
    </article>
  );
}

function Details({ stub, onClose }) {
  const [h, setH] = useState(null);
  const [err, setErr] = useState(null);
  const [i, setI] = useState(0);
  const load = useCallback(() => { setErr(null); setH(null); getHotel(stub.id).then(setH, setErr); }, [stub.id]);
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
          </div>
          {err ? <ErrorBox error={err} onRetry={load} compact /> : !h ? <div className="grid gap-3">{[1, 2, 3].map(k => <div key={k} className="h-5 rounded skeleton" style={{ width: `${90 - k * 15}%` }} />)}</div> : <>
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
