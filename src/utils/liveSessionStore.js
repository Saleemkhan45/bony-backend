const socketSessions = new Map();
const roomUserSockets = new Map();

function getRoomSocketMap(roomCode) {
  if (!roomUserSockets.has(roomCode)) {
    roomUserSockets.set(roomCode, new Map());
  }

  return roomUserSockets.get(roomCode);
}

export function setLiveSocketSession({ socketId, roomCode, clientUserId }) {
  socketSessions.set(socketId, {
    roomCode,
    clientUserId,
  });

  getRoomSocketMap(roomCode).set(clientUserId, socketId);
}

export function getLiveSocketSession(socketId) {
  return socketSessions.get(socketId) ?? null;
}

export function getSocketIdForRoomUser(roomCode, clientUserId) {
  return roomUserSockets.get(roomCode)?.get(clientUserId) ?? null;
}

export function clearLiveSocketSession(socketId) {
  const session = socketSessions.get(socketId);

  if (!session) {
    return null;
  }

  socketSessions.delete(socketId);

  const roomSocketMap = roomUserSockets.get(session.roomCode);

  if (roomSocketMap) {
    roomSocketMap.delete(session.clientUserId);

    if (roomSocketMap.size === 0) {
      roomUserSockets.delete(session.roomCode);
    }
  }

  return session;
}
