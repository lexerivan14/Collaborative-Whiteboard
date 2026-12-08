// Checks a Yjs update from a client before the server applies it. The board
// is one shared list of plain stroke objects, so an update may only add valid
// strokes to that list or delete things. Anything else (other shared types,
// map entries, text, nested types, bad strokes) means the client is broken or
// hostile, and the whole update is refused.

import * as Y from 'yjs';
import { isValidStroke } from '../src/validate.js';
import { STROKES } from '../src/model.js';

/**
 * @param {Uint8Array} update
 * @param {{count: number, maxStrokes: number, stateVector?: Map<number, number>}} opts
 *   count: strokes in the room now. stateVector: what the server already has,
 *   so strokes it has seen are not counted again toward the limit.
 * @returns {{ok: true, added: number} | {ok: false, reason: string}}
 */
export function checkUpdate(update, { count, maxStrokes, stateVector }) {
  let structs;
  try {
    ({ structs } = Y.decodeUpdate(update));
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  let added = 0;
  for (const s of structs) {
    if (s instanceof Y.GC || s instanceof Y.Skip) continue;
    if (!(s instanceof Y.Item)) return { ok: false, reason: 'unknown-struct' };
    // parent is the root name, or null when the item is placed next to an
    // origin (then it shares that item's list, which can only be the strokes).
    const inList = s.parent === STROKES || (s.parent === null && (s.origin || s.rightOrigin));
    if (!inList || s.parentSub !== null) return { ok: false, reason: 'outside-strokes' };
    if (s.content instanceof Y.ContentDeleted) continue;
    if (!(s.content instanceof Y.ContentAny)) return { ok: false, reason: 'not-a-stroke' };
    if (!s.content.arr.every(isValidStroke)) return { ok: false, reason: 'invalid-stroke' };
    const known = stateVector?.get(s.id.client) ?? 0;
    if (s.id.clock + s.length > known) added += s.content.arr.length;
  }
  if (count + added > maxStrokes) return { ok: false, reason: 'room-full' };
  return { ok: true, added };
}
