import { describe, it, expect } from 'vitest';
import { ROOM_ID, newRoomId, readRoom, roomUrl, syncUrl, healthUrl, viewIdFor, readView, viewUrl } from './room.js';

describe('room links', () => {
  it('makes random room ids the server accepts', () => {
    const ids = new Set(Array.from({ length: 200 }, newRoomId));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(ROOM_ID.test(id)).toBe(true);
  });

  it('reads the room from the page address, ignoring bad ids', () => {
    expect(readRoom('https://wb.example/?room=abcDEF_12-x')).toBe('abcDEF_12-x');
    expect(readRoom('https://wb.example/')).toBe(null);
    expect(readRoom('https://wb.example/?room=no')).toBe(null);
    expect(readRoom('https://wb.example/?room=%3Cscript%3E')).toBe(null);
  });

  it('builds an invite link that keeps the rest of the address', () => {
    expect(roomUrl('https://wb.example/app/?x=1#top', 'abcdef123')).toBe('https://wb.example/app/?x=1&room=abcdef123#top');
    expect(roomUrl('https://wb.example/?room=oldroom1', 'newroom12')).toBe('https://wb.example/?room=newroom12');
  });

  it('connects to the sync server on the same host, secure when the page is', () => {
    expect(syncUrl('https://wb.example/app/?room=abcdef')).toBe('wss://wb.example/yjs');
    expect(syncUrl('http://localhost:5173/')).toBe('ws://localhost:5173/yjs');
  });

  it('use a named sync server when the page is hosted elsewhere', () => {
    const page = 'https://someone.github.io/Collaborative-Whiteboard/?room=abcdef';
    expect(syncUrl(page, 'https://wb.onrender.com')).toBe('wss://wb.onrender.com/yjs');
    expect(syncUrl(page, 'https://wb.onrender.com/')).toBe('wss://wb.onrender.com/yjs');
    expect(healthUrl(page, 'https://wb.onrender.com')).toBe('https://wb.onrender.com/healthz');
    expect(healthUrl(page)).toBe('https://someone.github.io/healthz');
    expect(syncUrl(page, 'not a url')).toBe('wss://someone.github.io/yjs');
  });
});

describe('view-only links', () => {
  it('derive a fixed view id from the room id that does not reveal it', () => {
    const v = viewIdFor('abcdef123456');
    expect(v).toBe(viewIdFor('abcdef123456'));
    expect(v).not.toBe(viewIdFor('abcdef123457'));
    expect(v).not.toContain('abcdef');
    expect(ROOM_ID.test(v)).toBe(true);
  });

  it('build and read ?view= links, without the room id', () => {
    const link = viewUrl('https://wb.example/?room=abcdef123456', 'VIEWid_123');
    expect(link).toBe('https://wb.example/?view=VIEWid_123');
    expect(readView(link)).toBe('VIEWid_123');
    expect(readRoom(link)).toBe(null);
    expect(readView('https://wb.example/?view=bad%20id')).toBe(null);
  });
});
