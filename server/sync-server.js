// The collaboration server. It does three things:
//   1. Runs y-websocket rooms at /yjs/<room>: syncs each room's Yjs document
//      and relays presence (cursors, names, live strokes) between people.
//   2. Saves each room to <dataDir>/rooms/<room>.yjs and loads it again later.
//   3. Serves the built app (dist/) so one process is enough to host it.
// It does not trust clients: every document update is checked (see
// check-update.js), messages and presence have size caps, and each
// connection and IP address is rate-limited.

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

export const DEFAULT_LIMITS = {
  maxPayload: 8 * 1024 * 1024,  // bytes per WebSocket message
  maxAwareness: 64 * 1024,      // bytes per presence message
  msgsPerSecond: 60,            // sustained messages per connection
  msgBurst: 200,                // short bursts above that rate
  maxConnsPerIp: 20,
  maxStrokes: LIMITS.maxStrokes,
  saveDelay: 1000,              // ms after the last change
  pingInterval: 30000,          // ms; dead connections are dropped
};

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

/**
 * @param {{dataDir: string, staticDir?: string, log?: {log: Function, error: Function},
 *          limits?: Partial<typeof DEFAULT_LIMITS>, trustProxy?: boolean}} opts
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
  const addView = (id) => views.set(viewIdFor(id), id);
  for (const f of fs.readdirSync(roomDir)) {
    const id = f.endsWith('.yjs') ? f.slice(0, -4) : null;
    if (id && ROOM_ID.test(id)) addView(id);
  }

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
    const awareness = new awarenessProtocol.Awareness(doc);
    awareness.setLocalState(null); // the server has no presence of its own
    /** @type {Map<import('ws').WebSocket, Set<number>>} conn -> presence client ids */
    const conns = new Map();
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
        added.forEach((c) => ids.add(c));
        removed.forEach((c) => ids.delete(c));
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

    return { id, doc, awareness, conns, save, close, strokeCount };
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
    awarenessProtocol.removeAwarenessStates(room.awareness, [...ids], null);
    if (room.conns.size === 0) {
      room.close();
      rooms.delete(room.id);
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
        });
        if (!verdict.ok) return reject(conn, CLOSE_INVALID, verdict.reason);
        Y.applyUpdate(room.doc, update, conn);
      } else {
        return reject(conn, CLOSE_INVALID, 'unknown sync message');
      }
    } else if (type === MSG_AWARENESS) {
      const update = decoding.readVarUint8Array(decoder);
      if (update.length > L.maxAwareness) return reject(conn, CLOSE_INVALID, 'presence too large');
      awarenessProtocol.applyAwarenessUpdate(room.awareness, update, conn);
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

    // Token bucket: msgBurst messages at once, refilled at msgsPerSecond.
    let tokens = L.msgBurst;
    let last = Date.now();

    conn.on('message', (data) => {
      const now = Date.now();
      tokens = Math.min(L.msgBurst, tokens + ((now - last) / 1000) * L.msgsPerSecond);
      last = now;
      if (--tokens < 0) return reject(conn, CLOSE_RATE, 'too many messages');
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

  // ---- HTTP -----------------------------------------------------------------

  const clientIp = (req) => (trustProxy && req.headers['x-forwarded-for']?.split(',')[0].trim()) || req.socket.remoteAddress;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end(`ok ${rooms.size} rooms`);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      return res.end();
    }
    serveStatic(url.pathname, req, res);
  });

  function serveStatic(pathname, req, res) {
    const notFound = () => { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); };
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
        'Content-Type': TYPES[ext] || 'application/octet-stream',
        'Content-Length': stat.size,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    });
  }

  server.on('upgrade', (req, socket, head) => {
    const refuse = (status, text) => {
      socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    const url = new URL(req.url, 'http://localhost');
    const match = /^\/yjs\/(view\/)?([^/]*)$/.exec(url.pathname);
    if (!match || !ROOM_ID.test(match[2])) return refuse(400, 'Bad Request');
    const readOnly = Boolean(match[1]);
    const roomId = readOnly ? views.get(match[2]) : match[2];
    if (!roomId) {
      // Accept, then close with a 44xx code, so the client stops retrying and can say why.
      return wss.handleUpgrade(req, socket, head, (conn) => conn.close(CLOSE_NOT_FOUND, 'unknown board'));
    }
    const ip = clientIp(req);
    const count = connsPerIp.get(ip) || 0;
    if (count >= L.maxConnsPerIp) return refuse(429, 'Too Many Requests');
    connsPerIp.set(ip, count + 1);
    wss.handleUpgrade(req, socket, head, (conn) => wss.emit('connection', conn, req, roomId, ip, readOnly));
  });

  async function close() {
    clearInterval(pinger);
    for (const conn of wss.clients) conn.terminate();
    for (const room of rooms.values()) room.close();
    rooms.clear();
    await new Promise((r) => wss.close(() => r()));
    await new Promise((r) => (server.listening ? server.close(() => r()) : r()));
  }

  return { server, wss, rooms, close };
}
