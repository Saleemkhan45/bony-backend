import { Router } from 'express';
import multer from 'multer';
import {
  listRoomRecordingSessionsController,
  listRoomRecordingsController,
  startRoomRecordingSessionController,
  stopRoomRecordingSessionController,
  uploadRoomRecordingController,
} from '../controllers/recordingController.js';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 250 * 1024 * 1024,
  },
});

router.get('/:roomCode', listRoomRecordingsController);
router.get('/sessions/:roomCode', listRoomRecordingSessionsController);
router.post('/sessions/start', startRoomRecordingSessionController);
router.post('/sessions/stop', stopRoomRecordingSessionController);
router.post('/upload', upload.single('recording'), uploadRoomRecordingController);

export default router;
