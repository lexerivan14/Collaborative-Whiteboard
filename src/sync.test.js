// Two people on one board: two models whose Yjs documents exchange updates,
// as the server would relay them.
import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { createModel } from './model.js';

const stroke = (id) => ({ id, points: [{ x: 1, y: 2 }], color: '#37352F', width: 4, tool: 'pen' });
const ids = (m) => m.strokes().map((s) => s.id);

/** Two models whose documents stay in sync, unless `paused` is set. */
function pair() {
  const a = new Y.Doc(), b = new Y.Doc();
  const link = { paused: false, queue: [] };
  const relay = (to) => (update, origin) => {
    if (origin === 'remote') return;
    if (link.paused) link.queue.push([to, update]);
    else Y.applyUpdate(to, update, 'remote');
  };
  a.on('update', relay(b));
  b.on('update', relay(a));
  link.resume = () => {
    link.paused = false;
    for (const [to, u] of link.queue.splice(0)) Y.applyUpdate(to, u, 'remote');
  };
  return { A: createModel({ doc: a }), B: createModel({ doc: b }), link };
}

describe('two people on one board', () => {
  it('a stroke drawn by one person appears for the other', () => {
    const { A, B } = pair();
    A.addStroke(stroke('a1'));
    expect(ids(B)).toEqual(['a1']);
  });

  it("each person's undo only takes back their own strokes", () => {
    const { A, B } = pair();
    A.addStroke(stroke('a1'));
    B.addStroke(stroke('b1'));
    A.addStroke(stroke('a2'));
    expect(B.undo()).toBe(true);
    expect(ids(A)).toEqual(['a1', 'a2']);
    expect(ids(B)).toEqual(['a1', 'a2']);
    expect(B.canUndo()).toBe(false);          // B has nothing else of their own to undo
    expect(A.undo()).toBe(true);
    expect(ids(B)).toEqual(['a1']);
    B.redo();
    expect(ids(A)).toEqual(['a1', 'b1']);
  });

  it('a stroke from someone else is not an undo step for me', () => {
    const { A, B } = pair();
    A.addStroke(stroke('a1'));
    expect(B.canUndo()).toBe(false);
    expect(B.undo()).toBe(false);
    expect(ids(B)).toEqual(['a1']);
  });

  it('clearing clears for everyone, and the person who cleared can undo it', () => {
    const { A, B } = pair();
    A.addStroke(stroke('a1'));
    B.addStroke(stroke('b1'));
    A.clear();
    expect(B.strokes()).toEqual([]);
    A.undo();
    expect(ids(B)).toEqual(['a1', 'b1']);
  });

  it('strokes drawn at the same time while apart end up the same, in the same order, for both', () => {
    const { A, B, link } = pair();
    A.addStroke(stroke('base'));
    link.paused = true;
    A.addStroke(stroke('a1'));
    B.addStroke(stroke('b1'));
    B.addStroke(stroke('b2'));
    expect(ids(A)).toEqual(['base', 'a1']);
    link.resume();
    expect(ids(A)).toEqual(ids(B));
    expect(ids(A).sort()).toEqual(['a1', 'b1', 'b2', 'base']);
  });

  it('changes made offline sync when the connection returns', () => {
    const { A, B, link } = pair();
    link.paused = true;
    A.addStroke(stroke('offline'));
    A.removeStrokes(['nothing']);
    expect(B.strokes()).toEqual([]);
    link.resume();
    expect(ids(B)).toEqual(['offline']);
  });

  it('tells the other person to redraw when a remote stroke arrives', () => {
    const { A, B } = pair();
    const seen = [];
    B.subscribe((c) => seen.push(c.type));
    A.addStroke(stroke('a1'));
    expect(seen).toContain('add');
  });

  it('a removed stroke stays removed even if someone undoes around it', () => {
    const { A, B } = pair();
    A.addStroke(stroke('a1'));
    B.addStroke(stroke('b1'));
    B.removeStrokes(['a1']);
    A.undo();                               // A's own add is already gone: nothing to bring back
    expect(ids(A)).toEqual(['b1']);
    expect(ids(B)).toEqual(['b1']);
  });
});
