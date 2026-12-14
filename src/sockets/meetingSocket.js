import env from '../config/env.js';
import { createRoomMessage } from '../services/messageService.js';
import { createMeetingEvent } from '../services/meetingEventService.js';
import {
  getRoomParticipantSession,
  joinRoomParticipant,
  kickRoomParticipant,
  leaveRoomParticipant,
  lowerAllParticipantHands,
  lowerParticipantHandByHost,
  listActiveParticipantsByRoomCode,
  setParticipantPresentingState,
  setRoomSpotlightState,
  updateParticipantState,
} from '../services/roomService.js';
import { HttpError } from '../utils/httpError.js';
import {
  clearLiveSocketSession,
  getLiveSocketSession,
  getSocketIdForRoomUser,
  setLiveSocketSession,
} from '../utils/liveSessionStore.js';
import {
  isValidRoomCode,
  normalizeClientUserId,
  normalizeDisplayName,
  normalizeRoomCode,
} from '../utils/meetingIdentity.js';

export const SOCKET_EVENTS = Object.freeze({
  CLIENT: Object.freeze({
    JOIN_ROOM: 'join-room',
    OFFER: 'offer',
    ANSWER: 'answer',
    ICE_CANDIDATE: 'ice-candidate',
    CHAT_MESSAGE: 'chat-message',
    TOGGLE_AUDIO: 'toggle-audio',
    TOGGLE_VIDEO: 'toggle-video',
    PARTICIPANT_MEDIA_UPDATED: 'participant-media-updated',
    RAISE_HAND: 'raise-hand',
    LOWER_HAND: 'lower-hand',
    START_SCREEN_SHARE: 'start-screen-share',
    STOP_SCREEN_SHARE: 'stop-screen-share',
    SPOTLIGHT_USER: 'spotlight-user',
    CLEAR_SPOTLIGHT: 'clear-spotlight',
    LOWER_HAND_FOR_USER: 'lower-hand-for-user',
    LOWER_ALL_HANDS: 'lower-all-hands',
    ADMIN_FORCE_MUTE: 'admin-force-mute',
    ADMIN_FORCE_CAMERA_OFF: 'admin-force-camera-off',
    ADMIN_MUTE_ALL: 'admin-mute-all',
    ADMIN_CAMERA_OFF_ALL: 'admin-camera-off-all',
    KICK_USER: 'kick-user',
    LEAVE_ROOM: 'leave-room',
    CAPTIONS_UPDATED: 'captions-updated',
    QUALITY_TELEMETRY: 'quality-telemetry',
    SEND_REACTION: 'send-reaction',
  }),
  SERVER: Object.freeze({
    ROOM_JOINED: 'room-joined',
    ROOM_PARTICIPANTS: 'room-participants',
    USER_JOINED: 'user-joined',
    OFFER: 'offer',
    ANSWER: 'answer',
    ICE_CANDIDATE: 'ice-candidate',
    PARTICIPANT_MEDIA_UPDATED: 'participant-media-updated',
    CHAT_MESSAGE: 'chat-message',
    HAND_RAISED: 'raise-hand',
    HAND_LOWERED: 'lower-hand',
    SCREEN_SHARE_UPDATED: 'screen-share-updated',
    SPOTLIGHT_USER: 'spotlight-user',
    CLEAR_SPOTLIGHT: 'clear-spotlight',
    LOWER_HAND_FOR_USER: 'lower-hand-for-user',
    LOWER_ALL_HANDS: 'lower-all-hands',
    ADMIN_FORCE_MUTE: 'admin-force-mute',
    ADMIN_FORCE_CAMERA_OFF: 'admin-force-camera-off',
    ADMIN_MUTE_ALL: 'admin-mute-all',
    ADMIN_CAMERA_OFF_ALL: 'admin-camera-off-all',
    KICK_USER: 'kick-user',
    USER_LEFT: 'user-left',
    ROOM_LEFT: 'room-left',
    ROOM_FULL: 'room-full',
    WAITING_ROOM_UPDATED: 'waiting-room-updated',
    PARTICIPANT_ADMITTED: 'participant-admitted',
    PARTICIPANT_DENIED: 'participant-denied',
    ROOM_SETTINGS_UPDATED: 'room-settings-updated',
    PARTICIPANT_ROLE_UPDATED: 'participant-role-updated',
    ROOM_RECORDING_SESSION_UPDATED: 'room-recording-session-updated',
    MEETING_EVENT_CREATED: 'meeting-event-created',
    CAPTIONS_UPDATED: 'captions-updated',
    TRANSCRIPT_UPDATED: 'transcript-updated',
    TRANSCRIPT_READY: 'transcript-ready',
    SUMMARY_READY: 'summary-ready',
    QUALITY_TELEMETRY: 'quality-telemetry',
    QUALITY_ALERT: 'quality-alert',
    DIAGNOSTICS_REQUESTED: 'diagnostics-requested',
    MEETING_ERROR: 'meeting-error',
    REACTION: 'reaction',
  }),
});

const RELAY_EVENT_SIGNAL_KEYS = {
  [SOCKET_EVENTS.CLIENT.OFFER]: 'offer',
  [SOCKET_EVENTS.CLIENT.ANSWER]: 'answer',
  [SOCKET_EVENTS.CLIENT.ICE_CANDIDATE]: 'candidate',
};

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const toTrimmedString = (value) => (typeof value === 'string' ? value.trim() : '');

function getAuthenticatedSocketUser(socket) {
  return socket.data?.auth?.user ?? null;
}

function isSocketAuthenticatedAsUser(socket, userId) {
  const authUser = getAuthenticatedSocketUser(socket);

  return Boolean(authUser && authUser.client_user_id === userId);
}

function emitMeetingError(socket, errorOrCode, message, extra = {}) {
  if (errorOrCode instanceof HttpError) {
    socket.emit(SOCKET_EVENTS.SERVER.MEETING_ERROR, {
      success: false,
      code: errorOrCode.code,
      message: errorOrCode.message,
      ...errorOrCode.extra,
    });
    return;
  }

  socket.emit(SOCKET_EVENTS.SERVER.MEETING_ERROR, {
    success: false,
    code: errorOrCode,
    message,
    ...extra,
  });
}

function validateJoinRoomPayload(payload) {
  if (!isObject(payload)) {
    return { valid: false, code: 'INVALID_PAYLOAD', message: 'join-room payload must be an object.' };
  }

  const roomId = normalizeRoomCode(payload.roomId);
  const userId = normalizeClientUserId(payload.userId);
  const userName = normalizeDisplayName(payload.userName);

  if (!isValidRoomCode(roomId)) {
    return { valid: false, code: 'INVALID_ROOM_ID', message: 'Meeting ID format is invalid.' };
  }

  if (!userId) {
    return { valid: false, code: 'INVALID_USER_ID', message: 'userId is required.' };
  }

  if (!userName) {
    return { valid: false, code: 'INVALID_USER_NAME', message: 'userName is required.' };
  }

  return {
    valid: true,
    data: {
      roomId,
      userId,
      userName,
    },
  };
}

function validateLeaveRoomPayload(payload) {
  if (!isObject(payload)) {
    return { valid: false, code: 'INVALID_PAYLOAD', message: 'leave-room payload must be an object.' };
  }

  const roomId = normalizeRoomCode(payload.roomId);
  const userId = normalizeClientUserId(payload.userId);

  if (!isValidRoomCode(roomId)) {
    return { valid: false, code: 'INVALID_ROOM_ID', message: 'Meeting ID format is invalid.' };
  }

  if (!userId) {
    return { valid: false, code: 'INVALID_USER_ID', message: 'userId is required.' };
  }

  return {
    valid: true,
    data: {
      roomId,
      userId,
    },
  };
}

function validateRelayPayload(payload, signalKey) {
  if (!isObject(payload)) {
    return { valid: false, code: 'INVALID_PAYLOAD', message: 'Signal payload must be an object.' };
  }

  const roomId = normalizeRoomCode(payload.roomId);
  const targetUserId = normalizeClientUserId(payload.targetUserId);
  const senderUserId = normalizeClientUserId(payload.senderUserId);
  const signal = payload[signalKey];

  if (!isValidRoomCode(roomId)) {
    return { valid: false, code: 'INVALID_ROOM_ID', message: 'Meeting ID format is invalid.' };
  }

  if (!targetUserId) {
    return { valid: false, code: 'INVALID_TARGET_USER_ID', message: 'targetUserId is required.' };
  }

  if (!senderUserId) {
    return { valid: false, code: 'INVALID_SENDER_USER_ID', message: 'senderUserId is required.' };
  }

  if (typeof signal === 'undefined') {
    return {
      valid: false,
      code: 'INVALID_SIGNAL_PAYLOAD',
      message: `${signalKey} must be provided.`,
    };
  }

  return {
    valid: true,
    data: {
      roomId,
      targetUserId,
      senderUserId,
      signal,
    },
  };
}

function validateTogglePayload(payload) {
  if (!isObject(payload)) {
    return { valid: false, code: 'INVALID_PAYLOAD', message: 'Toggle payload must be an object.' };
  }

  const roomId = normalizeRoomCode(payload.roomId);
  const userId = normalizeClientUserId(payload.userId);
  const enabled = payload.enabled;

  if (!isValidRoomCode(roomId)) {
    return { valid: false, code: 'INVALID_ROOM_ID', message: 'Meeting ID format is invalid.' };
  }

  if (!userId) {
    return { valid: false, code: 'INVALID_USER_ID', message: 'userId is required.' };
  }

  if (typeof enabled !== 'boolean') {
    return { valid: false, code: 'INVALID_TOGGLE_STATE', message: 'enabled must be a boolean.' };
  }

  return {
    valid: true,
    data: {
      roomId,
      userId,
      enabled,
    },
  };
}

function validateParticipantMediaPayload(payload) {
  if (!isObject(payload)) {
    return {
      valid: false,
      code: 'INVALID_PAYLOAD',
      message: 'participant-media-updated payload must be an object.',
    };
  }

  const roomId = normalizeRoomCode(payload.roomId);
  const userId = normalizeClientUserId(payload.userId);
  const { audioEnabled, videoEnabled } = payload;

  if (!isValidRoomCode(roomId)) {
    return { valid: false, code: 'INVALID_ROOM_ID', message: 'Meeting ID format is invalid.' };
  }

  if (!userId) {
    return { valid: false, code: 'INVALID_USER_ID', message: 'userId is required.' };
  }

  if (typeof audioEnabled !== 'boolean' || typeof videoEnabled !== 'boolean') {
    return {
      valid: false,
      code: 'INVALID_MEDIA_STATE',
      message: 'audioEnabled and videoEnabled must both be booleans.',
    };
  }

  return {
    valid: true,
    data: {
      roomId,
      userId,
      audioEnabled,
      videoEnabled,
    },
  };
}

function validateHandPayload(payload, eventName) {
  if (!isObject(payload)) {
    return { valid: false, code: 'INVALID_PAYLOAD', message: `${eventName} payload must be an object.` };
  }

  const roomId = normalizeRoomCode(payload.roomId);
  const userId = normalizeClientUserId(payload.userId);

  if (!isValidRoomCode(roomId)) {
    return { valid: false, code: 'INVALID_ROOM_ID', message: 'Meeting ID format is invalid.' };
  }

  if (!userId) {
    return { valid: false, code: 'INVALID_USER_ID', message: 'userId is required.' };
  }

  return {
    valid: true,
    data: {
      roomId,
      userId,
    },
  };
}

function validateChatPayload(payload) {
  if (!isObject(payload)) {
    return { valid: false, code: 'INVALID_PAYLOAD', message: 'chat-message payload must be an object.' };
  }

  const roomId = normalizeRoomCode(payload.roomId);
  const message = isObject(payload.message) ? payload.message : null;
  const senderUserId = normalizeClientUserId(message?.senderId);
  const text = toTrimmedString(message?.text);

  if (!isValidRoomCode(roomId)) {
    return { valid: false, code: 'INVALID_ROOM_ID', message: 'Meeting ID format is invalid.' };
  }

  if (!senderUserId) {
    return { valid: false, code: 'INVALID_USER_ID', message: 'senderId is required.' };
  }

  if (!text) {
    return { valid: false, code: 'INVALID_MESSAGE', message: 'Message text is required.' };
  }

  return {
    valid: true,
    data: {
      roomId,
      senderUserId,
      text,
    },
  };
}

function validateAdminTargetPayload(payload, eventName) {
  if (!isObject(payload)) {
    return {
      valid: false,
      code: 'INVALID_PAYLOAD',
      message: `${eventName} payload must be an object.`,
    };
  }

  const roomId = normalizeRoomCode(payload.roomId);
  const actorUserId = normalizeClientUserId(payload.actorUserId);
  const targetUserId = normalizeClientUserId(payload.targetUserId);

  if (!isValidRoomCode(roomId)) {
    return { valid: false, code: 'INVALID_ROOM_ID', message: 'Meeting ID format is invalid.' };
  }

  if (!actorUserId) {
    return { valid: false, code: 'INVALID_ACTOR_USER_ID', message: 'actorUserId is required.' };
  }

  if (!targetUserId) {
    return { valid: false, code: 'INVALID_TARGET_USER_ID', message: 'targetUserId is required.' };
  }

  return {
    valid: true,
    data: {
      roomId,
      actorUserId,
      targetUserId,
    },
  };
}

function validateAdminRoomPayload(payload, eventName) {
  if (!isObject(payload)) {
    return {
      valid: false,
      code: 'INVALID_PAYLOAD',
      message: `${eventName} payload must be an object.`,
    };
  }

  const roomId = normalizeRoomCode(payload.roomId);
  const actorUserId = normalizeClientUserId(payload.actorUserId);

  if (!isValidRoomCode(roomId)) {
    return { valid: false, code: 'INVALID_ROOM_ID', message: 'Meeting ID format is invalid.' };
  }

  if (!actorUserId) {
    return { valid: false, code: 'INVALID_ACTOR_USER_ID', message: 'actorUserId is required.' };
  }

  return {
    valid: true,
    data: {
      roomId,
      actorUserId,
    },
  };
}

function isSocketAuthorizedForUser(socket, roomId, userId) {
  if (!isSocketAuthenticatedAsUser(socket, userId)) {
    return false;
  }

  const liveSession = getLiveSocketSession(socket.id);

  if (!liveSession) {
    return false;
  }

  return liveSession.roomCode === roomId && liveSession.clientUserId === userId;
}

function assertSocketAuthorized(socket, roomId, userId, message) {
  if (isSocketAuthorizedForUser(socket, roomId, userId)) {
    return true;
  }

  emitMeetingError(socket, 'UNAUTHORIZED_SOCKET', message, {
    roomId,
    userId,
  });
  return false;
}

async function assertActorIsHost(socket, roomId, actorUserId) {
  if (!assertSocketAuthorized(
    socket,
    roomId,
    actorUserId,
    'The socket is not authorized to perform this host action.',
  )) {
    return null;
  }

  const session = await getRoomParticipantSession({
    roomCode: roomId,
    clientUserId: actorUserId,
  });

  if (session.participant.is_host) {
    return session;
  }

  emitMeetingError(socket, 'FORBIDDEN', 'Only the room host can perform this action.', {
    roomId,
    actorUserId,
  });
  return null;
}

function getSessionRole(session) {
  const explicitRole = session?.participant?.role ?? session?.role ?? null;

  if (explicitRole) {
    return explicitRole;
  }

  return session?.participant?.is_host ? 'host' : 'participant';
}

async function assertActorIsModerator(socket, roomId, actorUserId) {
  if (!assertSocketAuthorized(
    socket,
    roomId,
    actorUserId,
    'The socket is not authorized to perform this moderation action.',
  )) {
    return null;
  }

  const session = await getRoomParticipantSession({
    roomCode: roomId,
    clientUserId: actorUserId,
  });
  const role = getSessionRole(session);

  if (role === 'host' || role === 'cohost') {
    return session;
  }

  emitMeetingError(
    socket,
    'FORBIDDEN',
    'Only the room host or a co-host can perform this action.',
    {
      roomId,
      actorUserId,
    },
  );
  return null;
}

function emitParticipantMediaUpdated(io, roomId, hostUserId, participant) {
  io.to(roomId).emit(SOCKET_EVENTS.SERVER.PARTICIPANT_MEDIA_UPDATED, {
    roomId,
    hostUserId,
    userId: participant.userId,
    audioEnabled: participant.audioEnabled,
    videoEnabled: participant.videoEnabled,
    participant,
  });
}

function emitScreenShareUpdated(io, roomId, payload) {
  io.to(roomId).emit(SOCKET_EVENTS.SERVER.SCREEN_SHARE_UPDATED, {
    roomId,
    hostUserId: payload.hostUserId,
    presenterUserId: payload.presenterUserId ?? null,
    spotlightUserId: payload.spotlightUserId ?? null,
    participant: payload.participant ?? null,
    participants: payload.participants ?? [],
    room: payload.room ?? null,
  });
}

function getAdminMediaUpdates(serverEvent) {
  if (
    serverEvent === SOCKET_EVENTS.SERVER.ADMIN_FORCE_MUTE ||
    serverEvent === SOCKET_EVENTS.SERVER.ADMIN_MUTE_ALL
  ) {
    return { micEnabled: false };
  }

  if (
    serverEvent === SOCKET_EVENTS.SERVER.ADMIN_FORCE_CAMERA_OFF ||
    serverEvent === SOCKET_EVENTS.SERVER.ADMIN_CAMERA_OFF_ALL
  ) {
    return { cameraEnabled: false };
  }

  return {};
}

function mapAdminTargetEventType(serverEvent) {
  if (serverEvent === SOCKET_EVENTS.SERVER.ADMIN_FORCE_MUTE) {
    return 'participant_muted';
  }

  if (serverEvent === SOCKET_EVENTS.SERVER.ADMIN_FORCE_CAMERA_OFF) {
    return 'participant_camera_disabled';
  }

  return 'participant_admin_action';
}

function mapAdminRoomEventType(serverEvent) {
  if (serverEvent === SOCKET_EVENTS.SERVER.ADMIN_MUTE_ALL) {
    return 'participants_muted';
  }

  if (serverEvent === SOCKET_EVENTS.SERVER.ADMIN_CAMERA_OFF_ALL) {
    return 'participants_camera_disabled';
  }

  return 'room_admin_action';
}

async function persistMeetingEvent({
  roomAppId,
  roomCode,
  eventType,
  actorAppUserId = null,
  targetAppUserId = null,
  payload = {},
}) {
  if (!roomAppId || !eventType) {
    return null;
  }

  try {
    return await createMeetingEvent({
      roomId: roomAppId,
      actorUserId: actorAppUserId,
      targetUserId: targetAppUserId,
      eventType,
      payload: {
        roomCode,
        ...(isObject(payload) ? payload : {}),
      },
    });
  } catch (error) {
    console.warn('[socket] Meeting event persistence failed', {
      roomCode,
      roomAppId,
      eventType,
      detail: error?.message ?? null,
    });
    return null;
  }
}

async function handleJoinRoom(io, socket, payload) {
  const validation = validateJoinRoomPayload(payload);

  if (!validation.valid) {
    emitMeetingError(socket, validation.code, validation.message);
    return;
  }

  const { roomId, userId, userName } = validation.data;
  const existingSocketSession = getLiveSocketSession(socket.id);
  const authUser = getAuthenticatedSocketUser(socket);

  if (existingSocketSession) {
    emitMeetingError(
      socket,
      'ALREADY_JOINED',
      'This socket is already attached to a meeting room.',
      { roomId: existingSocketSession.roomCode },
    );
    return;
  }

  if (!authUser || authUser.client_user_id !== userId) {
    emitMeetingError(
      socket,
      'UNAUTHORIZED_SOCKET',
      'The socket token does not match the requested meeting user.',
      { roomId, userId },
    );
    return;
  }

  try {
    const joinResult = await joinRoomParticipant({
      roomCode: roomId,
      clientUserId: authUser.client_user_id,
      userName: authUser.display_name || userName,
      email: authUser.email,
      avatarUrl: authUser.avatar_url,
      socketId: socket.id,
      maxParticipants: env.maxParticipants,
    });

    if (joinResult.admissionStatus === 'waiting') {
      socket.emit(SOCKET_EVENTS.SERVER.ROOM_JOINED, {
        success: true,
        roomId,
        role: joinResult.currentRole ?? joinResult.role,
        admissionStatus: joinResult.admissionStatus,
        hostUserId: joinResult.hostUserId,
        presenterUserId: joinResult.presenterUserId,
        spotlightUserId: joinResult.spotlightUserId,
        room: joinResult.room,
        participant: joinResult.participant,
        waitingParticipants: joinResult.waitingParticipants ?? [],
        roomSettings: joinResult.roomSettings ?? null,
        maxParticipants: env.maxParticipants,
      });

      console.log(
        `[socket] ${userName} (${userId}) is waiting for admission in room ${roomId}.`,
      );
      return;
    }

    setLiveSocketSession({
      socketId: socket.id,
      roomCode: roomId,
      clientUserId: userId,
    });

    socket.join(roomId);

    const existingParticipants = joinResult.participants.filter(
      (participant) => participant.userId !== userId,
    );

    socket.emit(SOCKET_EVENTS.SERVER.ROOM_JOINED, {
      success: true,
      roomId,
      role: joinResult.currentRole ?? joinResult.role,
      admissionStatus: joinResult.admissionStatus ?? 'admitted',
      hostUserId: joinResult.hostUserId,
      presenterUserId: joinResult.presenterUserId,
      spotlightUserId: joinResult.spotlightUserId,
      room: joinResult.room,
      participant: joinResult.participant,
      participants: existingParticipants,
      roomSettings: joinResult.roomSettings ?? null,
      maxParticipants: env.maxParticipants,
    });

    socket.emit(SOCKET_EVENTS.SERVER.ROOM_PARTICIPANTS, {
      roomId,
      hostUserId: joinResult.hostUserId,
      presenterUserId: joinResult.presenterUserId,
      spotlightUserId: joinResult.spotlightUserId,
      room: joinResult.room,
      participants: existingParticipants,
    });

    socket.to(roomId).emit(SOCKET_EVENTS.SERVER.USER_JOINED, {
      roomId,
      hostUserId: joinResult.hostUserId,
      presenterUserId: joinResult.presenterUserId,
      spotlightUserId: joinResult.spotlightUserId,
      room: joinResult.room,
      participant: joinResult.participant,
    });

    console.log(
      `[socket] ${userName} (${userId}) joined room ${roomId}. ` +
        `Participants: ${joinResult.participants.length}/${env.maxParticipants}`,
    );
  } catch (error) {
    if (error instanceof HttpError && error.code === 'ROOM_FULL') {
      socket.emit(SOCKET_EVENTS.SERVER.ROOM_FULL, {
        success: false,
        roomId,
        maxParticipants: env.maxParticipants,
        ...error.extra,
      });
      return;
    }

    emitMeetingError(socket, error);
  }
}

function relaySignalEvent(io, socket, clientEvent, payload) {
  const signalKey = RELAY_EVENT_SIGNAL_KEYS[clientEvent];
  const validation = validateRelayPayload(payload, signalKey);

  if (!validation.valid) {
    emitMeetingError(socket, validation.code, validation.message);
    return;
  }

  const { roomId, targetUserId, senderUserId, signal } = validation.data;

  if (!assertSocketAuthorized(
    socket,
    roomId,
    senderUserId,
    'The socket is not authorized to send signaling messages for this user.',
  )) {
    return;
  }

  const targetSocketId = getSocketIdForRoomUser(roomId, targetUserId);

  if (!targetSocketId) {
    emitMeetingError(socket, 'TARGET_NOT_CONNECTED', 'Target peer is not connected to the room.', {
      roomId,
      targetUserId,
    });
    return;
  }

  console.info('[socket] Relaying signaling event', {
    roomId,
    clientEvent,
    signalKey,
    senderUserId,
    targetUserId,
  });

  io.to(targetSocketId).emit(clientEvent, {
    roomId,
    targetUserId,
    senderUserId,
    [signalKey]: signal,
  });
}

async function handleMediaToggle(io, socket, clientEvent, payload) {
  const validation = validateTogglePayload(payload);

  if (!validation.valid) {
    emitMeetingError(socket, validation.code, validation.message);
    return;
  }

  const { roomId, userId, enabled } = validation.data;

  if (!assertSocketAuthorized(
    socket,
    roomId,
    userId,
    'The socket is not authorized to update this user.',
  )) {
    return;
  }

  try {
    const participantSession = await getRoomParticipantSession({
      roomCode: roomId,
      clientUserId: userId,
      allowWaiting: true,
    });
    const updateResult = await updateParticipantState({
      roomCode: roomId,
      clientUserId: userId,
      updates: clientEvent === SOCKET_EVENTS.CLIENT.TOGGLE_AUDIO
        ? { micEnabled: enabled }
        : { cameraEnabled: enabled },
    });

    const isAudioToggle = clientEvent === SOCKET_EVENTS.CLIENT.TOGGLE_AUDIO;
    const eventType = isAudioToggle
      ? enabled ? 'participant_unmuted' : 'participant_muted'
      : enabled ? 'participant_camera_enabled' : 'participant_camera_disabled';

    await persistMeetingEvent({
      roomAppId: participantSession.room.id,
      roomCode: roomId,
      eventType,
      actorAppUserId: participantSession.meetingUser.id,
      targetAppUserId: participantSession.meetingUser.id,
      payload: {
        micEnabled: updateResult.participant.audioEnabled,
        cameraEnabled: updateResult.participant.videoEnabled,
      },
    });

    emitParticipantMediaUpdated(io, roomId, updateResult.hostUserId, updateResult.participant);
    console.info('[socket] Participant media updated', {
      roomId,
      userId,
      audioEnabled: updateResult.participant.audioEnabled,
      videoEnabled: updateResult.participant.videoEnabled,
    });
  } catch (error) {
    emitMeetingError(socket, error);
  }
}

async function handleParticipantMediaUpdated(io, socket, payload) {
  const validation = validateParticipantMediaPayload(payload);

  if (!validation.valid) {
    emitMeetingError(socket, validation.code, validation.message);
    return;
  }

  const { roomId, userId, audioEnabled, videoEnabled } = validation.data;

  if (!assertSocketAuthorized(
    socket,
    roomId,
    userId,
    'The socket is not authorized to update this participant media state.',
  )) {
    return;
  }

  try {
    const participantSession = await getRoomParticipantSession({
      roomCode: roomId,
      clientUserId: userId,
      allowWaiting: true,
    });
    const updateResult = await updateParticipantState({
      roomCode: roomId,
      clientUserId: userId,
      updates: {
        micEnabled: audioEnabled,
        cameraEnabled: videoEnabled,
      },
    });

    await persistMeetingEvent({
      roomAppId: participantSession.room.id,
      roomCode: roomId,
      eventType: 'participant_media_updated',
      actorAppUserId: participantSession.meetingUser.id,
      targetAppUserId: participantSession.meetingUser.id,
      payload: {
        micEnabled: audioEnabled,
        cameraEnabled: videoEnabled,
      },
    });

    if (!audioEnabled) {
      await persistMeetingEvent({
        roomAppId: participantSession.room.id,
        roomCode: roomId,
        eventType: 'participant_muted',
        actorAppUserId: participantSession.meetingUser.id,
        targetAppUserId: participantSession.meetingUser.id,
        payload: {
          micEnabled: false,
          cameraEnabled: videoEnabled,
        },
      });
    }

    if (!videoEnabled) {
      await persistMeetingEvent({
        roomAppId: participantSession.room.id,
        roomCode: roomId,
        eventType: 'participant_camera_disabled',
        actorAppUserId: participantSession.meetingUser.id,
        targetAppUserId: participantSession.meetingUser.id,
        payload: {
          micEnabled: audioEnabled,
          cameraEnabled: false,
        },
      });
    }

    emitParticipantMediaUpdated(io, roomId, updateResult.hostUserId, updateResult.participant);
    console.info('[socket] Participant media synchronized', {
      roomId,
      userId,
      audioEnabled,
      videoEnabled,
    });
  } catch (error) {
    emitMeetingError(socket, error);
  }
}

const ALLOWED_REACTIONS = new Set(['\u{1F44D}', '\u{2764}\u{FE0F}', '\u{1F602}', '\u{1F62E}', '\u{1F44F}', '\u{1F389}']);
const REACTION_COOLDOWN_MS = 400;
const lastReactionAtBySocket = new Map();

function handleSendReaction(io, socket, payload) {
  const validation = validateHandPayload(payload, SOCKET_EVENTS.CLIENT.SEND_REACTION);

  if (!validation.valid) {
    emitMeetingError(socket, validation.code, validation.message);
    return;
  }

  const emoji = typeof payload.emoji === 'string' ? payload.emoji : '';

  if (!ALLOWED_REACTIONS.has(emoji)) {
    emitMeetingError(socket, 'INVALID_REACTION', 'That reaction is not supported.');
    return;
  }

  const { roomId, userId } = validation.data;

  if (!assertSocketAuthorized(socket, roomId, userId, 'The socket is not authorized to react in this room.')) {
    return;
  }

  const now = Date.now();

  if (now - (lastReactionAtBySocket.get(socket.id) ?? 0) < REACTION_COOLDOWN_MS) {
    return;
  }

  lastReactionAtBySocket.set(socket.id, now);
  io.to(roomId).emit(SOCKET_EVENTS.SERVER.REACTION, {
    roomId,
    userId,
    emoji,
    id: `${socket.id}-${now}`,
    sentAt: new Date(now).toISOString(),
  });
}

async function handleRaiseHand(io, socket, payload, handRaised) {
  const validation = validateHandPayload(
    payload,
    handRaised ? SOCKET_EVENTS.CLIENT.RAISE_HAND : SOCKET_EVENTS.CLIENT.LOWER_HAND,
  );

  if (!validation.valid) {
    emitMeetingError(socket, validation.code, validation.message);
    return;
  }

  const { roomId, userId } = validation.data;

  if (!assertSocketAuthorized(
    socket,
    roomId,
    userId,
    'The socket is not authorized to update this participant.',
  )) {
    return;
  }

  try {
    const participantSession = await getRoomParticipantSession({
      roomCode: roomId,
      clientUserId: userId,
      allowWaiting: true,
    });
    const updateResult = await updateParticipantState({
      roomCode: roomId,
      clientUserId: userId,
      updates: {
        handRaised,
      },
    });

    io.to(roomId).emit(
      handRaised ? SOCKET_EVENTS.SERVER.HAND_RAISED : SOCKET_EVENTS.SERVER.HAND_LOWERED,
      {
        roomId,
        hostUserId: updateResult.hostUserId,
        userId,
        raisedAt: handRaised ? updateResult.participant.handRaisedAt : null,
        participant: updateResult.participant,
      },
    );

    await persistMeetingEvent({
      roomAppId: participantSession.room.id,
      roomCode: roomId,
      eventType: handRaised ? 'hand_raised' : 'hand_lowered',
      actorAppUserId: participantSession.meetingUser.id,
      targetAppUserId: participantSession.meetingUser.id,
      payload: {
        handRaised,
        raisedAt: updateResult.participant.handRaisedAt ?? null,
      },
    });

    console.info('[socket] Participant hand state updated', {
      roomId,
      userId,
      handRaised,
    });
  } catch (error) {
    emitMeetingError(socket, error);
  }
}

async function handleScreenShare(io, socket, payload, isPresenting) {
  const validation = validateHandPayload(
    payload,
    isPresenting ? SOCKET_EVENTS.CLIENT.START_SCREEN_SHARE : SOCKET_EVENTS.CLIENT.STOP_SCREEN_SHARE,
  );

  if (!validation.valid) {
    emitMeetingError(socket, validation.code, validation.message);
    return;
  }

  const { roomId, userId } = validation.data;

  if (!assertSocketAuthorized(
    socket,
    roomId,
    userId,
    'The socket is not authorized to update this participant presentation state.',
  )) {
    return;
  }

  try {
    const participantSession = await getRoomParticipantSession({
      roomCode: roomId,
      clientUserId: userId,
      allowWaiting: true,
    });
    const updateResult = await setParticipantPresentingState({
      roomCode: roomId,
      clientUserId: userId,
      isPresenting,
    });
    await persistMeetingEvent({
      roomAppId: participantSession.room.id,
      roomCode: roomId,
      eventType: isPresenting ? 'participant_started_presenting' : 'participant_stopped_presenting',
      actorAppUserId: participantSession.meetingUser.id,
      targetAppUserId: participantSession.meetingUser.id,
      payload: {
        presenterUserId: updateResult.presenterUserId ?? null,
        spotlightUserId: updateResult.spotlightUserId ?? null,
      },
    });

    emitScreenShareUpdated(io, roomId, updateResult);
    console.info('[socket] Participant presentation state updated', {
      roomId,
      userId,
      isPresenting,
    });
  } catch (error) {
    emitMeetingError(socket, error);
  }
}

async function handleSpotlightUser(io, socket, payload) {
  const validation = validateAdminTargetPayload(payload, SOCKET_EVENTS.CLIENT.SPOTLIGHT_USER);

  if (!validation.valid) {
    emitMeetingError(socket, validation.code, validation.message);
    return;
  }

  const { roomId, actorUserId, targetUserId } = validation.data;

  try {
    const actorSession = await assertActorIsHost(socket, roomId, actorUserId);

    if (!actorSession) {
      return;
    }

    if (actorUserId === targetUserId) {
      emitMeetingError(socket, 'INVALID_TARGET_USER_ID', 'The host cannot spotlight themselves.', {
        roomId,
        actorUserId,
        targetUserId,
      });
      return;
    }

    const updateResult = await setRoomSpotlightState({
      roomCode: roomId,
      targetClientUserId: targetUserId,
    });
    const targetSession = await getRoomParticipantSession({
      roomCode: roomId,
      clientUserId: targetUserId,
      allowWaiting: true,
    }).catch(() => null);
    await persistMeetingEvent({
      roomAppId: actorSession.room.id,
      roomCode: roomId,
      eventType: 'participant_spotlighted',
      actorAppUserId: actorSession.meetingUser.id,
      targetAppUserId: targetSession?.meetingUser?.id ?? null,
      payload: {
        spotlightUserId: updateResult.spotlightUserId ?? null,
        presenterUserId: updateResult.presenterUserId ?? null,
      },
    });

    io.to(roomId).emit(SOCKET_EVENTS.SERVER.SPOTLIGHT_USER, {
      roomId,
      actorUserId,
      hostUserId: actorSession.meetingUser.client_user_id,
      spotlightUserId: updateResult.spotlightUserId,
      presenterUserId: updateResult.presenterUserId,
      room: updateResult.room,
    });
    console.info('[socket] Room spotlight updated', {
      roomId,
      actorUserId,
      targetUserId,
    });
  } catch (error) {
    emitMeetingError(socket, error);
  }
}

async function handleClearSpotlight(io, socket, payload) {
  const validation = validateAdminRoomPayload(payload, SOCKET_EVENTS.CLIENT.CLEAR_SPOTLIGHT);

  if (!validation.valid) {
    emitMeetingError(socket, validation.code, validation.message);
    return;
  }

  const { roomId, actorUserId } = validation.data;

  try {
    const actorSession = await assertActorIsHost(socket, roomId, actorUserId);

    if (!actorSession) {
      return;
    }

    const updateResult = await setRoomSpotlightState({
      roomCode: roomId,
      targetClientUserId: null,
    });
    await persistMeetingEvent({
      roomAppId: actorSession.room.id,
      roomCode: roomId,
      eventType: 'spotlight_cleared',
      actorAppUserId: actorSession.meetingUser.id,
      payload: {
        spotlightUserId: null,
        presenterUserId: updateResult.presenterUserId ?? null,
      },
    });

    io.to(roomId).emit(SOCKET_EVENTS.SERVER.CLEAR_SPOTLIGHT, {
      roomId,
      actorUserId,
      hostUserId: actorSession.meetingUser.client_user_id,
      spotlightUserId: null,
      presenterUserId: updateResult.presenterUserId,
      room: updateResult.room,
    });
    console.info('[socket] Room spotlight cleared', {
      roomId,
      actorUserId,
    });
  } catch (error) {
    emitMeetingError(socket, error);
  }
}

async function handleLowerHandForUser(io, socket, payload) {
  const validation = validateAdminTargetPayload(payload, SOCKET_EVENTS.CLIENT.LOWER_HAND_FOR_USER);

  if (!validation.valid) {
    emitMeetingError(socket, validation.code, validation.message);
    return;
  }

  const { roomId, actorUserId, targetUserId } = validation.data;

  try {
    const actorSession = await assertActorIsHost(socket, roomId, actorUserId);

    if (!actorSession) {
      return;
    }

    const updateResult = await lowerParticipantHandByHost({
      roomCode: roomId,
      targetClientUserId: targetUserId,
    });
    const targetSession = await getRoomParticipantSession({
      roomCode: roomId,
      clientUserId: targetUserId,
      allowWaiting: true,
    }).catch(() => null);
    await persistMeetingEvent({
      roomAppId: actorSession.room.id,
      roomCode: roomId,
      eventType: 'hand_lowered_by_host',
      actorAppUserId: actorSession.meetingUser.id,
      targetAppUserId: targetSession?.meetingUser?.id ?? null,
      payload: {
        targetUserId,
      },
    });

    io.to(roomId).emit(SOCKET_EVENTS.SERVER.HAND_LOWERED, {
      roomId,
      hostUserId: updateResult.hostUserId,
      userId: targetUserId,
      raisedAt: null,
      participant: updateResult.participant,
    });
    io.to(roomId).emit(SOCKET_EVENTS.SERVER.LOWER_HAND_FOR_USER, {
      roomId,
      actorUserId,
      hostUserId: actorSession.meetingUser.client_user_id,
      targetUserId,
    });
    console.info('[socket] Host lowered one raised hand', {
      roomId,
      actorUserId,
      targetUserId,
    });
  } catch (error) {
    emitMeetingError(socket, error);
  }
}

async function handleLowerAllHands(io, socket, payload) {
  const validation = validateAdminRoomPayload(payload, SOCKET_EVENTS.CLIENT.LOWER_ALL_HANDS);

  if (!validation.valid) {
    emitMeetingError(socket, validation.code, validation.message);
    return;
  }

  const { roomId, actorUserId } = validation.data;

  try {
    const actorSession = await assertActorIsHost(socket, roomId, actorUserId);

    if (!actorSession) {
      return;
    }

    const updateResult = await lowerAllParticipantHands({
      roomCode: roomId,
    });
    await persistMeetingEvent({
      roomAppId: actorSession.room.id,
      roomCode: roomId,
      eventType: 'hands_lowered_by_host',
      actorAppUserId: actorSession.meetingUser.id,
      payload: {
        targetUserIds: updateResult.targetUserIds,
      },
    });

    updateResult.participants
      .filter((participant) => updateResult.targetUserIds.includes(participant.userId))
      .forEach((participant) => {
        io.to(roomId).emit(SOCKET_EVENTS.SERVER.HAND_LOWERED, {
          roomId,
          hostUserId: updateResult.hostUserId,
          userId: participant.userId,
          raisedAt: null,
          participant,
        });
      });
    io.to(roomId).emit(SOCKET_EVENTS.SERVER.LOWER_ALL_HANDS, {
      roomId,
      actorUserId,
      hostUserId: actorSession.meetingUser.client_user_id,
      targetUserIds: updateResult.targetUserIds,
    });
    console.info('[socket] Host lowered all raised hands', {
      roomId,
      actorUserId,
      targetUserIds: updateResult.targetUserIds,
    });
  } catch (error) {
    emitMeetingError(socket, error);
  }
}

async function handleChatMessage(io, socket, payload) {
  const validation = validateChatPayload(payload);

  if (!validation.valid) {
    emitMeetingError(socket, validation.code, validation.message);
    return;
  }

  const { roomId, senderUserId, text } = validation.data;

  if (!assertSocketAuthorized(
    socket,
    roomId,
    senderUserId,
    'The socket is not authorized to post messages for this user.',
  )) {
    return;
  }

  try {
    const savedMessage = await createRoomMessage({
      roomCode: roomId,
      clientUserId: senderUserId,
      content: text,
    });

    io.to(roomId).emit(SOCKET_EVENTS.SERVER.CHAT_MESSAGE, {
      roomId,
      message: savedMessage,
    });
    console.info('[socket] Chat message saved', {
      roomId,
      senderUserId,
      messageId: savedMessage.id,
      textLength: text.length,
    });
  } catch (error) {
    emitMeetingError(socket, error);
  }
}

async function handleAdminTargetEvent(io, socket, serverEvent, payload) {
  const validation = validateAdminTargetPayload(payload, serverEvent);

  if (!validation.valid) {
    emitMeetingError(socket, validation.code, validation.message);
    return;
  }

  const { roomId, actorUserId, targetUserId } = validation.data;

  try {
    const actorSession = await assertActorIsModerator(socket, roomId, actorUserId);

    if (!actorSession) {
      return;
    }

    if (actorUserId === targetUserId) {
      emitMeetingError(socket, 'INVALID_TARGET_USER_ID', 'Moderation actions cannot target your own account.', {
        roomId,
        actorUserId,
        targetUserId,
      });
      return;
    }

    const targetSocketId = getSocketIdForRoomUser(roomId, targetUserId);

    if (!targetSocketId) {
      emitMeetingError(socket, 'TARGET_NOT_CONNECTED', 'Target participant is not connected.', {
        roomId,
        targetUserId,
      });
      return;
    }

    const updateResult = await updateParticipantState({
      roomCode: roomId,
      clientUserId: targetUserId,
      updates: getAdminMediaUpdates(serverEvent),
    });
    const targetSession = await getRoomParticipantSession({
      roomCode: roomId,
      clientUserId: targetUserId,
      allowWaiting: true,
    }).catch(() => null);
    await persistMeetingEvent({
      roomAppId: actorSession.room.id,
      roomCode: roomId,
      eventType: mapAdminTargetEventType(serverEvent),
      actorAppUserId: actorSession.meetingUser.id,
      targetAppUserId: targetSession?.meetingUser?.id ?? null,
      payload: {
        serverEvent,
      },
    });

    emitParticipantMediaUpdated(io, roomId, updateResult.hostUserId, updateResult.participant);

    io.to(targetSocketId).emit(serverEvent, {
      roomId,
      actorUserId,
      targetUserId,
      hostUserId: actorSession.meetingUser.client_user_id,
    });
    console.info('[socket] Moderator admin target action applied', {
      roomId,
      actorUserId,
      targetUserId,
      serverEvent,
    });
  } catch (error) {
    emitMeetingError(socket, error);
  }
}

async function handleAdminRoomEvent(io, socket, serverEvent, payload) {
  const validation = validateAdminRoomPayload(payload, serverEvent);

  if (!validation.valid) {
    emitMeetingError(socket, validation.code, validation.message);
    return;
  }

  const { roomId, actorUserId } = validation.data;

  try {
    const actorSession = await assertActorIsModerator(socket, roomId, actorUserId);

    if (!actorSession) {
      return;
    }

    const roomState = await listActiveParticipantsByRoomCode(roomId);
    const targetUserIds = roomState.participants
      .filter((participant) => !participant.isHost && participant.userId !== actorUserId)
      .map((participant) => participant.userId);

    if (targetUserIds.length === 0) {
      emitMeetingError(socket, 'NO_TARGETS', 'There are no participants available for this action.', {
        roomId,
        actorUserId,
      });
      return;
    }

    const updateResults = await Promise.all(
      targetUserIds.map((targetUserId) =>
        updateParticipantState({
          roomCode: roomId,
          clientUserId: targetUserId,
          updates: getAdminMediaUpdates(serverEvent),
        }),
      ),
    );
    await persistMeetingEvent({
      roomAppId: actorSession.room.id,
      roomCode: roomId,
      eventType: mapAdminRoomEventType(serverEvent),
      actorAppUserId: actorSession.meetingUser.id,
      payload: {
        serverEvent,
        targetUserIds,
      },
    });

    updateResults.forEach((updateResult) => {
      emitParticipantMediaUpdated(io, roomId, updateResult.hostUserId, updateResult.participant);
    });

    socket.to(roomId).emit(serverEvent, {
      roomId,
      actorUserId,
      hostUserId: actorSession.meetingUser.client_user_id,
      targetUserIds,
    });
    console.info('[socket] Moderator admin room action applied', {
      roomId,
      actorUserId,
      targetUserIds,
      serverEvent,
    });
  } catch (error) {
    emitMeetingError(socket, error);
  }
}

async function handleKickUser(io, socket, payload) {
  const validation = validateAdminTargetPayload(payload, SOCKET_EVENTS.CLIENT.KICK_USER);

  if (!validation.valid) {
    emitMeetingError(socket, validation.code, validation.message);
    return;
  }

  const { roomId, actorUserId, targetUserId } = validation.data;

  try {
    const actorSession = await assertActorIsHost(socket, roomId, actorUserId);

    if (!actorSession) {
      return;
    }

    if (actorUserId === targetUserId) {
      emitMeetingError(socket, 'INVALID_TARGET_USER_ID', 'The host cannot remove themselves.', {
        roomId,
        actorUserId,
        targetUserId,
      });
      return;
    }

    const targetSocketId = getSocketIdForRoomUser(roomId, targetUserId);
    const targetSession = await getRoomParticipantSession({
      roomCode: roomId,
      clientUserId: targetUserId,
      allowWaiting: true,
    }).catch(() => null);
    const removalResult = await kickRoomParticipant({
      roomCode: roomId,
      targetClientUserId: targetUserId,
    });
    await persistMeetingEvent({
      roomAppId: actorSession.room.id,
      roomCode: roomId,
      eventType: 'participant_removed',
      actorAppUserId: actorSession.meetingUser.id,
      targetAppUserId: targetSession?.meetingUser?.id ?? null,
      payload: {
        message: toTrimmedString(payload?.message) || null,
      },
    });

    if (targetSocketId) {
      clearLiveSocketSession(targetSocketId);
      const targetSocket = io.sockets.sockets.get(targetSocketId);
      targetSocket?.leave(roomId);

      io.to(targetSocketId).emit(SOCKET_EVENTS.SERVER.KICK_USER, {
        roomId,
        userId: targetUserId,
        actorUserId,
        message:
          toTrimmedString(payload?.message) ||
          'The host removed you from this room. You can return home and join another meeting.',
      });
    }

    io.to(roomId).emit(SOCKET_EVENTS.SERVER.USER_LEFT, {
      roomId,
      hostUserId: removalResult.hostUserId,
      presenterUserId: removalResult.presenterUserId,
      spotlightUserId: removalResult.spotlightUserId,
      room: removalResult.room,
      participant: removalResult.participant,
      participants: removalResult.participants,
    });
  } catch (error) {
    emitMeetingError(socket, error);
  }
}

async function handleLeaveRoom(io, socket, payload) {
  const validation = validateLeaveRoomPayload(payload);

  if (!validation.valid) {
    emitMeetingError(socket, validation.code, validation.message);
    return;
  }

  const { roomId, userId } = validation.data;

  if (!assertSocketAuthorized(
    socket,
    roomId,
    userId,
    'The socket is not authorized to leave on behalf of this user.',
  )) {
    return;
  }

  try {
    const actorSession = await getRoomParticipantSession({
      roomCode: roomId,
      clientUserId: userId,
      allowWaiting: true,
    }).catch(() => null);
    const removalResult = await leaveRoomParticipant({
      roomCode: roomId,
      clientUserId: userId,
    });
    await persistMeetingEvent({
      roomAppId: removalResult.room?.id ?? actorSession?.room?.id ?? null,
      roomCode: roomId,
      eventType: 'participant_left',
      actorAppUserId: actorSession?.meetingUser?.id ?? null,
      targetAppUserId: actorSession?.meetingUser?.id ?? null,
      payload: {
        reason: 'leave',
      },
    });

    clearLiveSocketSession(socket.id);
    socket.leave(roomId);

    socket.emit(SOCKET_EVENTS.SERVER.ROOM_LEFT, {
      success: true,
      roomId,
      userId,
    });

    io.to(roomId).emit(SOCKET_EVENTS.SERVER.USER_LEFT, {
      roomId,
      hostUserId: removalResult.hostUserId,
      presenterUserId: removalResult.presenterUserId,
      spotlightUserId: removalResult.spotlightUserId,
      room: removalResult.room,
      participant: removalResult.participant,
      participants: removalResult.participants,
    });
  } catch (error) {
    emitMeetingError(socket, error);
  }
}

async function handleDisconnect(io, socket, reason) {
  const liveSession = clearLiveSocketSession(socket.id);

  if (!liveSession) {
    console.log(`[socket] Client disconnected: ${socket.id}. Reason: ${toTrimmedString(reason)}`);
    return;
  }

  try {
    const actorSession = await getRoomParticipantSession({
      roomCode: liveSession.roomCode,
      clientUserId: liveSession.clientUserId,
      allowWaiting: true,
    }).catch(() => null);
    const removalResult = await leaveRoomParticipant({
      roomCode: liveSession.roomCode,
      clientUserId: liveSession.clientUserId,
    });
    await persistMeetingEvent({
      roomAppId: removalResult.room?.id ?? actorSession?.room?.id ?? null,
      roomCode: liveSession.roomCode,
      eventType: 'participant_left',
      actorAppUserId: actorSession?.meetingUser?.id ?? null,
      targetAppUserId: actorSession?.meetingUser?.id ?? null,
      payload: {
        reason: toTrimmedString(reason) || 'disconnect',
      },
    });

    io.to(liveSession.roomCode).emit(SOCKET_EVENTS.SERVER.USER_LEFT, {
      roomId: liveSession.roomCode,
      hostUserId: removalResult.hostUserId,
      presenterUserId: removalResult.presenterUserId,
      spotlightUserId: removalResult.spotlightUserId,
      room: removalResult.room,
      participant: removalResult.participant,
      participants: removalResult.participants,
    });
  } catch (error) {
    if (error instanceof HttpError && error.code === 'PARTICIPANT_NOT_FOUND') {
      return;
    }

    console.error('[socket] Failed to persist disconnect state:', error.message);
  }

  console.log(
    `[socket] ${liveSession.clientUserId} disconnected from room ${liveSession.roomCode}. ` +
      `Reason: ${toTrimmedString(reason)}`,
  );
}

function registerMeetingSocketHandlers(io, socket) {
  console.log(`[socket] Client connected: ${socket.id}`);

  socket.on(SOCKET_EVENTS.CLIENT.JOIN_ROOM, (payload) => {
    void handleJoinRoom(io, socket, payload);
  });

  socket.on(SOCKET_EVENTS.CLIENT.OFFER, (payload) => {
    relaySignalEvent(io, socket, SOCKET_EVENTS.CLIENT.OFFER, payload);
  });

  socket.on(SOCKET_EVENTS.CLIENT.ANSWER, (payload) => {
    relaySignalEvent(io, socket, SOCKET_EVENTS.CLIENT.ANSWER, payload);
  });

  socket.on(SOCKET_EVENTS.CLIENT.ICE_CANDIDATE, (payload) => {
    relaySignalEvent(io, socket, SOCKET_EVENTS.CLIENT.ICE_CANDIDATE, payload);
  });

  socket.on(SOCKET_EVENTS.CLIENT.CHAT_MESSAGE, (payload) => {
    void handleChatMessage(io, socket, payload);
  });

  socket.on(SOCKET_EVENTS.CLIENT.TOGGLE_AUDIO, (payload) => {
    void handleMediaToggle(io, socket, SOCKET_EVENTS.CLIENT.TOGGLE_AUDIO, payload);
  });

  socket.on(SOCKET_EVENTS.CLIENT.TOGGLE_VIDEO, (payload) => {
    void handleMediaToggle(io, socket, SOCKET_EVENTS.CLIENT.TOGGLE_VIDEO, payload);
  });

  socket.on(SOCKET_EVENTS.CLIENT.PARTICIPANT_MEDIA_UPDATED, (payload) => {
    void handleParticipantMediaUpdated(io, socket, payload);
  });

  socket.on(SOCKET_EVENTS.CLIENT.SEND_REACTION, (payload) => {
    handleSendReaction(io, socket, payload);
  });

  socket.on(SOCKET_EVENTS.CLIENT.RAISE_HAND, (payload) => {
    void handleRaiseHand(io, socket, payload, true);
  });

  socket.on(SOCKET_EVENTS.CLIENT.LOWER_HAND, (payload) => {
    void handleRaiseHand(io, socket, payload, false);
  });

  socket.on(SOCKET_EVENTS.CLIENT.START_SCREEN_SHARE, (payload) => {
    void handleScreenShare(io, socket, payload, true);
  });

  socket.on(SOCKET_EVENTS.CLIENT.STOP_SCREEN_SHARE, (payload) => {
    void handleScreenShare(io, socket, payload, false);
  });

  socket.on(SOCKET_EVENTS.CLIENT.SPOTLIGHT_USER, (payload) => {
    void handleSpotlightUser(io, socket, payload);
  });

  socket.on(SOCKET_EVENTS.CLIENT.CLEAR_SPOTLIGHT, (payload) => {
    void handleClearSpotlight(io, socket, payload);
  });

  socket.on(SOCKET_EVENTS.CLIENT.LOWER_HAND_FOR_USER, (payload) => {
    void handleLowerHandForUser(io, socket, payload);
  });

  socket.on(SOCKET_EVENTS.CLIENT.LOWER_ALL_HANDS, (payload) => {
    void handleLowerAllHands(io, socket, payload);
  });

  socket.on(SOCKET_EVENTS.CLIENT.ADMIN_FORCE_MUTE, (payload) => {
    void handleAdminTargetEvent(io, socket, SOCKET_EVENTS.SERVER.ADMIN_FORCE_MUTE, payload);
  });

  socket.on(SOCKET_EVENTS.CLIENT.ADMIN_FORCE_CAMERA_OFF, (payload) => {
    void handleAdminTargetEvent(io, socket, SOCKET_EVENTS.SERVER.ADMIN_FORCE_CAMERA_OFF, payload);
  });

  socket.on(SOCKET_EVENTS.CLIENT.ADMIN_MUTE_ALL, (payload) => {
    void handleAdminRoomEvent(io, socket, SOCKET_EVENTS.SERVER.ADMIN_MUTE_ALL, payload);
  });

  socket.on(SOCKET_EVENTS.CLIENT.ADMIN_CAMERA_OFF_ALL, (payload) => {
    void handleAdminRoomEvent(io, socket, SOCKET_EVENTS.SERVER.ADMIN_CAMERA_OFF_ALL, payload);
  });

  socket.on(SOCKET_EVENTS.CLIENT.KICK_USER, (payload) => {
    void handleKickUser(io, socket, payload);
  });

  socket.on(SOCKET_EVENTS.CLIENT.LEAVE_ROOM, (payload) => {
    void handleLeaveRoom(io, socket, payload);
  });

  socket.on('disconnect', (reason) => {
    lastReactionAtBySocket.delete(socket.id);
    void handleDisconnect(io, socket, reason);
  });
}

export default registerMeetingSocketHandlers;
