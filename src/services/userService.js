import User from '../models/User.js';
import { createHttpError } from '../utils/httpError.js';
import { normalizeMongoRecord } from '../utils/mongoNormalize.js';
import {
  normalizeClientUserId,
  normalizeDisplayName,
} from '../utils/meetingIdentity.js';
import {
  ensureMongoWriteReady,
  formatMongoWriteError,
  getMongoValidationErrors,
  isMongoCastError,
  isMongoDuplicateKeyError,
  isMongoValidationError,
  logMongoWriteFailure,
  logMongoWriteStart,
  logMongoWriteSuccess,
} from '../utils/mongoWriteTrace.js';

function normalizeOptionalEmail(email) {
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';

  return normalizedEmail || null;
}

function normalizeOptionalUrl(value) {
  const normalizedValue = typeof value === 'string' ? value.trim() : '';

  return normalizedValue || null;
}

function isEmailDuplicateKeyError(error) {
  const indexName = String(error?.keyPattern ? Object.keys(error.keyPattern)[0] : '').toLowerCase();
  const message = String(error?.message ?? '').toLowerCase();

  return indexName === 'email' || message.includes('email_1') || message.includes(' email ');
}

async function dropLegacyUniqueEmailIndexes() {
  const indexes = await User.collection.indexes();
  const removableIndexes = indexes.filter((index) =>
    index?.unique && index?.key && Object.keys(index.key).length === 1 && index.key.email === 1,
  );

  if (removableIndexes.length === 0) {
    return 0;
  }

  for (const index of removableIndexes) {
    try {
      await User.collection.dropIndex(index.name);
      console.info('[mongo] dropped legacy users email unique index', {
        indexName: index.name,
      });
    } catch (error) {
      if (String(error?.message ?? '').toLowerCase().includes('index not found')) {
        continue;
      }

      throw error;
    }
  }

  return removableIndexes.length;
}

function normalizeMeetingUserRecord(meetingUser, fallbackClientUserId = null) {
  if (!meetingUser) {
    return null;
  }

  const resolvedDisplayName =
    normalizeDisplayName(meetingUser.display_name ?? meetingUser.full_name ?? '') || 'Member';

  return {
    ...meetingUser,
    full_name: meetingUser.full_name ?? resolvedDisplayName,
    display_name: meetingUser.display_name ?? resolvedDisplayName,
    client_user_id: meetingUser.client_user_id ?? fallbackClientUserId ?? meetingUser.id,
  };
}

// Users change rarely (only through upsertMeetingUser below), but rooms look them up on
// almost every request. A short in-memory cache saves a database round trip per lookup.
const USER_CACHE_TTL_MS = 5 * 60 * 1000;
const USER_CACHE_MAX = 5000;
const cachedUsersById = new Map();
const userIdByClientUserId = new Map();

function cacheUser(user) {
  if (!user?.id) {
    return user;
  }
  if (cachedUsersById.size >= USER_CACHE_MAX) {
    cachedUsersById.clear();
    userIdByClientUserId.clear();
  }
  cachedUsersById.set(user.id, { user, at: Date.now() });
  if (user.client_user_id) {
    userIdByClientUserId.set(user.client_user_id, user.id);
  }
  return user;
}

function readCachedUser(userId) {
  const entry = userId ? cachedUsersById.get(userId) : null;
  if (!entry) {
    return null;
  }
  if (Date.now() - entry.at > USER_CACHE_TTL_MS) {
    cachedUsersById.delete(userId);
    return null;
  }
  return { ...entry.user };
}

function toUserPersistenceError(error, { code = 'USER_UPSERT_FAILED' } = {}) {
  if (error?.code === 'MONGO_NOT_CONNECTED') {
    return createHttpError(
      503,
      'MongoDB is not connected. User data was not saved.',
      'MONGO_UNAVAILABLE',
      {
        detail: error.message,
        mongo: error.mongo ?? null,
      },
    );
  }

  if (isMongoValidationError(error) || isMongoCastError(error)) {
    return createHttpError(
      400,
      'Meeting user validation failed.',
      'USER_VALIDATION_FAILED',
      {
        detail: error.message,
        validationErrors: getMongoValidationErrors(error),
      },
    );
  }

  if (isMongoDuplicateKeyError(error)) {
    return createHttpError(
      409,
      'A user with conflicting unique fields already exists.',
      'USER_DUPLICATE_KEY',
      {
        detail: error.message,
        keyPattern: error?.keyPattern ?? null,
        keyValue: error?.keyValue ?? null,
      },
    );
  }

  return createHttpError(500, 'Unable to persist the meeting user.', code, {
    detail: error?.message ?? 'Unknown MongoDB error.',
    mongo: formatMongoWriteError(error),
  });
}

export async function upsertMeetingUser({ clientUserId, displayName, email, avatarUrl }) {
  const incomingPayload = {
    clientUserId,
    displayName,
    email,
    avatarUrl,
  };
  const normalizedUserId = normalizeClientUserId(clientUserId);
  const normalizedDisplayName = normalizeDisplayName(displayName);
  const normalizedEmail = normalizeOptionalEmail(email);
  const normalizedAvatarUrl = normalizeOptionalUrl(avatarUrl);

  if (!normalizedUserId) {
    throw createHttpError(400, 'userId is required.', 'INVALID_USER_ID');
  }

  if (!normalizedDisplayName) {
    throw createHttpError(400, 'userName is required.', 'INVALID_USER_NAME');
  }

  const nextUserRecord = {
    client_user_id: normalizedUserId,
    full_name: normalizedDisplayName,
    display_name: normalizedDisplayName,
  };

  if (normalizedEmail) {
    nextUserRecord.email = normalizedEmail;
  }

  if (normalizedAvatarUrl) {
    nextUserRecord.avatar_url = normalizedAvatarUrl;
  }

  // Nothing changed since we last saved this user: skip the write (one round trip saved per join).
  const knownUser = readCachedUser(userIdByClientUserId.get(normalizedUserId));
  if (
    knownUser &&
    knownUser.display_name === normalizedDisplayName &&
    (!normalizedEmail || knownUser.email === normalizedEmail) &&
    (!normalizedAvatarUrl || knownUser.avatar_url === normalizedAvatarUrl)
  ) {
    return knownUser;
  }

  const writeUser = async (operationName = 'user.upsert') => {
    logMongoWriteStart({
      operationName,
      model: User,
      incomingPayload,
      validatedPayload: nextUserRecord,
    });

    try {
      ensureMongoWriteReady(operationName);
      const data = normalizeMongoRecord(await User.findOneAndUpdate(
        { client_user_id: normalizedUserId },
        { $set: nextUserRecord },
        {
          new: true,
          upsert: true,
          lean: true,
          setDefaultsOnInsert: true,
        },
      ));
      logMongoWriteSuccess({
        operationName,
        model: User,
        result: data,
      });
      return data;
    } catch (error) {
      logMongoWriteFailure({
        operationName,
        model: User,
        incomingPayload,
        validatedPayload: nextUserRecord,
        error,
      });
      throw error;
    }
  };

  try {
    const upsertedUser = await writeUser();
    const normalizedUser = normalizeMeetingUserRecord(upsertedUser, normalizedUserId);
    console.info('[mongo] user saved', {
      userId: normalizedUser?.id ?? null,
      clientUserId: normalizedUser?.client_user_id ?? normalizedUserId,
      mode: 'upsert',
    });
    return cacheUser(normalizedUser);
  } catch (error) {
    if (isMongoDuplicateKeyError(error)) {
      try {
        if (isEmailDuplicateKeyError(error)) {
          await dropLegacyUniqueEmailIndexes();
          const retriedUser = normalizeMeetingUserRecord(
            await writeUser('user.upsert.retry-after-index-fix'),
            normalizedUserId,
          );
          console.info('[mongo] user saved', {
            userId: retriedUser?.id ?? null,
            clientUserId: retriedUser?.client_user_id ?? normalizedUserId,
            mode: 'upsert-retry-after-index-fix',
          });
          return cacheUser(retriedUser);
        }

        const existingUser = normalizeMongoRecord(await User.findOne({
          client_user_id: normalizedUserId,
        }).lean());

        if (existingUser) {
          const operationName = 'user.update.after-duplicate';
          logMongoWriteStart({
            operationName,
            model: User,
            incomingPayload,
            validatedPayload: nextUserRecord,
          });

          let updateResult;
          try {
            ensureMongoWriteReady(operationName);
            updateResult = await User.updateOne(
              { id: existingUser.id },
              { $set: nextUserRecord },
            );
          } catch (updateError) {
            logMongoWriteFailure({
              operationName,
              model: User,
              incomingPayload,
              validatedPayload: nextUserRecord,
              error: updateError,
            });
            throw updateError;
          }

          const updatedUser = normalizeMeetingUserRecord(
            normalizeMongoRecord(await User.findOne({ id: existingUser.id }).lean()),
            normalizedUserId,
          );
          logMongoWriteSuccess({
            operationName,
            model: User,
            result: {
              updateResult,
              user: updatedUser,
            },
          });
          console.info('[mongo] user saved', {
            userId: updatedUser?.id ?? null,
            clientUserId: updatedUser?.client_user_id ?? normalizedUserId,
            mode: 'update-after-duplicate',
          });
          return cacheUser(updatedUser);
        }
      } catch (retryError) {
        throw toUserPersistenceError(retryError);
      }
    }

    throw toUserPersistenceError(error);
  }
}

export async function getMeetingUserByClientUserId(clientUserId) {
  const normalizedUserId = normalizeClientUserId(clientUserId);

  if (!normalizedUserId) {
    throw createHttpError(400, 'userId is required.', 'INVALID_USER_ID');
  }

  const cachedUser =
    readCachedUser(userIdByClientUserId.get(normalizedUserId)) ?? readCachedUser(normalizedUserId);
  if (cachedUser) {
    return cachedUser;
  }

  try {
    const data = normalizeMongoRecord(await User.findOne({
      $or: [
        { client_user_id: normalizedUserId },
        { id: normalizedUserId },
      ],
    }).lean());

    if (!data) {
      throw createHttpError(404, 'Meeting user was not found.', 'USER_NOT_FOUND');
    }

    return cacheUser(normalizeMeetingUserRecord(data, normalizedUserId));
  } catch (error) {
    if (error?.code === 'USER_NOT_FOUND') {
      throw error;
    }

    throw createHttpError(500, 'Unable to load the meeting user.', 'USER_LOOKUP_FAILED', {
      detail: error.message,
    });
  }
}

export async function getMeetingUserById(userId) {
  const normalizedUserId = typeof userId === 'string' ? userId.trim() : '';

  if (!normalizedUserId) {
    throw createHttpError(400, 'userId is required.', 'INVALID_USER_ID');
  }

  const cachedUser = readCachedUser(normalizedUserId);
  if (cachedUser) {
    return cachedUser;
  }

  try {
    const data = normalizeMongoRecord(await User.findOne({
      id: normalizedUserId,
    }).lean());

    if (!data) {
      throw createHttpError(404, 'Meeting user was not found.', 'USER_NOT_FOUND');
    }

    return cacheUser(normalizeMeetingUserRecord(data, normalizedUserId));
  } catch (error) {
    if (error?.code === 'USER_NOT_FOUND') {
      throw error;
    }

    throw createHttpError(500, 'Unable to load the meeting user.', 'USER_LOOKUP_FAILED', {
      detail: error.message,
    });
  }
}
