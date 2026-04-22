import { getRoomSummary, upsertRoomSummary } from '../services/summaryService.js';

export async function getRoomSummaryController(req, res, next) {
  try {
    const meetingSummary = await getRoomSummary({
      roomCode: req.params.roomCode,
      clientUserId: req.auth.user.client_user_id,
    });

    res.status(200).json({
      success: true,
      message: 'Meeting summary loaded successfully.',
      roomId: req.params.roomCode,
      meetingSummary,
    });
  } catch (error) {
    next(error);
  }
}

export async function updateRoomSummaryController(req, res, next) {
  try {
    const meetingSummary = await upsertRoomSummary({
      roomCode: req.params.roomCode,
      clientUserId: req.auth.user.client_user_id,
      status: req.body?.status,
      summaryText: req.body?.summaryText,
      actionItems: req.body?.actionItems,
      decisions: req.body?.decisions,
      generatedBy: req.body?.generatedBy,
    });

    res.status(200).json({
      success: true,
      message: 'Meeting summary updated successfully.',
      roomId: req.params.roomCode,
      meetingSummary,
    });
  } catch (error) {
    next(error);
  }
}
