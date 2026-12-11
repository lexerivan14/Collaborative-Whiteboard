// Starts the whiteboard server: the built app plus the sync rooms.
//   npm run build && npm start
// Settings (environment variables):
//   PORT         default 1234
//   HOST         default 0.0.0.0
//   DATA_DIR     where rooms are saved, default ./data
//   TRUST_PROXY  behind a reverse proxy, so per-IP limits see the real client:
//                1 uses X-Forwarded-For; a header name (e.g. cf-connecting-ip,
//                fly-client-ip) uses that header the proxy sets, falling back
//                to X-Forwarded-For

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSyncServer } from './sync-server.js';

/** TRUST_PROXY: unset or 0 = no proxy, 1 = X-Forwarded-For, a header name = that header. */
function trustProxySetting(value = '') {
  const v = value.trim();
  if (!v || v === '0') return false;
  if (v === '1') return true;
  if (/^[A-Za-z0-9-]{1,64}$/.test(v)) return v;
  console.warn(`Ignoring TRUST_PROXY=${JSON.stringify(v)}: use 1 or a header name`);
  return false;
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT) || 1234;
const host = process.env.HOST || '0.0.0.0';

const app = createSyncServer({
  dataDir: path.resolve(process.env.DATA_DIR || path.join(root, 'data')),
  staticDir: path.join(root, 'dist'),
  trustProxy: trustProxySetting(process.env.TRUST_PROXY),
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
