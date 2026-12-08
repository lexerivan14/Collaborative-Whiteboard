import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { STORAGE_KEY, BACKUP_KEY, STORAGE_VERSION, loadBoard, saveBoard, createAutosave } from './storage.js';
import { createModel } from './model.js';

const stroke = (id) => ({ id, points: [{ x: 1, y: 2 }], color: '#37352F', width: 4, tool: 'pen' });

function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: vi.fn((k, v) => { data.set(k, String(v)); }),
    removeItem: (k) => data.delete(k),
  };
}

describe('saveBoard and loadBoard', () => {
  it('saves strokes with a version number and loads them back', () => {
    const s = fakeStorage();
    expect(saveBoard(s, [stroke('a'), stroke('b')])).toBe(true);
    expect(JSON.parse(s.data.get(STORAGE_KEY))).toEqual({ version: STORAGE_VERSION, strokes: [stroke('a'), stroke('b')] });
    expect(loadBoard(s)).toEqual({ status: 'ok', strokes: [stroke('a'), stroke('b')], skipped: 0, title: '' });
  });

  it('reports an empty start when nothing was saved', () => {
    expect(loadBoard(fakeStorage())).toEqual({ status: 'empty', strokes: [], skipped: 0, title: '' });
  });

  it('starts empty and backs up the saved text when it is not valid JSON', () => {
    const s = fakeStorage({ [STORAGE_KEY]: '{oops' });
    expect(loadBoard(s)).toEqual({ status: 'corrupt', strokes: [], skipped: 0, title: '' });
    expect(s.data.get(BACKUP_KEY)).toBe('{oops');
  });

  it('treats a missing or unknown version as corrupt, without losing it', () => {
    for (const saved of [{ strokes: [stroke('a')] }, { version: 999, strokes: [] }, [stroke('a')]]) {
      const s = fakeStorage({ [STORAGE_KEY]: JSON.stringify(saved) });
      expect(loadBoard(s).status).toBe('corrupt');
      expect(s.data.get(BACKUP_KEY)).toBe(JSON.stringify(saved));
    }
  });

  it('loads the good strokes, skips bad ones, and keeps a backup of the original', () => {
    const saved = JSON.stringify({ version: 1, strokes: [stroke('a'), { ...stroke('b'), color: 'red' }] });
    const s = fakeStorage({ [STORAGE_KEY]: saved });
    expect(loadBoard(s)).toEqual({ status: 'ok', strokes: [stroke('a')], skipped: 1, title: '' });
    expect(s.data.get(BACKUP_KEY)).toBe(saved);
  });

  it('copes with no storage at all', () => {
    expect(loadBoard(null)).toEqual({ status: 'unavailable', strokes: [], skipped: 0, title: '' });
    expect(saveBoard(null, [])).toBe(false);
  });

  it('copes with storage that throws (blocked or full)', () => {
    const s = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem() {} };
    expect(loadBoard(s).status).toBe('unavailable');
    expect(saveBoard(s, [stroke('a')])).toBe(false);
  });
});

describe('createAutosave', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('saves shortly after the board changes, batching quick changes', () => {
    const s = fakeStorage();
    const model = createModel();
    createAutosave({ model, storage: s, delay: 300 });
    model.addStroke(stroke('a'));
    model.addStroke(stroke('b'));
    expect(s.setItem).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(s.setItem).toHaveBeenCalledTimes(1);
    expect(loadBoard(s).strokes.map((x) => x.id)).toEqual(['a', 'b']);
  });

  it('saves after undo and clear too', () => {
    const s = fakeStorage();
    const model = createModel();
    createAutosave({ model, storage: s, delay: 10 });
    model.addStroke(stroke('a'));
    model.clear();
    vi.advanceTimersByTime(10);
    expect(loadBoard(s).strokes).toEqual([]);
    model.undo();
    vi.advanceTimersByTime(10);
    expect(loadBoard(s).strokes.map((x) => x.id)).toEqual(['a']);
  });

  it('flush() saves right away', () => {
    const s = fakeStorage();
    const model = createModel();
    const autosave = createAutosave({ model, storage: s, delay: 1000 });
    model.addStroke(stroke('a'));
    autosave.flush();
    expect(loadBoard(s).strokes).toHaveLength(1);
  });

  it('reports a failed save once, not on every change', () => {
    const s = fakeStorage();
    s.setItem.mockImplementation(() => { throw new Error('QuotaExceededError'); });
    const onError = vi.fn();
    const model = createModel();
    createAutosave({ model, storage: s, delay: 10, onError });
    model.addStroke(stroke('a'));
    vi.advanceTimersByTime(10);
    model.addStroke(stroke('b'));
    vi.advanceTimersByTime(10);
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

describe('the board title', () => {
  it('is saved with the board and loaded back', () => {
    const s = new Map();
    const storage = { getItem: (k) => s.get(k) ?? null, setItem: (k, v) => s.set(k, String(v)), removeItem: (k) => s.delete(k) };
    saveBoard(storage, [], 'My board');
    expect(loadBoard(storage)).toMatchObject({ status: 'ok', title: 'My board' });
    storage.setItem(STORAGE_KEY, JSON.stringify({ version: STORAGE_VERSION, strokes: [], title: 7 }));
    expect(loadBoard(storage).title).toBe('');
  });
});
