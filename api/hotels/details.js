// GET /api/hotels/details?id=PLACE_ID
import { adapt } from '../../lib/vercel.js';
import { details } from '../../lib/handlers.js';
export default adapt(details);
