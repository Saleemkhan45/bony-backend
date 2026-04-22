import { requireAuthenticatedMeetingUser } from '../services/authService.js';

export function extractBearerToken(req) {
  const headerValue = req.headers.authorization;

  if (typeof headerValue !== 'string') {
    return '';
  }

  const [scheme, token] = headerValue.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return '';
  }

  return token.trim();
}

export async function requireAuth(req, _res, next) {
  try {
    req.auth = await requireAuthenticatedMeetingUser(extractBearerToken(req));
    next();
  } catch (error) {
    next(error);
  }
}
