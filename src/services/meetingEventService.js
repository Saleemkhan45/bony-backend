import env from '../config/env.js';
import MeetingEvent from '../models/MeetingEvent.js';
import Room from '../models/Room.js';
import { createHttpError } from '../utils/httpError.js';
import { normalizeMongoRecord, normalizeMongoRecords } from '../utils/mongoNormalize.js';
import { toPublicMeetingEvent } from '../utils/meetingMappers.js';
import { getMeetingUserById } from './userService.js';

async function toPublicEvent(event) {
  if (!event) {
    return null;
  }

  const [actorUser, targetUser] = await Promise.all([
    event.actor_user_id ? getMeetingUserById(event.actor_user_id).catch(() => null) : null,
    event.target_user_id ? getMeetingUserById(event.target_user_id).catch(() => null) : null,
  ]);

  return toPublicMeetingEvent(event, {
    actorUserId: actorUser?.client_user_id ?? null,
    actorUserName: actorUser?.display_name ?? null,
    targetUserId: targetUser?.client_user_id ?? null,
    targetUserName: targetUser?.display_name ?? null,
  });
}

export async function createMeetingEvent({
  roomId,
  actorUserId = null,
  targetUserId = null,
  eventType,
  payload = {},
}) {
  if (!roomId) {
    throw createHttpError(400, 'roomId is required to create a meeting event.', 'INVALID_ROOM_ID');
  }

  if (!eventType) {
    throw createHttpError(400, 'eventType is required.', 'INVALID_EVENT_TYPE');
  }

  const actorUser = actorUserId ? await getMeetingUserById(actorUserId).catch(() => null) : null;
  const targetUser = targetUserId ? await getMeetingUserById(targetUserId).catch(() => null) : null;
  const payloadRoomCode =
    payload && typeof payload === 'object' && typeof payload.roomCode === 'string'
      ? payload.roomCode.trim()
      : '';
  let roomCode = payloadRoomCode || null;

  if (!roomCode) {
    const roomRecord = await Room.findOne({ id: roomId }).select({ room_code: 1, _id: 0 }).lean().catch(() => null);
    roomCode = roomRecord?.room_code ?? null;
  }

  try {
    const data = normalizeMongoRecord(await MeetingEvent.create({
      room_id: roomId,
      room_code: roomCode,
      actor_user_id: actorUserId,
      actor_user_name: actorUser?.display_name ?? null,
      target_user_id: targetUserId,
      target_user_name: targetUser?.display_name ?? null,
      event_type: eventType,
      payload,
    }));
    console.log('[mongo] meeting event saved:', data);

    return toPublicEvent(data);
  } catch (error) {
    throw createHttpError(500, 'Unable to save the meeting event.', 'MEETING_EVENT_CREATE_FAILED', {
      detail: error.message,
    });
  }
}

export async function listMeetingEventsByRoomId(roomId, { limit = env.meetingHistoryLimit } = {}) {
  if (!roomId) {
    throw createHttpError(400, 'roomId is required to load meeting history.', 'INVALID_ROOM_ID');
  }

  try {
    const data = normalizeMongoRecords(await MeetingEvent.find({
      room_id: roomId,
    })
      .sort({ created_at: -1 })
      .limit(limit)
      .lean());

    return Promise.all(data.map((event) => toPublicEvent(event)));
  } catch (error) {
    throw createHttpError(500, 'Unable to load meeting history.', 'MEETING_EVENT_LOOKUP_FAILED', {
      detail: error.message,
    });
  }
}
