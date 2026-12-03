// Local server for STAYSCOUT: serves public/ and the same /api routes as Vercel. No dependencies.
// Usage:  node server.mjs        (reads .env.local if present)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));

// Minimal .env.local loader (KEY=value lines). Real environment variables win.
for (const f of ['.env.local', '.env']) {
  const p = path.join(root, f);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const { health, search, details, photo, prices, pricesHealth } = await import('./lib/handlers.js');
const routes = { '/api/health': () => health(), '/api/hotels/search': search, '/api/hotels/details': details, '/api/photo': photo, '/api/prices': prices, '/api/prices-status': (q, ip, origin) => pricesHealth(origin) };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
const PORT = Number(process.env.PORT) || 3000;

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const route = routes[url.pathname];
  if (route) {
    const out = await route(Object.fromEntries(url.searchParams), req.socket.remoteAddress || 'local', req.headers.origin);
    res.writeHead(out.status, out.headers);
    res.end(out.body === null ? undefined : JSON.stringify(out.body));
    console.log(`${req.method} ${url.pathname}${url.search ? url.search.replace(/key=[^&]+/, 'key=***') : ''} → ${out.status}`);
    return;
  }
  let file = path.normalize(path.join(root, 'public', decodeURIComponent(url.pathname)));
  if (!file.startsWith(path.join(root, 'public'))) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) file = path.join(root, 'public', 'index.html');
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => {
  const h = health().body;
  console.log(`\n  STAYSCOUT running at http://localhost:${PORT}`);
  console.log(`  Mode: ${h.mode.toUpperCase()} MODE${h.mode === 'demo' ? (h.keyConfigured ? ' (forced by STAYSCOUT_FORCE_DEMO)' : ' — no GOOGLE_MAPS_API_KEY found in .env.local') : ' — using Google Places API (New)'}\n`);
});
