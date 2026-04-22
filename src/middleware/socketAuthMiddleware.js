import { requireAuthenticatedMeetingUser } from '../services/authService.js';

function extractSocketToken(socket) {
  const authToken = socket.handshake.auth?.token;

  if (typeof authToken === 'string' && authToken.trim()) {
    return authToken.trim();
  }

  const authorizationHeader = socket.handshake.headers?.authorization;

  if (typeof authorizationHeader !== 'string') {
    return '';
  }

  const [scheme, token] = authorizationHeader.split(' ');

  return scheme === 'Bearer' && token ? token.trim() : '';
}

export function createSocketAuthMiddleware() {
  return async (socket, next) => {
    try {
      socket.data.auth = await requireAuthenticatedMeetingUser(extractSocketToken(socket));
      next();
    } catch (error) {
      next(new Error(error.message ?? 'Authentication failed for the meeting socket.'));
    }
  };
}
