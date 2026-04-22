import { createHmac, timingSafeEqual } from 'node:crypto';
import env from '../config/env.js';
import { createHttpError } from './httpError.js';

function base64UrlEncode(value) {
  return Buffer.from(value)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(value) {
  const normalizedValue = String(value ?? '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const padding = normalizedValue.length % 4 === 0 ? '' : '='.repeat(4 - (normalizedValue.length % 4));

  return Buffer.from(`${normalizedValue}${padding}`, 'base64').toString('utf8');
}

function base64UrlToBuffer(value) {
  const normalizedValue = String(value ?? '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const padding = normalizedValue.length % 4 === 0 ? '' : '='.repeat(4 - (normalizedValue.length % 4));

  return Buffer.from(`${normalizedValue}${padding}`, 'base64');
}

function signValue(value) {
  return createHmac('sha256', env.jwtSecret).update(value).digest();
}

function toSafeJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    throw createHttpError(401, 'Authentication token is malformed.', 'INVALID_AUTH_TOKEN');
  }
}

export function signMeetingAccessToken(payload) {
  const nowInSeconds = Math.floor(Date.now() / 1000);
  const header = {
    alg: 'HS256',
    typ: 'JWT',
  };
  const tokenPayload = {
    ...payload,
    iat: nowInSeconds,
    exp: nowInSeconds + env.jwtExpiresInSeconds,
  };
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(tokenPayload));
  const signature = base64UrlEncode(signValue(`${encodedHeader}.${encodedPayload}`));

  return `${encodedHeader}.${encodedPayload}.${signature}`;
}

export function verifyMeetingAccessToken(token) {
  const [encodedHeader, encodedPayload, encodedSignature] = String(token ?? '').split('.');

  if (!encodedHeader || !encodedPayload || !encodedSignature) {
    throw createHttpError(401, 'Authentication token is missing or invalid.', 'INVALID_AUTH_TOKEN');
  }

  const expectedSignature = signValue(`${encodedHeader}.${encodedPayload}`);
  const providedSignature = base64UrlToBuffer(encodedSignature);

  if (
    expectedSignature.length !== providedSignature.length ||
    !timingSafeEqual(expectedSignature, providedSignature)
  ) {
    throw createHttpError(401, 'Authentication token signature is invalid.', 'INVALID_AUTH_TOKEN');
  }

  const header = toSafeJson(base64UrlDecode(encodedHeader));
  const payload = toSafeJson(base64UrlDecode(encodedPayload));

  if (header.alg !== 'HS256' || header.typ !== 'JWT') {
    throw createHttpError(401, 'Authentication token header is invalid.', 'INVALID_AUTH_TOKEN');
  }

  if (typeof payload.exp !== 'number' || payload.exp <= Math.floor(Date.now() / 1000)) {
    throw createHttpError(401, 'Authentication token has expired.', 'AUTH_TOKEN_EXPIRED');
  }

  if (!payload.clientUserId || !payload.appUserId) {
    throw createHttpError(401, 'Authentication token payload is incomplete.', 'INVALID_AUTH_TOKEN');
  }

  return payload;
}
