// Rooms are shared boards. A room is named by a random id in the page address
// (?room=<id>); anyone with the link can join and draw. A view-only link
// (?view=<id>) names the room by a one-way hash of its id instead: it shows the
// board but cannot be turned back into the edit link. The sync server runs on
// the same host as the page, at /yjs (and /yjs/view for view-only links),
// unless the build names another server (VITE_SYNC_SERVER, e.g. when the page
// is on GitHub Pages and the server elsewhere).

import { digest } from 'lib0/hash/sha256';

export const ROOM_ID = /^[A-Za-z0-9_-]{6,64}$/;

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';

const toId = (bytes, n) => Array.from(bytes.slice(0, n), (b) => ALPHABET[b & 63]).join('');

/** A new unguessable room id: 16 characters, 96 random bits. */
export function newRoomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return toId(bytes, 16);
}

/** The view-only id of a room: 22 characters of SHA-256 of the room id. */
export function viewIdFor(roomId) {
  return toId(digest(new TextEncoder().encode('whiteboard-view:' + roomId)), 22);
}

/** The view-only board named in a page address, or null. */
export function readView(href) {
  const id = new URL(href).searchParams.get('view');
  return id && ROOM_ID.test(id) ? id : null;
}

/** The page address as a view-only link. */
export function viewUrl(href, viewId) {
  const url = new URL(href);
  url.searchParams.delete('room');
  url.searchParams.set('view', viewId);
  return url.toString();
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

/** Where the sync server is: the given server address, or the page's own host. */
function serverBase(href, server) {
  if (server) {
    try {
      const url = new URL(server);
      if (url.protocol === 'https:' || url.protocol === 'http:') return url;
    } catch { /* not an address: use the page's host */ }
  }
  return new URL(href);
}

/** The WebSocket address of the sync server for a page address. */
export function syncUrl(href, server = '') {
  const url = serverBase(href, server);
  return (url.protocol === 'https:' ? 'wss://' : 'ws://') + url.host + '/yjs';
}

/** The sync server's health check, which says whether sharing is possible. */
export function healthUrl(href, server = '') {
  return new URL('/healthz', serverBase(href, server)).toString();
}
