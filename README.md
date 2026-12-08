# Collaborative Whiteboard

A whiteboard you can draw on alone or together in real time.

## Use it

| Tool | Key | |
|---|---|---|
| Select | V | Click or drag a box to select; Shift adds. Drag to move, drag a corner to resize (Shift keeps proportions), double-click edits text |
| Pen | P | Freehand |
| Eraser | E | Removes whole strokes, shapes, text and notes it touches |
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
`DATA_DIR` (./data, where rooms are saved), `TRUST_PROXY=1` behind a reverse
proxy. Without the server (a static host) the app still works for one person,
saving in the browser; the Share button is hidden.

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
