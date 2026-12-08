'use strict';

// Collaborative whiteboard server: serves the static app and relays strokes
// between everyone in the same room over WebSocket. The server owns the
// order of strokes, so every client layers pen and eraser strokes the same way.

const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { WebSocketServer } = require('ws');

// Must match COLORS in app.js. Eraser strokes are sent with #000000.
const PEN_COLORS = new Set(['#37352F', '#787774', '#E03E3E', '#D9730D', '#0F7B6C', '#0B6E99']);
const ERASER_COLOR = '#000000';
const PEN_WIDTHS = new Set([2, 4, 8]);
const ERASER_SCALE = 3; // must match ERASER_SCALE in app.js

const LIMITS = {
  maxPayload: 64 * 1024,       // bytes per WebSocket message
  pointsPerStroke: 5000,
  pointsPerMessage: 500,
  strokesPerRoom: 10000,
  coord: 100000,               // |x|, |y| bound in CSS px
  msgsPerSecond: 120,          // sustained rate per connection
  msgBurst: 240,               // bucket size
};

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SAVE_DELAY_MS = 500;

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
};

function createServer({ dataDir = path.join(__dirname, 'data'), log = console } = {}) {
  /** @type {Map<string, Room>} */
  const rooms = new Map();

  // ---------- Rooms and persistence ----------

  /**
   * @typedef {{id:string, points:{x:number,y:number}[], color:string, width:number, tool:'pen'|'eraser', author:string}} Stroke
   * @typedef {{id:string, strokes:Stroke[], live:Map<string,Stroke>, clients:Set<import('ws').WebSocket>, saveTimer:any, loaded:Promise<void>}} Room
   */

  const roomFile = (id) => path.join(dataDir, id + '.json');

  function getRoom(id) {
    let room = rooms.get(id);
    if (room) return room;
    room = { id, strokes: [], live: new Map(), clients: new Set(), saveTimer: null, loaded: null };
    room.loaded = loadRoom(room);
    rooms.set(id, room);
    return room;
  }

  async function loadRoom(room) {
    try {
      const data = JSON.parse(await fsp.readFile(roomFile(room.id), 'utf8'));
      if (Array.isArray(data.strokes)) room.strokes = data.strokes.filter(isStoredStroke);
    } catch (err) {
      if (err.code !== 'ENOENT') log.error(`[room ${room.id}] could not load saved board:`, err.message);
    }
  }

  function scheduleSave(room) {
    clearTimeout(room.saveTimer);
    room.saveTimer = setTimeout(() => saveRoom(room), SAVE_DELAY_MS);
  }

  async function saveRoom(room) {
    clearTimeout(room.saveTimer);
    room.saveTimer = null;
    try {
      await fsp.mkdir(dataDir, { recursive: true });
      const file = roomFile(room.id);
      if (!room.strokes.length) {
        await fsp.rm(file, { force: true });
      } else {
        const tmp = file + '.' + process.pid + '.tmp';
        await fsp.writeFile(tmp, JSON.stringify({ strokes: room.strokes }));
        await fsp.rename(tmp, file); // atomic replace: a crash never leaves half a file
      }
    } catch (err) {
      log.error(`[room ${room.id}] could not save board:`, err.message);
    }
    if (!room.clients.size && !room.saveTimer) rooms.delete(room.id);
  }

  // ---------- Validation ----------

  const isPoint = (p) => p && typeof p === 'object'
    && Number.isFinite(p.x) && Number.isFinite(p.y)
    && Math.abs(p.x) <= LIMITS.coord && Math.abs(p.y) <= LIMITS.coord;

  const cleanPoints = (pts) => (Array.isArray(pts) && pts.length <= LIMITS.pointsPerMessage && pts.every(isPoint))
    ? pts.map((p) => ({ x: p.x, y: p.y }))
    : null;

  function isValidStyle(tool, color, width) {
    if (tool === 'pen') return PEN_COLORS.has(color) && PEN_WIDTHS.has(width);
    if (tool === 'eraser') return color === ERASER_COLOR && PEN_WIDTHS.has(width / ERASER_SCALE);
    return false;
  }

  function isStoredStroke(s) {
    return s && typeof s.id === 'string' && ID_RE.test(s.id)
      && typeof s.author === 'string' && ID_RE.test(s.author)
      && isValidStyle(s.tool, s.color, s.width)
      && Array.isArray(s.points) && s.points.length >= 1
      && s.points.length <= LIMITS.pointsPerStroke && s.points.every(isPoint);
  }

  // ---------- Messaging ----------

  function send(ws, msg) {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }

  function broadcast(room, msg, except) {
    const data = JSON.stringify(msg);
    for (const c of room.clients) if (c !== except && c.readyState === c.OPEN) c.send(data);
  }

  function finishStroke(room, stroke) {
    room.live.delete(stroke.id);
    room.strokes.push(stroke);
    scheduleSave(room);
  }

  const handlers = {
    'stroke:start'(room, ws, msg) {
      const s = msg.stroke;
      if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !ID_RE.test(s.id)) return;
      if (room.live.has(s.id) || room.strokes.some((x) => x.id === s.id)) return;
      if (room.strokes.length + room.live.size >= LIMITS.strokesPerRoom) return send(ws, { type: 'error', reason: 'room-full' });
      if (!isValidStyle(s.tool, s.color, s.width)) return;
      const points = cleanPoints(s.points);
      if (!points || !points.length) return;
      const stroke = { id: s.id, points, color: s.color, width: s.width, tool: s.tool, author: ws.clientId };
      room.live.set(stroke.id, stroke);
      ws.liveIds.add(stroke.id);
      broadcast(room, { type: 'stroke:start', stroke }, ws);
    },

    'stroke:points'(room, ws, msg) {
      const stroke = room.live.get(msg.id);
      if (!stroke || !ws.liveIds.has(stroke.id)) return;
      const points = cleanPoints(msg.points);
      if (!points || !points.length) return;
      if (stroke.points.length + points.length > LIMITS.pointsPerStroke) return;
      stroke.points.push(...points);
      broadcast(room, { type: 'stroke:points', id: stroke.id, points }, ws);
    },

    'stroke:end'(room, ws, msg) {
      const stroke = room.live.get(msg.id);
      if (!stroke || !ws.liveIds.has(stroke.id)) return;
      ws.liveIds.delete(stroke.id);
      finishStroke(room, stroke);
      broadcast(room, { type: 'stroke:end', id: stroke.id }, ws);
    },

    // Undo: a client may only remove its own strokes.
    'stroke:remove'(room, ws, msg) {
      const i = room.strokes.findIndex((s) => s.id === msg.id);
      if (i === -1 || room.strokes[i].author !== ws.clientId) return;
      room.strokes.splice(i, 1);
      scheduleSave(room);
      broadcast(room, { type: 'stroke:remove', id: msg.id }, ws);
    },

    // Clear empties the board for everyone, sender included, so all clients
    // apply it at the same point in the stroke order.
    'board:clear'(room, ws) {
      room.strokes.length = 0;
      for (const c of room.clients) c.liveIds.clear();
      room.live.clear();
      scheduleSave(room);
      broadcast(room, { type: 'board:clear', author: ws.clientId });
    },
  };

  function allowMessage(ws) {
    const now = Date.now();
    ws.tokens = Math.min(LIMITS.msgBurst, ws.tokens + ((now - ws.lastRefill) / 1000) * LIMITS.msgsPerSecond);
    ws.lastRefill = now;
    if (ws.tokens < 1) return false;
    ws.tokens -= 1;
    return true;
  }

  // ---------- HTTP ----------

  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    const entry = STATIC[pathname];
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    if (pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
      return;
    }
    if (!entry) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
      return;
    }
    const [file, type] = entry;
    fs.readFile(path.join(__dirname, file), (err, body) => {
      if (err) {
        log.error('static file error:', err.message);
        res.writeHead(500, { 'Content-Type': 'text/plain' }).end('Server error');
        return;
      }
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : body);
    });
  });

  // ---------- WebSocket ----------

  const wss = new WebSocketServer({ noServer: true, maxPayload: LIMITS.maxPayload });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    const roomId = url.searchParams.get('room');
    const clientId = url.searchParams.get('client');
    if (url.pathname !== '/ws' || !ID_RE.test(roomId || '') || !ID_RE.test(clientId || '')) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, roomId, clientId));
  });

  async function onConnection(ws, roomId, clientId) {
    const room = getRoom(roomId);
    ws.clientId = clientId;
    ws.liveIds = new Set();
    ws.tokens = LIMITS.msgBurst;
    ws.lastRefill = Date.now();
    room.clients.add(ws); // added before load so the room is not unloaded meanwhile

    // Queue messages that arrive while the saved board is still loading.
    const pending = [];
    let ready = false;

    ws.on('message', (data, isBinary) => {
      if (isBinary || !allowMessage(ws)) return;
      if (!ready) { pending.push(data); return; }
      handle(data);
    });

    function handle(data) {
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      const fn = msg && typeof msg.type === 'string' && Object.hasOwn(handlers, msg.type) && handlers[msg.type];
      if (fn) fn(room, ws, msg);
    }

    ws.on('close', () => {
      room.clients.delete(ws);
      // Keep whatever the person drew before they dropped off.
      for (const id of ws.liveIds) {
        const stroke = room.live.get(id);
        if (!stroke) continue;
        finishStroke(room, stroke);
        broadcast(room, { type: 'stroke:end', id });
      }
      ws.liveIds.clear();
      if (!room.clients.size && !room.saveTimer) rooms.delete(room.id);
    });

    ws.on('error', (err) => log.error(`[room ${roomId}] socket error:`, err.message));

    await room.loaded;
    send(ws, { type: 'init', clientId, strokes: room.strokes, live: [...room.live.values()] });
    ready = true;
    for (const data of pending.splice(0)) handle(data);
  }

  // Write every pending board before shutting down.
  async function close() {
    for (const c of wss.clients) c.terminate();
    await Promise.all([...rooms.values()].filter((r) => r.saveTimer).map(saveRoom));
    await new Promise((resolve) => server.close(resolve));
  }

  return { server, close, rooms };
}

module.exports = { createServer, LIMITS };

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const app = createServer({ dataDir: process.env.DATA_DIR || path.join(__dirname, 'data') });
  app.server.listen(port, () => console.log(`Whiteboard running at http://localhost:${port}`));
  let stopping = false;
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, async () => {
      if (stopping) return;
      stopping = true;
      console.log('Saving boards and shutting down…');
      await app.close();
      process.exit(0);
    });
  }
}
