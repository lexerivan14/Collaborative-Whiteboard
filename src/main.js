// Wires the whiteboard together.

import { createModel } from './model.js';
import { createView } from './coords.js';
import { createSettings } from './settings.js';
import { createRenderer } from './renderer.js';
import { createInput } from './input.js';
import { createToolbar } from './toolbar.js';
import { createShortcuts } from './shortcuts.js';

const model = createModel();
const settings = createSettings();
const view = createView();          // identity until pan and zoom arrive
const getView = () => view;

const canvas = document.getElementById('board');

let renderer = null;
let toolbar = null;

const input = createInput({
  canvas,
  model,
  settings,
  getView,
  onChange: () => renderer.requestRender(),
  onStart: () => toolbar.hideTip(),
});

renderer = createRenderer({
  gridCanvas: document.getElementById('grid'),
  canvas,
  model,
  getView,
  getLive: input.current,
});

// Undo is ignored mid-stroke, as before.
function undo() {
  if (input.isDrawing()) return;
  model.undo();
}

toolbar = createToolbar({ model, settings, undo });
createShortcuts({ settings, undo });

window.whiteboard = {
  get strokes() { return model.strokes(); },
  toJSON: () => JSON.stringify(model.strokes()),
  model,
};
