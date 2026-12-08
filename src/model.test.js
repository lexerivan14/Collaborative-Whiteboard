import { describe, it, expect, vi } from 'vitest';
import { createModel } from './model.js';
import * as Y from 'yjs';

const stroke = (id, extra = {}) => ({
  id,
  points: [{ x: 1, y: 2 }, { x: 3, y: 4 }],
  color: '#37352F',
  width: 4,
  tool: 'pen',
  ...extra,
});
const ids = (model) => model.strokes().map((s) => s.id);

describe('model', () => {
  it('starts empty with nothing to undo or redo', () => {
    const m = createModel();
    expect(m.strokes()).toEqual([]);
    expect(m.canUndo()).toBe(false);
    expect(m.canRedo()).toBe(false);
    expect(m.undo()).toBe(false);
    expect(m.redo()).toBe(false);
  });

  describe('add', () => {
    it('adds strokes in the order they were drawn', () => {
      const m = createModel();
      m.addStroke(stroke('a'));
      m.addStroke(stroke('b'));
      expect(ids(m)).toEqual(['a', 'b']);
      expect(m.strokes()[0]).toEqual(stroke('a'));
    });

    it('keeps its own copy, so later changes to the input do not leak in', () => {
      const m = createModel();
      const s = stroke('a');
      m.addStroke(s);
      s.points.push({ x: 9, y: 9 });
      s.points[0].x = 100;
      s.color = '#000000';
      expect(m.strokes()[0]).toEqual(stroke('a'));
    });

    it('rejects a stroke without an id or points', () => {
      const m = createModel();
      expect(() => m.addStroke({ ...stroke('a'), id: '' })).toThrow();
      expect(() => m.addStroke({ ...stroke('a'), points: [] })).toThrow();
      expect(m.strokes()).toEqual([]);
    });
  });

  describe('undo and redo', () => {
    it('undo removes the last stroke and redo brings it back', () => {
      const m = createModel();
      m.addStroke(stroke('a'));
      m.addStroke(stroke('b'));
      expect(m.undo()).toBe(true);
      expect(ids(m)).toEqual(['a']);
      expect(m.canRedo()).toBe(true);
      expect(m.redo()).toBe(true);
      expect(ids(m)).toEqual(['a', 'b']);
      expect(m.canRedo()).toBe(false);
    });

    it('undoes everything back to empty, then stops', () => {
      const m = createModel();
      m.addStroke(stroke('a'));
      m.addStroke(stroke('b'));
      m.undo();
      m.undo();
      expect(m.strokes()).toEqual([]);
      expect(m.canUndo()).toBe(false);
      expect(m.undo()).toBe(false);
    });

    it('a new action after undo drops the redo history', () => {
      const m = createModel();
      m.addStroke(stroke('a'));
      m.addStroke(stroke('b'));
      m.undo();
      m.addStroke(stroke('c'));
      expect(ids(m)).toEqual(['a', 'c']);
      expect(m.canRedo()).toBe(false);
      expect(m.redo()).toBe(false);
    });
  });

  describe('clear', () => {
    it('empties the board', () => {
      const m = createModel();
      m.addStroke(stroke('a'));
      m.addStroke(stroke('b'));
      m.clear();
      expect(m.strokes()).toEqual([]);
    });

    it('can be undone, bringing every stroke back in order', () => {
      const m = createModel();
      m.addStroke(stroke('a'));
      m.addStroke(stroke('b'));
      m.addStroke(stroke('c'));
      m.clear();
      expect(m.undo()).toBe(true);
      expect(ids(m)).toEqual(['a', 'b', 'c']);
    });

    it('can be redone after undoing it', () => {
      const m = createModel();
      m.addStroke(stroke('a'));
      m.clear();
      m.undo();
      m.redo();
      expect(m.strokes()).toEqual([]);
      m.undo();
      expect(ids(m)).toEqual(['a']);
    });

    it('drawing after a clear starts a fresh board, and undo walks back through the clear', () => {
      const m = createModel();
      m.addStroke(stroke('a'));
      m.clear();
      m.addStroke(stroke('b'));
      expect(ids(m)).toEqual(['b']);
      m.undo();
      expect(m.strokes()).toEqual([]);
      m.undo();
      expect(ids(m)).toEqual(['a']);
    });

    it('does nothing on an empty board, so it adds no undo step', () => {
      const m = createModel();
      expect(m.clear()).toBe(false);
      expect(m.canUndo()).toBe(false);
      m.addStroke(stroke('a'));
      m.clear();
      expect(m.clear()).toBe(false);
      m.undo();
      expect(ids(m)).toEqual(['a']);
    });
  });

  describe('remove strokes', () => {
    it('removes strokes by id and keeps the rest in order', () => {
      const m = createModel();
      ['a', 'b', 'c', 'd'].forEach((id) => m.addStroke(stroke(id)));
      expect(m.removeStrokes(['b', 'd'])).toBe(true);
      expect(ids(m)).toEqual(['a', 'c']);
    });

    it('undo puts removed strokes back where they were', () => {
      const m = createModel();
      ['a', 'b', 'c'].forEach((id) => m.addStroke(stroke(id)));
      m.removeStrokes(['b']);
      m.undo();
      expect(ids(m)).toEqual(['a', 'b', 'c']);
    });

    it('does nothing when no id matches, so it adds no undo step', () => {
      const m = createModel();
      m.addStroke(stroke('a'));
      expect(m.removeStrokes(['zzz'])).toBe(false);
      expect(m.removeStrokes([])).toBe(false);
      m.undo();
      expect(m.strokes()).toEqual([]);
    });
  });

  describe('starting board', () => {
    it('can start from saved strokes, which are not an undo step', () => {
      const m = createModel({ strokes: [stroke('a'), stroke('b')] });
      expect(ids(m)).toEqual(['a', 'b']);
      expect(m.canUndo()).toBe(false);
      m.addStroke(stroke('c'));
      m.undo();
      expect(ids(m)).toEqual(['a', 'b']);
      expect(m.undo()).toBe(false);
    });

    it('does not share the saved array', () => {
      const saved = [stroke('a')];
      const m = createModel({ strokes: saved });
      saved.push(stroke('b'));
      saved[0].points[0].x = 99;
      expect(m.strokes()).toEqual([stroke('a')]);
    });
  });

  describe('load', () => {
    it('replaces the whole board in one undoable step', () => {
      const m = createModel();
      m.addStroke(stroke('a'));
      expect(m.load([stroke('x'), stroke('y')])).toBe(true);
      expect(ids(m)).toEqual(['x', 'y']);
      m.undo();
      expect(ids(m)).toEqual(['a']);
      m.redo();
      expect(ids(m)).toEqual(['x', 'y']);
    });

    it('does nothing when both the board and the input are empty', () => {
      const m = createModel();
      expect(m.load([])).toBe(false);
      expect(m.canUndo()).toBe(false);
    });

    it('rejects strokes without an id or points', () => {
      const m = createModel();
      expect(() => m.load([{ ...stroke('a'), points: [] }])).toThrow();
      expect(m.strokes()).toEqual([]);
    });

    it('keeps its own copy of the loaded strokes', () => {
      const m = createModel();
      const input = [stroke('a')];
      m.load(input);
      input[0].points[0].x = 99;
      expect(m.strokes()[0]).toEqual(stroke('a'));
    });
  });

  describe('subscribe', () => {
    it('reports an added stroke on its own, so it can be drawn without a full redraw', () => {
      const m = createModel();
      const fn = vi.fn();
      m.subscribe(fn);
      m.addStroke(stroke('a'));
      expect(fn).toHaveBeenCalledWith({ type: 'add', stroke: stroke('a') });
    });

    it('stops reporting history after unsubscribing too', () => {
      const m = createModel();
      const fn = vi.fn();
      m.subscribe(fn)();
      m.addStroke(stroke('a'));
      m.undo();
      expect(fn).not.toHaveBeenCalled();
    });

    it('reports removals, clears and undo as a reset; redo of a last stroke as an add', () => {
      const m = createModel();
      const fn = vi.fn();
      m.addStroke(stroke('a'));
      m.addStroke(stroke('b'));
      m.subscribe(fn);
      m.undo();
      m.redo();
      m.removeStrokes(['a']);
      m.clear();
      const changes = fn.mock.calls.map(([c]) => c).filter((c) => c.type !== 'history');
      expect(changes).toEqual([{ type: 'reset' }, { type: 'add', stroke: stroke('b') }, { type: 'reset' }, { type: 'reset' }]);
    });

    it('reports undo and redo becoming available, so buttons can update', () => {
      const m = createModel();
      const fn = vi.fn();
      m.subscribe(fn);
      m.addStroke(stroke('a'));
      expect(fn).toHaveBeenCalledWith({ type: 'history' });
      expect(m.canUndo()).toBe(true);
    });

    it('stays quiet when nothing changed', () => {
      const m = createModel();
      const fn = vi.fn();
      m.subscribe(fn);
      m.undo();
      m.redo();
      m.clear();
      m.removeStrokes(['x']);
      expect(fn).not.toHaveBeenCalled();
    });

    it('stops reporting after unsubscribing', () => {
      const m = createModel();
      const fn = vi.fn();
      const off = m.subscribe(fn);
      off();
      m.addStroke(stroke('a'));
      expect(fn).not.toHaveBeenCalled();
    });
  });
});

describe('replaceStrokes', () => {
  const s = (id, x = 0) => ({ id, points: [{ x, y: 0 }], color: '#37352F', width: 4, tool: 'pen' });

  it('swaps elements in place, keeping their order, as one undo step', () => {
    const m = createModel();
    ['a', 'b', 'c'].forEach((id) => m.addStroke(s(id)));
    expect(m.replaceStrokes([s('a', 5), s('c', 7)])).toBe(true);
    expect(m.strokes().map((x) => [x.id, x.points[0].x])).toEqual([['a', 5], ['b', 0], ['c', 7]]);
    m.undo();
    expect(m.strokes().map((x) => [x.id, x.points[0].x])).toEqual([['a', 0], ['b', 0], ['c', 0]]);
    m.redo();
    expect(m.strokes()[2].points[0].x).toBe(7);
  });

  it('does nothing for ids that are not on the board', () => {
    const m = createModel({ strokes: [s('a')] });
    expect(m.replaceStrokes([s('zz')])).toBe(false);
    expect(m.canUndo()).toBe(false);
  });
});

describe('model: several at once, order, title', () => {
  it('adds several strokes as one undo step', () => {
    const m = createModel();
    m.addStrokes([stroke('a'), stroke('b')]);
    expect(ids(m)).toEqual(['a', 'b']);
    m.undo();
    expect(ids(m)).toEqual([]);
  });

  it('brings elements to the front or back, keeping their own order, as one undo step', () => {
    const m = createModel({ strokes: ['a', 'b', 'c', 'd'].map((id) => stroke(id)) });
    expect(m.moveToEdge(['b', 'a'], true)).toBe(true);
    expect(ids(m)).toEqual(['c', 'd', 'a', 'b']);
    expect(m.moveToEdge(['a', 'b'], true)).toBe(false);      // already on top
    expect(m.moveToEdge(['d'], false)).toBe(true);
    expect(ids(m)).toEqual(['d', 'c', 'a', 'b']);
    m.undo();
    expect(ids(m)).toEqual(['c', 'd', 'a', 'b']);
    expect(m.moveToEdge(['zz'], true)).toBe(false);
  });

  it('keeps a title that is shared, tidy and not part of undo', () => {
    const doc = new Y.Doc();
    const m = createModel({ doc, title: '  Sprint   plan ' });
    expect(m.title()).toBe('Sprint plan');
    const seen = vi.fn();
    m.subscribe(seen);
    expect(m.setTitle('Retro')).toBe(true);
    expect(m.setTitle(' Retro ')).toBe(false);
    expect(seen).toHaveBeenCalledWith({ type: 'title' });
    expect(m.canUndo()).toBe(false);
    expect(m.setTitle('x'.repeat(300))).toBe(true);
    expect(m.title()).toHaveLength(100);
    // Someone else's document with a title that is not a string.
    doc.getMap('meta').set('title', 42);
    expect(m.title()).toBe('');
  });

  it('sees a title set by someone else', () => {
    const a = createModel();
    const b = createModel();
    a.doc.on('update', (u) => Y.applyUpdate(b.doc, u));
    a.setTitle('Shared');
    expect(b.title()).toBe('Shared');
  });
});
