import { generateRoomCode } from './generateRoomCode.js';

const ROOM_CODE_REGEX = /^[A-F0-9]{8}$/;

const toCleanString = (value) => (typeof value === 'string' ? value.trim() : '');

export function normalizeRoomCode(roomCode) {
  return toCleanString(roomCode).toUpperCase();
}

export function normalizeClientUserId(userId) {
  return toCleanString(userId);
}

export function normalizeDisplayName(displayName) {
  return toCleanString(displayName);
}

export function isValidRoomCode(roomCode) {
  return ROOM_CODE_REGEX.test(normalizeRoomCode(roomCode));
}

export { generateRoomCode };
