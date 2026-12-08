// Checks presence (awareness) messages before the server applies them. The
// awareness protocol lets a message set the state of any client id, so
// without this a client could move or remove other people's cursors, or
// pretend to be them. Each connection may only speak for the client ids it
// claimed first, and view-only connections may not send a live stroke.
//
// Message format (y-protocols/awareness): varUint count, then per entry
// varUint clientID, varUint clock, varString JSON state (null = gone).

import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';

/**
 * @param {Uint8Array} update
 * @param {{conn: object, owners: Map<number, object>, mine: Set<number>, maxIds: number, readOnly: boolean}} ctx
 *   owners: client id -> the connection that claimed it, for the whole room.
 *   mine: client ids this connection has claimed.
 * @returns {{ok: true, update: Uint8Array, claimed: number[]} | {ok: false, reason: string}}
 *   claimed: ids this message claims for the first time; the caller records them.
 */
export function guardAwareness(update, { conn, owners, mine, maxIds, readOnly }) {
  const decoder = decoding.createDecoder(update);
  const count = decoding.readVarUint(decoder);
  const entries = [];
  const claimed = [];
  for (let i = 0; i < count; i++) {
    const clientID = decoding.readVarUint(decoder);
    const clock = decoding.readVarUint(decoder);
    const json = decoding.readVarString(decoder);
    const owner = owners.get(clientID);
    if (owner && owner !== conn) return { ok: false, reason: 'presence of someone else' };
    if (!owner && !claimed.includes(clientID)) {
      if (mine.size + claimed.length >= maxIds) return { ok: false, reason: 'too many presence ids' };
      claimed.push(clientID);
    }
    let state = JSON.parse(json);
    if (readOnly && state && typeof state === 'object' && 'live' in state) {
      state = { ...state, live: null };
    }
    entries.push([clientID, clock, state]);
  }
  if (decoding.hasContent(decoder)) return { ok: false, reason: 'malformed presence' };

  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, entries.length);
  for (const [clientID, clock, state] of entries) {
    encoding.writeVarUint(enc, clientID);
    encoding.writeVarUint(enc, clock);
    encoding.writeVarString(enc, JSON.stringify(state));
  }
  return { ok: true, update: encoding.toUint8Array(enc), claimed };
}
