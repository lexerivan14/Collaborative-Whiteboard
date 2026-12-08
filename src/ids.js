// Unique ids for strokes.

export const newId = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID()
  : Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
