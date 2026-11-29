/**
 * "In the room" marker, for running the live quiz. A phone opened with ?room=1 follows the host's screens for the
 * rest of the day. It changes nothing about posting: every prediction waits for the host's approval.
 */
export const ROOM_PARAM = 'room';
export const ROOM_MS = 12 * 60 * 60 * 1000;
export const stillInRoom = (openedAt: number, now: number) => openedAt > 0 && now - openedAt < ROOM_MS;
