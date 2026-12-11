import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { createSyncServer } from './sync-server.js';
import { createModel } from '../src/model.js';
import { viewIdFor } from '../src/room.js';
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import { requestPath } from './sync-server.js';
import WebSocket from 'ws';

const stroke = (id, extra = {}) => ({ id, points: [{ x: 1, y: 2 }], color: '#37352F', width: 4, tool: 'pen', ...extra });
const quiet = { log() {}, error() {} };

async function waitFor(cond, ms = 2000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('timed out waiting for ' + cond.toString());
}

let dataDir, staticDir, app, port, clients;

async function start(limits, extra = {}) {
  app = createSyncServer({ dataDir, staticDir, log: quiet, limits, ...extra });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  port = app.server.address().port;
}

function client(room = 'room-one', base = '/yjs') {
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(`ws://127.0.0.1:${port}${base}`, room, doc, { disableBc: true, maxBackoffTime: 100 });
  const c = { doc, provider, model: createModel({ doc }), closes: [] };
  provider.on('connection-close', (e) => c.closes.push(e?.code));
  clients.push(c);
  return c;
}
const synced = (c) => waitFor(() => c.provider.synced);
const ids = (c) => c.model.strokes().map((s) => s.id);

beforeEach(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-data-'));
  staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-static-'));
  fs.writeFileSync(path.join(staticDir, 'index.html'), '<!DOCTYPE html><title>Whiteboard</title>');
  fs.mkdirSync(path.join(staticDir, 'assets'));
  fs.writeFileSync(path.join(staticDir, 'assets', 'app.js'), 'console.log(1)');
  clients = [];
  await start();
});

afterEach(async () => {
  for (const c of clients) c.provider.destroy();
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(staticDir, { recursive: true, force: true });
});

describe('sync server', () => {
  it('relays strokes between people in a room, both ways', async () => {
    const a = client(), b = client();
    await synced(a); await synced(b);
    a.model.addStroke(stroke('a1'));
    await waitFor(() => ids(b).includes('a1'));
    b.model.addStroke(stroke('b1'));
    await waitFor(() => ids(a).join() === 'a1,b1');
  });

  it('gives a late joiner the whole board', async () => {
    const a = client();
    await synced(a);
    a.model.addStroke(stroke('a1'));
    a.model.addStroke(stroke('a2'));
    const b = client();
    await waitFor(() => ids(b).join() === 'a1,a2');
  });

  it('keeps rooms apart', async () => {
    const a = client('room-one'), z = client('room-two');
    await synced(a); await synced(z);
    a.model.addStroke(stroke('a1'));
    await new Promise((r) => setTimeout(r, 150));
    expect(ids(z)).toEqual([]);
  });

  it('shares presence (cursors, names) and drops it when someone leaves', async () => {
    const a = client(), b = client();
    await synced(a); await synced(b);
    a.provider.awareness.setLocalStateField('user', { name: 'Ada', color: '#E03E3E' });
    await waitFor(() => [...b.provider.awareness.getStates().values()].some((s) => s.user?.name === 'Ada'));
    a.provider.destroy();
    await waitFor(() => ![...b.provider.awareness.getStates().values()].some((s) => s.user?.name === 'Ada'));
  });

  it('saves rooms to disk and restores them after a restart', async () => {
    const a = client();
    await synced(a);
    a.model.addStroke(stroke('kept'));
    await waitFor(() => fs.existsSync(path.join(dataDir, 'rooms', 'room-one.yjs')));
    a.provider.destroy();
    await app.close();
    await start();
    const b = client();
    await waitFor(() => ids(b).join() === 'kept');
  });

  it('rejects an invalid stroke: the sender is cut off and nobody else gets it', async () => {
    const a = client(), b = client();
    await synced(a); await synced(b);
    a.doc.getArray('strokes').push([stroke('evil', { color: 'url(javascript:x)' })]);
    await waitFor(() => a.closes.includes(4400));
    b.model.addStroke(stroke('b1'));
    await new Promise((r) => setTimeout(r, 150));
    expect(ids(b)).toEqual(['b1']);
    const c = client();
    await waitFor(() => ids(c).join() === 'b1');
  });

  it('rejects data outside the stroke list', async () => {
    const a = client();
    await synced(a);
    a.doc.getMap('sneaky').set('k', 'v');
    await waitFor(() => a.closes.includes(4400));
  });

  it('refuses bad room names', async () => {
    for (const room of ['', 'a b', '../etc', 'x'.repeat(65)]) {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/yjs/${encodeURIComponent(room)}`);
      await new Promise((resolve) => { ws.onerror = resolve; ws.onclose = resolve; ws.onopen = () => resolve('open'); })
        .then((r) => expect(r).not.toBe('open'));
    }
  });

  it('cuts off a connection that floods the server', async () => {
    await app.close();
    await start({ msgsPerSecond: 20, msgBurst: 40 });
    const a = client();
    await synced(a);
    for (let i = 0; i < 200; i++) a.provider.awareness.setLocalStateField('n', i);
    await waitFor(() => a.closes.includes(1008));
  });

  it('view-only links see the board live but cannot change it', async () => {
    const a = client();
    await synced(a);
    a.model.addStroke(stroke('a1'));
    const v = client(viewIdFor('room-one'), '/yjs/view');
    await waitFor(() => ids(v).join() === 'a1');
    a.model.addStroke(stroke('a2'));
    await waitFor(() => ids(v).join() === 'a1,a2');
    v.model.addStroke(stroke('sneaky'));       // the app never does this, but a client could
    await new Promise((r) => setTimeout(r, 200));
    expect(ids(a)).toEqual(['a1', 'a2']);
    const later = client();
    await waitFor(() => later.provider.synced);
    expect(ids(later)).toEqual(['a1', 'a2']);
  });

  it('view-only links work after a restart, and only for rooms that exist', async () => {
    const a = client();
    await synced(a);
    a.model.addStroke(stroke('kept'));
    await waitFor(() => fs.existsSync(path.join(dataDir, 'rooms', 'room-one.yjs')));
    a.provider.destroy();
    await app.close();
    await start();
    const v = client(viewIdFor('room-one'), '/yjs/view');
    await waitFor(() => ids(v).join() === 'kept');
    const missing = client(viewIdFor('no-such-room'), '/yjs/view');
    await waitFor(() => missing.closes.includes(4404));
  });

  it('serves the built app, and nothing outside it', async () => {
    const base = `http://127.0.0.1:${port}`;
    let r = await fetch(base + '/');
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('<title>Whiteboard</title>');
    r = await fetch(base + '/assets/app.js');
    expect(r.headers.get('content-type')).toMatch(/javascript/);
    expect((await fetch(base + '/?room=abc')).status).toBe(200);
    expect((await fetch(base + '/missing.js')).status).toBe(404);
    expect((await fetch(base + '/%2e%2e/%2e%2e/etc/passwd')).status).toBe(404);
    expect((await fetch(base + '/healthz')).status).toBe(200);
  });
});


// ---- Security fixes ----------------------------------------------------------

/** Sends a raw HTTP request and returns the status line (or 'closed'). */
function rawRequest(text) {
  return new Promise((resolve) => {
    const sock = net.connect(port, '127.0.0.1', () => sock.write(text));
    let got = '';
    sock.on('data', (d) => { got += d; });
    sock.on('close', () => resolve(got.split('\r\n')[0] || 'closed'));
    sock.on('error', () => resolve('error'));
    setTimeout(() => sock.destroy(), 500);
  });
}

/** Opens a raw WebSocket to a room; resolves with helpers once open. */
function rawSocket(room, base = '/yjs') {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${base}/${room}`);
    ws.binaryType = 'arraybuffer';
    const closed = new Promise((r) => { ws.onclose = (e) => r(e.code); });
    ws.onopen = () => resolve({ ws, closed });
    ws.onerror = reject;
  });
}
const syncUpdate = (update) => {
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, 0);
  syncProtocol.writeUpdate(enc, update);
  return encoding.toUint8Array(enc);
};
const awarenessMsg = (update) => {
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, 1);
  encoding.writeVarUint8Array(enc, update);
  return encoding.toUint8Array(enc);
};
const bigStroke = (id, n = 5000) => stroke(id, { points: Array.from({ length: n }, (_, i) => ({ x: i, y: i })) });

describe('security', () => {
  it('reads request paths without throwing', () => {
    expect(requestPath('/a/b?x=1')).toBe('/a/b');
    expect(requestPath('//[')).toBe(null);
    expect(requestPath('*')).toBe(null);
    expect(requestPath('http://evil/x')).toBe(null);
    expect(requestPath('/%')).toBe('/%');
  });

  it('survives malformed request paths, and keeps serving', async () => {
    for (const target of ['//[', '//[::1', '*', 'http://[/']) {
      const status = await rawRequest(`GET ${target} HTTP/1.1\r\nHost: x\r\n\r\n`);
      expect(status, target).toMatch(/^HTTP\/1\.1 400/);
      const up = await rawRequest(`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
      expect(up, 'upgrade ' + target).toMatch(/^HTTP\/1\.1 400/);
    }
    expect((await fetch(`http://127.0.0.1:${port}/healthz`)).status).toBe(200);
  });

  it('counts updates that wait on missing ones toward the room size limit', async () => {
    await app.close();
    await start({ maxRoomBytes: 400 * 1024, msgBurst: 1000, byteBurst: 64 * 1024 * 1024 });
    // Strokes from a client whose first change (clock 0) is never sent: Yjs
    // holds them back, so they never show on the board or count as strokes.
    const ups = [];
    for (let i = 0; i < 20; i++) {
      const att = new Y.Doc();
      att.clientID = 4242;
      att.getArray('junk').push(Array.from({ length: i + 1 }, () => 0));   // never sent
      att.on('update', (u) => ups.push(u));
      att.getArray('strokes').push([bigStroke('s' + i)]);
    }
    const { ws, closed } = await rawSocket('room-flood');
    for (const u of ups) ws.send(syncUpdate(u));
    expect(await closed).toBe(4413);
    const held = app.rooms.get('room-flood');
    expect(held ? Y.encodeStateAsUpdate(held.doc).length : 0).toBeLessThan(450 * 1024);
  });

  it('refuses a room past its size limit, even with valid strokes', async () => {
    await app.close();
    await start({ maxRoomBytes: 300 * 1024 });
    const a = client('room-big');
    await synced(a);
    for (let i = 0; i < 6; i++) a.model.addStroke(bigStroke('b' + i));
    await waitFor(() => a.closes.includes(4413));
  });

  it('limits bytes per second per connection, not just messages', async () => {
    await app.close();
    await start({ bytesPerSecond: 64 * 1024, byteBurst: 256 * 1024 });
    const { ws, closed } = await rawSocket('room-bytes');
    const doc = new Y.Doc();
    const ups = [];
    doc.on('update', (u) => ups.push(u));
    for (let i = 0; i < 6; i++) doc.getArray('strokes').push([bigStroke('r' + i)]);
    for (const u of ups) ws.send(syncUpdate(u));
    expect(await closed).toBe(1008);
  });

  it('caps message size at 2 MB', async () => {
    const { ws, closed } = await rawSocket('room-size');
    ws.send(new Uint8Array(3 * 1024 * 1024));
    expect(await closed).toBe(1009);
  });

  it('keeps running after a frame that is too large', () => {
    // ws reports such frames as an 'error' on the connection; an error
    // nobody listens to would end the process.
    const script = `
      import { createSyncServer } from ${JSON.stringify(new URL('./sync-server.js', import.meta.url).href)};
      import WebSocket from 'ws';
      import fs from 'node:fs';
      import os from 'node:os';
      import path from 'node:path';
      const app = createSyncServer({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'wb-')), log: { log() {}, error() {} } });
      await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
      const ws = new WebSocket('ws://127.0.0.1:' + app.server.address().port + '/yjs/abcdefghijklmnop');
      ws.on('open', () => ws.send(new Uint8Array(3 * 1024 * 1024)));
      ws.on('close', (code) => setTimeout(async () => { console.log('alive ' + code); await app.close(); process.exit(0); }, 200));
    `;
    const out = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: process.cwd(), encoding: 'utf8', timeout: 15000 });
    expect(out.stdout).toContain('alive 1009');
    expect(out.status).toBe(0);
  });

  it('does not let one person change or remove another\'s presence', async () => {
    const a = client('room-pres');
    await synced(a);
    a.provider.awareness.setLocalStateField('user', { name: 'Ada', color: '#E03E3E' });
    const b = client('room-pres');
    await waitFor(() => [...b.provider.awareness.getStates().values()].some((s) => s.user?.name === 'Ada'));
    // A raw client forges updates for Ada's id: renaming her, then removing her.
    const { ws } = await rawSocket('room-pres');
    const forge = (state, clock) => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, 1);
      encoding.writeVarUint(enc, a.doc.clientID);
      encoding.writeVarUint(enc, clock);
      encoding.writeVarString(enc, JSON.stringify(state));
      return encoding.toUint8Array(enc);
    };
    ws.send(awarenessMsg(forge({ user: { name: 'Mallory', color: '#000000' } }, 1000)));
    ws.send(awarenessMsg(forge(null, 1001)));
    await new Promise((r) => setTimeout(r, 300));
    const seen = b.provider.awareness.getStates().get(a.doc.clientID);
    expect(seen?.user?.name).toBe('Ada');
  });

  it('view-only connections cannot send a live stroke to others', async () => {
    const a = client('room-view');
    await synced(a);
    a.model.addStroke(stroke('x1'));
    const v = client(viewIdFor('room-view'), '/yjs/view');
    await synced(v);
    v.provider.awareness.setLocalStateField('user', { name: 'Viewer', color: '#0F7B6C' });
    v.provider.awareness.setLocalStateField('live', stroke('ghost'));
    await waitFor(() => [...a.provider.awareness.getStates().values()].some((s) => s.user?.name === 'Viewer'));
    const viewer = [...a.provider.awareness.getStates().values()].find((s) => s.user?.name === 'Viewer');
    expect(viewer.live).toBe(null);
  });

  it('behind a proxy, counts addresses by the header the proxy sets, not a forged X-Forwarded-For', async () => {
    await app.close();
    await start({ maxConnsPerIp: 1 }, { trustProxy: 'cf-connecting-ip' });
    const open = (headers) => new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/yjs/proxy-room`, { headers });
      ws.on('open', () => resolve({ ok: true, ws }));
      ws.on('unexpected-response', (req, res) => resolve({ ok: false, status: res.statusCode }));
      ws.on('error', () => {});
    });
    const sockets = [];
    try {
      const a = await open({ 'cf-connecting-ip': '203.0.113.1', 'x-forwarded-for': '198.51.100.1' });
      expect(a.ok).toBe(true); sockets.push(a.ws);
      // Same visitor, a made-up X-Forwarded-For: still the same address.
      const forged = await open({ 'cf-connecting-ip': '203.0.113.1', 'x-forwarded-for': '198.51.100.2' });
      expect(forged).toEqual({ ok: false, status: 429 });
      // Another visitor gets in.
      const b = await open({ 'cf-connecting-ip': '203.0.113.2', 'x-forwarded-for': '198.51.100.1' });
      expect(b.ok).toBe(true); sockets.push(b.ws);
      // Without the header, X-Forwarded-For is the fallback.
      const c = await open({ 'x-forwarded-for': '198.51.100.9' });
      expect(c.ok).toBe(true); sockets.push(c.ws);
    } finally {
      for (const ws of sockets) ws.terminate();
    }
  });

  it('limits how many new rooms one address can start, and rooms in total', async () => {
    await app.close();
    await start({ newRoomsPerHour: 2 });
    for (const room of ['new-room-1', 'new-room-2']) {
      const c = client(room);
      await synced(c);
    }
    const third = client('new-room-3');
    await waitFor(() => third.closes.includes(4429));
    // Existing rooms are still open to the same address.
    const again = client('new-room-1');
    await synced(again);

    await app.close();
    await start({ maxRooms: 1 });
    const first = client('only-room-1');
    await synced(first);
    first.model.addStroke(stroke('keep'));
    const second = client('only-room-2');
    await waitFor(() => second.closes.includes(4413));
  });

  it('forgets rooms nobody drew in, so they do not fill the room limit', async () => {
    await app.close();
    await start({ maxRooms: 1 });
    const a = client('empty-room-1');
    await synced(a);
    a.provider.destroy();
    await waitFor(() => !app.rooms.has('empty-room-1'));
    const b = client('empty-room-2');
    await synced(b);
  });

  it('sends security headers, and the page still loads under its policy', async () => {
    const r = await fetch(`http://127.0.0.1:${port}/`);
    const csp = r.headers.get('content-security-policy');
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain('ws://127.0.0.1:' + port);
    expect(r.headers.get('x-frame-options')).toBe('DENY');
    expect(r.headers.get('referrer-policy')).toBe('no-referrer');
    expect((await fetch(`http://127.0.0.1:${port}/missing`)).headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('keeps a hostile Host header out of the policy', async () => {
    const status = await rawRequest('GET / HTTP/1.1\r\nHost: evil.example; script-src *\r\n\r\n');
    expect(status).toMatch(/^HTTP\/1\.1 200/);
  });
});
