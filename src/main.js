// Wires the whiteboard together.

import { createModel } from './model.js';
import { createCamera, fitView, zoomAt, screenToBoard } from './coords.js';
import { strokeBounds } from './geometry.js';
import { createSettings } from './settings.js';
import { createRenderer } from './renderer.js';
import { createTools } from './tools.js';
import { createInput } from './input.js';
import { createToolbar } from './toolbar.js';
import { createShortcuts } from './shortcuts.js';
import { createTextEditor } from './text-editor.js';
import { createSelectionBar } from './selection-bar.js';
import { createClipboard } from './clipboard.js';
import { createTitle } from './title.js';
import { getLocalStorage, loadBoard, createAutosave } from './storage.js';
import { joinRoom } from './collab.js';
import { createPresenceView } from './presence.js';
import { readBoardFile, exportPng } from './io.js';
import { newId } from './ids.js';
import { newRoomId, readRoom, readView, roomUrl, viewUrl, viewIdFor, syncUrl, healthUrl } from './room.js';

// The sync server, when it is not the host serving this page (set at build time).
const SYNC_SERVER = import.meta.env?.VITE_SYNC_SERVER || '';

const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

// ---------- Board ----------
// Alone (no ?room= in the address), the board is saved in localStorage.
// In a room, it is shared through the sync server and cached in IndexedDB.
// A view-only link (?view=) shows a room's board without letting you change it.

let roomId = readRoom(location.href);
const viewId = roomId ? null : readView(location.href);
const viewOnly = viewId !== null;
const storage = getLocalStorage();
const saved = roomId || viewOnly ? { status: 'room', strokes: [], skipped: 0, title: '' } : loadBoard(storage);
const model = createModel({ strokes: saved.strokes, title: saved.title });
const settings = createSettings();
const camera = createCamera();

const canvas = document.getElementById('board');

let renderer = null;
let toolbar = null;
let room = null;          // { connection, presence } once in a room
let editingId = null;     // the text or note being typed in, hidden from the canvas
let selectionBar = null;

const tools = createTools({
  model,
  settings,
  camera,
  onChange: () => {
    renderer?.requestRender();
    room?.presence.setLive(tools.current());
    selectionBar?.update();
  },
  onEditText: (el, at) => editor.open(el, at, { color: settings.get().color, width: settings.get().width }),
});

const editor = createTextEditor({
  layer: document.getElementById('editorLayer'),
  camera,
  onOpen: (id) => { editingId = id; renderer?.invalidate(); selectionBar?.update(); },
  onDone: ({ el, at, text, style }) => {
    if (!el) {
      if (text.trim()) model.addStroke({ id: newId(), tool: 'text', points: [at], text, color: style.color, width: style.width });
      return;
    }
    // Someone may have moved it meanwhile: change only the text of the version on the board now.
    const now = model.strokes().find((s) => s.id === el.id);
    if (!now) return;
    if (now.tool === 'text' && !text.trim()) model.removeStrokes([now.id]);
    else if (text !== now.text) model.replaceStrokes([{ ...now, text }]);
  },
});

const input = createInput({
  canvas,
  camera,
  tools,
  enabled: () => !viewOnly,
  onStart: () => { toolbar.hideTip(); toolbar.closeShapes(); toolbar.closeMenu(); editor.finish(); },
});

renderer = createRenderer({
  gridCanvas: document.getElementById('grid'),
  canvas,
  model,
  camera,
  getLive: () => {
    const others = room ? room.presence.liveStrokes() : [];
    const own = tools.current();
    return own ? [...others, own] : others;
  },
  getOverlay: () => {
    const o = tools.overlay();
    if (!editingId) return o;
    return { ...o, version: o.version + 0.5, hide: new Set([...o.hide, editingId]) };
  },
});
document.fonts?.ready.then(() => renderer.invalidate());

// ---------- View ----------

// Room left free around the ink when fitting, clear of the bars at the edges.
function fitInsets() {
  const rail = document.querySelector('.rail').getBoundingClientRect();
  const side = rail.width && rail.height > rail.width;    // the rail stands on the left (wide screens)
  const bottom = side || !rail.height ? 72 : Math.max(72, window.innerHeight - rail.top + 24);
  return { top: 72, right: 40, left: side ? rail.right + 24 : 40, bottom };
}
const fit = () => camera.set(fitView(strokeBounds(model.strokes()),
  { width: window.innerWidth, height: window.innerHeight }, fitInsets()));
const center = () => ({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
const zoomBy = (factor) => camera.set(zoomAt(camera.get(), center(), factor));
const resetZoom = () => zoomBy(1 / camera.get().scale);

// The board stops pointerdown's default (so drawing never selects text), which
// also stops an embedding page from giving this frame keyboard focus. Take it
// on any press, so shortcuts work when the board is shown inside a frame.
window.addEventListener('pointerdown', () => { if (!document.hasFocus()) window.focus(); }, true);

// ---------- Editing ----------

// Undo and redo are ignored mid-stroke.
const undo = () => { if (!input.isDrawing()) { editor.finish(); model.undo(); } };
const redo = () => { if (!input.isDrawing()) { editor.finish(); model.redo(); } };

/** Applies a color or thickness to the selection. Notes have no thickness. */
function restyle(patch) {
  const els = tools.selectedElements().filter((s) => s.tool !== 'eraser');
  const updated = els
    .map((s) => ({ ...s, ...patch, width: s.tool === 'note' ? s.width : patch.width ?? s.width }))
    .filter((s, i) => s.color !== els[i].color || s.width !== els[i].width);
  if (updated.length) model.replaceStrokes(updated);
}

const toFront = () => { if (!viewOnly) model.moveToEdge(tools.selection(), true); };
const toBack = () => { if (!viewOnly) model.moveToEdge(tools.selection(), false); };

// Where pasted things go: under the pointer, or the middle of the view.
let pointerAt = null;
const pastePoint = () => screenToBoard(camera.get(), pointerAt ?? center());

// Switching tools drops the selection, except into select itself.
settings.subscribe(({ tool }) => { if (tool !== 'select') tools.clearSelection(); });

async function importFile(file) {
  const result = await readBoardFile(file);
  if (result.error) { toolbar.notify(result.error, 4000); return; }
  if (!result.strokes.length) { toolbar.notify('No usable strokes in this file.', 4000); return; }
  model.load(result.strokes);
  const skipped = result.skipped ? ', skipped ' + plural(result.skipped, 'invalid item') : '';
  toolbar.notify('Imported ' + plural(result.strokes.length, 'item') + skipped + '. ' + toolbar.keyLabel('⌘Z') + ' to undo', 4000);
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
const clipboard = createClipboard({
  model, tools, settings, camera, pastePoint,
  canEdit: () => !viewOnly,
  notify: (text) => toolbar.notify(text, 4000),
});
selectionBar = createSelectionBar({
  root: document.getElementById('selectionBar'),
  camera,
  getSelection: () => (viewOnly ? [] : tools.selectedElements()),
  isBusy: () => tools.busy() || editingId !== null,
  onStyle: restyle,
  onDuplicate: () => clipboard.duplicate(),
  onFront: toFront,
  onBack: toBack,
  onDelete: () => tools.deleteSelection(),
});
model.subscribe(() => selectionBar.update());
camera.subscribe(() => selectionBar.update());
window.addEventListener('resize', () => selectionBar.update());
createShortcuts({
  settings, undo, redo, fit, resetZoom, zoomBy, toFront, toBack,
  canEdit: () => !viewOnly,
  deleteSelection: () => tools.deleteSelection(),
  selectAll: () => { settings.set({ tool: 'select' }); tools.selectAll(); },
  escape: () => { tools.cancel(); tools.clearSelection(); },
  duplicate: () => clipboard.duplicate(),
});
createTitle({ input: document.getElementById('boardTitle'), model, readOnly: viewOnly });

// ---------- Saving in this browser (when alone) ----------

let autosave = null;
if (!roomId && !viewOnly) {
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
const shareMenu = document.getElementById('shareMenu');
const people = document.getElementById('people');

function refusalMessage(reason) {
  if (viewOnly) return 'This view-only link does not lead to a board.';
  if (reason === 'room-full') return 'This board has reached its size limit, so new changes are not shared. Remove some items, then reload.';
  if (reason === 'too-many-rooms') return 'Too many new boards were started from this network. Try again in a while.';
  if (reason === 'server-full') return 'The server has no room for new boards right now.';
  return 'The server stopped syncing this board. Reload the page to try again.';
}

function connect({ id, serverUrl, cacheName }) {
  const connection = joinRoom({
    doc: model.doc,
    roomId: id,
    serverUrl,
    cacheName,
    onState: (s) => room?.presence.setConnection(s),
    onRefused: (reason) => toolbar.notify(refusalMessage(reason), 8000),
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
}

function enterRoom(id) {
  roomId = id;
  connect({ id, serverUrl: syncUrl(location.href, SYNC_SERVER) });
  shareBtn.querySelector('span').textContent = 'Invite';
}

// The finished stroke replaces the live one: tell the others it is done.
model.subscribe(() => room?.presence.setLive(tools.current()));

// Where this person's pointer is: for the others' cursors, for pasting, and
// for the cursor over resize handles and selected items.
canvas.addEventListener('pointermove', (e) => {
  pointerAt = { x: e.clientX, y: e.clientY };
  const p = screenToBoard(camera.get(), pointerAt);
  room?.presence.setCursor(p);
  if (e.buttons === 0) canvas.dataset.hover = (!viewOnly && tools.cursorAt(p)) || '';
});
canvas.addEventListener('pointerleave', () => { pointerAt = null; room?.presence.setCursor(null); });

async function copyLink(link, message) {
  try {
    await navigator.clipboard.writeText(link);
    toolbar.notify(message, 4000);
  } catch {
    toolbar.notify('Could not copy. The link is: ' + link, 8000);
  }
}

function setShareMenu(open) {
  shareMenu.hidden = !open;
  shareBtn.setAttribute('aria-expanded', String(open));
  if (open) shareMenu.querySelector('button').focus({ preventScroll: true });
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
  setShareMenu(shareMenu.hidden);
});
document.getElementById('copyEditLink').addEventListener('click', () => {
  setShareMenu(false);
  copyLink(roomUrl(location.href, roomId), 'Edit link copied. Anyone with it can draw on this board.');
});
document.getElementById('copyViewLink').addEventListener('click', () => {
  setShareMenu(false);
  copyLink(viewUrl(location.href, viewIdFor(roomId)), 'View-only link copied. Anyone with it can watch this board.');
});
window.addEventListener('pointerdown', (e) => {
  if (!shareMenu.hidden && !(e.target instanceof Element && e.target.closest('#shareMenu, #shareBtn'))) setShareMenu(false);
});
shareMenu.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { setShareMenu(false); shareBtn.focus(); }
});

if (viewOnly) {
  document.body.classList.add('view-only');
  canvas.classList.add('view-only');
  document.getElementById('viewBadge').hidden = false;
  shareBtn.hidden = true;
  connect({ id: viewId, serverUrl: syncUrl(location.href, SYNC_SERVER) + '/view', cacheName: 'whiteboard:view:' + viewId });
} else if (roomId) {
  enterRoom(roomId);
} else {
  // Sharing needs the sync server. Where the app is hosted without one (a
  // static host, a preview frame), hide the button instead of failing later.
  shareBtn.hidden = true;
  if (self.origin !== 'null') {        // sandboxed frames and file:// pages have no server
    fetch(healthUrl(location.href, SYNC_SERVER), { cache: 'no-store' })
      .then((r) => { if (r.ok) shareBtn.hidden = false; })
      .catch(() => {});
  }
}

if (saved.status === 'corrupt') {
  toolbar.notify('The saved board could not be read, so this is a fresh one. A copy of it was kept.', 6000);
} else if (saved.skipped) {
  toolbar.notify('Restored your board. ' + plural(saved.skipped, 'damaged item') + ' could not be read.', 6000);
}

window.whiteboard = {
  get strokes() { return model.strokes(); },
  toJSON: () => JSON.stringify(model.strokes()),
  model,
  camera,
  tools,
  settings,
  get room() { return roomId; },
  get peers() { return room ? room.presence.peerCount() : 0; },
};
