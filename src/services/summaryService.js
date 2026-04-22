import env from '../config/env.js';
import MeetingSummary from '../models/MeetingSummary.js';
import { createHttpError } from '../utils/httpError.js';
import { normalizeMongoRecord } from '../utils/mongoNormalize.js';
import { toPublicMeetingSummary } from '../utils/meetingMappers.js';
import { getRoomParticipantSession } from './roomService.js';

const VALID_SUMMARY_STATUSES = new Set(['pending', 'ready', 'failed']);

function buildFallbackSummary(roomId) {
  return {
    id: null,
    room_id: roomId,
    status: 'pending',
    summary_text: null,
    action_items: [],
    decisions: [],
    generated_by: env.summaryProvider,
    created_at: null,
    updated_at: null,
  };
}

function assertModerator(participant) {
  const role = participant?.role ?? (participant?.is_host ? 'host' : 'participant');

  if (!['host', 'cohost'].includes(role)) {
    throw createHttpError(403, 'Only the host or a co-host can update the meeting summary.', 'FORBIDDEN');
  }
}

function normalizeSummaryStatus(status) {
  const normalizedStatus = typeof status === 'string' ? status.trim().toLowerCase() : '';

  if (!VALID_SUMMARY_STATUSES.has(normalizedStatus)) {
    throw createHttpError(400, 'Summary status is invalid.', 'INVALID_SUMMARY_STATUS');
  }

  return normalizedStatus;
}

async function getLatestSummaryRecord(roomId) {
  try {
    return normalizeMongoRecord(await MeetingSummary.findOne({
      room_id: roomId,
    })
      .sort({ updated_at: -1 })
      .lean());
  } catch (error) {
    throw createHttpError(500, 'Unable to load the meeting summary.', 'SUMMARY_LOOKUP_FAILED', {
      detail: error.message,
    });
  }
}

export async function getRoomSummary({ roomCode, clientUserId }) {
  const { room } = await getRoomParticipantSession({
    roomCode,
    clientUserId,
  });
  const summary = await getLatestSummaryRecord(room.id);

  return toPublicMeetingSummary(summary ?? buildFallbackSummary(room.id));
}

export async function upsertRoomSummary({
  roomCode,
  clientUserId,
  status = 'ready',
  summaryText = '',
  actionItems = [],
  decisions = [],
  generatedBy = 'manual',
}) {
  const { room, participant } = await getRoomParticipantSession({
    roomCode,
    clientUserId,
  });
  assertModerator(participant);
  const existingSummary = await getLatestSummaryRecord(room.id);
  const nextSummaryRecord = {
    room_id: room.id,
    room_code: room.room_code ?? null,
    status: normalizeSummaryStatus(status),
    summary_text: typeof summaryText === 'string' ? summaryText.trim() || null : null,
    action_items: Array.isArray(actionItems) ? actionItems : [],
    decisions: Array.isArray(decisions) ? decisions : [],
    generated_by: generatedBy || 'manual',
  };

  if (existingSummary?.id) {
    try {
      await MeetingSummary.updateOne(
        { id: existingSummary.id },
        { $set: nextSummaryRecord },
      );

      const updatedSummary = normalizeMongoRecord(await MeetingSummary.findOne({
        id: existingSummary.id,
      }).lean());
      console.info('[mongo] summary saved', {
        summaryId: updatedSummary?.id ?? existingSummary.id,
        roomId: room.id,
        mode: 'update',
      });

      return toPublicMeetingSummary(updatedSummary);
    } catch (error) {
      throw createHttpError(500, 'Unable to update the meeting summary.', 'SUMMARY_UPDATE_FAILED', {
        detail: error.message,
      });
    }
  }

  try {
    const createdSummary = normalizeMongoRecord(await MeetingSummary.create(nextSummaryRecord));
    console.info('[mongo] summary saved', {
      summaryId: createdSummary.id,
      roomId: room.id,
      mode: 'create',
    });

    return toPublicMeetingSummary(createdSummary);
  } catch (error) {
    throw createHttpError(500, 'Unable to create the meeting summary.', 'SUMMARY_CREATE_FAILED', {
      detail: error.message,
    });
  }
}
