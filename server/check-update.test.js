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
    const [first] = updatesFrom((d) => d.getArray('strokes').push([stroke('a')]), doc);
    const [second] = updatesFrom((d) => d.getArray('strokes').push([stroke('b'), stroke('c')]), doc);
    expect(checkUpdate(first, opts)).toEqual({ ok: true, added: 1 });
    expect(checkUpdate(second, opts)).toEqual({ ok: true, added: 2 });
  });

  it('accepts deletions and undo of deletions', () => {
    const doc = new Y.Doc();
    const arr = doc.getArray('strokes');
    arr.push([stroke('a'), stroke('b')]);
    const um = new Y.UndoManager(arr);
    const [del] = updatesFrom(() => arr.delete(0, 2), doc);
    expect(checkUpdate(del, opts).ok).toBe(true);
    const [undo] = updatesFrom(() => um.undo(), doc);
    expect(checkUpdate(undo, opts).ok).toBe(true);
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
