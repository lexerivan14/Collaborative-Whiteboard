# Collaborative Whiteboard

lexerivan14.github.io/Collaborative-Whiteboard

A whiteboard you can draw on alone or together in real time.

**Try it: [lexerivan14.github.io/Collaborative-Whiteboard](https://lexerivan14.github.io/Collaborative-Whiteboard/)**

## Use it

| Tool | Key | |
|---|---|---|
| Select | V | Click or drag a box to select; Shift adds. Drag to move, drag a corner to resize (Shift keeps proportions), double-click edits text |
| Pen | P | Freehand |
| Eraser | E | Rubs out the parts of pen drawings it passes over; removes whole shapes, text and notes it touches |
| Shapes | R O A L | Rectangle, ellipse, arrow, line |
| Text | T | Click to type; Enter finishes, Shift+Enter for a new line |
| Sticky note | N | Click to place, then type; the text shrinks to fit |

Tools are on the left; the bar at the bottom sets the color and thickness to
draw with. Selected items get a bar of their own: color, thickness, duplicate
(Ctrl/⌘+D), bring to front (]), send to back ([) and delete.

Copy, cut and paste (Ctrl/⌘+C, X, V) work between boards and browser tabs;
pasting plain text makes a text box. Undo Ctrl/⌘+Z, redo Ctrl/⌘+Shift+Z. Pan
with scroll or Space+drag; zoom with Ctrl/⌘+scroll, pinch, Ctrl/⌘ + and −, or
the zoom bar at the bottom right; Shift+1 fits the board.

Click the board's name at the top left to rename it. The menu beside it
imports and exports (JSON, PNG) and clears the board.

**Share** puts the board in a room and gives two links: an edit link (anyone
with it can draw) and a view-only link (others can watch, not change). Undo
only takes back your own changes. Everyone sees the board's name. Drawings
made offline sync when you reconnect.

## Run it

```bash
npm install
npm run build
npm start            # http://localhost:1234: the app plus the sync server
```

For development, run `npm run dev:server` and `npm run dev` side by side; the
Vite dev server forwards `/yjs` to the sync server. `npm test` runs the tests.

Server settings (environment variables): `PORT` (1234), `HOST` (0.0.0.0),
`DATA_DIR` (./data, where rooms are saved), `TRUST_PROXY` behind a reverse
proxy: `1` reads the client address from `X-Forwarded-For`, or name a header
the proxy sets and visitors cannot (`fly-client-ip` on Fly.io,
`cf-connecting-ip` behind Cloudflare, as on Render). Without the server (a
static host) the app still works for one person, saving in the browser; the
Share button is hidden.

## Put it online

The server is the whole app: one Node process serves the page and the sync
rooms, and keeps boards in `DATA_DIR`. To let others use it, run it on a host
with a public HTTPS address, a WebSocket-capable proxy and a persistent disk.
The `Dockerfile` builds the app and runs the server; boards live in `/data`.

**Fly.io** (`fly.toml`): pick a unique `app` name in the file, then

```bash
fly launch --no-deploy --copy-config
fly volumes create whiteboard_data --size 1
fly deploy
```

The board is then at `https://<app>.fly.dev`.

**Render** (`render.yaml`): New → Blueprint, choose this repository. It uses
the free plan: no card needed, but boards are lost whenever the service
restarts or redeploys, and it sleeps after ~15 minutes without visitors. To
keep boards, follow the note at the top of `render.yaml` (paid plan + disk).

**Your own server (VPS)** with Docker:

```bash
docker build -t whiteboard .
docker run -d --restart unless-stopped -p 127.0.0.1:1234:1234 \
  -e TRUST_PROXY=1 -v whiteboard-data:/data whiteboard
```

Then put HTTPS in front, e.g. Caddy with `whiteboard.example.com {
reverse_proxy 127.0.0.1:1234 }` (it gets a certificate and passes
WebSockets through). Without Docker: `npm ci && npm run build && npm start`
under a process manager (systemd, pm2), same proxy.

**GitHub Pages** (`.github/workflows/pages.yml`) can only host the page, not
the sync server, so run the server on one of the hosts above and point the
page at it. In the repository's Settings: Pages → Source: **GitHub Actions**;
Secrets and variables → Actions → Variables → add `SYNC_SERVER` with the
server's address (e.g. `https://collaborative-whiteboard-xxxx.onrender.com`).
Every push to `main` then publishes the page at
`https://<user>.github.io/<repo>/`. Without `SYNC_SERVER` the Pages copy works
for one person and hides Share.

Whatever the host: serve over HTTPS, set `TRUST_PROXY=1` only when a proxy is
in front, keep `DATA_DIR` on a disk that survives restarts, and run a single
instance (rooms live in one process's memory).

## How it works

- `src/` is the app: the board is a Yjs document (`model.js`), drawn on a canvas
  (`renderer.js`); `tools.js` holds what each tool does.
- `server/` is a small Node server: y-websocket rooms, saved to files, and the
  built app. Every change from a client is checked (`check-update.js`) with the
  same rules as imported files (`src/validate.js`); the only other thing a
  client may set is the board's name (a short string). Presence can only be set
  by the person it belongs to (`presence-guard.js`).

## Security notes

- A board's link is its key: anyone with an edit link can draw, anyone with a
  view-only link can watch. Over plain `http://` the link can be read by others
  on the same network, so put the server behind HTTPS (and set `TRUST_PROXY=1`)
  before using it over the internet.
- Limits (in `server/sync-server.js`, `DEFAULT_LIMITS`): 2 MB per message,
  2 MB/s and 60 messages/s per connection, 20 connections and 30 new boards an
  hour per address, 16 MB and 20,000 items per board, 10,000 boards per server.
- Pages are served with a strict Content-Security-Policy, `X-Frame-Options:
  DENY` and `Referrer-Policy: no-referrer`.
