// GET /api/hotels/search?q=Warsaw[&pageToken=...][&mode=demo]
import { adapt } from '../../lib/vercel.js';
import { search } from '../../lib/handlers.js';
export default adapt(search);
