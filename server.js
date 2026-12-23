/**
 * Local development server: `npm start` (loads .env if present).
 * Production runs the same handler as a Vercel function (api/index.js).
 */
import { createServer } from 'node:http';
import handler from './src/app.js';

const port = Number(process.env.PORT) || 3000;
createServer(handler).listen(port, () => {
  const oauth = process.env.HEVY_CLIENT_ID && process.env.HEVY_CLIENT_SECRET && process.env.SESSION_SECRET;
  console.log(`LogCheck running at http://localhost:${port}`);
  console.log(oauth ? 'Hevy OAuth: configured' : 'Hevy OAuth: NOT configured — demo mode only (see .env.example)');
});
