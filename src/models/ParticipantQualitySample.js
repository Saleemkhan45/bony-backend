import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';

const participantQualitySampleSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      default: () => randomUUID(),
      unique: true,
      index: true,
    },
    room_id: {
      type: String,
      required: true,
      index: true,
      alias: 'roomId',
    },
    user_id: {
      type: String,
      required: true,
      index: true,
      alias: 'userId',
    },
    packet_loss_pct: {
      type: Number,
      default: null,
      alias: 'packetLossPct',
    },
    jitter_ms: {
      type: Number,
      default: null,
      alias: 'jitterMs',
    },
    round_trip_time_ms: {
      type: Number,
      default: null,
      alias: 'roundTripTimeMs',
    },
    audio_bitrate_kbps: {
      type: Number,
      default: null,
      alias: 'audioBitrateKbps',
    },
    video_bitrate_kbps: {
      type: Number,
      default: null,
      alias: 'videoBitrateKbps',
    },
    quality_label: {
      type: String,
      default: 'unknown',
      alias: 'qualityLabel',
    },
    sampled_at: {
      type: Date,
      default: Date.now,
      alias: 'sampledAt',
    },
  },
  {
    collection: 'participant_quality_samples',
    timestamps: {
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
    versionKey: false,
    strict: false,
  },
);

const ParticipantQualitySample = mongoose.models.ParticipantQualitySample
  || mongoose.model('ParticipantQualitySample', participantQualitySampleSchema);

export default ParticipantQualitySample;
