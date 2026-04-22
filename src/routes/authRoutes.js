import { Router } from 'express';
import {
  createMeetingSessionController,
  getCurrentMeetingSessionController,
} from '../controllers/authController.js';

const router = Router();

router.post('/session', createMeetingSessionController);
router.get('/me', getCurrentMeetingSessionController);

export default router;
