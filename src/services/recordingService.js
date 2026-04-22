import { randomUUID } from 'node:crypto';
import path from 'node:path';
import env from '../config/env.js';
import Recording from '../models/Recording.js';
import RecordingSession from '../models/RecordingSession.js';
import { ensureLocalBucket, uploadLocalObject, buildLocalPublicUrl } from '../utils/localObjectStorage.js';
import { createMeetingEvent } from './meetingEventService.js';
import {
  getRoomParticipantSession,
  getRoomRecordByCode,
  joinRoomParticipant,
} from './roomService.js';
import { createHttpError } from '../utils/httpError.js';
import { normalizeMongoRecord, normalizeMongoRecords } from '../utils/mongoNormalize.js';
import { toPublicRecording, toPublicRecordingSession } from '../utils/meetingMappers.js';
import { getMeetingUserByClientUserId, getMeetingUserById } from './userService.js';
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

function sanitizeFileName(fileName) {
  const parsedName = path.parse(fileName || 'recording.webm');
  const safeBaseName = parsedName.name.replace(/[^a-zA-Z0-9-_]/g, '-').slice(0, 80) || 'recording';
  const safeExtension = parsedName.ext.replace(/[^a-zA-Z0-9.]/g, '') || '.webm';

  return `${safeBaseName}${safeExtension}`;
}

function toRecordingPersistenceError(error, {
  statusCode = 500,
  message = 'Unable to save recording metadata.',
  code = 'RECORDING_METADATA_FAILED',
} = {}) {
  if (error?.code === 'MONGO_NOT_CONNECTED') {
    return createHttpError(
      503,
      'MongoDB is not connected. Recording data was not saved.',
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
      'Recording payload failed MongoDB validation.',
      'RECORDING_VALIDATION_FAILED',
      {
        detail: error.message,
        validationErrors: getMongoValidationErrors(error),
      },
    );
  }

  if (isMongoDuplicateKeyError(error)) {
    return createHttpError(
      409,
      'A conflicting recording record already exists.',
      'RECORDING_DUPLICATE_KEY',
      {
        detail: error.message,
        keyPattern: error?.keyPattern ?? null,
        keyValue: error?.keyValue ?? null,
      },
    );
  }

  return createHttpError(statusCode, message, code, {
    detail: error?.message ?? 'Unknown MongoDB error.',
    mongo: formatMongoWriteError(error),
  });
}

async function ensureRecordingsBucketReady() {
  const bucketName = env.recordingsBucket;

  try {
    await ensureLocalBucket(bucketName);
  } catch (error) {
    throw createHttpError(
      500,
      `Unable to access recording bucket "${bucketName}".`,
      'RECORDING_BUCKET_UNAVAILABLE',
      { detail: error.message, bucketName },
    );
  }
}

async function attachUsersToRecordings(recordings) {
  const userIds = [...new Set((recordings ?? []).map((recording) => recording?.recorded_by).filter(Boolean))];

  if (userIds.length === 0) {
    return recordings ?? [];
  }

  const userEntries = await Promise.all(
    userIds.map(async (userId) => [userId, await getMeetingUserById(userId).catch(() => null)]),
  );
  const usersById = new Map(userEntries);

  return (recordings ?? []).map((recording) => ({
    ...recording,
    user: recording?.user ?? usersById.get(recording.recorded_by) ?? null,
  }));
}

async function getRecordingParticipantSession({ roomCode, clientUserId }) {
  try {
    return await getRoomParticipantSession({
      roomCode,
      clientUserId,
    });
  } catch (error) {
    if (error?.code !== 'PARTICIPANT_NOT_FOUND') {
      throw error;
    }

    const meetingUser = await getMeetingUserByClientUserId(clientUserId).catch(() => null);

    if (!meetingUser) {
      throw error;
    }

    await joinRoomParticipant({
      roomCode,
      clientUserId,
      userName: meetingUser.display_name,
      email: meetingUser.email,
      avatarUrl: meetingUser.avatar_url,
    });

    return getRoomParticipantSession({
      roomCode,
      clientUserId,
    });
  }
}

async function createRecordingSessionRecord({ roomId, startedBy, provider }) {
  const incomingPayload = {
    roomId,
    startedBy,
    provider,
  };
  const validatedPayload = {
    room_id: roomId,
    started_by: startedBy,
    provider,
    status: 'active',
    started_at: new Date().toISOString(),
  };
  const operationName = 'recordingSession.create';

  logMongoWriteStart({
    operationName,
    model: RecordingSession,
    incomingPayload,
    validatedPayload,
  });

  try {
    ensureMongoWriteReady(operationName);
    const data = normalizeMongoRecord(await RecordingSession.create(validatedPayload));
    logMongoWriteSuccess({
      operationName,
      model: RecordingSession,
      result: data,
    });
    return data;
  } catch (error) {
    logMongoWriteFailure({
      operationName,
      model: RecordingSession,
      incomingPayload,
      validatedPayload,
      error,
    });
    throw toRecordingPersistenceError(error, {
      message: 'Unable to start the room recording session.',
      code: 'RECORDING_SESSION_START_FAILED',
    });
  }
}

async function stopRecordingSessionRecord({ sessionId, stoppedBy }) {
  const stoppedAt = new Date().toISOString();
  const nextSessionPatch = {
    status: 'stopped',
    stopped_by: stoppedBy,
    stopped_at: stoppedAt,
  };
  const incomingPayload = {
    sessionId,
    stoppedBy,
  };
  const operationName = 'recordingSession.update.stop';

  logMongoWriteStart({
    operationName,
    model: RecordingSession,
    incomingPayload,
    validatedPayload: nextSessionPatch,
  });

  try {
    ensureMongoWriteReady(operationName);
    const updateResult = await RecordingSession.updateOne(
      { id: sessionId },
      { $set: nextSessionPatch },
    );

    const updatedSession = normalizeMongoRecord(await RecordingSession.findOne({
      id: sessionId,
    }).lean());

    if (!updatedSession) {
      throw createHttpError(
        404,
        'There is no active room recording session to stop.',
        'RECORDING_SESSION_NOT_FOUND',
      );
    }

    logMongoWriteSuccess({
      operationName,
      model: RecordingSession,
      result: {
        updateResult,
        session: updatedSession,
      },
    });

    return updatedSession;
  } catch (error) {
    if (error?.code === 'RECORDING_SESSION_NOT_FOUND') {
      throw error;
    }

    logMongoWriteFailure({
      operationName,
      model: RecordingSession,
      incomingPayload,
      validatedPayload: nextSessionPatch,
      error,
    });
    throw toRecordingPersistenceError(error, {
      message: 'Unable to stop the room recording session.',
      code: 'RECORDING_SESSION_STOP_FAILED',
    });
  }
}

async function insertRecordingMetadata({
  roomId,
  roomCode,
  recordedBy,
  recordedByName,
  publicUrl,
  filePath,
  fileName,
  fileSize,
}) {
  const incomingPayload = {
    roomId,
    roomCode,
    recordedBy,
    recordedByName,
    publicUrl,
    filePath,
    fileName,
    fileSize,
  };
  const validatedPayload = {
    room_id: roomId,
    room_code: roomCode ?? null,
    recorded_by: recordedBy,
    recorded_by_name: recordedByName ?? null,
    file_url: publicUrl,
    file_path: filePath,
    file_name: fileName,
    file_size: fileSize,
  };
  const operationName = 'recording.create';

  logMongoWriteStart({
    operationName,
    model: Recording,
    incomingPayload,
    validatedPayload,
  });

  try {
    ensureMongoWriteReady(operationName);
    const data = normalizeMongoRecord(await Recording.create(validatedPayload));
    logMongoWriteSuccess({
      operationName,
      model: Recording,
      result: data,
    });
    return data;
  } catch (error) {
    logMongoWriteFailure({
      operationName,
      model: Recording,
      incomingPayload,
      validatedPayload,
      error,
    });
    throw toRecordingPersistenceError(error, {
      message: 'Unable to save recording metadata.',
      code: 'RECORDING_METADATA_FAILED',
    });
  }
}

export async function listRoomRecordings(roomCode, { clientUserId = null } = {}) {
  const room = clientUserId
    ? (await getRecordingParticipantSession({
        roomCode,
        clientUserId,
      })).room
    : await getRoomRecordByCode(roomCode);

  try {
    const data = normalizeMongoRecords(await Recording.find({
      room_id: room.id,
    })
      .sort({ created_at: -1 })
      .lean());
    const recordingsWithUsers = await attachUsersToRecordings(data);

    return recordingsWithUsers.map(toPublicRecording);
  } catch (error) {
    throw createHttpError(500, 'Unable to load room recordings.', 'RECORDING_LOOKUP_FAILED', {
      detail: error.message,
    });
  }
}

function assertRecordingSessionModerator(participant) {
  const role = participant?.role ?? (participant?.is_host ? 'host' : 'participant');

  if (!['host', 'cohost'].includes(role)) {
    throw createHttpError(
      403,
      'Only the host or a co-host can control room recording sessions.',
      'FORBIDDEN',
    );
  }
}

async function toPublicSession(recordingSession) {
  if (!recordingSession) {
    return null;
  }

  const [startedByUser, stoppedByUser] = await Promise.all([
    recordingSession.started_by ? getMeetingUserById(recordingSession.started_by).catch(() => null) : null,
    recordingSession.stopped_by ? getMeetingUserById(recordingSession.stopped_by).catch(() => null) : null,
  ]);

  return toPublicRecordingSession(recordingSession, {
    startedByUserId: startedByUser?.client_user_id ?? null,
    startedByUserName: startedByUser?.display_name ?? null,
    stoppedByUserId: stoppedByUser?.client_user_id ?? null,
    stoppedByUserName: stoppedByUser?.display_name ?? null,
  });
}

async function getActiveRoomRecordingSessionRecord(roomId) {
  try {
    return normalizeMongoRecord(await RecordingSession.findOne({
      room_id: roomId,
      status: 'active',
    })
      .sort({ started_at: -1 })
      .lean());
  } catch (error) {
    throw createHttpError(
      500,
      'Unable to load the active recording session.',
      'RECORDING_SESSION_LOOKUP_FAILED',
      { detail: error.message },
    );
  }
}

export async function getActiveRoomRecordingSession(roomCode) {
  const room = await getRoomRecordByCode(roomCode);
  return toPublicSession(await getActiveRoomRecordingSessionRecord(room.id));
}

export async function listRoomRecordingSessions({ roomCode, clientUserId }) {
  const { room } = await getRecordingParticipantSession({
    roomCode,
    clientUserId,
  });

  try {
    const data = normalizeMongoRecords(await RecordingSession.find({
      room_id: room.id,
    })
      .sort({ started_at: -1 })
      .lean());

    return Promise.all(data.map((session) => toPublicSession(session)));
  } catch (error) {
    throw createHttpError(
      500,
      'Unable to load room recording sessions.',
      'RECORDING_SESSION_LOOKUP_FAILED',
      { detail: error.message },
    );
  }
}

export async function startRoomRecordingSession({ roomCode, clientUserId }) {
  const { room, meetingUser, participant } = await getRecordingParticipantSession({
    roomCode,
    clientUserId,
  });
  assertRecordingSessionModerator(participant);

  const activeSession = await getActiveRoomRecordingSessionRecord(room.id);

  if (activeSession) {
    return toPublicSession(activeSession);
  }

  const nextSession = await createRecordingSessionRecord({
    roomId: room.id,
    startedBy: meetingUser.id,
    provider: env.recordingProvider,
  });

  await createMeetingEvent({
    roomId: room.id,
    actorUserId: meetingUser.id,
    eventType: 'room_recording_started',
    payload: {
      provider: nextSession.provider,
      recordingSessionId: nextSession.id,
    },
  });

  return toPublicSession(nextSession);
}

export async function stopRoomRecordingSession({ roomCode, clientUserId }) {
  const { room, meetingUser, participant } = await getRecordingParticipantSession({
    roomCode,
    clientUserId,
  });
  assertRecordingSessionModerator(participant);

  const activeSession = await getActiveRoomRecordingSessionRecord(room.id);

  if (!activeSession) {
    throw createHttpError(
      404,
      'There is no active room recording session to stop.',
      'RECORDING_SESSION_NOT_FOUND',
    );
  }

  const nextSession = await stopRecordingSessionRecord({
    sessionId: activeSession.id,
    stoppedBy: meetingUser.id,
  });

  await createMeetingEvent({
    roomId: room.id,
    actorUserId: meetingUser.id,
    eventType: 'room_recording_stopped',
    payload: {
      provider: nextSession.provider,
      recordingSessionId: nextSession.id,
      stoppedAt: nextSession.stopped_at,
    },
  });

  return toPublicSession(nextSession);
}

export async function uploadRoomRecording({
  roomCode,
  clientUserId,
  fileBuffer,
  fileName,
  fileSize,
  mimeType,
}) {
  if (!fileBuffer || fileBuffer.length === 0) {
    throw createHttpError(400, 'Recording file is required.', 'INVALID_RECORDING_FILE');
  }

  const { room, meetingUser } = await getRecordingParticipantSession({
    roomCode,
    clientUserId,
  });
  const safeFileName = sanitizeFileName(fileName);
  const filePath = `${room.room_code}/${randomUUID()}-${safeFileName}`;

  await ensureRecordingsBucketReady();

  try {
    await uploadLocalObject({
      bucketName: env.recordingsBucket,
      filePath,
      fileBuffer,
      contentType: mimeType || 'video/webm',
    });
  } catch (error) {
    throw createHttpError(500, 'Unable to upload the recording file.', 'RECORDING_UPLOAD_FAILED', {
      detail: error.message,
    });
  }

  const publicUrl = buildLocalPublicUrl({
    bucketName: env.recordingsBucket,
    filePath,
  });

  const data = await insertRecordingMetadata({
    roomId: room.id,
    roomCode: room.room_code,
    recordedBy: meetingUser.id,
    recordedByName: meetingUser.display_name ?? null,
    publicUrl,
    filePath,
    fileName: safeFileName,
    fileSize,
  });

  await createMeetingEvent({
    roomId: room.id,
    actorUserId: meetingUser.id,
    targetUserId: meetingUser.id,
    eventType: 'recording_uploaded',
    payload: {
      roomCode: room.room_code,
      recordingId: data.id,
      fileName: data.file_name ?? null,
      fileUrl: data.file_url ?? null,
      filePath: data.file_path ?? null,
      fileSize: data.file_size ?? null,
    },
  }).catch((eventError) => {
    console.warn('[mongo] failed to persist recording_uploaded meeting event', {
      roomId: room.id,
      roomCode: room.room_code,
      actorUserId: meetingUser.id,
      recordingId: data.id,
      detail: eventError?.message ?? null,
    });
  });

  console.log('[mongo] recording saved:', data);

  return toPublicRecording({
    ...data,
    user: meetingUser,
  });
}
