import { describe, it, expect } from 'vitest';
import { ROOM_ID, newRoomId, readRoom, roomUrl, syncUrl } from './room.js';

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
});
