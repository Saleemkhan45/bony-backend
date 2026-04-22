import env from '../config/env.js';
import TranscriptSegment from '../models/TranscriptSegment.js';
import { createHttpError } from '../utils/httpError.js';
import { normalizeMongoRecord, normalizeMongoRecords } from '../utils/mongoNormalize.js';
import { toPublicTranscriptSegment } from '../utils/meetingMappers.js';
import { getRoomParticipantSession, getRoomRecordByCode } from './roomService.js';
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

function normalizeTranscriptContent(content) {
  const normalizedContent = typeof content === 'string' ? content.trim() : '';

  if (!normalizedContent) {
    throw createHttpError(400, 'Transcript content is required.', 'INVALID_TRANSCRIPT_CONTENT');
  }

  return normalizedContent;
}

async function toPublicSegment(segment) {
  if (!segment) {
    return null;
  }

  const speakerUser = segment.speaker_user_id
    ? await getMeetingUserById(segment.speaker_user_id).catch(() => null)
    : null;

  return toPublicTranscriptSegment(segment, {
    speakerUserId: speakerUser?.client_user_id ?? null,
    speakerUserName: speakerUser?.display_name ?? segment.speaker_label ?? null,
  });
}

function toTranscriptPersistenceError(error) {
  if (error?.code === 'MONGO_NOT_CONNECTED') {
    return createHttpError(
      503,
      'MongoDB is not connected. Transcript segment was not saved.',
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
      'Transcript payload failed MongoDB validation.',
      'TRANSCRIPT_VALIDATION_FAILED',
      {
        detail: error.message,
        validationErrors: getMongoValidationErrors(error),
      },
    );
  }

  if (isMongoDuplicateKeyError(error)) {
    return createHttpError(
      409,
      'A conflicting transcript segment already exists.',
      'TRANSCRIPT_DUPLICATE_KEY',
      {
        detail: error.message,
        keyPattern: error?.keyPattern ?? null,
        keyValue: error?.keyValue ?? null,
      },
    );
  }

  return createHttpError(500, 'Unable to append the transcript segment.', 'TRANSCRIPT_CREATE_FAILED', {
    detail: error?.message ?? 'Unknown MongoDB error.',
    mongo: formatMongoWriteError(error),
  });
}

export async function listRoomTranscript({
  roomCode,
  clientUserId,
  limit = env.transcriptExportLimit,
}) {
  const { room } = await getRoomParticipantSession({
    roomCode,
    clientUserId,
  });

  try {
    const data = normalizeMongoRecords(await TranscriptSegment.find({
      room_id: room.id,
    })
      .sort({ started_at: 1 })
      .limit(limit)
      .lean());

    return Promise.all(data.map((segment) => toPublicSegment(segment)));
  } catch (error) {
    throw createHttpError(500, 'Unable to load the meeting transcript.', 'TRANSCRIPT_LOOKUP_FAILED', {
      detail: error.message,
    });
  }
}

export async function appendTranscriptSegment({
  roomCode,
  clientUserId,
  content,
  speakerLabel = null,
  isFinal = false,
  startedAt = null,
  endedAt = null,
}) {
  const incomingPayload = {
    roomCode,
    clientUserId,
    content,
    speakerLabel,
    isFinal,
    startedAt,
    endedAt,
  };
  const { room, meetingUser, participant } = await getRoomParticipantSession({
    roomCode,
    clientUserId,
  });
  const nextSpeakerLabel =
    (typeof speakerLabel === 'string' ? speakerLabel.trim() : '') ||
    participant?.display_name_snapshot ||
    meetingUser.display_name;
  const nextSegment = {
    room_id: room.id,
    room_code: room.room_code ?? null,
    speaker_user_id: meetingUser.id,
    speaker_user_name: meetingUser.display_name ?? null,
    speaker_label: nextSpeakerLabel,
    content: normalizeTranscriptContent(content),
    is_final: Boolean(isFinal),
    started_at: startedAt ?? new Date().toISOString(),
    ended_at: endedAt,
  };
  const operationName = 'transcript.create';

  logMongoWriteStart({
    operationName,
    model: TranscriptSegment,
    incomingPayload,
    validatedPayload: nextSegment,
  });

  try {
    ensureMongoWriteReady(operationName);
    const data = normalizeMongoRecord(await TranscriptSegment.create(nextSegment));
    logMongoWriteSuccess({
      operationName,
      model: TranscriptSegment,
      result: data,
    });

    await createMeetingEvent({
      roomId: room.id,
      actorUserId: meetingUser.id,
      targetUserId: meetingUser.id,
      eventType: 'transcript_segment_created',
      payload: {
        roomCode: room.room_code,
        transcriptSegmentId: data.id,
        isFinal: data.is_final ?? false,
      },
    }).catch((eventError) => {
      console.warn('[mongo] failed to persist transcript_segment_created meeting event', {
        roomId: room.id,
        roomCode: room.room_code,
        actorUserId: meetingUser.id,
        transcriptSegmentId: data.id,
        detail: eventError?.message ?? null,
      });
    });

    console.log('[mongo] transcript saved:', data);
    return toPublicSegment(data);
  } catch (error) {
    logMongoWriteFailure({
      operationName,
      model: TranscriptSegment,
      incomingPayload,
      validatedPayload: nextSegment,
      error,
    });
    throw toTranscriptPersistenceError(error);
  }
}

export async function exportRoomTranscript({ roomCode, clientUserId }) {
  const room = await getRoomRecordByCode(roomCode);
  const transcriptSegments = await listRoomTranscript({
    roomCode,
    clientUserId,
    limit: env.transcriptExportLimit,
  });

  const transcriptText = transcriptSegments
    .map((segment) => {
      const timestamp = segment.startedAt
        ? new Date(segment.startedAt).toLocaleString('en-US', {
            hour: 'numeric',
            minute: '2-digit',
            month: 'short',
            day: 'numeric',
          })
        : 'Unknown time';

      return `[${timestamp}] ${segment.speakerLabel ?? 'Speaker'}: ${segment.content}`;
    })
    .join('\n');

  return {
    roomId: room.room_code,
    fileName: `${room.room_code}-transcript.txt`,
    transcriptText,
    transcriptSegments,
  };
}
