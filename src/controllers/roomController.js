import env from '../config/env.js';
import { SOCKET_EVENTS } from '../sockets/meetingSocket.js';
import { listRoomMessages } from '../services/messageService.js';
import { createMeetingEvent } from '../services/meetingEventService.js';
import {
  getActiveRoomRecordingSession,
  listRoomRecordings,
} from '../services/recordingService.js';
import { getRoomSummary } from '../services/summaryService.js';
import { listRoomTranscript } from '../services/transcriptService.js';
import {
  admitWaitingParticipant,
  createRoom,
  denyWaitingParticipant,
  getRoomBootstrap,
  getRoomDetails,
  getRoomHistory,
  getRoomParticipantSession,
  getWaitingRoomState,
  joinRoomByCode,
  leaveRoomParticipant,
  listWaitingParticipantsByRoomCode,
  updateParticipantRole,
  updateRoomSettings,
} from '../services/roomService.js';
import { toPublicUser } from '../utils/meetingMappers.js';

export async function createRoomController(req, res, next) {
  try {
    const authUser = req.auth.user;

    console.info('[rooms] POST /api/rooms', {
      authUserId: authUser.client_user_id,
      authUserName: authUser.display_name,
      body: req.body ?? {},
    });

    const { room, hostUser, hostUserId } = await createRoom({
      title: req.body?.title,
      hostClientUserId: authUser.client_user_id,
      hostUserName: authUser.display_name,
      hostEmail: authUser.email,
      hostAvatarUrl: authUser.avatar_url,
    });

    res.status(201).json({
      success: true,
      message: 'Room created successfully.',
      roomId: room.roomCode,
      room,
      hostUser: toPublicUser(hostUser),
      hostUserId,
      meetingLink: `${env.clientUrl}/meeting/${room.roomCode}`,
    });

    console.info('[rooms] Meeting room created', {
      roomId: room.roomCode,
      hostUserId: hostUser.client_user_id,
      meetingLink: `${env.clientUrl}/meeting/${room.roomCode}`,
    });
  } catch (error) {
    next(error);
  }
}

export async function getRoomController(req, res, next) {
  try {
    const {
      room,
      hostUserId,
      currentRole,
      admissionStatus,
      isRoomLocked,
      roomSettings,
    } = await getRoomDetails({
      roomCode: req.params.roomCode,
      clientUserId: req.auth.user.client_user_id,
    });

    res.status(200).json({
      success: true,
      message: 'Room details loaded successfully.',
      roomId: room.roomCode,
      room,
      hostUserId,
      currentRole,
      admissionStatus,
      isRoomLocked,
      roomSettings,
    });
  } catch (error) {
    next(error);
  }
}

export async function joinRoomController(req, res, next) {
  try {
    const authUser = req.auth.user;
    console.info('[rooms] POST /api/rooms/join', {
      authUserId: authUser.client_user_id,
      authUserName: authUser.display_name,
      roomCode: req.body?.roomCode ?? null,
    });

    const {
      room,
      hostUserId,
      participant,
      participants,
      waitingParticipants,
      role,
      currentRole,
      admissionStatus,
      roomSettings,
    } = await joinRoomByCode({
      roomCode: req.body?.roomCode,
      clientUserId: authUser.client_user_id,
      userName: authUser.display_name,
      email: authUser.email,
      avatarUrl: authUser.avatar_url,
    });

    res.status(200).json({
      success: true,
      message: 'Room joined successfully.',
      roomId: room.roomCode,
      room,
      hostUserId,
      participant,
      participants,
      waitingParticipants,
      role,
      currentRole,
      admissionStatus,
      roomSettings,
    });
  } catch (error) {
    next(error);
  }
}

export async function getRoomBootstrapController(req, res, next) {
  try {
    const {
      room,
      hostUserId,
      participants,
      waitingParticipants,
      meetingEvents,
      currentRole,
      admissionStatus,
      roomSettings,
    } = await getRoomBootstrap({
      roomCode: req.params.roomCode,
      clientUserId: req.auth.user.client_user_id,
    });
    const canLoadRoomArtifacts =
      admissionStatus === 'admitted' || ['host', 'cohost'].includes(currentRole);
    const [messages, recordings, roomRecordingSession, transcriptSegments, meetingSummary] = canLoadRoomArtifacts
      ? await Promise.all([
          listRoomMessages(req.params.roomCode, {
            clientUserId: req.auth.user.client_user_id,
          }),
          listRoomRecordings(req.params.roomCode, {
            clientUserId: req.auth.user.client_user_id,
          }),
          getActiveRoomRecordingSession(req.params.roomCode),
          listRoomTranscript({
            roomCode: req.params.roomCode,
            clientUserId: req.auth.user.client_user_id,
          }),
          getRoomSummary({
            roomCode: req.params.roomCode,
            clientUserId: req.auth.user.client_user_id,
          }),
        ])
      : [[], [], null, [], null];

    res.status(200).json({
      success: true,
      message: 'Room bootstrap loaded successfully.',
      roomId: room.roomCode,
      room,
      hostUserId,
      participants,
      waitingParticipants,
      messages,
      recordings,
      currentRole,
      admissionStatus,
      roomSettings,
      roomRecordingSession,
      meetingEvents,
      transcriptSegments,
      meetingSummary,
    });
  } catch (error) {
    next(error);
  }
}

export async function getWaitingRoomController(req, res, next) {
  try {
    const state = await getWaitingRoomState({
      roomCode: req.params.roomCode,
      clientUserId: req.auth.user.client_user_id,
    });

    res.status(200).json({
      success: true,
      message: 'Waiting room state loaded successfully.',
      roomId: req.params.roomCode,
      ...state,
    });
  } catch (error) {
    next(error);
  }
}

export async function listWaitingParticipantsController(req, res, next) {
  try {
    const payload = await listWaitingParticipantsByRoomCode({
      roomCode: req.params.roomCode,
      clientUserId: req.auth.user.client_user_id,
    });

    res.status(200).json({
      success: true,
      message: 'Waiting participants loaded successfully.',
      roomId: req.params.roomCode,
      ...payload,
    });
  } catch (error) {
    next(error);
  }
}

export async function admitWaitingParticipantController(req, res, next) {
  try {
    const payload = await admitWaitingParticipant({
      roomCode: req.params.roomCode,
      actorClientUserId: req.auth.user.client_user_id,
      targetClientUserId: req.body?.targetUserId,
    });
    const io = req.app.get('io');

    io?.to(req.params.roomCode).emit(SOCKET_EVENTS.SERVER.WAITING_ROOM_UPDATED, {
      roomId: req.params.roomCode,
      room: payload.room,
      waitingParticipants: payload.waitingParticipants,
      participants: payload.participants,
    });

    if (payload.targetSocketId) {
      io?.to(payload.targetSocketId).emit(SOCKET_EVENTS.SERVER.PARTICIPANT_ADMITTED, {
        roomId: req.params.roomCode,
        room: payload.room,
        participant: payload.participant,
      });
    }

    res.status(200).json({
      success: true,
      message: 'Participant admitted successfully.',
      roomId: req.params.roomCode,
      ...payload,
    });
  } catch (error) {
    next(error);
  }
}

export async function denyWaitingParticipantController(req, res, next) {
  try {
    const payload = await denyWaitingParticipant({
      roomCode: req.params.roomCode,
      actorClientUserId: req.auth.user.client_user_id,
      targetClientUserId: req.body?.targetUserId,
    });
    const io = req.app.get('io');

    io?.to(req.params.roomCode).emit(SOCKET_EVENTS.SERVER.WAITING_ROOM_UPDATED, {
      roomId: req.params.roomCode,
      room: payload.room,
      waitingParticipants: payload.waitingParticipants,
    });

    if (payload.targetSocketId) {
      io?.to(payload.targetSocketId).emit(SOCKET_EVENTS.SERVER.PARTICIPANT_DENIED, {
        roomId: req.params.roomCode,
        room: payload.room,
        participant: payload.participant,
      });
    }

    res.status(200).json({
      success: true,
      message: 'Participant denied successfully.',
      roomId: req.params.roomCode,
      ...payload,
    });
  } catch (error) {
    next(error);
  }
}

export async function updateRoomSettingsController(req, res, next) {
  try {
    const payload = await updateRoomSettings({
      roomCode: req.params.roomCode,
      actorClientUserId: req.auth.user.client_user_id,
      settings: req.body ?? {},
    });
    req.app.get('io')?.to(req.params.roomCode).emit(SOCKET_EVENTS.SERVER.ROOM_SETTINGS_UPDATED, {
      roomId: req.params.roomCode,
      room: payload.room,
      roomSettings: payload.roomSettings,
      isRoomLocked: payload.isRoomLocked,
    });

    res.status(200).json({
      success: true,
      message: 'Room settings updated successfully.',
      roomId: req.params.roomCode,
      ...payload,
    });
  } catch (error) {
    next(error);
  }
}

export async function promoteParticipantRoleController(req, res, next) {
  try {
    const payload = await updateParticipantRole({
      roomCode: req.params.roomCode,
      actorClientUserId: req.auth.user.client_user_id,
      targetClientUserId: req.body?.targetUserId,
      role: 'cohost',
    });
    req.app.get('io')?.to(req.params.roomCode).emit(SOCKET_EVENTS.SERVER.PARTICIPANT_ROLE_UPDATED, {
      roomId: req.params.roomCode,
      participant: payload.participant,
    });

    res.status(200).json({
      success: true,
      message: 'Participant promoted to co-host successfully.',
      roomId: req.params.roomCode,
      ...payload,
    });
  } catch (error) {
    next(error);
  }
}

export async function demoteParticipantRoleController(req, res, next) {
  try {
    const payload = await updateParticipantRole({
      roomCode: req.params.roomCode,
      actorClientUserId: req.auth.user.client_user_id,
      targetClientUserId: req.body?.targetUserId,
      role: 'participant',
    });
    req.app.get('io')?.to(req.params.roomCode).emit(SOCKET_EVENTS.SERVER.PARTICIPANT_ROLE_UPDATED, {
      roomId: req.params.roomCode,
      participant: payload.participant,
    });

    res.status(200).json({
      success: true,
      message: 'Co-host role removed successfully.',
      roomId: req.params.roomCode,
      ...payload,
    });
  } catch (error) {
    next(error);
  }
}

export async function getRoomHistoryController(req, res, next) {
  try {
    const payload = await getRoomHistory({
      roomCode: req.params.roomCode,
      clientUserId: req.auth.user.client_user_id,
    });
    const [messages, recordings, transcriptSegments, meetingSummary] = await Promise.all([
      listRoomMessages(req.params.roomCode, {
        clientUserId: req.auth.user.client_user_id,
      }),
      listRoomRecordings(req.params.roomCode, {
        clientUserId: req.auth.user.client_user_id,
      }),
      listRoomTranscript({
        roomCode: req.params.roomCode,
        clientUserId: req.auth.user.client_user_id,
      }),
      getRoomSummary({
        roomCode: req.params.roomCode,
        clientUserId: req.auth.user.client_user_id,
      }),
    ]);

    res.status(200).json({
      success: true,
      message: 'Meeting history loaded successfully.',
      roomId: req.params.roomCode,
      ...payload,
      messages,
      recordings,
      transcriptSegments,
      meetingSummary,
    });
  } catch (error) {
    next(error);
  }
}

export async function leaveRoomController(req, res, next) {
  try {
    const actorSession = await getRoomParticipantSession({
      roomCode: req.params.roomCode,
      clientUserId: req.auth.user.client_user_id,
      allowWaiting: true,
    }).catch(() => null);
    const payload = await leaveRoomParticipant({
      roomCode: req.params.roomCode,
      clientUserId: req.auth.user.client_user_id,
    });

    await createMeetingEvent({
      roomId: actorSession?.room?.id ?? payload.room?.id ?? null,
      actorUserId: actorSession?.meetingUser?.id ?? null,
      targetUserId: actorSession?.meetingUser?.id ?? null,
      eventType: 'participant_left',
      payload: {
        roomCode: req.params.roomCode,
        reason: 'leave-via-http',
      },
    }).catch(() => null);

    res.status(200).json({
      success: true,
      message: 'Participant left the room successfully.',
      roomId: req.params.roomCode,
      ...payload,
    });
  } catch (error) {
    next(error);
  }
}
