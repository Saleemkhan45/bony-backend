import { SOCKET_EVENTS } from '../sockets/meetingSocket.js';
import {
  listRoomRecordingSessions,
  listRoomRecordings,
  startRoomRecordingSession,
  stopRoomRecordingSession,
  uploadRoomRecording,
} from '../services/recordingService.js';

export async function listRoomRecordingsController(req, res, next) {
  try {
    const recordings = await listRoomRecordings(req.params.roomCode, {
      clientUserId: req.auth.user.client_user_id,
    });

    res.status(200).json({
      success: true,
      message: 'Room recordings loaded successfully.',
      roomId: req.params.roomCode,
      recordings,
    });
  } catch (error) {
    next(error);
  }
}

export async function uploadRoomRecordingController(req, res, next) {
  try {
    const authUser = req.auth.user;
    console.info('[recordings] POST /api/recordings/upload', {
      authUserId: authUser.client_user_id,
      roomCode: req.body?.roomCode ?? null,
      hasFile: Boolean(req.file),
      fileSize: req.file?.size ?? 0,
    });
    const recording = await uploadRoomRecording({
      roomCode: req.body?.roomCode,
      clientUserId: authUser.client_user_id,
      fileBuffer: req.file?.buffer,
      fileName: req.file?.originalname,
      fileSize: req.file?.size ?? 0,
      mimeType: req.file?.mimetype,
    });

    res.status(201).json({
      success: true,
      message: 'Recording uploaded successfully.',
      roomId: req.body?.roomCode ?? null,
      recording,
    });
  } catch (error) {
    next(error);
  }
}

export async function startRoomRecordingSessionController(req, res, next) {
  try {
    const recordingSession = await startRoomRecordingSession({
      roomCode: req.body?.roomCode,
      clientUserId: req.auth.user.client_user_id,
    });
    req.app.get('io')?.to(req.body?.roomCode ?? '').emit(
      SOCKET_EVENTS.SERVER.ROOM_RECORDING_SESSION_UPDATED,
      {
        roomId: req.body?.roomCode ?? null,
        recordingSession,
      },
    );

    res.status(200).json({
      success: true,
      message: 'Room recording session started successfully.',
      roomId: req.body?.roomCode ?? null,
      recordingSession,
    });
  } catch (error) {
    next(error);
  }
}

export async function stopRoomRecordingSessionController(req, res, next) {
  try {
    const recordingSession = await stopRoomRecordingSession({
      roomCode: req.body?.roomCode,
      clientUserId: req.auth.user.client_user_id,
    });
    req.app.get('io')?.to(req.body?.roomCode ?? '').emit(
      SOCKET_EVENTS.SERVER.ROOM_RECORDING_SESSION_UPDATED,
      {
        roomId: req.body?.roomCode ?? null,
        recordingSession,
      },
    );

    res.status(200).json({
      success: true,
      message: 'Room recording session stopped successfully.',
      roomId: req.body?.roomCode ?? null,
      recordingSession,
    });
  } catch (error) {
    next(error);
  }
}

export async function listRoomRecordingSessionsController(req, res, next) {
  try {
    const recordingSessions = await listRoomRecordingSessions({
      roomCode: req.params.roomCode,
      clientUserId: req.auth.user.client_user_id,
    });

    res.status(200).json({
      success: true,
      message: 'Room recording sessions loaded successfully.',
      roomId: req.params.roomCode,
      recordingSessions,
    });
  } catch (error) {
    next(error);
  }
}
