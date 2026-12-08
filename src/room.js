// Rooms are shared boards. A room is named by a random id in the page address
// (?room=<id>); anyone with the link can join. The sync server runs on the same
// host as the page, at /yjs.

export const ROOM_ID = /^[A-Za-z0-9_-]{6,64}$/;

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';

/** A new unguessable room id: 16 characters, 96 random bits. */
export function newRoomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => ALPHABET[b & 63]).join('');
}

/** The room named in a page address, or null. */
export function readRoom(href) {
  const id = new URL(href).searchParams.get('room');
  return id && ROOM_ID.test(id) ? id : null;
}

/** The page address with ?room=<id> set. */
export function roomUrl(href, id) {
  const url = new URL(href);
  url.searchParams.set('room', id);
  return url.toString();
}

/** The WebSocket address of the sync server for a page address. */
export function syncUrl(href) {
  const url = new URL(href);
  return (url.protocol === 'https:' ? 'wss://' : 'ws://') + url.host + '/yjs';
}
