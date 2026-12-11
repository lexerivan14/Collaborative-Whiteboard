import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { checkUpdate } from './check-update.js';

const stroke = (id, extra = {}) => ({ id, points: [{ x: 1, y: 2 }], color: '#37352F', width: 4, tool: 'pen', ...extra });

/** Runs fn on a document and returns the updates it produced. */
function updatesFrom(fn, doc = new Y.Doc()) {
  const out = [];
  const on = (u) => out.push(u);
  doc.on('update', on);
  fn(doc);
  doc.off('update', on);
  return out;
}

const opts = { count: 0, maxStrokes: 100 };

describe('checkUpdate', () => {
  it('accepts strokes added to the shared list, first and later ones', () => {
    const doc = new Y.Doc();
    const server = new Y.Doc();
    const [first] = updatesFrom((d) => d.getArray('strokes').push([stroke('a')]), doc);
    expect(checkUpdate(first, { ...opts, doc: server })).toEqual({ ok: true, added: 1 });
    Y.applyUpdate(server, first);
    const [second] = updatesFrom((d) => d.getArray('strokes').push([stroke('b'), stroke('c')]), doc);
    expect(checkUpdate(second, { ...opts, doc: server })).toEqual({ ok: true, added: 2 });
  });

  it('refuses items placed next to something the server does not have', () => {
    const doc = new Y.Doc();
    doc.getArray('strokes').push([stroke('a')]);
    const [second] = updatesFrom((d) => d.getArray('strokes').push([stroke('b')]), doc);
    expect(checkUpdate(second, { ...opts, doc: new Y.Doc() }).ok).toBe(false);
  });

  it('accepts deletions and undo of deletions', () => {
    const doc = new Y.Doc();
    const arr = doc.getArray('strokes');
    arr.push([stroke('a'), stroke('b')]);
    const server = new Y.Doc();
    Y.applyUpdate(server, Y.encodeStateAsUpdate(doc));
    const um = new Y.UndoManager(arr);
    const [del] = updatesFrom(() => arr.delete(0, 2), doc);
    expect(checkUpdate(del, { ...opts, doc: server }).ok).toBe(true);
    Y.applyUpdate(server, del);
    const [undo] = updatesFrom(() => um.undo(), doc);
    expect(checkUpdate(undo, { ...opts, doc: server }).ok).toBe(true);
  });

  it('accepts the eraser splitting a stroke into pieces in its place', () => {
    const doc = new Y.Doc();
    const server = new Y.Doc();
    for (const u of updatesFrom((d) => d.getArray('strokes').push([stroke('a'), stroke('b'), stroke('c')]), doc)) Y.applyUpdate(server, u);
    const [split] = updatesFrom((d) => d.transact(() => {
      const list = d.getArray('strokes');
      list.delete(1, 1);
      list.insert(1, [stroke('b1'), stroke('b2')]);
    }), doc);
    expect(checkUpdate(split, { ...opts, count: 3, doc: server })).toEqual({ ok: true, added: 2 });
  });

  it('accepts setting and changing the title, and does not count it as strokes', () => {
    const doc = new Y.Doc();
    const server = new Y.Doc();
    for (const t of ['Plan', 'Plan v2', '']) {
      const [u] = updatesFrom((d) => d.getMap('meta').set('title', t), doc);
      expect(checkUpdate(u, { ...opts, doc: server })).toEqual({ ok: true, added: 0 });
      Y.applyUpdate(server, u);
    }
    expect(server.getMap('meta').get('title')).toBe('');
    expect(checkUpdate(Y.encodeStateAsUpdate(doc), opts)).toEqual({ ok: true, added: 0 });
  });

  it('refuses a bad title or other entries in the meta map', () => {
    const cases = [
      (d) => d.getMap('meta').set('title', 'x'.repeat(101)),
      (d) => d.getMap('meta').set('title', 7),
      (d) => d.getMap('meta').set('title', { a: 1 }),
      (d) => d.getMap('meta').set('title', new Y.Text('hi')),
      (d) => d.getMap('meta').set('owner', 'me'),
    ];
    for (const fn of cases) {
      for (const u of updatesFrom(fn)) expect(checkUpdate(u, opts).ok).toBe(false);
    }
  });

  it('follows origins: no title text in the stroke list, no strokes as the title', () => {
    const doc = new Y.Doc();
    doc.getArray('strokes').push([stroke('a')]);
    doc.getMap('meta').set('title', 'ok');
    const server = new Y.Doc();
    Y.applyUpdate(server, Y.encodeStateAsUpdate(doc));
    const [intoList] = updatesFrom((d) => d.getArray('strokes').push(['just text']), doc);
    expect(checkUpdate(intoList, { ...opts, doc: server }).ok).toBe(false);
    const [asTitle] = updatesFrom((d) => d.getMap('meta').set('title', stroke('b')), doc);
    expect(checkUpdate(asTitle, { ...opts, doc: server })).toMatchObject({ ok: false, reason: 'invalid-title' });
    const [longTitle] = updatesFrom((d) => d.getMap('meta').set('title', 'y'.repeat(200)), doc);
    expect(checkUpdate(longTitle, { ...opts, doc: server }).ok).toBe(false);
  });

  it('accepts a whole document state, as sent on first connect', () => {
    const doc = new Y.Doc();
    doc.getArray('strokes').push([stroke('a'), stroke('b')]);
    doc.getArray('strokes').delete(0, 1);
    expect(checkUpdate(Y.encodeStateAsUpdate(doc), opts)).toEqual({ ok: true, added: 1 });
  });

  it('rejects an invalid stroke', () => {
    for (const bad of [stroke('a', { color: 'url(x)' }), stroke('a', { width: 999 }), stroke('bad id'), stroke('a', { extra: 1 }), 'text', 7, null]) {
      const [u] = updatesFrom((d) => d.getArray('strokes').push([bad]));
      expect(checkUpdate(u, opts).ok, JSON.stringify(bad)).toBe(false);
    }
  });

  it('rejects a valid stroke hidden among invalid ones', () => {
    const [u] = updatesFrom((d) => d.getArray('strokes').push([stroke('a'), stroke('b', { tool: 'laser' })]));
    expect(checkUpdate(u, opts).ok).toBe(false);
  });

  it('rejects anything outside the shared stroke list', () => {
    const cases = [
      (d) => d.getMap('other').set('k', 'v'),
      (d) => d.getArray('other').push([stroke('a')]),
      (d) => d.getText('t').insert(0, 'hi'),
      (d) => d.getArray('strokes').push([new Y.Map()]),
      (d) => d.getArray('strokes').push([new Y.Array()]),
    ];
    for (const fn of cases) {
      for (const u of updatesFrom(fn)) expect(checkUpdate(u, opts).ok).toBe(false);
    }
  });

  it('rejects data that is not a Yjs update', () => {
    expect(checkUpdate(new Uint8Array([1, 2, 3, 250, 99]), opts).ok).toBe(false);
  });

  it('refuses updates that would put the room over its stroke limit', () => {
    const [u] = updatesFrom((d) => d.getArray('strokes').push([stroke('a'), stroke('b')]));
    expect(checkUpdate(u, { count: 98, maxStrokes: 100 }).ok).toBe(true);
    expect(checkUpdate(u, { count: 99, maxStrokes: 100 })).toMatchObject({ ok: false, reason: 'room-full' });
  });
});
