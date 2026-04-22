import { Router } from 'express';
import {
  getParticipantQualityHistoryController,
  getRoomQualityDiagnosticsController,
  recordParticipantQualitySampleController,
} from '../controllers/qualityController.js';

const router = Router();

router.post('/samples', recordParticipantQualitySampleController);
router.get('/:roomCode/:userId', getParticipantQualityHistoryController);
router.get('/:roomCode', getRoomQualityDiagnosticsController);

export default router;
