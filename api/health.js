import { health } from '../lib/handlers.js';
export default function handler(req, res) { const o = health(); res.status(o.status).setHeader('Cache-Control', 'no-store').json(o.body); }
