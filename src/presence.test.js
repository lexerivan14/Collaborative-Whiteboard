import { describe, it, expect, vi, afterEach } from 'vitest';
import { pickName, pickColor, PRESENCE_COLORS, liveForPresence, readPeers, connectionState, createThrottle, MAX_LIVE_POINTS } from './presence.js';

const stroke = (n = 3) => ({ id: 'live1', points: Array.from({ length: n }, (_, i) => ({ x: i, y: i })), color: '#37352F', width: 4, tool: 'pen' });

afterEach(() => vi.useRealTimers());

describe('names and colors', () => {
  it('gives a friendly two-word name', () => {
    expect(pickName(() => 0)).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
    expect(pickName(() => 0.999)).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
  });

  it('gives each person a stable color from the palette', () => {
    expect(pickColor(7)).toBe(pickColor(7));
    expect(PRESENCE_COLORS).toContain(pickColor(123456789));
  });
});

describe('liveForPresence', () => {
  it('sends short strokes as they are', () => {
    expect(liveForPresence(stroke(5))).toEqual(stroke(5));
    expect(liveForPresence(null)).toBe(null);
  });

  it('thins long strokes to a size cap, keeping both ends', () => {
    const long = stroke(MAX_LIVE_POINTS * 3 + 7);
    const out = liveForPresence(long);
    expect(out.points.length).toBeLessThanOrEqual(MAX_LIVE_POINTS);
    expect(out.points[0]).toEqual(long.points[0]);
    expect(out.points.at(-1)).toEqual(long.points.at(-1));
    expect(long.points.length).toBe(MAX_LIVE_POINTS * 3 + 7);   // the original is untouched
  });
});

describe('readPeers', () => {
  const states = new Map([
    [1, { user: { name: 'Me', color: '#E03E3E' }, cursor: { x: 1, y: 1 } }],
    [3, { user: { name: 'Bo', color: '#0F7B6C' }, cursor: { x: 5, y: 6 }, live: stroke() }],
    [2, { user: { name: 'Al', color: '#2F80ED' }, cursor: null }],
  ]);

  it('lists other people, sorted, without me', () => {
    const peers = readPeers(states, 1);
    expect(peers.map((p) => p.name)).toEqual(['Al', 'Bo']);
    expect(peers[1]).toMatchObject({ id: 3, color: '#0F7B6C', cursor: { x: 5, y: 6 }, live: stroke() });
  });

  it('cleans up whatever another client sends', () => {
    const odd = new Map([
      [4, { user: { name: '<b>' + 'x'.repeat(100), color: 'red; background:url(x)' }, cursor: { x: 'a', y: 1 }, live: { id: 'x', points: [] } }],
      [5, {}],
      [6, null],
    ]);
    const peers = readPeers(odd, 1);
    expect(peers).toHaveLength(1);
    expect(peers[0].name.length).toBeLessThanOrEqual(32);
    expect(PRESENCE_COLORS).toContain(peers[0].color);
    expect(peers[0].cursor).toBe(null);
    expect(peers[0].live).toBe(null);
  });
});

describe('connectionState', () => {
  it('says what the user needs to know', () => {
    expect(connectionState({ status: 'connecting', online: true, everSynced: false })).toBe('connecting');
    expect(connectionState({ status: 'connected', online: true, everSynced: true })).toBe('live');
    expect(connectionState({ status: 'connecting', online: true, everSynced: true })).toBe('reconnecting');
    expect(connectionState({ status: 'disconnected', online: true, everSynced: true })).toBe('reconnecting');
    expect(connectionState({ status: 'connected', online: false, everSynced: true })).toBe('offline');
  });
});

describe('createThrottle', () => {
  it('runs at most once per interval and always delivers the last call', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const t = createThrottle(fn, 33);
    t('a'); t('b'); t('c');
    expect(fn.mock.calls).toEqual([['a']]);
    vi.advanceTimersByTime(33);
    expect(fn.mock.calls).toEqual([['a'], ['c']]);
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(2);
    t('d');
    expect(fn).toHaveBeenLastCalledWith('d');
  });
});
