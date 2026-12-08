// Checks a Yjs update from a client before the server applies it. The board
// is one shared list of plain stroke objects plus a 'meta' map that holds only
// the board's title. An update may add valid strokes to the list, set the
// title to a short string, or delete things. Anything else (other shared
// types, other map entries, nested types, bad strokes) means the client is
// broken or hostile, and the whole update is refused.

import * as Y from 'yjs';
import { isValidStroke } from '../src/validate.js';
import { STROKES, META, MAX_TITLE } from '../src/model.js';

/** Finds the struct holding id in a list of structs sorted by clock, or null. */
function findIn(structs, clock) {
  let lo = 0, hi = structs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = structs[mid];
    if (clock < s.id.clock) hi = mid - 1;
    else if (clock >= s.id.clock + s.length) lo = mid + 1;
    else return s;
  }
  return null;
}

/**
 * Works out which shared type, and which map key, each item in the update
 * goes into. Yjs leaves that out of items placed next to another item (an
 * origin), so follow origins: into this update, or into the server's document.
 * @returns {(item: Y.Item) => {root:string, sub:string|null} | null}
 */
function placeResolver(structs, doc) {
  const byClient = new Map();
  for (const s of structs) {
    if (!byClient.has(s.id.client)) byClient.set(s.id.client, []);
    byClient.get(s.id.client).push(s);
  }
  const known = new Map();      // item -> place (or null)

  /** The struct for an id, from this update or the server's document. */
  function lookup(id) {
    const own = byClient.get(id.client);
    const found = own && findIn(own, id.clock);
    if (found) return found;
    const stored = doc?.store.clients.get(id.client);
    return stored ? findIn(stored, id.clock) : null;
  }

  function direct(item) {
    if (!(item instanceof Y.Item)) return null;
    // An item from the server's document knows its parent type.
    if (item.parent && typeof item.parent === 'object' && 'doc' in item.parent) {
      if (item.parent._item) return null;               // nested types are never allowed
      return { root: Y.findRootTypeKey(item.parent), sub: item.parentSub ?? null };
    }
    if (typeof item.parent === 'string') return { root: item.parent, sub: item.parentSub ?? null };
    if (item.parent !== null) return null;              // a nested type's id
    return undefined;            // not known yet: follow the origin
  }

  return (item) => {
    const chain = [];
    let cur = item;
    let place;
    const seen = new Set();
    for (;;) {
      if (known.has(cur)) { place = known.get(cur); break; }
      place = direct(cur);
      if (place !== undefined) break;
      if (seen.has(cur)) { place = null; break; }
      seen.add(cur);
      chain.push(cur);
      const next = cur.origin ?? cur.rightOrigin;
      cur = next ? lookup(next) : null;
      if (!cur) { place = null; break; }
    }
    for (const c of chain) known.set(c, place);
    known.set(item, place);
    return place;
  };
}

const isTitle = (place) => place && place.root === META && place.sub === 'title';
const isStrokes = (place) => place && place.root === STROKES && place.sub === null;

/**
 * @param {Uint8Array} update
 * @param {{count: number, maxStrokes: number, stateVector?: Map<number, number>, doc?: Y.Doc}} opts
 *   count: strokes in the room now. stateVector: what the server already has,
 *   so strokes it has seen are not counted again toward the limit. doc: the
 *   room's document, to find where items placed next to known items go.
 * @returns {{ok: true, added: number} | {ok: false, reason: string}}
 */
export function checkUpdate(update, { count, maxStrokes, stateVector, doc }) {
  let structs;
  try {
    ({ structs } = Y.decodeUpdate(update));
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  const placeOf = placeResolver(structs, doc);
  let added = 0;
  for (const s of structs) {
    if (s instanceof Y.GC || s instanceof Y.Skip) continue;
    if (!(s instanceof Y.Item)) return { ok: false, reason: 'unknown-struct' };
    const place = placeOf(s);
    if (isTitle(place)) {
      if (s.content instanceof Y.ContentDeleted) continue;
      const ok = s.content instanceof Y.ContentAny && s.content.arr.length === 1
        && typeof s.content.arr[0] === 'string' && s.content.arr[0].length <= MAX_TITLE;
      if (!ok) return { ok: false, reason: 'invalid-title' };
      continue;
    }
    if (!isStrokes(place)) return { ok: false, reason: 'outside-strokes' };
    if (s.content instanceof Y.ContentDeleted) continue;
    if (!(s.content instanceof Y.ContentAny)) return { ok: false, reason: 'not-a-stroke' };
    if (!s.content.arr.every(isValidStroke)) return { ok: false, reason: 'invalid-stroke' };
    const known = stateVector?.get(s.id.client) ?? 0;
    if (s.id.clock + s.length > known) added += s.content.arr.length;
  }
  if (count + added > maxStrokes) return { ok: false, reason: 'room-full' };
  return { ok: true, added };
}
