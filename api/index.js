/**
 * Vercel serverless entry point. All routes are rewritten here (vercel.json)
 * and handled by the same handler that runs locally via server.js.
 */
import handler from '../src/app.js';

export default handler;
