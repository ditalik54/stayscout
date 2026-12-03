import { pricesHealth } from '../lib/handlers.js';
import { adapt } from '../lib/vercel.js';
export default adapt((q, ip, origin) => pricesHealth(origin));
