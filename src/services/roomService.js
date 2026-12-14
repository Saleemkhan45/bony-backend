import env from '../config/env.js';
import Room from '../models/Room.js';
import RoomParticipant from '../models/RoomParticipant.js';
import { createMeetingEvent, listMeetingEventsByRoomId } from './meetingEventService.js';
import {
  getMeetingUserByClientUserId,
  getMeetingUserById,
  upsertMeetingUser,
} from './userService.js';
import { createHttpError } from '../utils/httpError.js';
import { normalizeMongoRecord, normalizeMongoRecords } from '../utils/mongoNormalize.js';
import { toPublicParticipant, toPublicRoom } from '../utils/meetingMappers.js';
import { generateRoomCode } from '../utils/generateRoomCode.js';
import {
  isValidRoomCode,
  normalizeDisplayName,
  normalizeRoomCode,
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

function compactRecord(record) {
  return Object.fromEntries(
    Object.entries(record).filter(([, value]) => value !== undefined),
  );
}

function normalizeParticipantRecord(participant) {
  if (!participant) {
    return null;
  }

  return {
    ...participant,
    admission_status: participant.admission_status ?? 'admitted',
    admitted_at: participant.admitted_at ?? participant.joined_at ?? null,
    denied_at: participant.denied_at ?? null,
    role: participant.role ?? (participant.is_host ? 'host' : 'participant'),
    hand_raised: participant.hand_raised ?? false,
    hand_raised_at: participant.hand_raised_at ?? null,
    is_presenting: participant.is_presenting ?? false,
    display_name_snapshot:
      participant.display_name_snapshot ??
      participant.user?.display_name ??
      participant.user_name ??
      'Participant',
  };
}

function toParticipantPersistenceError(error, {
  statusCode = 500,
  message = 'Unable to persist participant state.',
  code = 'PARTICIPANT_PERSISTENCE_FAILED',
} = {}) {
  if (error?.code === 'MONGO_NOT_CONNECTED') {
    return createHttpError(
      503,
      'MongoDB is not connected. Participant data was not saved.',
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
      'Participant payload failed MongoDB validation.',
      'PARTICIPANT_VALIDATION_FAILED',
      {
        detail: error.message,
        validationErrors: getMongoValidationErrors(error),
      },
    );
  }

  if (isMongoDuplicateKeyError(error)) {
    return createHttpError(
      409,
      'A conflicting participant record already exists.',
      'PARTICIPANT_DUPLICATE_KEY',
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

function buildRoomTitle(title, roomCode) {
  const normalizedTitle = normalizeDisplayName(title);

  if (normalizedTitle) {
    return normalizedTitle;
  }

  return `Meeting ${roomCode}`;
}

function extractRoomSettings(room) {
  return {
    isLocked: room.is_locked ?? false,
    waitingRoomEnabled: room.waiting_room_enabled ?? false,
    chatEnabled: room.chat_enabled ?? true,
    raiseHandEnabled: room.raise_hand_enabled ?? true,
    screenShareEnabled: room.screen_share_enabled ?? true,
  };
}

function resolveParticipantRole(participant, room) {
  if (!participant) {
    return 'participant';
  }

  if (participant.role) {
    return participant.role;
  }

  return participant.is_host || participant.user_id === room.host_user_id ? 'host' : 'participant';
}

function buildRoleLabel(role) {
  if (role === 'host') {
    return 'host';
  }

  if (role === 'cohost') {
    return 'cohost';
  }

  return 'participant';
}

function isModeratorRole(role) {
  return ['host', 'cohost'].includes(role);
}

function assertModeratorAccess(participant, room) {
  const role = resolveParticipantRole(participant, room);

  if (!isModeratorRole(role)) {
    throw createHttpError(
      403,
      'Only the host or a co-host can manage this room.',
      'FORBIDDEN',
    );
  }

  return role;
}

function assertHostAccess(participant, room) {
  const role = resolveParticipantRole(participant, room);

  if (role !== 'host') {
    throw createHttpError(403, 'Only the host can change participant roles.', 'FORBIDDEN');
  }

  return role;
}

async function fetchRoomByCode(roomCode, { requireActive = false } = {}) {
  const normalizedRoomCode = normalizeRoomCode(roomCode);

  if (!isValidRoomCode(normalizedRoomCode)) {
    throw createHttpError(400, 'Meeting ID format is invalid.', 'INVALID_ROOM_CODE');
  }

  let data;

  try {
    data = normalizeMongoRecord(await Room.findOne({
      room_code: normalizedRoomCode,
    }).lean());
  } catch (error) {
    throw createHttpError(500, 'Unable to load the meeting room.', 'ROOM_LOOKUP_FAILED', {
      detail: error.message,
    });
  }

  if (!data) {
    throw createHttpError(404, 'Meeting room was not found.', 'ROOM_NOT_FOUND');
  }

  if (requireActive && data.is_active === false) {
    throw createHttpError(409, 'This meeting is no longer active.', 'ROOM_INACTIVE');
  }

  return data;
}

export async function getRoomRecordByCode(roomCode, options) {
  return fetchRoomByCode(roomCode, options);
}

async function listParticipantRows(roomId, { admissionStatus = null, includeLeft = false } = {}) {
  const filter = {
    room_id: roomId,
  };

  if (!includeLeft) {
    filter.left_at = null;
  }

  if (admissionStatus) {
    filter.admission_status = admissionStatus;
  }

  let participants;

  try {
    participants = normalizeMongoRecords(await RoomParticipant.find(filter)
      .sort({ joined_at: 1 })
      .lean())
      .map((participant) => normalizeParticipantRecord(participant));
  } catch (error) {
    throw createHttpError(500, 'Unable to load room participants.', 'PARTICIPANT_LOOKUP_FAILED', {
      detail: error.message,
    });
  }

  return participants;
}

async function listActiveParticipantRows(roomId) {
  return listParticipantRows(roomId, {
    admissionStatus: 'admitted',
  });
}

async function getParticipantRow(roomId, userId, { includeLeft = false } = {}) {
  const filter = {
    room_id: roomId,
    user_id: userId,
  };

  if (!includeLeft) {
    filter.left_at = null;
  }

  let data;

  try {
    data = normalizeMongoRecord(await RoomParticipant.findOne(filter)
      .sort({ joined_at: -1 })
      .lean());
  } catch (error) {
    throw createHttpError(
      500,
      'Unable to load the participant session.',
      'PARTICIPANT_LOOKUP_FAILED',
      { detail: error.message },
    );
  }

  return normalizeParticipantRecord(data ?? null);
}

async function updateRoomRecord(roomId, updates) {
  let data;

  try {
    data = normalizeMongoRecord(await Room.findOneAndUpdate(
      { id: roomId },
      { $set: updates },
      { new: true },
    ).lean());
  } catch (error) {
    throw createHttpError(500, 'Unable to update the room.', 'ROOM_UPDATE_FAILED', {
      detail: error.message,
    });
  }

  if (!data) {
    throw createHttpError(404, 'Unable to update the room.', 'ROOM_UPDATE_FAILED');
  }

  console.info('[mongo] room saved', {
    mode: 'update',
    room: data,
  });

  return data;
}

async function updateParticipantRecord(participantId, updates) {
  const operationName = 'participant.update';
  const incomingPayload = {
    participantId,
    updates,
  };
  const validatedPayload = updates;
  let data;

  logMongoWriteStart({
    operationName,
    model: RoomParticipant,
    incomingPayload,
    validatedPayload,
  });

  try {
    ensureMongoWriteReady(operationName);
    data = normalizeMongoRecord(await RoomParticipant.findOneAndUpdate(
      { id: participantId },
      { $set: updates },
      { new: true },
    ).lean());
  } catch (error) {
    logMongoWriteFailure({
      operationName,
      model: RoomParticipant,
      incomingPayload,
      validatedPayload,
      error,
    });
    throw toParticipantPersistenceError(error, {
      message: 'Unable to update the participant.',
      code: 'PARTICIPANT_UPDATE_FAILED',
    });
  }

  if (!data) {
    throw createHttpError(404, 'Unable to update the participant.', 'PARTICIPANT_UPDATE_FAILED');
  }

  logMongoWriteSuccess({
    operationName,
    model: RoomParticipant,
    result: data,
  });

  console.log('[mongo] participant updated:', data);

  return normalizeParticipantRecord(data);
}

async function updateRoomEndedStateIfEmpty(room) {
  const activeParticipants = await listActiveParticipantRows(room.id);

  if (activeParticipants.length > 0) {
    return activeParticipants;
  }

  try {
    await updateRoomRecord(room.id, {
      is_active: false,
      presenter_user_id: null,
      spotlight_user_id: null,
      ended_at: new Date().toISOString(),
    });
  } catch (error) {
    throw error;
  }

  return [];
}

async function getHostClientUserId(hostUserId) {
  const hostUser = await getMeetingUserById(hostUserId);

  return hostUser.client_user_id;
}

async function getClientUserIdByAppUserId(appUserId) {
  if (!appUserId) {
    return null;
  }

  const user = await getMeetingUserById(appUserId);
  return user?.client_user_id ?? null;
}

async function buildPublicRoomWithStage(room) {
  const [hostUserId, presenterUserId, spotlightUserId] = await Promise.all([
    getClientUserIdByAppUserId(room.host_user_id),
    getClientUserIdByAppUserId(room.presenter_user_id),
    getClientUserIdByAppUserId(room.spotlight_user_id),
  ]);

  return {
    room: toPublicRoom(room, {
      hostUserId,
      presenterUserId,
      spotlightUserId,
    }),
    hostUserId,
    presenterUserId,
    spotlightUserId,
  };
}

async function buildParticipantSummary(room, participants) {
  const normalizedParticipants = await Promise.all(
    participants.map(async (participant) => {
      if (!participant?.user_id || participant?.user?.client_user_id) {
        return participant;
      }

      const meetingUser = await getMeetingUserById(participant.user_id).catch(() => null);

      if (!meetingUser) {
        return participant;
      }

      return {
        ...participant,
        user: meetingUser,
      };
    }),
  );

  return normalizedParticipants.map((participant) =>
    toPublicParticipant(participant, room.host_user_id),
  );
}

async function toPublicParticipantWithUser(room, participant) {
  const [publicParticipant] = await buildParticipantSummary(room, [participant]);
  return publicParticipant ?? toPublicParticipant(participant, room.host_user_id);
}

async function buildRequesterContext(room, clientUserId, { allowMissing = true } = {}) {
  if (!clientUserId) {
    return {
      meetingUser: null,
      participant: null,
      role: 'participant',
      admissionStatus: null,
    };
  }

  const meetingUser = await getMeetingUserByClientUserId(clientUserId).catch(() => null);

  if (!meetingUser) {
    if (allowMissing) {
      return {
        meetingUser: null,
        participant: null,
        role: 'participant',
        admissionStatus: null,
      };
    }

    throw createHttpError(404, 'Meeting user was not found.', 'USER_NOT_FOUND');
  }

  const participant = await getParticipantRow(room.id, meetingUser.id);

  if (!participant && !allowMissing) {
    throw createHttpError(404, 'Participant was not found in the room.', 'PARTICIPANT_NOT_FOUND');
  }

  return {
    meetingUser,
    participant,
    role: buildRoleLabel(resolveParticipantRole(participant, room)),
    admissionStatus: participant?.admission_status ?? null,
  };
}

async function generateUniqueRoomCode(maxAttempts = 20) {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const roomCode = generateRoomCode();

    let data;

    try {
      data = normalizeMongoRecord(await Room.findOne({
        room_code: roomCode,
      }).select({ id: 1, _id: 0 }).lean());
    } catch (error) {
      throw createHttpError(500, 'Unable to check room code uniqueness.', 'ROOM_CODE_CHECK_FAILED', {
        detail: error.message,
      });
    }

    if (!data) {
      return roomCode;
    }
  }

  throw createHttpError(500, 'Unable to allocate a unique meeting ID.', 'ROOM_CODE_EXHAUSTED');
}

export async function createRoom({ title, hostClientUserId, hostUserName, hostEmail, hostAvatarUrl }) {
  // The host record and a free room code don't depend on each other: fetch both at once.
  const [hostUser, roomCode] = await Promise.all([
    upsertMeetingUser({
      clientUserId: hostClientUserId,
      displayName: hostUserName,
      email: hostEmail,
      avatarUrl: hostAvatarUrl,
    }),
    generateUniqueRoomCode(),
  ]);

  let data;

  try {
    data = normalizeMongoRecord(await Room.create({
      room_code: roomCode,
      title: buildRoomTitle(title, roomCode),
      host_user_id: hostUser.id,
      waiting_room_enabled: env.waitingRoomDefaultEnabled,
      is_active: true,
    }));
  } catch (error) {
    throw createHttpError(500, 'Unable to create the meeting room.', 'ROOM_CREATE_FAILED', {
      detail: error.message,
    });
  }

  // History log entry: written in the background so the host isn't kept waiting for it.
  void createMeetingEvent({
    roomId: data.id,
    actorUserId: hostUser.id,
    eventType: 'room_created',
    payload: {
      roomCode,
      title: data.title,
    },
  }).catch(() => null);
  console.log('[mongo] room saved:', data);

  const publicRoom = await buildPublicRoomWithStage(data);

  return {
    room: publicRoom.room,
    hostUser,
    hostUserId: publicRoom.hostUserId,
  };
}

export async function getRoomDetails({ roomCode, clientUserId = null, requireActive = false } = {}) {
  const room = await fetchRoomByCode(roomCode, { requireActive });
  const [publicRoom, requesterContext] = await Promise.all([
    buildPublicRoomWithStage(room),
    buildRequesterContext(room, clientUserId),
  ]);

  return {
    room: publicRoom.room,
    hostUserId: publicRoom.hostUserId,
    presenterUserId: publicRoom.presenterUserId,
    spotlightUserId: publicRoom.spotlightUserId,
    currentRole: requesterContext.role,
    admissionStatus: requesterContext.admissionStatus,
    isRoomLocked: publicRoom.room.isLocked,
    roomSettings: extractRoomSettings(room),
  };
}

export async function getRoomBootstrap({ roomCode, clientUserId = null }) {
  const room = await fetchRoomByCode(roomCode);
  const [activeParticipants, publicRoom, requesterContext] = await Promise.all([
    listActiveParticipantRows(room.id),
    buildPublicRoomWithStage(room),
    buildRequesterContext(room, clientUserId),
  ]);
  const isModerator = isModeratorRole(requesterContext.role);
  const [waitingParticipants, meetingEvents] = await Promise.all([
    isModerator ? listParticipantRows(room.id, { admissionStatus: 'waiting' }) : [],
    requesterContext.admissionStatus === 'admitted' || isModerator ? listMeetingEventsByRoomId(room.id) : [],
  ]);
  const [participantSummary, waitingSummary] = await Promise.all([
    buildParticipantSummary(room, activeParticipants),
    buildParticipantSummary(room, waitingParticipants),
  ]);

  return {
    room: publicRoom.room,
    hostUserId: publicRoom.hostUserId,
    presenterUserId: publicRoom.presenterUserId,
    spotlightUserId: publicRoom.spotlightUserId,
    participants: participantSummary,
    waitingParticipants: waitingSummary,
    meetingEvents,
    currentRole: requesterContext.role,
    admissionStatus: requesterContext.admissionStatus,
    isRoomLocked: publicRoom.room.isLocked,
    roomSettings: extractRoomSettings(room),
  };
}

export async function listActiveParticipantsByRoomCode(roomCode) {
  const { room, hostUserId, participants } = await getRoomBootstrap({ roomCode });

  return {
    room,
    hostUserId,
    participants,
  };
}

export async function joinRoomParticipant({
  roomCode,
  clientUserId,
  userName,
  socketId,
  email,
  avatarUrl,
  maxParticipants = env.maxParticipants,
}) {
  let [room, meetingUser] = await Promise.all([
    fetchRoomByCode(roomCode),
    upsertMeetingUser({
      clientUserId,
      displayName: userName,
      email,
      avatarUrl,
    }),
  ]);

  if (room.is_active === false) {
    room = await updateRoomRecord(room.id, {
      is_active: true,
      ended_at: null,
    });

    void createMeetingEvent({
      roomId: room.id,
      actorUserId: meetingUser.id,
      eventType: 'room_reopened',
      payload: {
        roomCode: room.room_code,
      },
    }).catch(() => null);
  }

  const [activeParticipants, existingParticipant] = await Promise.all([
    listActiveParticipantRows(room.id),
    getParticipantRow(room.id, meetingUser.id),
  ]);
  const isHost = room.host_user_id === meetingUser.id;
  const admissionStatus =
    existingParticipant?.admission_status === 'admitted'
      ? 'admitted'
      : existingParticipant?.admission_status === 'waiting'
        ? 'waiting'
        : isHost
          ? 'admitted'
          : room.waiting_room_enabled
            ? 'waiting'
            : 'admitted';

  if (room.is_locked && !isHost && existingParticipant?.admission_status !== 'admitted') {
    throw createHttpError(423, 'This meeting room is locked by the host.', 'ROOM_LOCKED');
  }

  if (
    (!existingParticipant || existingParticipant.admission_status !== 'admitted') &&
    admissionStatus === 'admitted' &&
    activeParticipants.length >= maxParticipants
  ) {
    throw createHttpError(409, 'The meeting room is full.', 'ROOM_FULL', {
      roomCode: room.room_code,
      participants: await buildParticipantSummary(room, activeParticipants),
      maxParticipants,
    });
  }

  let participantRecord = existingParticipant ?? null;
  const nextParticipantState = compactRecord({
    socket_id: socketId ?? existingParticipant?.socket_id ?? null,
    display_name_snapshot: normalizeDisplayName(userName) || meetingUser.display_name,
    is_host: isHost,
    role: isHost ? 'host' : existingParticipant?.role ?? 'participant',
    admission_status: admissionStatus,
    admitted_at:
      admissionStatus === 'admitted'
        ? existingParticipant?.admitted_at ?? new Date().toISOString()
        : null,
    denied_at: null,
  });

  if (participantRecord) {
    participantRecord = await updateParticipantRecord(participantRecord.id, {
      ...nextParticipantState,
      left_at: null,
      hand_raised: admissionStatus === 'admitted' ? participantRecord.hand_raised : false,
      hand_raised_at: admissionStatus === 'admitted' ? participantRecord.hand_raised_at : null,
      is_presenting: admissionStatus === 'admitted' ? participantRecord.is_presenting : false,
    });
  } else {
    const incomingPayload = {
      roomCode,
      clientUserId,
      userName,
      socketId,
      email,
      avatarUrl,
    };
    const validatedPayload = {
      room_id: room.id,
      room_code: room.room_code ?? null,
      user_id: meetingUser.id,
      client_user_id: meetingUser.client_user_id ?? clientUserId ?? null,
      email: meetingUser.email ?? email ?? null,
      avatar_url: meetingUser.avatar_url ?? avatarUrl ?? null,
      ...nextParticipantState,
      mic_enabled: true,
      camera_enabled: true,
      hand_raised: false,
      hand_raised_at: null,
      is_presenting: false,
    };
    const operationName = 'participant.create';

    logMongoWriteStart({
      operationName,
      model: RoomParticipant,
      incomingPayload,
      validatedPayload,
    });

    try {
      ensureMongoWriteReady(operationName);
      const data = normalizeMongoRecord(await RoomParticipant.create(validatedPayload));
      logMongoWriteSuccess({
        operationName,
        model: RoomParticipant,
        result: data,
      });

      participantRecord = normalizeParticipantRecord(data);
      console.log('[mongo] participant saved:', participantRecord);
    } catch (error) {
      logMongoWriteFailure({
        operationName,
        model: RoomParticipant,
        incomingPayload,
        validatedPayload,
        error,
      });

      if (isMongoDuplicateKeyError(error)) {
        const duplicateParticipant = await getParticipantRow(room.id, meetingUser.id);

        if (!duplicateParticipant) {
          throw createHttpError(
            409,
            'This participant is already joining the meeting. Please try again.',
            'PARTICIPANT_JOIN_CONFLICT',
          );
        }

        participantRecord = duplicateParticipant;
      } else {
        throw toParticipantPersistenceError(error, {
          message: 'Unable to add the participant to the room.',
          code: 'PARTICIPANT_CREATE_FAILED',
        });
      }
    }
  }

  const [participants, waitingParticipants, refreshedRoom] = await Promise.all([
    listActiveParticipantRows(room.id),
    listParticipantRows(room.id, { admissionStatus: 'waiting' }),
    fetchRoomByCode(roomCode),
  ]);
  const [publicRoom, [publicParticipant], participantSummary, waitingSummary] = await Promise.all([
    buildPublicRoomWithStage(refreshedRoom),
    buildParticipantSummary(room, [participantRecord]),
    buildParticipantSummary(room, participants),
    buildParticipantSummary(room, waitingParticipants),
  ]);

  if (!existingParticipant) {
    void createMeetingEvent({
      roomId: room.id,
      actorUserId: meetingUser.id,
      eventType: admissionStatus === 'waiting' ? 'participant_waiting' : 'participant_joined',
      payload: {
        roomCode: room.room_code,
      },
    }).catch(() => null);
  }

  return {
    room: publicRoom.room,
    hostUserId: publicRoom.hostUserId,
    presenterUserId: publicRoom.presenterUserId,
    spotlightUserId: publicRoom.spotlightUserId,
    participant: publicParticipant ?? toPublicParticipant(participantRecord, room.host_user_id),
    participants: participantSummary,
    waitingParticipants: waitingSummary,
    role: buildRoleLabel(resolveParticipantRole(participantRecord, room)),
    currentRole: buildRoleLabel(resolveParticipantRole(participantRecord, room)),
    admissionStatus,
    roomSettings: extractRoomSettings(refreshedRoom),
  };
}

export async function joinRoomByCode({
  roomCode,
  clientUserId,
  userName,
  email,
  avatarUrl,
}) {
  return joinRoomParticipant({
    roomCode,
    clientUserId,
    userName,
    email,
    avatarUrl,
  });
}

export async function getRoomParticipantSession({ roomCode, clientUserId, allowWaiting = false }) {
  const room = await fetchRoomByCode(roomCode);
  const meetingUser = await getMeetingUserByClientUserId(clientUserId);
  const participant = await getParticipantRow(room.id, meetingUser.id);

  if (!participant) {
    throw createHttpError(404, 'Participant was not found in the room.', 'PARTICIPANT_NOT_FOUND');
  }

  if (!allowWaiting && participant.admission_status !== 'admitted') {
    throw createHttpError(403, 'You are not admitted to this meeting room yet.', 'WAITING_ROOM_PENDING', {
      admissionStatus: participant.admission_status,
    });
  }

  return {
    room,
    meetingUser,
    participant,
    role: buildRoleLabel(resolveParticipantRole(participant, room)),
    admissionStatus: participant.admission_status ?? 'admitted',
  };
}

export async function updateParticipantState({ roomCode, clientUserId, updates }) {
  const { room, participant } = await getRoomParticipantSession({
    roomCode,
    clientUserId,
  });

  const nextUpdates = {};

  if (typeof updates.micEnabled === 'boolean') {
    nextUpdates.mic_enabled = updates.micEnabled;
  }

  if (typeof updates.cameraEnabled === 'boolean') {
    nextUpdates.camera_enabled = updates.cameraEnabled;
  }

  if (typeof updates.handRaised === 'boolean') {
    if (updates.handRaised && room.raise_hand_enabled === false) {
      throw createHttpError(
        409,
        'The host has disabled raised hands for this meeting.',
        'RAISE_HAND_DISABLED',
      );
    }

    nextUpdates.hand_raised = updates.handRaised;
    nextUpdates.hand_raised_at = updates.handRaised ? new Date().toISOString() : null;
  }

  if (typeof updates.isPresenting === 'boolean') {
    if (updates.isPresenting && room.screen_share_enabled === false) {
      throw createHttpError(
        409,
        'The host has disabled screen sharing for this meeting.',
        'SCREEN_SHARE_DISABLED',
      );
    }

    nextUpdates.is_presenting = updates.isPresenting;
  }

  const data = await updateParticipantRecord(participant.id, nextUpdates);

  return {
    room,
    hostUserId: await getHostClientUserId(room.host_user_id),
    participant: await toPublicParticipantWithUser(room, data),
  };
}

export async function leaveRoomParticipant({ roomCode, clientUserId }) {
  const { room, participant } = await getRoomParticipantSession({
    roomCode,
    clientUserId,
    allowWaiting: true,
  });

  const data = await updateParticipantRecord(participant.id, {
    left_at: new Date().toISOString(),
    socket_id: null,
    hand_raised: false,
    hand_raised_at: null,
    is_presenting: false,
  });

  if (room.presenter_user_id === participant.user_id || room.spotlight_user_id === participant.user_id) {
    const stageUpdates = {};

    if (room.presenter_user_id === participant.user_id) {
      stageUpdates.presenter_user_id = null;
    }

    if (room.spotlight_user_id === participant.user_id) {
      stageUpdates.spotlight_user_id = null;
    }

    if (Object.keys(stageUpdates).length > 0) {
      await updateRoomRecord(room.id, stageUpdates);
    }
  }

  const remainingParticipants =
    participant.admission_status === 'admitted'
      ? await updateRoomEndedStateIfEmpty(room)
      : await listActiveParticipantRows(room.id);
  const latestRoom = await fetchRoomByCode(roomCode);
  const publicRoom = await buildPublicRoomWithStage(latestRoom);

  return {
    room: publicRoom.room,
    hostUserId: publicRoom.hostUserId,
    presenterUserId: publicRoom.presenterUserId,
    spotlightUserId: publicRoom.spotlightUserId,
    participant: await toPublicParticipantWithUser(room, data),
    participants: await buildParticipantSummary(room, remainingParticipants),
  };
}

export async function kickRoomParticipant({ roomCode, targetClientUserId }) {
  return leaveRoomParticipant({
    roomCode,
    clientUserId: targetClientUserId,
  });
}

export async function setParticipantPresentingState({ roomCode, clientUserId, isPresenting }) {
  const { room, meetingUser, participant } = await getRoomParticipantSession({
    roomCode,
    clientUserId,
  });

  if (isPresenting && room.screen_share_enabled === false) {
    throw createHttpError(
      409,
      'The host has disabled screen sharing for this meeting.',
      'SCREEN_SHARE_DISABLED',
    );
  }

  const roomUpdates = {
    presenter_user_id: isPresenting ? meetingUser.id : null,
  };

  if (!isPresenting && room.spotlight_user_id === meetingUser.id) {
    roomUpdates.spotlight_user_id = null;
  }

  await updateRoomRecord(room.id, roomUpdates);

  const resetOperationName = 'participant.bulk-reset-presenter';
  const resetIncomingPayload = {
    roomCode,
    roomId: room.id,
    actorClientUserId: clientUserId,
    isPresenting,
  };
  const resetValidatedPayload = {
    filter: {
      room_id: room.id,
      left_at: null,
    },
    patch: {
      is_presenting: false,
    },
  };
  logMongoWriteStart({
    operationName: resetOperationName,
    model: RoomParticipant,
    incomingPayload: resetIncomingPayload,
    validatedPayload: resetValidatedPayload,
  });

  try {
    ensureMongoWriteReady(resetOperationName);
    const updateResult = await RoomParticipant.updateMany(
      {
        room_id: room.id,
        left_at: null,
      },
      {
        $set: {
          is_presenting: false,
        },
      },
    );
    logMongoWriteSuccess({
      operationName: resetOperationName,
      model: RoomParticipant,
      result: {
        updateResult,
      },
    });
  } catch (error) {
    logMongoWriteFailure({
      operationName: resetOperationName,
      model: RoomParticipant,
      incomingPayload: resetIncomingPayload,
      validatedPayload: resetValidatedPayload,
      error,
    });
    throw toParticipantPersistenceError(error, {
      message: 'Unable to reset active presenters.',
      code: 'PARTICIPANT_UPDATE_FAILED',
    });
  }

  if (isPresenting) {
    const setPresenterOperationName = 'participant.update.presenter';
    const setPresenterIncomingPayload = {
      roomCode,
      roomId: room.id,
      participantId: participant.id,
      actorClientUserId: clientUserId,
    };
    const setPresenterValidatedPayload = {
      filter: {
        id: participant.id,
      },
      patch: {
        is_presenting: true,
      },
    };
    logMongoWriteStart({
      operationName: setPresenterOperationName,
      model: RoomParticipant,
      incomingPayload: setPresenterIncomingPayload,
      validatedPayload: setPresenterValidatedPayload,
    });

    try {
      ensureMongoWriteReady(setPresenterOperationName);
      const updateResult = await RoomParticipant.updateOne(
        { id: participant.id },
        {
          $set: {
            is_presenting: true,
          },
        },
      );
      logMongoWriteSuccess({
        operationName: setPresenterOperationName,
        model: RoomParticipant,
        result: {
          updateResult,
        },
      });
    } catch (error) {
      logMongoWriteFailure({
        operationName: setPresenterOperationName,
        model: RoomParticipant,
        incomingPayload: setPresenterIncomingPayload,
        validatedPayload: setPresenterValidatedPayload,
        error,
      });
      throw toParticipantPersistenceError(error, {
        message: 'Unable to update the presenter.',
        code: 'PARTICIPANT_UPDATE_FAILED',
      });
    }
  }

  const latestRoom = await fetchRoomByCode(roomCode);
  const activeParticipants = await listActiveParticipantRows(room.id);
  const publicRoom = await buildPublicRoomWithStage(latestRoom);
  const updatedParticipant = activeParticipants.find(
    (activeParticipant) => activeParticipant.user_id === meetingUser.id,
  );

  return {
    room: publicRoom.room,
    hostUserId: publicRoom.hostUserId,
    presenterUserId: publicRoom.presenterUserId,
    spotlightUserId: publicRoom.spotlightUserId,
    participant: updatedParticipant
      ? await toPublicParticipantWithUser(room, updatedParticipant)
      : await toPublicParticipantWithUser(room, participant),
    participants: await buildParticipantSummary(room, activeParticipants),
  };
}

export async function setRoomSpotlightState({ roomCode, targetClientUserId = null }) {
  const room = await fetchRoomByCode(roomCode);
  let spotlightUserId = null;

  if (targetClientUserId) {
    const meetingUser = await getMeetingUserByClientUserId(targetClientUserId);
    const participant = await getParticipantRow(room.id, meetingUser.id);

    if (!participant || participant.admission_status !== 'admitted') {
      throw createHttpError(404, 'Participant was not found in the room.', 'PARTICIPANT_NOT_FOUND');
    }

    spotlightUserId = meetingUser.id;
  }

  await updateRoomRecord(room.id, {
    spotlight_user_id: spotlightUserId,
  });

  const latestRoom = await fetchRoomByCode(roomCode);
  const publicRoom = await buildPublicRoomWithStage(latestRoom);

  return {
    room: publicRoom.room,
    hostUserId: publicRoom.hostUserId,
    presenterUserId: publicRoom.presenterUserId,
    spotlightUserId: publicRoom.spotlightUserId,
  };
}

export async function lowerParticipantHandByHost({ roomCode, targetClientUserId }) {
  return updateParticipantState({
    roomCode,
    clientUserId: targetClientUserId,
    updates: {
      handRaised: false,
    },
  });
}

export async function lowerAllParticipantHands({ roomCode }) {
  const room = await fetchRoomByCode(roomCode);
  const activeParticipants = await listActiveParticipantRows(room.id);
  const raisedParticipants = activeParticipants.filter((participant) => participant.hand_raised);

  if (raisedParticipants.length === 0) {
    return {
      room: (await buildPublicRoomWithStage(room)).room,
      hostUserId: await getHostClientUserId(room.host_user_id),
      participants: [],
      targetUserIds: [],
    };
  }

  const participantIds = raisedParticipants.map((participant) => participant.id);
  const operationName = 'participant.bulk-lower-hands';
  const incomingPayload = {
    roomCode,
    roomId: room.id,
    participantIds,
  };
  const validatedPayload = {
    filter: {
      id: {
        $in: participantIds,
      },
    },
    patch: {
      hand_raised: false,
      hand_raised_at: null,
    },
  };
  logMongoWriteStart({
    operationName,
    model: RoomParticipant,
    incomingPayload,
    validatedPayload,
  });

  try {
    ensureMongoWriteReady(operationName);
    const updateResult = await RoomParticipant.updateMany(
      {
        id: {
          $in: participantIds,
        },
      },
      {
        $set: {
          hand_raised: false,
          hand_raised_at: null,
        },
      },
    );
    logMongoWriteSuccess({
      operationName,
      model: RoomParticipant,
      result: {
        updateResult,
      },
    });
  } catch (error) {
    logMongoWriteFailure({
      operationName,
      model: RoomParticipant,
      incomingPayload,
      validatedPayload,
      error,
    });
    throw toParticipantPersistenceError(error, {
      message: 'Unable to lower all raised hands.',
      code: 'PARTICIPANT_UPDATE_FAILED',
    });
  }

  const nextParticipants = await listActiveParticipantRows(room.id);
  const publicRoom = await buildPublicRoomWithStage(room);

  return {
    room: publicRoom.room,
    hostUserId: publicRoom.hostUserId,
    targetUserIds: raisedParticipants.map((participant) => participant.user?.client_user_id ?? null).filter(Boolean),
    participants: await buildParticipantSummary(room, nextParticipants),
  };
}

export async function listWaitingParticipantsByRoomCode({ roomCode, clientUserId }) {
  const room = await fetchRoomByCode(roomCode);
  const requester = await buildRequesterContext(room, clientUserId, { allowMissing: false });
  assertModeratorAccess(requester.participant, room);
  const waitingParticipants = await listParticipantRows(room.id, {
    admissionStatus: 'waiting',
  });

  return {
    room: (await buildPublicRoomWithStage(room)).room,
    waitingParticipants: await buildParticipantSummary(room, waitingParticipants),
  };
}

export async function getWaitingRoomState({ roomCode, clientUserId }) {
  const room = await fetchRoomByCode(roomCode);
  const meetingUser = await getMeetingUserByClientUserId(clientUserId);
  const participant = await getParticipantRow(room.id, meetingUser.id, {
    includeLeft: true,
  });

  if (!participant) {
    throw createHttpError(404, 'Participant was not found in the waiting room.', 'PARTICIPANT_NOT_FOUND');
  }

  const requester = {
    meetingUser,
    participant,
    role: buildRoleLabel(resolveParticipantRole(participant, room)),
    admissionStatus: participant.admission_status ?? null,
  };
  const waitingParticipants = isModeratorRole(requester.role)
    ? await listParticipantRows(room.id, { admissionStatus: 'waiting' })
    : [];

  return {
    room: (await buildPublicRoomWithStage(room)).room,
    participant: requester.participant
      ? await toPublicParticipantWithUser(room, requester.participant)
      : null,
    currentRole: requester.role,
    admissionStatus: requester.admissionStatus,
    waitingParticipants: await buildParticipantSummary(room, waitingParticipants),
    isRoomLocked: room.is_locked ?? false,
    roomSettings: extractRoomSettings(room),
  };
}

export async function updateRoomSettings({ roomCode, actorClientUserId, settings }) {
  const room = await fetchRoomByCode(roomCode);
  const actor = await buildRequesterContext(room, actorClientUserId, { allowMissing: false });
  assertModeratorAccess(actor.participant, room);

  const nextRoomUpdates = {};

  if (typeof settings.isLocked === 'boolean') {
    nextRoomUpdates.is_locked = settings.isLocked;
  }

  if (typeof settings.waitingRoomEnabled === 'boolean') {
    nextRoomUpdates.waiting_room_enabled = settings.waitingRoomEnabled;
  }

  if (typeof settings.chatEnabled === 'boolean') {
    nextRoomUpdates.chat_enabled = settings.chatEnabled;
  }

  if (typeof settings.raiseHandEnabled === 'boolean') {
    nextRoomUpdates.raise_hand_enabled = settings.raiseHandEnabled;
  }

  if (typeof settings.screenShareEnabled === 'boolean') {
    nextRoomUpdates.screen_share_enabled = settings.screenShareEnabled;
  }

  if (Object.keys(nextRoomUpdates).length === 0) {
    return getRoomDetails({
      roomCode,
      clientUserId: actorClientUserId,
    });
  }

  const updatedRoom = await updateRoomRecord(room.id, nextRoomUpdates);

  await createMeetingEvent({
    roomId: room.id,
    actorUserId: actor.meetingUser.id,
    eventType: 'room_settings_updated',
    payload: extractRoomSettings(updatedRoom),
  }).catch(() => null);

  if (room.waiting_room_enabled !== updatedRoom.waiting_room_enabled) {
    await createMeetingEvent({
      roomId: room.id,
      actorUserId: actor.meetingUser.id,
      eventType: 'waiting_room_updated',
      payload: {
        roomCode: room.room_code,
        waitingRoomEnabled: updatedRoom.waiting_room_enabled ?? false,
      },
    }).catch(() => null);
  }

  const publicRoom = await buildPublicRoomWithStage(updatedRoom);

  return {
    room: publicRoom.room,
    hostUserId: publicRoom.hostUserId,
    presenterUserId: publicRoom.presenterUserId,
    spotlightUserId: publicRoom.spotlightUserId,
    currentRole: actor.role,
    admissionStatus: actor.admissionStatus,
    isRoomLocked: updatedRoom.is_locked ?? false,
    roomSettings: extractRoomSettings(updatedRoom),
  };
}

export async function updateParticipantRole({
  roomCode,
  actorClientUserId,
  targetClientUserId,
  role,
}) {
  if (!['cohost', 'participant'].includes(role)) {
    throw createHttpError(400, 'Unsupported role change requested.', 'INVALID_ROLE');
  }

  const room = await fetchRoomByCode(roomCode);
  const actor = await buildRequesterContext(room, actorClientUserId, { allowMissing: false });
  assertHostAccess(actor.participant, room);

  const targetUser = await getMeetingUserByClientUserId(targetClientUserId);
  const targetParticipant = await getParticipantRow(room.id, targetUser.id);

  if (!targetParticipant) {
    throw createHttpError(404, 'Participant was not found in the room.', 'PARTICIPANT_NOT_FOUND');
  }

  if (targetParticipant.user_id === room.host_user_id) {
    throw createHttpError(409, 'The host role cannot be changed here.', 'INVALID_ROLE_CHANGE');
  }

  const updatedParticipant = await updateParticipantRecord(targetParticipant.id, {
    role,
  });

  await createMeetingEvent({
    roomId: room.id,
    actorUserId: actor.meetingUser.id,
    targetUserId: targetUser.id,
    eventType: role === 'cohost' ? 'participant_promoted_to_cohost' : 'participant_demoted_to_participant',
    payload: {
      role,
    },
  }).catch(() => null);

  return {
    room: (await buildPublicRoomWithStage(room)).room,
    participant: await toPublicParticipantWithUser(room, updatedParticipant),
    currentRole: actor.role,
  };
}

export async function admitWaitingParticipant({
  roomCode,
  actorClientUserId,
  targetClientUserId,
}) {
  const room = await fetchRoomByCode(roomCode);
  const actor = await buildRequesterContext(room, actorClientUserId, { allowMissing: false });
  assertModeratorAccess(actor.participant, room);

  const targetUser = await getMeetingUserByClientUserId(targetClientUserId);
  const targetParticipant = await getParticipantRow(room.id, targetUser.id);

  if (!targetParticipant || targetParticipant.admission_status !== 'waiting') {
    throw createHttpError(404, 'Waiting participant was not found.', 'WAITING_PARTICIPANT_NOT_FOUND');
  }

  const admittedParticipant = await updateParticipantRecord(targetParticipant.id, {
    admission_status: 'admitted',
    admitted_at: new Date().toISOString(),
    denied_at: null,
    left_at: null,
  });

  await createMeetingEvent({
    roomId: room.id,
    actorUserId: actor.meetingUser.id,
    targetUserId: targetUser.id,
    eventType: 'waiting_participant_admitted',
    payload: {
      roomCode: room.room_code,
    },
  }).catch(() => null);

  return {
    room: (await buildPublicRoomWithStage(room)).room,
    participant: await toPublicParticipantWithUser(room, admittedParticipant),
    waitingParticipants: await buildParticipantSummary(
      room,
      await listParticipantRows(room.id, { admissionStatus: 'waiting' }),
    ),
    participants: await buildParticipantSummary(room, await listActiveParticipantRows(room.id)),
    targetSocketId: admittedParticipant.socket_id ?? null,
    currentRole: actor.role,
  };
}

export async function denyWaitingParticipant({
  roomCode,
  actorClientUserId,
  targetClientUserId,
}) {
  const room = await fetchRoomByCode(roomCode);
  const actor = await buildRequesterContext(room, actorClientUserId, { allowMissing: false });
  assertModeratorAccess(actor.participant, room);

  const targetUser = await getMeetingUserByClientUserId(targetClientUserId);
  const targetParticipant = await getParticipantRow(room.id, targetUser.id);

  if (!targetParticipant || targetParticipant.admission_status !== 'waiting') {
    throw createHttpError(404, 'Waiting participant was not found.', 'WAITING_PARTICIPANT_NOT_FOUND');
  }

  const deniedParticipant = await updateParticipantRecord(targetParticipant.id, {
    admission_status: 'denied',
    denied_at: new Date().toISOString(),
    left_at: new Date().toISOString(),
    socket_id: null,
    hand_raised: false,
    hand_raised_at: null,
    is_presenting: false,
  });

  await createMeetingEvent({
    roomId: room.id,
    actorUserId: actor.meetingUser.id,
    targetUserId: targetUser.id,
    eventType: 'waiting_participant_denied',
    payload: {
      roomCode: room.room_code,
    },
  }).catch(() => null);

  return {
    room: (await buildPublicRoomWithStage(room)).room,
    participant: await toPublicParticipantWithUser(room, deniedParticipant),
    waitingParticipants: await buildParticipantSummary(
      room,
      await listParticipantRows(room.id, { admissionStatus: 'waiting' }),
    ),
    targetSocketId: targetParticipant.socket_id ?? null,
    currentRole: actor.role,
  };
}

export async function getRoomHistory({ roomCode, clientUserId }) {
  const room = await fetchRoomByCode(roomCode);
  const requester = await buildRequesterContext(room, clientUserId, { allowMissing: false });

  if (requester.admissionStatus !== 'admitted' && !isModeratorRole(requester.role)) {
    throw createHttpError(403, 'Only active participants can view meeting history.', 'FORBIDDEN');
  }

  const activeParticipants = await listActiveParticipantRows(room.id);
  const waitingParticipants = isModeratorRole(requester.role)
    ? await listParticipantRows(room.id, { admissionStatus: 'waiting' })
    : [];

  return {
    room: (await buildPublicRoomWithStage(room)).room,
    participants: await buildParticipantSummary(room, activeParticipants),
    waitingParticipants: await buildParticipantSummary(room, waitingParticipants),
    meetingEvents: await listMeetingEventsByRoomId(room.id),
  };
}

export async function endRoomIfActive({ roomCode }) {
  const room = await fetchRoomByCode(roomCode);

  if (room.is_active === false) {
    return toPublicRoom(room);
  }

  const data = await updateRoomRecord(room.id, {
    is_active: false,
    presenter_user_id: null,
    spotlight_user_id: null,
    ended_at: new Date().toISOString(),
  });

  return toPublicRoom(data);
}

