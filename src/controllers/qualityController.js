import { getParticipantQualityHistory, getRoomQualityDiagnostics, recordParticipantQualitySample } from '../services/qualityService.js';

export async function recordParticipantQualitySampleController(req, res, next) {
  try {
    const payload = await recordParticipantQualitySample({
      roomCode: req.body?.roomCode,
      clientUserId: req.auth.user.client_user_id,
      packetLossPct: req.body?.packetLossPct,
      jitterMs: req.body?.jitterMs,
      roundTripTimeMs: req.body?.roundTripTimeMs,
      audioBitrateKbps: req.body?.audioBitrateKbps,
      videoBitrateKbps: req.body?.videoBitrateKbps,
      qualityLabel: req.body?.qualityLabel,
    });

    res.status(201).json({
      success: true,
      message: 'Meeting quality sample recorded successfully.',
      roomId: req.body?.roomCode ?? null,
      ...payload,
    });
  } catch (error) {
    next(error);
  }
}

export async function getRoomQualityDiagnosticsController(req, res, next) {
  try {
    const payload = await getRoomQualityDiagnostics({
      roomCode: req.params.roomCode,
      clientUserId: req.auth.user.client_user_id,
    });

    res.status(200).json({
      success: true,
      message: 'Meeting diagnostics loaded successfully.',
      roomId: req.params.roomCode,
      ...payload,
    });
  } catch (error) {
    next(error);
  }
}

export async function getParticipantQualityHistoryController(req, res, next) {
  try {
    const payload = await getParticipantQualityHistory({
      roomCode: req.params.roomCode,
      clientUserId: req.auth.user.client_user_id,
      targetClientUserId: req.params.userId,
    });

    res.status(200).json({
      success: true,
      message: 'Participant quality history loaded successfully.',
      roomId: req.params.roomCode,
      ...payload,
    });
  } catch (error) {
    next(error);
  }
}
