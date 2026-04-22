import { Router } from 'express';
import { getRoomSummaryController, updateRoomSummaryController } from '../controllers/summaryController.js';

const router = Router();

router.get('/:roomCode', getRoomSummaryController);
router.patch('/:roomCode', updateRoomSummaryController);

export default router;
