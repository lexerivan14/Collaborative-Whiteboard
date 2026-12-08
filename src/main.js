// Wires the whiteboard together.

import { createModel } from './model.js';
import { createCamera, fitView, zoomAt, screenToBoard } from './coords.js';
import { strokeBounds } from './geometry.js';
import { createSettings } from './settings.js';
import { createRenderer } from './renderer.js';
import { createInput } from './input.js';
import { createToolbar } from './toolbar.js';
import { createShortcuts } from './shortcuts.js';
import { getLocalStorage, loadBoard, createAutosave } from './storage.js';
import { joinRoom } from './collab.js';
import { createPresenceView } from './presence.js';
import { readBoardFile, exportPng } from './io.js';
import { newRoomId, readRoom, roomUrl, syncUrl } from './room.js';

const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

// ---------- Board ----------
// Alone (no ?room= in the address), the board is saved in localStorage.
// In a room, it is shared through the sync server and cached in IndexedDB.

let roomId = readRoom(location.href);
const storage = getLocalStorage();
const saved = roomId ? { status: 'room', strokes: [], skipped: 0 } : loadBoard(storage);
const model = createModel({ strokes: saved.strokes });
const settings = createSettings();
const camera = createCamera();

const canvas = document.getElementById('board');

let renderer = null;
let toolbar = null;
let room = null;       // { connection, presence } once in a room

const input = createInput({
  canvas,
  model,
  settings,
  camera,
  onChange: () => {
    renderer.requestRender();
    room?.presence.setLive(input.current());
  },
  onStart: () => toolbar.hideTip(),
});

renderer = createRenderer({
  gridCanvas: document.getElementById('grid'),
  canvas,
  model,
  camera,
  getLive: () => {
    const others = room ? room.presence.liveStrokes() : [];
    const own = input.current();
    return own ? [...others, own] : others;
  },
});

// ---------- View ----------

// Room left free around the ink when fitting: the toolbar sits at the bottom.
function fitInsets() {
  const bar = document.querySelector('.toolbar').getBoundingClientRect();
  return { top: 40, right: 40, left: 40, bottom: Math.max(40, window.innerHeight - bar.top + 24) };
}
const fit = () => camera.set(fitView(strokeBounds(model.strokes()),
  { width: window.innerWidth, height: window.innerHeight }, fitInsets()));
const resetZoom = () => camera.set(zoomAt(camera.get(),
  { x: window.innerWidth / 2, y: window.innerHeight / 2 }, 1 / camera.get().scale));

// Undo and redo are ignored mid-stroke.
const undo = () => { if (!input.isDrawing()) model.undo(); };
const redo = () => { if (!input.isDrawing()) model.redo(); };

async function importFile(file) {
  const result = await readBoardFile(file);
  if (result.error) { toolbar.notify(result.error, 4000); return; }
  if (!result.strokes.length) { toolbar.notify('No usable strokes in this file.', 4000); return; }
  model.load(result.strokes);
  const skipped = result.skipped ? ', skipped ' + plural(result.skipped, 'invalid stroke') : '';
  toolbar.notify('Imported ' + plural(result.strokes.length, 'stroke') + skipped + '. ' + toolbar.keyLabel('⌘Z') + ' to undo', 4000);
}

async function savePng() {
  const paper = getComputedStyle(document.documentElement).getPropertyValue('--paper').trim() || '#FBFBFA';
  const result = await exportPng(model.strokes(), paper);
  if (result === 'empty') toolbar.notify('Nothing to export yet');
  else if (result === 'failed') toolbar.notify('Could not create the image');
}

toolbar = createToolbar({
  model, settings, camera, undo, redo,
  onImport: importFile, onExportPng: savePng, onFit: fit, onResetZoom: resetZoom,
});
createShortcuts({ settings, undo, redo, fit, resetZoom });

// ---------- Saving in this browser (when alone) ----------

let autosave = null;
if (!roomId) {
  autosave = createAutosave({
    model,
    storage,
    onError: () => toolbar.notify('This browser could not save the board. It may be out of space.', 5000),
  });
}
const flush = () => autosave?.flush();
window.addEventListener('pagehide', flush);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });

// ---------- Rooms ----------

const shareBtn = document.getElementById('shareBtn');
const people = document.getElementById('people');

function enterRoom(id) {
  roomId = id;
  const connection = joinRoom({
    doc: model.doc,
    roomId: id,
    serverUrl: syncUrl(location.href),
    onState: (s) => room?.presence.setConnection(s),
    onRefused: () => toolbar.notify('The server stopped syncing this board. Reload the page to try again.', 8000),
  });
  people.hidden = false;
  const presence = createPresenceView({
    awareness: connection.awareness,
    camera,
    root: people,
    cursorLayer: document.getElementById('cursors'),
    onLiveChange: () => renderer.requestRender(),
  });
  room = { connection, presence };
  presence.setConnection('connecting');
  shareBtn.querySelector('span').textContent = 'Invite';
  shareBtn.setAttribute('aria-label', 'Copy invite link');
}

// The finished stroke replaces the live one: tell the others it is done.
model.subscribe(() => room?.presence.setLive(input.current()));

// Where this person's pointer is, for the others' cursors.
canvas.addEventListener('pointermove', (e) => {
  room?.presence.setCursor(screenToBoard(camera.get(), { x: e.clientX, y: e.clientY }));
});
canvas.addEventListener('pointerleave', () => room?.presence.setCursor(null));

async function copyInvite() {
  const link = location.href;
  try {
    await navigator.clipboard.writeText(link);
    toolbar.notify('Invite link copied. Anyone with the link can draw on this board.', 4000);
  } catch {
    toolbar.notify('Copy the address from the address bar to invite people.', 5000);
  }
}

shareBtn.addEventListener('mousedown', (e) => e.preventDefault());
shareBtn.addEventListener('click', () => {
  if (!roomId) {
    // Share this board: it moves into a new room, strokes and all.
    const id = newRoomId();
    history.replaceState(history.state, '', roomUrl(location.href, id));
    autosave?.flush();
    autosave?.dispose();
    autosave = null;
    enterRoom(id);
  }
  copyInvite();
});

if (roomId) {
  enterRoom(roomId);
} else {
  // Sharing needs the sync server. Where the app is hosted without one (a
  // static host, a preview frame), hide the button instead of failing later.
  shareBtn.hidden = true;
  fetch(new URL('/healthz', location.href), { cache: 'no-store' })
    .then((r) => { if (r.ok) shareBtn.hidden = false; })
    .catch(() => {});
}

if (saved.status === 'corrupt') {
  toolbar.notify('The saved board could not be read, so this is a fresh one. A copy of it was kept.', 6000);
} else if (saved.skipped) {
  toolbar.notify('Restored your board. ' + plural(saved.skipped, 'damaged stroke') + ' could not be read.', 6000);
}

window.whiteboard = {
  get strokes() { return model.strokes(); },
  toJSON: () => JSON.stringify(model.strokes()),
  model,
  camera,
  get room() { return roomId; },
  get peers() { return room ? room.presence.peerCount() : 0; },
};
