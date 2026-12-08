// Presence: who else is in the room, where their pointer is, and the stroke
// they are drawing right now. It travels through Yjs awareness, which is not
// saved; each person's state is
//   { user: {name, color}, cursor: {x, y} | null, live: Stroke | null }
// in board coordinates. Other people's states are cleaned before use, since
// anyone can send anything.

import { isValidStroke } from './validate.js';
import { boardToScreen } from './coords.js';

export const PRESENCE_COLORS = ['#E03E3E', '#D9730D', '#0F7B6C', '#2F80ED', '#9065B0', '#C14C8A', '#4D8A2E', '#B8860B'];
export const MAX_LIVE_POINTS = 1000;
export const PRESENCE_INTERVAL = 33;   // ms, about 30 updates a second

const ADJECTIVES = ['Amber', 'Brave', 'Calm', 'Clever', 'Gentle', 'Happy', 'Lucky', 'Merry', 'Quiet', 'Swift', 'Sunny', 'Witty'];
const ANIMALS = ['Otter', 'Falcon', 'Panda', 'Fox', 'Heron', 'Koala', 'Lynx', 'Moose', 'Owl', 'Robin', 'Seal', 'Tiger'];
const HEX = /^#[0-9a-f]{6}$/i;

const pick = (list, r) => list[Math.min(list.length - 1, Math.floor(r * list.length))];

export function pickName(random = Math.random) {
  return pick(ADJECTIVES, random()) + ' ' + pick(ANIMALS, random());
}

export function pickColor(clientId) {
  return PRESENCE_COLORS[Math.abs(clientId) % PRESENCE_COLORS.length];
}

/** The live stroke as it is sent to others: long strokes are evenly thinned. */
export function liveForPresence(stroke) {
  if (!stroke) return null;
  const pts = stroke.points;
  if (pts.length <= MAX_LIVE_POINTS) return stroke;
  const step = (pts.length - 1) / (MAX_LIVE_POINTS - 1);
  const thin = Array.from({ length: MAX_LIVE_POINTS }, (_, i) => pts[Math.round(i * step)]);
  return { ...stroke, points: thin };
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * Other people in the room, from awareness states, cleaned and sorted.
 * @returns {{id:number, name:string, color:string, cursor:{x:number,y:number}|null, live:object|null}[]}
 */
export function readPeers(states, selfId) {
  const peers = [];
  for (const [id, s] of states) {
    if (id === selfId || !s || typeof s !== 'object' || !s.user || typeof s.user !== 'object') continue;
    const name = typeof s.user.name === 'string' && s.user.name.trim() ? s.user.name.trim().slice(0, 32) : 'Guest';
    const color = typeof s.user.color === 'string' && HEX.test(s.user.color) ? s.user.color : pickColor(id);
    const cursor = s.cursor && isNum(s.cursor.x) && isNum(s.cursor.y) ? { x: s.cursor.x, y: s.cursor.y } : null;
    const live = isValidStroke(s.live) && s.live.points.length <= MAX_LIVE_POINTS ? s.live : null;
    peers.push({ id, name, color, cursor, live });
  }
  return peers.sort((a, b) => a.id - b.id);
}

/**
 * What the connection indicator shows.
 * @param {{status:'connected'|'connecting'|'disconnected', online:boolean, everSynced:boolean}} s
 * @returns {'connecting'|'live'|'reconnecting'|'offline'}
 */
export function connectionState({ status, online, everSynced }) {
  if (!online) return 'offline';
  if (status === 'connected' && everSynced) return 'live';
  return everSynced ? 'reconnecting' : 'connecting';
}

/** Calls fn at most once per ms; the last call in a burst is never lost. */
export function createThrottle(fn, ms) {
  let last = -Infinity;
  let timer = null;
  let pending = null;
  const run = () => {
    timer = null;
    last = Date.now();
    const args = pending;
    pending = null;
    fn(...args);
  };
  return (...args) => {
    pending = args;
    if (timer) return;
    const wait = last + ms - Date.now();
    if (wait <= 0) run();
    else timer = setTimeout(run, wait);
  };
}

/** Avatars shown at most, counting the "+N" one. */
export const MAX_AVATARS = 5;

const LABELS = {
  connecting: 'Connecting…',
  live: 'Live',
  reconnecting: 'Reconnecting…',
  offline: 'Offline. Your changes will sync when you reconnect.',
};

/**
 * Shows other people: their cursors over the board, and avatars with a
 * connection indicator in the corner. Publishes this person's own presence.
 * @param {{awareness:import('y-protocols/awareness').Awareness, camera:any,
 *   root:HTMLElement, cursorLayer:HTMLElement, onLiveChange:() => void}} opts
 */
export function createPresenceView({ awareness, camera, root, cursorLayer, onLiveChange }) {
  const me = { name: pickName(), color: pickColor(awareness.clientID) };
  awareness.setLocalState({ user: me, cursor: null, live: null });

  // Own presence, sent at most ~30 times a second.
  const local = { cursor: null, live: null };
  const publish = createThrottle(() => {
    const prev = awareness.getLocalState();
    if (prev) awareness.setLocalState({ ...prev, cursor: local.cursor, live: liveForPresence(local.live) });
  }, PRESENCE_INTERVAL);

  root.innerHTML = '';
  const dot = el('span', 'presence-dot');
  const state = el('span', 'presence-state');
  const status = el('div', 'presence-status');
  status.append(dot, state);
  const avatars = el('div', 'presence-avatars');
  root.append(status, avatars);

  let peers = [];
  const cursors = new Map();   // id -> element
  let liveKey = '';

  function renderPeers() {
    peers = readPeers(awareness.getStates(), awareness.clientID);

    // Up to MAX_AVATARS circles; past that, the last one says how many more.
    const shown = peers.length + 1 > MAX_AVATARS ? peers.slice(0, MAX_AVATARS - 2) : peers;
    const rest = peers.slice(shown.length);
    const chips = [avatar(me.name + ' (you)', me.color, me.name), ...shown.map((p) => avatar(p.name, p.color, p.name))];
    if (rest.length) {
      const more = el('span', 'avatar more');
      more.textContent = '+' + rest.length;
      more.title = rest.map((p) => p.name).join(', ');
      chips.push(more);
    }
    avatars.replaceChildren(...chips);
    root.dataset.count = String(peers.length + 1);

    const seen = new Set();
    for (const p of peers) {
      if (!p.cursor) continue;
      seen.add(p.id);
      let c = cursors.get(p.id);
      if (!c) {
        c = el('div', 'cursor');
        c.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 1.5 13.5 8 8.2 9.2 5.6 14.5Z"/></svg><span></span>';
        cursorLayer.append(c);
        cursors.set(p.id, c);
      }
      c.style.setProperty('--c', p.color);
      c.lastChild.textContent = p.name;
      c.dataset.x = p.cursor.x;
      c.dataset.y = p.cursor.y;
    }
    for (const [id, c] of cursors) if (!seen.has(id)) { c.remove(); cursors.delete(id); }
    placeCursors();

    const key = peers.map((p) => p.live ? p.id + ':' + p.live.id + ':' + p.live.points.length : '').join('|');
    if (key !== liveKey) { liveKey = key; onLiveChange(); }
  }

  function placeCursors() {
    const view = camera.get();
    for (const c of cursors.values()) {
      const p = boardToScreen(view, { x: +c.dataset.x, y: +c.dataset.y });
      c.style.transform = `translate(${p.x}px, ${p.y}px)`;
    }
  }

  awareness.on('change', renderPeers);
  camera.subscribe(placeCursors);
  renderPeers();

  return {
    /** Strokes other people are drawing right now. */
    liveStrokes: () => peers.filter((p) => p.live).map((p) => p.live),
    setCursor(p) { local.cursor = p; publish(); },
    setLive(stroke) { local.live = stroke; publish(); },
    setConnection(s) {
      root.dataset.state = s;
      state.textContent = LABELS[s];
      status.title = LABELS[s];
    },
    peerCount: () => peers.length,
  };
}

function el(tag, cls) {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
}

function avatar(title, color, name) {
  const a = el('span', 'avatar');
  a.style.setProperty('--c', color);
  a.title = title;
  a.textContent = name.split(' ').map((w) => w[0]).join('').slice(0, 2);
  return a;
}
