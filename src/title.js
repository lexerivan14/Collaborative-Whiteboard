// The board's name, at the top left. Typing renames the board when you press
// Enter or click away (Escape puts the old name back). In a room everyone
// sees the new name. The browser tab shows it too.

const APP = 'Whiteboard';

/** The browser tab's title for a board title. */
export const tabTitle = (title) => (title ? title + ' – ' + APP : APP);

/**
 * @param {{input:HTMLInputElement, model:ReturnType<import('./model.js').createModel>,
 *   readOnly:boolean}} opts
 */
export function createTitle({ input, model, readOnly }) {
  input.readOnly = readOnly;

  // The box grows with its text (between the size of the placeholder and a cap set in CSS).
  const fit = () => { input.size = Math.max(input.placeholder.length, input.value.length + 1); };

  function show() {
    const t = model.title();
    document.title = tabTitle(t);
    if (document.activeElement !== input) { input.value = t; fit(); }
  }

  function commit() {
    model.setTitle(input.value);
    input.value = model.title();
    fit();
  }

  input.addEventListener('input', fit);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); input.value = model.title(); input.blur(); }
  });
  input.addEventListener('blur', () => { if (!readOnly) commit(); show(); });
  model.subscribe((c) => { if (c.type === 'title') show(); });
  show();
}
