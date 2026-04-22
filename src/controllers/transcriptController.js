import { appendTranscriptSegment, exportRoomTranscript, listRoomTranscript } from '../services/transcriptService.js';

export async function listRoomTranscriptController(req, res, next) {
  try {
    const transcriptSegments = await listRoomTranscript({
      roomCode: req.params.roomCode,
      clientUserId: req.auth.user.client_user_id,
    });

    res.status(200).json({
      success: true,
      message: 'Meeting transcript loaded successfully.',
      roomId: req.params.roomCode,
      transcriptStatus: transcriptSegments.some((segment) => segment.isFinal) ? 'ready' : 'pending',
      transcriptSegments,
    });
  } catch (error) {
    next(error);
  }
}

export async function appendTranscriptSegmentController(req, res, next) {
  try {
    const transcriptSegment = await appendTranscriptSegment({
      roomCode: req.params.roomCode,
      clientUserId: req.auth.user.client_user_id,
      content: req.body?.content,
      speakerLabel: req.body?.speakerLabel,
      isFinal: req.body?.isFinal,
      startedAt: req.body?.startedAt,
      endedAt: req.body?.endedAt,
    });

    res.status(201).json({
      success: true,
      message: 'Transcript segment saved successfully.',
      roomId: req.params.roomCode,
      transcriptSegment,
    });
  } catch (error) {
    next(error);
  }
}

export async function exportRoomTranscriptController(req, res, next) {
  try {
    const payload = await exportRoomTranscript({
      roomCode: req.params.roomCode,
      clientUserId: req.auth.user.client_user_id,
    });

    res.status(200).json({
      success: true,
      message: 'Meeting transcript exported successfully.',
      roomId: req.params.roomCode,
      ...payload,
    });
  } catch (error) {
    next(error);
  }
}
