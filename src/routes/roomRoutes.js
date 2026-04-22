import { Router } from 'express';
import {
  admitWaitingParticipantController,
  createRoomController,
  demoteParticipantRoleController,
  denyWaitingParticipantController,
  getRoomController,
  getRoomBootstrapController,
  getRoomHistoryController,
  getWaitingRoomController,
  joinRoomController,
  leaveRoomController,
  listWaitingParticipantsController,
  promoteParticipantRoleController,
  updateRoomSettingsController,
} from '../controllers/roomController.js';

const router = Router();

router.post('/create', createRoomController);
router.post('/join', joinRoomController);
router.post('/', createRoomController);
router.get('/:roomCode/waiting', getWaitingRoomController);
router.get('/:roomCode/waiting/participants', listWaitingParticipantsController);
router.post('/:roomCode/admit', admitWaitingParticipantController);
router.post('/:roomCode/deny', denyWaitingParticipantController);
router.post('/:roomCode/leave', leaveRoomController);
router.patch('/:roomCode/settings', updateRoomSettingsController);
router.post('/:roomCode/roles/promote', promoteParticipantRoleController);
router.post('/:roomCode/roles/demote', demoteParticipantRoleController);
router.get('/:roomCode/history', getRoomHistoryController);
router.get('/:roomCode/bootstrap', getRoomBootstrapController);
router.get('/:roomCode', getRoomController);

export default router;
