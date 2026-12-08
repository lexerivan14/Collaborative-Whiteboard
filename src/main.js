// Wires the whiteboard together.

import { createModel } from './model.js';
import { createCamera, fitView, zoomAt } from './coords.js';
import { strokeBounds } from './geometry.js';
import { createSettings } from './settings.js';
import { createRenderer } from './renderer.js';
import { createInput } from './input.js';
import { createToolbar } from './toolbar.js';
import { createShortcuts } from './shortcuts.js';
import { getLocalStorage, loadBoard, createAutosave } from './storage.js';
import { readBoardFile, exportPng } from './io.js';

const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

// ---------- Board, restored from the last visit ----------

const storage = getLocalStorage();
const saved = loadBoard(storage);
const model = createModel({ strokes: saved.strokes });
const settings = createSettings();
const camera = createCamera();

const canvas = document.getElementById('board');

let renderer = null;
let toolbar = null;

const input = createInput({
  canvas,
  model,
  settings,
  camera,
  onChange: () => renderer.requestRender(),
  onStart: () => toolbar.hideTip(),
});

renderer = createRenderer({
  gridCanvas: document.getElementById('grid'),
  canvas,
  model,
  camera,
  getLive: input.current,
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

// ---------- Saving in this browser ----------

const autosave = createAutosave({
  model,
  storage,
  onError: () => toolbar.notify('This browser could not save the board. It may be out of space.', 5000),
});
window.addEventListener('pagehide', autosave.flush);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') autosave.flush(); });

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
};
