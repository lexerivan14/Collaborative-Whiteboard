// Connects a board to a room: the sync server keeps everyone's copy of the
// board in step, and IndexedDB keeps a copy in this browser, so the board
// opens without a network and changes made offline are sent on reconnect.

import { WebsocketProvider } from 'y-websocket';
import { IndexeddbPersistence } from 'y-indexeddb';
import { connectionState } from './presence.js';

/**
 * @param {{doc:import('yjs').Doc, roomId:string, serverUrl:string,
 *   onState:(s:ReturnType<typeof connectionState>) => void,
 *   onRefused:(reason:string) => void, cacheName?:string}} opts
 */
export function joinRoom({ doc, roomId, serverUrl, onState, onRefused, cacheName = 'whiteboard:' + roomId }) {
  let cache = null;
  try {
    if (globalThis.indexedDB) {
      cache = new IndexeddbPersistence(cacheName, doc);
      cache.whenSynced.catch(() => {});   // blocked storage: carry on without the cache
    }
  } catch {
    cache = null;
  }

  const provider = new WebsocketProvider(serverUrl, roomId, doc, { maxBackoffTime: 5000 });

  let status = 'connecting';
  let everSynced = false;
  let online = navigator.onLine !== false;
  const report = () => onState(connectionState({ status, online, everSynced }));

  provider.on('status', (e) => { status = e.status; report(); });
  provider.on('sync', (synced) => { if (synced) everSynced = true; report(); });
  // The server refused this client for good (4400-4499), e.g. for sending a
  // stroke it would not accept. Reconnecting would only repeat that.
  provider.on('closed', (e) => onRefused(e?.reason || 'refused'));

  const setOnline = () => { online = navigator.onLine !== false; report(); };
  window.addEventListener('online', setOnline);
  window.addEventListener('offline', setOnline);
  report();

  return {
    provider,
    awareness: provider.awareness,
    destroy() {
      window.removeEventListener('online', setOnline);
      window.removeEventListener('offline', setOnline);
      provider.destroy();
      cache?.destroy();
    },
  };
}
