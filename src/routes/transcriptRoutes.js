import { Router } from 'express';
import {
  appendTranscriptSegmentController,
  exportRoomTranscriptController,
  listRoomTranscriptController,
} from '../controllers/transcriptController.js';

const router = Router();

router.get('/:roomCode/export', exportRoomTranscriptController);
router.get('/:roomCode', listRoomTranscriptController);
router.post('/:roomCode', appendTranscriptSegmentController);

export default router;
