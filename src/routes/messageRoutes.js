import { Router } from 'express';
import {
  createRoomMessageController,
  listRoomMessagesController,
} from '../controllers/messageController.js';

const router = Router();

router.post('/', createRoomMessageController);
router.get('/:roomCode', listRoomMessagesController);

export default router;
