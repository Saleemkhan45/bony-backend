import { randomBytes } from 'node:crypto';

const ROOM_CODE_BYTE_LENGTH = 4;

export function generateRoomCode() {
  return randomBytes(ROOM_CODE_BYTE_LENGTH).toString('hex').toUpperCase();
}

export default generateRoomCode;
