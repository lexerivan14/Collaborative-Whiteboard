import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import { guardAwareness } from './presence-guard.js';

/** An awareness update from a client with the given id and state. */
function presence(clientID, state) {
  const doc = new Y.Doc();
  doc.clientID = clientID;
  const a = new awarenessProtocol.Awareness(doc);
  a.setLocalState(state);
  return awarenessProtocol.encodeAwarenessUpdate(a, [clientID]);
}
const decode = (update) => {
  const doc = new Y.Doc();
  const a = new awarenessProtocol.Awareness(doc);
  awarenessProtocol.applyAwarenessUpdate(a, update, null);
  return a.getStates();
};

const ctx = (conn, owners, extra = {}) => ({ conn, owners, mine: new Set([...owners].filter(([, c]) => c === conn).map(([id]) => id)), maxIds: 4, readOnly: false, ...extra });
const live = { id: 'abc123', points: [{ x: 1, y: 1 }], color: '#37352F', width: 4, tool: 'pen' };

describe('guardAwareness', () => {
  it('lets a connection claim its own id and keep speaking for it', () => {
    const a = {}, owners = new Map();
    const r = guardAwareness(presence(11, { user: { name: 'Ada' } }), ctx(a, owners));
    expect(r).toMatchObject({ ok: true, claimed: [11] });
    owners.set(11, a);
    expect(guardAwareness(presence(11, { user: { name: 'Ada' }, cursor: { x: 1, y: 2 } }), ctx(a, owners))).toMatchObject({ ok: true, claimed: [] });
  });

  it('refuses to change or remove someone else\'s presence', () => {
    const a = {}, b = {}, owners = new Map([[11, a]]);
    expect(guardAwareness(presence(11, { user: { name: 'Fake' } }), ctx(b, owners)).ok).toBe(false);
    expect(guardAwareness(presence(11, null), ctx(b, owners)).ok).toBe(false);
  });

  it('limits how many ids one connection can claim', () => {
    const a = {}, owners = new Map([[1, a], [2, a], [3, a], [4, a]]);
    expect(guardAwareness(presence(5, { user: {} }), ctx(a, owners)).ok).toBe(false);
  });

  it('strips the live stroke from view-only connections and keeps the rest', () => {
    const v = {}, owners = new Map();
    const r = guardAwareness(presence(7, { user: { name: 'Viewer' }, cursor: { x: 3, y: 4 }, live }), ctx(v, owners, { readOnly: true }));
    expect(r.ok).toBe(true);
    expect(decode(r.update).get(7)).toEqual({ user: { name: 'Viewer' }, cursor: { x: 3, y: 4 }, live: null });
  });

  it('passes editors\' live strokes through unchanged', () => {
    const r = guardAwareness(presence(8, { user: {}, live }), ctx({}, new Map()));
    expect(decode(r.update).get(8).live).toEqual(live);
  });

  it('rejects malformed messages', () => {
    expect(() => guardAwareness(new Uint8Array([5, 1]), ctx({}, new Map()))).toThrow();
    const ok = presence(9, { user: {} });
    const extra = new Uint8Array([...ok, 1, 2, 3]);
    expect(guardAwareness(extra, ctx({}, new Map())).ok).toBe(false);
  });
});
