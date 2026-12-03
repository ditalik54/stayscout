// Adapter: run a shared handler inside a Vercel Node.js function.
export const adapt = handler => async (req, res) => {
  if (req.method !== 'GET') { res.status(405).setHeader('Allow', 'GET').json({ error: { code: 'METHOD', message: 'Use GET.' } }); return; }
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'anon';
  const out = await handler(req.query || {}, ip, req.headers.origin);
  for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
  res.status(out.status);
  out.body === null ? res.end() : res.send(JSON.stringify(out.body));
};
