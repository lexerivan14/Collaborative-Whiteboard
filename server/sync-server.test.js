import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { createSyncServer } from './sync-server.js';
import { createModel } from '../src/model.js';
import { viewIdFor } from '../src/room.js';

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

async function start(limits) {
  app = createSyncServer({ dataDir, staticDir, log: quiet, limits });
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
