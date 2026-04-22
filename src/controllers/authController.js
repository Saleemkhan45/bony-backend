import {
  createMeetingSession,
  getAuthenticatedMeetingSession,
} from '../services/authService.js';
import { extractBearerToken } from '../middleware/authMiddleware.js';

export async function createMeetingSessionController(req, res, next) {
  try {
    console.info('[auth] POST /api/auth/session', {
      hasBearerToken: Boolean(extractBearerToken(req)),
      requestedUserName: req.body?.userName ?? null,
    });

    const session = await createMeetingSession({
      currentToken: extractBearerToken(req),
      userName: req.body?.userName,
      email: req.body?.email,
      avatarUrl: req.body?.avatarUrl,
    });

    res.status(201).json({
      success: true,
      message: 'Meeting session created successfully.',
      token: session.token,
      user: session.user,
    });

    console.info('[auth] Session created', {
      userId: session.user.userId,
      userName: session.user.userName,
    });
  } catch (error) {
    next(error);
  }
}

export async function getCurrentMeetingSessionController(req, res, next) {
  try {
    const session = await getAuthenticatedMeetingSession(extractBearerToken(req));

    res.status(200).json({
      success: true,
      message: 'Authenticated meeting session loaded successfully.',
      token: extractBearerToken(req),
      user: session.user,
    });
  } catch (error) {
    next(error);
  }
}
