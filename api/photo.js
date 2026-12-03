// GET /api/photo?name=places/{placeId}/photos/{photoRef}&w=800  ->  302 to Google's photo URL
import { adapt } from '../lib/vercel.js';
import { photo } from '../lib/handlers.js';
export default adapt(photo);
