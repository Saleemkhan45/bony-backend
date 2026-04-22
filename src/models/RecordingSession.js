import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';

const recordingSessionSchema = new mongoose.Schema(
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
    started_by: {
      type: String,
      default: null,
      alias: 'startedBy',
    },
    stopped_by: {
      type: String,
      default: null,
      alias: 'stoppedBy',
    },
    status: {
      type: String,
      default: 'active',
    },
    provider: {
      type: String,
      default: 'manual',
    },
    file_url: {
      type: String,
      default: null,
      alias: 'fileUrl',
    },
    file_path: {
      type: String,
      default: null,
      alias: 'filePath',
    },
    started_at: {
      type: Date,
      default: Date.now,
      alias: 'startedAt',
    },
    stopped_at: {
      type: Date,
      default: null,
      alias: 'stoppedAt',
    },
  },
  {
    collection: 'recording_sessions',
    bufferCommands: false,
    timestamps: {
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
    versionKey: false,
    strict: false,
  },
);

const RecordingSession = mongoose.models.RecordingSession
  || mongoose.model('RecordingSession', recordingSessionSchema);

export default RecordingSession;
