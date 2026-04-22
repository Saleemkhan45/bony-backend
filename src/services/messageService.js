import Message from '../models/Message.js';
import { normalizeMongoRecord, normalizeMongoRecords } from '../utils/mongoNormalize.js';
import { getRoomParticipantSession, getRoomRecordByCode } from './roomService.js';
import { createHttpError } from '../utils/httpError.js';
import { toPublicMessage } from '../utils/meetingMappers.js';
import { getMeetingUserById } from './userService.js';
import { createMeetingEvent } from './meetingEventService.js';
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

async function attachUsersToMessages(messages) {
  const userIds = [...new Set((messages ?? []).map((message) => message?.user_id).filter(Boolean))];

  if (userIds.length === 0) {
    return messages ?? [];
  }

  const userEntries = await Promise.all(
    userIds.map(async (userId) => [userId, await getMeetingUserById(userId).catch(() => null)]),
  );
  const usersById = new Map(userEntries);

  return (messages ?? []).map((message) => ({
    ...message,
    user: message?.user ?? usersById.get(message.user_id) ?? null,
  }));
}

export async function listRoomMessages(roomCode, { clientUserId = null, limit = 100 } = {}) {
  const room = await getRoomRecordByCode(roomCode);

  if (clientUserId) {
    await getRoomParticipantSession({
      roomCode,
      clientUserId,
    });
  }

  try {
    const data = normalizeMongoRecords(await Message.find({
      $or: [
        { room_id: room.id },
        { room_code: room.room_code ?? null },
      ],
    })
      .sort({ created_at: 1 })
      .limit(limit)
      .lean());
    const messagesWithUsers = await attachUsersToMessages(data);

    return messagesWithUsers.map(toPublicMessage);
  } catch (error) {
    throw createHttpError(500, 'Unable to load room messages.', 'MESSAGE_LOOKUP_FAILED', {
      detail: error.message,
    });
  }
}

function normalizeMessageContent(content) {
  return typeof content === 'string' ? content.trim() : '';
}

function toMessagePersistenceError(error) {
  if (error?.code === 'MONGO_NOT_CONNECTED') {
    return createHttpError(
      503,
      'MongoDB is not connected. Message was not saved.',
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
      'Message payload failed MongoDB validation.',
      'MESSAGE_VALIDATION_FAILED',
      {
        detail: error.message,
        validationErrors: getMongoValidationErrors(error),
      },
    );
  }

  if (isMongoDuplicateKeyError(error)) {
    return createHttpError(
      409,
      'A conflicting message record already exists.',
      'MESSAGE_DUPLICATE_KEY',
      {
        detail: error.message,
        keyPattern: error?.keyPattern ?? null,
        keyValue: error?.keyValue ?? null,
      },
    );
  }

  return createHttpError(500, 'Unable to save the room message.', 'MESSAGE_CREATE_FAILED', {
    detail: error?.message ?? 'Unknown MongoDB error.',
    mongo: formatMongoWriteError(error),
  });
}

export async function createRoomMessage({ roomCode, clientUserId, content, text }) {
  const incomingPayload = {
    roomCode,
    clientUserId,
    content,
    text,
  };
  const normalizedText = normalizeMessageContent(content ?? text);

  if (!normalizedText) {
    throw createHttpError(400, 'Message text is required.', 'INVALID_MESSAGE');
  }

  const { room, meetingUser } = await getRoomParticipantSession({
    roomCode,
    clientUserId,
  });

  if (room.is_active === false) {
    throw createHttpError(409, 'This meeting is no longer active.', 'ROOM_INACTIVE');
  }

  if (room.chat_enabled === false) {
    throw createHttpError(
      409,
      'The host has disabled chat for this meeting.',
      'CHAT_DISABLED',
    );
  }

  try {
    const validatedPayload = {
      room_id: room.id,
      room_code: room.room_code ?? null,
      user_id: meetingUser.id,
      client_user_id: meetingUser.client_user_id ?? clientUserId ?? null,
      sender_name: meetingUser.display_name ?? meetingUser.full_name ?? 'Participant',
      content: normalizedText,
      message: normalizedText,
    };
    const operationName = 'message.create';

    logMongoWriteStart({
      operationName,
      model: Message,
      incomingPayload,
      validatedPayload,
    });
    ensureMongoWriteReady(operationName);

    const data = normalizeMongoRecord(await Message.create(validatedPayload));
    logMongoWriteSuccess({
      operationName,
      model: Message,
      result: data,
    });

    await createMeetingEvent({
      roomId: room.id,
      actorUserId: meetingUser.id,
      targetUserId: meetingUser.id,
      eventType: 'message_sent',
      payload: {
        roomCode: room.room_code,
        messageId: data.id,
        content: data.content ?? data.message ?? '',
      },
    }).catch((eventError) => {
      console.warn('[mongo] failed to persist message_sent meeting event', {
        roomId: room.id,
        roomCode: room.room_code,
        actorUserId: meetingUser.id,
        messageId: data.id,
        detail: eventError?.message ?? null,
      });
    });

    console.log('[mongo] message saved:', data);

    return toPublicMessage({
      ...data,
      user: meetingUser,
    });
  } catch (error) {
    logMongoWriteFailure({
      operationName: 'message.create',
      model: Message,
      incomingPayload,
      validatedPayload: {
        room_id: room.id,
        room_code: room.room_code ?? null,
        user_id: meetingUser.id,
        client_user_id: meetingUser.client_user_id ?? clientUserId ?? null,
        sender_name: meetingUser.display_name ?? meetingUser.full_name ?? 'Participant',
        content: normalizedText,
        message: normalizedText,
      },
      error,
    });
    throw toMessagePersistenceError(error);
  }
}
