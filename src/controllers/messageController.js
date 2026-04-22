import { createRoomMessage, listRoomMessages } from '../services/messageService.js';

export async function listRoomMessagesController(req, res, next) {
  try {
    const messages = await listRoomMessages(req.params.roomCode, {
      clientUserId: req.auth.user.client_user_id,
    });

    res.status(200).json({
      success: true,
      message: 'Room messages loaded successfully.',
      roomId: req.params.roomCode,
      messages,
    });
  } catch (error) {
    next(error);
  }
}

export async function createRoomMessageController(req, res, next) {
  try {
    const authUser = req.auth.user;
    console.info('[messages] POST /api/messages', {
      authUserId: authUser.client_user_id,
      roomCode: req.body?.roomCode ?? null,
      hasContent: Boolean(req.body?.content),
    });
    const message = await createRoomMessage({
      roomCode: req.body?.roomCode,
      clientUserId: authUser.client_user_id,
      content: req.body?.content,
    });

    res.status(201).json({
      success: true,
      message: 'Room message created successfully.',
      roomId: req.body?.roomCode ?? null,
      message,
    });
  } catch (error) {
    next(error);
  }
}
