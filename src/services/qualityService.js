import env from '../config/env.js';
import ParticipantQualitySample from '../models/ParticipantQualitySample.js';
import { createHttpError } from '../utils/httpError.js';
import { normalizeMongoRecord, normalizeMongoRecords } from '../utils/mongoNormalize.js';
import { toPublicQualitySample, toPublicRoomQualitySummary } from '../utils/meetingMappers.js';
import { getRoomParticipantSession } from './roomService.js';
import { getMeetingUserByClientUserId, getMeetingUserById } from './userService.js';

const QUALITY_RANK = Object.freeze({
  poor: 3,
  fair: 2,
  good: 1,
  unknown: 0,
});

function normalizeMetric(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const parsedValue = Number(value);

  if (!Number.isFinite(parsedValue)) {
    return null;
  }

  return Math.round(parsedValue * 100) / 100;
}

function averageMetric(samples, key) {
  const numericValues = samples
    .map((sample) => sample[key])
    .filter((value) => typeof value === 'number' && Number.isFinite(value));

  if (numericValues.length === 0) {
    return null;
  }

  return Math.round((numericValues.reduce((total, value) => total + value, 0) / numericValues.length) * 100) / 100;
}

function deriveQualityLabel({ packetLossPct, jitterMs, roundTripTimeMs }) {
  if (
    (typeof packetLossPct === 'number' && packetLossPct >= 8) ||
    (typeof jitterMs === 'number' && jitterMs >= 120) ||
    (typeof roundTripTimeMs === 'number' && roundTripTimeMs >= 450)
  ) {
    return 'poor';
  }

  if (
    (typeof packetLossPct === 'number' && packetLossPct >= 3) ||
    (typeof jitterMs === 'number' && jitterMs >= 45) ||
    (typeof roundTripTimeMs === 'number' && roundTripTimeMs >= 220)
  ) {
    return 'fair';
  }

  if (
    typeof packetLossPct === 'number' ||
    typeof jitterMs === 'number' ||
    typeof roundTripTimeMs === 'number'
  ) {
    return 'good';
  }

  return 'unknown';
}

async function listQualitySampleRecords(roomId, { limit = 120, userId = null } = {}) {
  try {
    const filter = {
      room_id: roomId,
    };

    if (userId) {
      filter.user_id = userId;
    }

    return normalizeMongoRecords(await ParticipantQualitySample.find(filter)
      .sort({ sampled_at: -1 })
      .limit(limit)
      .lean());
  } catch (error) {
    throw createHttpError(500, 'Unable to load meeting diagnostics.', 'QUALITY_LOOKUP_FAILED', {
      detail: error.message,
    });
  }
}

function getLatestSamplesByUser(samples) {
  const seenUserIds = new Set();
  const latestSamples = [];

  samples.forEach((sample) => {
    if (seenUserIds.has(sample.user_id)) {
      return;
    }

    seenUserIds.add(sample.user_id);
    latestSamples.push(sample);
  });

  return latestSamples;
}

async function toPublicSample(sample) {
  if (!sample) {
    return null;
  }

  const meetingUser = await getMeetingUserById(sample.user_id).catch(() => null);

  return toPublicQualitySample(sample, {
    userId: meetingUser?.client_user_id ?? null,
    userName: meetingUser?.display_name ?? null,
  });
}

async function buildRoomQualitySummary(samples) {
  const latestSamples = getLatestSamplesByUser(samples);
  const worstSample = latestSamples.reduce((currentWorst, candidateSample) => {
    if (!currentWorst) {
      return candidateSample;
    }

    return QUALITY_RANK[candidateSample.quality_label] > QUALITY_RANK[currentWorst.quality_label]
      ? candidateSample
      : currentWorst;
  }, null);
  const worstUser = worstSample?.user_id
    ? await getMeetingUserById(worstSample.user_id).catch(() => null)
    : null;

  return toPublicRoomQualitySummary({
    qualityLabel: worstSample?.quality_label ?? 'unknown',
    participantCount: latestSamples.length,
    sampleCount: samples.length,
    updatedAt: latestSamples[0]?.sampled_at ?? null,
    worstParticipantUserId: worstUser?.client_user_id ?? null,
    worstParticipantUserName: worstUser?.display_name ?? null,
    averagePacketLossPct: averageMetric(latestSamples, 'packet_loss_pct'),
    averageJitterMs: averageMetric(latestSamples, 'jitter_ms'),
    averageRoundTripTimeMs: averageMetric(latestSamples, 'round_trip_time_ms'),
  });
}

export async function recordParticipantQualitySample({
  roomCode,
  clientUserId,
  packetLossPct = null,
  jitterMs = null,
  roundTripTimeMs = null,
  audioBitrateKbps = null,
  videoBitrateKbps = null,
  qualityLabel = null,
}) {
  const { room, meetingUser } = await getRoomParticipantSession({
    roomCode,
    clientUserId,
  });
  const nextMetrics = {
    packet_loss_pct: normalizeMetric(packetLossPct),
    jitter_ms: normalizeMetric(jitterMs),
    round_trip_time_ms: normalizeMetric(roundTripTimeMs),
    audio_bitrate_kbps: normalizeMetric(audioBitrateKbps),
    video_bitrate_kbps: normalizeMetric(videoBitrateKbps),
  };
  const nextQualityLabel =
    typeof qualityLabel === 'string' && qualityLabel.trim()
      ? qualityLabel.trim().toLowerCase()
      : deriveQualityLabel({
          packetLossPct: nextMetrics.packet_loss_pct,
          jitterMs: nextMetrics.jitter_ms,
          roundTripTimeMs: nextMetrics.round_trip_time_ms,
        });

  let sampleRecord;

  try {
    sampleRecord = normalizeMongoRecord(await ParticipantQualitySample.create({
      room_id: room.id,
      user_id: meetingUser.id,
      ...nextMetrics,
      quality_label: nextQualityLabel,
    }));
    console.info('[mongo] quality sample saved', {
      qualitySampleId: sampleRecord.id,
      roomId: room.id,
      userId: meetingUser.id,
    });
  } catch (error) {
    throw createHttpError(500, 'Unable to record the quality sample.', 'QUALITY_CREATE_FAILED', {
      detail: error.message,
    });
  }
  const recentSamples = await listQualitySampleRecords(room.id);

  return {
    qualitySample: await toPublicSample(sampleRecord),
    roomQualitySummary: await buildRoomQualitySummary(recentSamples),
  };
}

export async function getRoomQualityDiagnostics({ roomCode, clientUserId }) {
  const { room } = await getRoomParticipantSession({
    roomCode,
    clientUserId,
  });
  const samples = await listQualitySampleRecords(room.id);
  const latestSamples = getLatestSamplesByUser(samples);

  return {
    roomQualitySummary: await buildRoomQualitySummary(samples),
    qualitySamples: await Promise.all(latestSamples.map((sample) => toPublicSample(sample))),
  };
}

export async function getParticipantQualityHistory({
  roomCode,
  clientUserId,
  targetClientUserId,
  limit = 40,
}) {
  const { room } = await getRoomParticipantSession({
    roomCode,
    clientUserId,
  });
  const targetUser = await getMeetingUserByClientUserId(targetClientUserId);
  const qualitySamples = await listQualitySampleRecords(room.id, {
    userId: targetUser.id,
    limit,
  });

  return {
    userId: targetUser.client_user_id,
    userName: targetUser.display_name,
    qualityHistory: await Promise.all(qualitySamples.map((sample) => toPublicSample(sample))),
  };
}
