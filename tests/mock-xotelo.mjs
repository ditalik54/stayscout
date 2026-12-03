// Local stand-in for Xotelo (data.xotelo.com/api) and its RapidAPI search, following the documented formats.
import http from 'node:http';
const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
const LIST = [
  { name: 'OSM Hotel 0', key: 'g274856-d100', geo: { latitude: 52.2301, longitude: 21.0001 } },
  { name: 'Hotel OSM Hotel 2 Warsaw', key: 'g274856-d102', geo: { latitude: 52.2302, longitude: 21.0199 } },
  { name: 'OSM Hotel 4', key: 'g274856-d104', geo: { latitude: 52.2341, longitude: 21.0101 } },
  { name: 'Completely Different Inn', key: 'g274856-d999', geo: { latitude: 52.2302, longitude: 21.0102 } },
].map(h => ({ ...h, accommodation_type: 'Hotel', url: `https://www.tripadvisor.com/Hotel_Review-${h.key}.html`, review_summary: { rating: 4.5, count: 100 } }));
const RATES = { 'g274856-d100': [{ code: 'Agoda', name: 'Agoda.com', rate: 192.4 }, { code: 'TravelClickCPA', name: 'Official Hotel', rate: 299 }], 'g274856-d102': [{ code: 'BookingCom', name: 'Booking.com', rate: 85 }], 'g274856-d104': [] };
export const calls = [];
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); calls.push(u.pathname);
  if (u.pathname === '/rapid/api/search') {
    if (req.headers['x-rapidapi-key'] !== 'rapid-test') return send(res, 403, { message: 'You are not subscribed to this API.' });
    const q = u.searchParams.get('query');
    return send(res, 200, { error: null, result: { query: q, list: /warsaw/i.test(q) ? [{ name: 'Warsaw', location_key: 'g274856', place_name: 'Poland', url: 'https://www.tripadvisor.com/Tourism-g274856-Warsaw.html' }] : [] } });
  }
  if (u.pathname === '/x/api/list') {
    if (u.searchParams.get('location_key') !== 'g274856') return send(res, 200, { error: null, result: { total_count: 0, list: [] } });
    return send(res, 200, { error: null, result: { total_count: LIST.length, limit: 100, offset: 0, list: Number(u.searchParams.get('offset')) ? [] : LIST } });
  }
  if (u.pathname === '/x/api/rates') {
    const k = u.searchParams.get('hotel_key'), adults = Number(u.searchParams.get('adults')) || 1;
    return send(res, 200, { error: null, result: { chk_in: u.searchParams.get('chk_in'), chk_out: u.searchParams.get('chk_out'), currency: u.searchParams.get('currency'), rates: (RATES[k] || []).map(r => ({ ...r, rate: r.rate + (adults - 2) * 10 })) } });
  }
  send(res, 404, { error: { message: 'not found' } });
}).listen(3202);
