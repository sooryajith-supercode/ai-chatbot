// Vercel entry: every request is rewritten here (see vercel.json) and handled by the
// compiled Express app. Built by `npm run build -w apps/api` into dist/.
import app from '../dist/app.js';

export default app;
