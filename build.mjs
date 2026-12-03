// Build: esbuild bundles React app, Tailwind v4 compiles only the classes used in src/
import * as esbuild from '/opt/npm-tools/node_modules/esbuild/lib/main.js';
import { compile } from '/opt/npm-tools/node_modules/tailwindcss/dist/lib.mjs';
import fs from 'fs';
import path from 'path';

const NM = '/opt/npm-tools/node_modules';
const out = 'public';
fs.mkdirSync(out, { recursive: true });

await esbuild.build({
  entryPoints: ['src/main.jsx'],
  bundle: true,
  minify: true,
  format: 'iife',
  jsx: 'automatic',
  nodePaths: [NM],
  define: { 'process.env.NODE_ENV': '"production"' },
  outfile: `${out}/app.js`,
  target: ['es2020'],
  logLevel: 'warning',
});

// collect class candidates from source
const files = [];
const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => e.isDirectory() ? walk(path.join(d, e.name)) : /\.(jsx?|html)$/.test(e.name) && files.push(path.join(d, e.name)));
walk('src');
const cand = new Set();
for (const f of files) for (const t of fs.readFileSync(f, 'utf8').split(/[\s"'`{}<>]+/)) if (/^[!a-z0-9@\-:\[\]\/.#%()_,]+$/i.test(t) && t.length < 80) cand.add(t);

const base = NM + '/tailwindcss/';
const input = fs.readFileSync('src/styles.css', 'utf8');
const c = await compile(input, {
  base,
  loadStylesheet: async (id, b) => {
    const p = id === 'tailwindcss' ? base + 'index.css' : path.resolve(b, id);
    return { path: p, base: path.dirname(p), content: fs.readFileSync(p, 'utf8') };
  },
});
fs.writeFileSync(`${out}/app.css`, c.build([...cand]));
// cache-busting: bump asset URLs on every build so browsers never run a stale app.js
const v = Date.now().toString(36);
fs.writeFileSync(`${out}/index.html`, fs.readFileSync('src/index.html', 'utf8').replace('href="app.css"', `href="app.css?v=${v}"`).replace('src="app.js"', `src="app.js?v=${v}"`));
const kb = f => (fs.statSync(`${out}/${f}`).size / 1024).toFixed(0) + ' KB';
console.log('built', kb('app.js'), kb('app.css'));
