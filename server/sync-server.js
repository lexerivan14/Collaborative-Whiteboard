// The collaboration server. It does three things:
//   1. Runs y-websocket rooms at /yjs/<room>: syncs each room's Yjs document
//      and relays presence (cursors, names, live strokes) between people.
//   2. Saves each room to <dataDir>/rooms/<room>.yjs and loads it again later.
//   3. Serves the built app (dist/) so one process is enough to host it.
// It does not trust clients: every document update is checked (see
// check-update.js), presence can only be set by its owner (presence-guard.js),
// messages, presence and rooms have size caps, each connection is limited in
// messages and bytes per second, and each IP address in connections and new
// rooms. A bad request is answered with an error; it never stops the server.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { checkUpdate } from './check-update.js';
import { guardAwareness } from './presence-guard.js';
import { LIMITS } from '../src/validate.js';
import { STROKES } from '../src/model.js';
import { viewIdFor } from '../src/room.js';

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const MSG_QUERY_AWARENESS = 3;

export const ROOM_ID = /^[A-Za-z0-9_-]{6,64}$/;

/** Close codes. 4400-4499 tell the y-websocket client not to reconnect. */
const CLOSE_INVALID = 4400;
const CLOSE_RATE = 1008;
const CLOSE_NOT_FOUND = 4404;
const CLOSE_FULL = 4413;          // room or server is full
const CLOSE_TOO_MANY_ROOMS = 4429;

export const DEFAULT_LIMITS = {
  maxPayload: 2 * 1024 * 1024,  // bytes per WebSocket message
  maxAwareness: 64 * 1024,      // bytes per presence message
  msgsPerSecond: 60,            // sustained messages per connection
  msgBurst: 200,                // short bursts above that rate
  bytesPerSecond: 2 * 1024 * 1024,   // sustained bytes per connection
  byteBurst: 8 * 1024 * 1024,        // short bursts above that rate
  maxConnsPerIp: 20,
  maxStrokes: LIMITS.maxStrokes,
  maxRoomBytes: 16 * 1024 * 1024,    // saved size of one room
  maxRooms: 10000,              // rooms on this server
  newRoomsPerHour: 30,          // new rooms one IP address may start
  maxPresenceIds: 4,            // presence ids one connection may speak for
  saveDelay: 1000,              // ms after the last change
  pingInterval: 30000,          // ms; dead connections are dropped
};

// Sent with every HTTP response. The page loads its own script and styles,
// plus the Inter font from Google Fonts, and talks only to this server.
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
};
const HOST_OK = /^[A-Za-z0-9.\-[\]:]{1,255}$/;
function contentSecurityPolicy(host) {
  // 'self' covers same-host WebSockets in current browsers; older Safari needs them named.
  const ws = host && HOST_OK.test(host) ? ` ws://${host} wss://${host}` : '';
  return [
    "default-src 'self'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'", "form-action 'none'",
    "script-src 'self'", "style-src 'self' https://fonts.googleapis.com", "font-src https://fonts.gstatic.com",
    "img-src 'self' data: blob:", `connect-src 'self'${ws}`,
  ].join('; ');
}

/** The path of a request target, or null when it is not a plain path. Never throws. */
export function requestPath(target) {
  if (typeof target !== 'string' || !target.startsWith('/')) return null;
  const q = target.search(/[?#]/);
  const p = q === -1 ? target : target.slice(0, q);
  if (p.startsWith('//')) return null;
  try {
    return new URL(p, 'http://localhost').pathname;
  } catch {
    return null;
  }
}

/** A token bucket: up to `burst` at once, refilled at `rate` per second. */
function bucket(rate, burst) {
  let tokens = burst;
  let last = Date.now();
  return (cost = 1) => {
    const now = Date.now();
    tokens = Math.min(burst, tokens + ((now - last) / 1000) * rate);
    last = now;
    if (tokens < cost) return false;
    tokens -= cost;
    return true;
  };
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

/**
 * @param {{dataDir: string, staticDir?: string, log?: {log: Function, error: Function},
 *          limits?: Partial<typeof DEFAULT_LIMITS>, trustProxy?: boolean|string}} opts
 *   trustProxy: true behind a proxy that sets X-Forwarded-For (its first entry
 *   is taken as the client); or the name of a header the proxy sets and the
 *   client cannot (e.g. 'cf-connecting-ip', 'fly-client-ip'), which is used
 *   when present, with X-Forwarded-For as the fallback.
 */
export function createSyncServer({ dataDir, staticDir, log = console, limits = {}, trustProxy = false }) {
  const L = { ...DEFAULT_LIMITS, ...limits };
  const roomDir = path.join(dataDir, 'rooms');
  fs.mkdirSync(roomDir, { recursive: true });

  /** @type {Map<string, ReturnType<typeof openRoom>>} */
  const rooms = new Map();
  const connsPerIp = new Map();
  /** view id -> room id, for every room that has been saved or opened */
  const views = new Map();
  /** every room that is saved or open */
  const known = new Set();
  const addView = (id) => { views.set(viewIdFor(id), id); known.add(id); };
  for (const f of fs.readdirSync(roomDir)) {
    const id = f.endsWith('.yjs') ? f.slice(0, -4) : null;
    if (id && ROOM_ID.test(id)) addView(id);
  }
  /** ip -> bucket of new rooms it may start */
  const newRoomBuckets = new Map();

  // ---- rooms ----------------------------------------------------------------

  function openRoom(id) {
    const file = path.join(roomDir, id + '.yjs');
    const doc = new Y.Doc({ gc: true });
    if (fs.existsSync(file)) {
      try {
        Y.applyUpdate(doc, fs.readFileSync(file));
      } catch (err) {
        log.error(`room ${id}: saved file is unreadable, starting empty`, err);
        fs.renameSync(file, file + '.corrupt-' + Date.now());
      }
    }
    // Approximate saved size: grows with every accepted update and is
    // measured exactly when it nears the limit.
    let bytes = Y.encodeStateAsUpdate(doc).length;
    const awareness = new awarenessProtocol.Awareness(doc);
    awareness.setLocalState(null); // the server has no presence of its own
    /** @type {Map<import('ws').WebSocket, Set<number>>} conn -> presence client ids */
    const conns = new Map();
    /** presence client id -> the connection that owns it */
    const owners = new Map();
    let saveTimer = null;
    let dirty = false;

    const save = () => {
      clearTimeout(saveTimer);
      saveTimer = null;
      if (!dirty) return;
      dirty = false;
      const tmp = file + '.tmp';
      try {
        fs.writeFileSync(tmp, Y.encodeStateAsUpdate(doc));
        fs.renameSync(tmp, file);
      } catch (err) {
        dirty = true;
        log.error(`room ${id}: save failed`, err);
      }
    };

    doc.on('update', (update, origin) => {
      dirty = true;
      if (!saveTimer) saveTimer = setTimeout(save, L.saveDelay);
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeUpdate(enc, update);
      const msg = encoding.toUint8Array(enc);
      for (const conn of conns.keys()) if (conn !== origin) send(conn, msg);
    });

    awareness.on('update', ({ added, updated, removed }, origin) => {
      const ids = conns.get(origin);
      if (ids) {
        added.forEach((c) => { ids.add(c); owners.set(c, origin); });
      }
      const changed = [...added, ...updated, ...removed];
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_AWARENESS);
      encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(awareness, changed));
      const msg = encoding.toUint8Array(enc);
      for (const conn of conns.keys()) if (conn !== origin) send(conn, msg);
    });

    const strokeCount = () => doc.getArray(STROKES).length;

    function close() {
      save();
      awareness.destroy();
      doc.destroy();
    }

    /** Whether an update of n bytes fits in the room. */
    function fits(n) {
      if (bytes + n <= L.maxRoomBytes) return true;
      bytes = Y.encodeStateAsUpdate(doc).length;   // includes updates still waiting on others
      return bytes + n <= L.maxRoomBytes;
    }
    const grew = (n) => { bytes += n; };

    return { id, doc, awareness, conns, owners, save, close, strokeCount, fits, grew };
  }

  function getRoom(id) {
    let room = rooms.get(id);
    if (!room) { room = openRoom(id); rooms.set(id, room); addView(id); }
    return room;
  }

  function leave(room, conn) {
    const ids = room.conns.get(conn);
    if (!ids) return;
    room.conns.delete(conn);
    for (const id of ids) if (room.owners.get(id) === conn) room.owners.delete(id);
    awarenessProtocol.removeAwarenessStates(room.awareness, [...ids], null);
    if (room.conns.size === 0) {
      room.close();
      rooms.delete(room.id);
      // A room nobody drew in was never saved: forget it, so it does not count toward maxRooms.
      if (!fs.existsSync(path.join(roomDir, room.id + '.yjs'))) {
        known.delete(room.id);
        views.delete(viewIdFor(room.id));
      }
    }
  }

  // ---- connections ----------------------------------------------------------

  function send(conn, msg) {
    if (conn.readyState !== conn.OPEN) return;
    conn.send(msg, (err) => { if (err) conn.terminate(); });
  }

  function reject(conn, code, reason) {
    log.log(`closing connection: ${reason}`);
    conn.close(code, reason);
  }

  function handleMessage(room, conn, data) {
    const decoder = decoding.createDecoder(new Uint8Array(data));
    const type = decoding.readVarUint(decoder);
    if (type === MSG_SYNC) {
      const sub = decoding.readVarUint(decoder);
      if (sub === syncProtocol.messageYjsSyncStep1) {
        const sv = decoding.readVarUint8Array(decoder);
        const enc = encoding.createEncoder();
        encoding.writeVarUint(enc, MSG_SYNC);
        syncProtocol.writeSyncStep2(enc, room.doc, sv);
        send(conn, encoding.toUint8Array(enc));
      } else if (sub === syncProtocol.messageYjsSyncStep2 || sub === syncProtocol.messageYjsUpdate) {
        const update = decoding.readVarUint8Array(decoder);
        if (conn.readOnly) return;          // view-only: never changes the board
        const verdict = checkUpdate(update, {
          count: room.strokeCount(),
          maxStrokes: L.maxStrokes,
          stateVector: Y.decodeStateVector(Y.encodeStateVector(room.doc)),
          doc: room.doc,
        });
        if (!verdict.ok) return reject(conn, verdict.reason === 'room-full' ? CLOSE_FULL : CLOSE_INVALID, verdict.reason);
        // Updates that depend on others the server never got are kept in
        // memory and saved, without showing on the board: count their bytes too.
        if (!room.fits(update.length)) return reject(conn, CLOSE_FULL, 'room-full');
        Y.applyUpdate(room.doc, update, conn);
        room.grew(update.length);
      } else {
        return reject(conn, CLOSE_INVALID, 'unknown sync message');
      }
    } else if (type === MSG_AWARENESS) {
      const update = decoding.readVarUint8Array(decoder);
      if (update.length > L.maxAwareness) return reject(conn, CLOSE_INVALID, 'presence too large');
      const mine = room.conns.get(conn);
      const verdict = guardAwareness(update, { conn, owners: room.owners, mine, maxIds: L.maxPresenceIds, readOnly: conn.readOnly });
      // Ignored rather than refused: a client that reconnects may briefly
      // reuse an id the server still holds for its old connection.
      if (!verdict.ok) return;
      for (const id of verdict.claimed) { mine.add(id); room.owners.set(id, conn); }
      awarenessProtocol.applyAwarenessUpdate(room.awareness, verdict.update, conn);
    } else if (type === MSG_QUERY_AWARENESS) {
      sendAwareness(room, conn);
    } else {
      return reject(conn, CLOSE_INVALID, 'unknown message');
    }
  }

  function sendAwareness(room, conn) {
    const states = room.awareness.getStates();
    if (states.size === 0) return;
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_AWARENESS);
    encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(room.awareness, [...states.keys()]));
    send(conn, encoding.toUint8Array(enc));
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: L.maxPayload, perMessageDeflate: false });

  wss.on('connection', (conn, req, roomId, ip, readOnly) => {
    const room = getRoom(roomId);
    conn.readOnly = readOnly;
    room.conns.set(conn, new Set());
    conn.isAlive = true;
    conn.on('pong', () => { conn.isAlive = true; });
    // A bad frame (too large, malformed) makes ws close the connection and
    // emit 'error'. Without a listener that error would stop the whole server.
    conn.on('error', (err) => { log.log(`connection error: ${err.code || err.message}`); conn.terminate(); });

    const messages = bucket(L.msgsPerSecond, L.msgBurst);
    const bytes = bucket(L.bytesPerSecond, L.byteBurst);

    conn.on('message', (data) => {
      if (!messages(1) || !bytes(data.length)) return reject(conn, CLOSE_RATE, 'too many messages');
      if (!room.conns.has(conn)) return;
      try {
        handleMessage(room, conn, data);
      } catch (err) {
        reject(conn, CLOSE_INVALID, 'malformed message');
      }
    });

    conn.on('close', () => {
      leave(room, conn);
      const n = (connsPerIp.get(ip) || 1) - 1;
      if (n > 0) connsPerIp.set(ip, n); else connsPerIp.delete(ip);
    });

    // Start syncing: ask for what the client has, and tell it who is here.
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_SYNC);
    syncProtocol.writeSyncStep1(enc, room.doc);
    send(conn, encoding.toUint8Array(enc));
    sendAwareness(room, conn);
  });

  const pinger = setInterval(() => {
    for (const conn of wss.clients) {
      if (!conn.isAlive) { conn.terminate(); continue; }
      conn.isAlive = false;
      conn.ping();
    }
  }, L.pingInterval);
  pinger.unref();
  // Forget per-address room budgets now and then; a full bucket is the same as none.
  const forget = setInterval(() => newRoomBuckets.clear(), 3600 * 1000);
  forget.unref();

  // ---- HTTP -----------------------------------------------------------------

  const ipHeader = typeof trustProxy === 'string' ? trustProxy.toLowerCase() : null;
  const firstOf = (value) => (typeof value === 'string' ? value.split(',')[0].trim() : '');
  // X-Forwarded-For's first entry can be written by the client itself; a header
  // the proxy always overwrites cannot, so it wins when there is one.
  const clientIp = (req) => (trustProxy
    && ((ipHeader && firstOf(req.headers[ipHeader])) || firstOf(req.headers['x-forwarded-for'])))
    || req.socket.remoteAddress;

  function plain(res, status, text, extra = {}) {
    if (res.headersSent) return res.destroy();
    res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', ...extra });
    res.end(text);
  }

  const server = http.createServer((req, res) => {
    try {
      const pathname = requestPath(req.url);
      if (pathname === null) return plain(res, 400, 'Bad request');
      if (pathname === '/healthz') {
        // Readable from pages on other hosts (e.g. GitHub Pages) that use this server.
        return plain(res, 200, 'ok', { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return plain(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
      serveStatic(pathname, req, res);
    } catch (err) {
      log.error('request failed', err);
      plain(res, 500, 'Server error');
    }
  });

  function serveStatic(pathname, req, res) {
    const notFound = () => plain(res, 404, 'Not found');
    if (!staticDir) return notFound();
    let rel;
    try { rel = decodeURIComponent(pathname); } catch { return notFound(); }
    if (rel.includes('\0')) return notFound();
    if (rel.endsWith('/')) rel += 'index.html';
    const root = path.resolve(staticDir);
    const file = path.resolve(root, '.' + rel);
    if (!file.startsWith(root + path.sep)) return notFound();
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) return notFound();
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Security-Policy': contentSecurityPolicy(req.headers.host),
        'Content-Type': TYPES[ext] || 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
      if (req.method === 'HEAD') return res.end();
      const stream = fs.createReadStream(file);
      stream.on('error', () => res.destroy());
      stream.pipe(res);
    });
  }

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const refuse = (status, text) => {
      socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    // Accept, then close with a 44xx code, so the client stops retrying and can say why.
    const acceptAndClose = (code, reason) => wss.handleUpgrade(req, socket, head, (conn) => conn.close(code, reason));
    try {
      const match = /^\/yjs\/(view\/)?([^/]*)$/.exec(requestPath(req.url) ?? '');
      if (!match || !ROOM_ID.test(match[2])) return refuse(400, 'Bad Request');
      const readOnly = Boolean(match[1]);
      const roomId = readOnly ? views.get(match[2]) : match[2];
      if (!roomId) return acceptAndClose(CLOSE_NOT_FOUND, 'unknown board');
      const ip = clientIp(req);
      const count = connsPerIp.get(ip) || 0;
      if (count >= L.maxConnsPerIp) return refuse(429, 'Too Many Requests');
      if (!readOnly && !rooms.has(roomId) && !known.has(roomId)) {
        // A new room: limit how many there are, and how fast one address makes them.
        if (known.size >= L.maxRooms) return acceptAndClose(CLOSE_FULL, 'server-full');
        let allow = newRoomBuckets.get(ip);
        if (!allow) { allow = bucket(L.newRoomsPerHour / 3600, L.newRoomsPerHour); newRoomBuckets.set(ip, allow); }
        if (!allow()) return acceptAndClose(CLOSE_TOO_MANY_ROOMS, 'too-many-rooms');
      }
      connsPerIp.set(ip, count + 1);
      wss.handleUpgrade(req, socket, head, (conn) => wss.emit('connection', conn, req, roomId, ip, readOnly));
    } catch (err) {
      log.error('upgrade failed', err);
      refuse(500, 'Server Error');
    }
  });

  async function close() {
    clearInterval(pinger);
    clearInterval(forget);
    for (const conn of wss.clients) conn.terminate();
    for (const room of rooms.values()) room.close();
    rooms.clear();
    await new Promise((r) => wss.close(() => r()));
    await new Promise((r) => (server.listening ? server.close(() => r()) : r()));
  }

  return { server, wss, rooms, close };
}
