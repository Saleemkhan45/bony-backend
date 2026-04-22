import { randomUUID } from 'node:crypto';
import { createHttpError, HttpError } from '../utils/httpError.js';
import { signMeetingAccessToken, verifyMeetingAccessToken } from '../utils/jwt.js';
import { toPublicUser } from '../utils/meetingMappers.js';
import { normalizeDisplayName } from '../utils/meetingIdentity.js';
import {
  getMeetingUserByClientUserId,
  upsertMeetingUser,
} from './userService.js';

function buildFallbackDisplayName() {
  return `Member ${randomUUID().slice(0, 4).toUpperCase()}`;
}

function buildClientUserId() {
  return `user-${randomUUID()}`;
}

function toSessionResponse(meetingUser) {
  return {
    token: signMeetingAccessToken({
      appUserId: meetingUser.id,
      clientUserId: meetingUser.client_user_id,
      userName: meetingUser.display_name,
    }),
    meetingUser,
    user: toPublicUser(meetingUser),
  };
}

export async function getAuthenticatedMeetingSession(token) {
  const sessionPayload = verifyMeetingAccessToken(token);
  const meetingUser = await getMeetingUserByClientUserId(sessionPayload.clientUserId);

  return {
    payload: sessionPayload,
    ...toSessionResponse(meetingUser),
  };
}

export async function createMeetingSession({
  currentToken,
  userName,
  email,
  avatarUrl,
}) {
  const normalizedDisplayName = normalizeDisplayName(userName) || buildFallbackDisplayName();

  try {
    if (currentToken) {
      const existingSession = await getAuthenticatedMeetingSession(currentToken);
      const updatedUser = await upsertMeetingUser({
        clientUserId: existingSession.user.userId,
        displayName: normalizedDisplayName,
        email,
        avatarUrl,
      });

      return toSessionResponse(updatedUser);
    }
  } catch (error) {
    if (!(error instanceof HttpError)) {
      throw error;
    }

    if (!['AUTH_TOKEN_EXPIRED', 'INVALID_AUTH_TOKEN', 'USER_NOT_FOUND'].includes(error.code)) {
      throw error;
    }
  }

  let lastError = null;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const meetingUser = await upsertMeetingUser({
        clientUserId: buildClientUserId(),
        displayName: normalizedDisplayName,
        email,
        avatarUrl,
      });

      return toSessionResponse(meetingUser);
    } catch (error) {
      lastError = error;

      if (error?.code !== 'USER_UPSERT_FAILED' || attempt === 3) {
        throw error;
      }
    }
  }

  throw lastError;
}

export async function requireAuthenticatedMeetingUser(token) {
  if (!token) {
    throw createHttpError(401, 'Authentication is required for this action.', 'AUTH_REQUIRED');
  }

  const session = await getAuthenticatedMeetingSession(token);

  return {
    token: session.token,
    payload: session.payload,
    user: session.meetingUser,
    publicUser: session.user,
  };
}

