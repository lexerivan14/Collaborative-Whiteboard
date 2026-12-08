// Saves the board in the browser (localStorage) and loads it back on the next
// visit. Saved data carries a version number. Anything that cannot be read is
// copied to a backup key, never silently overwritten, and the board starts
// empty instead.

import { parseBoard } from './validate.js';
import { MAX_TITLE } from './model.js';

export const STORAGE_KEY = 'whiteboard';
export const BACKUP_KEY = 'whiteboard:backup';
export const STORAGE_VERSION = 1;

// When the format changes, bump STORAGE_VERSION and add a step that upgrades
// the previous version: MIGRATIONS[1] = (data) => ({ ...data, version: 2 }).
const MIGRATIONS = {};

/** localStorage, or null where the browser blocks it (private modes, sandboxed frames). */
export function getLocalStorage() {
  try {
    const s = globalThis.localStorage;
    const probe = 'whiteboard:probe';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

/** @returns {boolean} whether the board was saved */
export function saveBoard(storage, strokes, title = '') {
  if (!storage) return false;
  try {
    const data = { version: STORAGE_VERSION, strokes };
    if (title) data.title = title;
    storage.setItem(STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;   // blocked, or full
  }
}

/**
 * @returns {{status:'ok'|'empty'|'corrupt'|'unavailable', strokes:import('./model.js').Stroke[], skipped:number, title:string}}
 */
export function loadBoard(storage) {
  const result = (status, strokes = [], skipped = 0, title = '') => ({ status, strokes, skipped, title });
  if (!storage) return result('unavailable');

  let raw;
  try { raw = storage.getItem(STORAGE_KEY); } catch { return result('unavailable'); }
  if (raw == null) return result('empty');

  const backup = () => { try { storage.setItem(BACKUP_KEY, raw); } catch { /* nothing more we can do */ } };

  let data;
  try { data = JSON.parse(raw); } catch { backup(); return result('corrupt'); }
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Number.isInteger(data.version)) {
    backup();
    return result('corrupt');
  }
  while (data.version < STORAGE_VERSION && MIGRATIONS[data.version]) data = MIGRATIONS[data.version](data);
  if (data.version !== STORAGE_VERSION) { backup(); return result('corrupt'); }

  const parsed = parseBoard(data);
  if (parsed.error) { backup(); return result('corrupt'); }
  if (parsed.skipped) backup();
  const title = typeof data.title === 'string' ? data.title.slice(0, MAX_TITLE) : '';
  return result('ok', parsed.strokes, parsed.skipped, title);
}

/**
 * Saves the board a moment after each change.
 * @param {{model:ReturnType<import('./model.js').createModel>, storage:Storage|null,
 *   delay?:number, onError?:() => void}} opts
 */
export function createAutosave({ model, storage, delay = 300, onError = () => {} }) {
  let timer = null;
  let reported = false;

  function save() {
    clearTimeout(timer);
    timer = null;
    if (!storage) return;
    if (!saveBoard(storage, model.strokes(), model.title()) && !reported) {
      reported = true;
      onError();
    }
  }

  const unsubscribe = model.subscribe((change) => {
    if (change.type === 'history') return;
    clearTimeout(timer);
    timer = setTimeout(save, delay);
  });

  return {
    /** Save now if a save is waiting (e.g. when the page is being closed). */
    flush() { if (timer) save(); },
    dispose() { clearTimeout(timer); unsubscribe(); },
  };
}
