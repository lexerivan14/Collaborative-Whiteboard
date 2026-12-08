// Starts the whiteboard server: the built app plus the sync rooms.
//   npm run build && npm start
// Settings (environment variables):
//   PORT         default 1234
//   HOST         default 0.0.0.0
//   DATA_DIR     where rooms are saved, default ./data
//   TRUST_PROXY  set to 1 behind a reverse proxy, so per-IP limits use X-Forwarded-For

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSyncServer } from './sync-server.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT) || 1234;
const host = process.env.HOST || '0.0.0.0';

const app = createSyncServer({
  dataDir: path.resolve(process.env.DATA_DIR || path.join(root, 'data')),
  staticDir: path.join(root, 'dist'),
  trustProxy: process.env.TRUST_PROXY === '1',
});

app.server.listen(port, host, () => {
  console.log(`Whiteboard running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
});

// Save every open room before exiting.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await app.close();
    process.exit(0);
  });
}
