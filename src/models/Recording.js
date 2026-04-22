import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';

const recordingSchema = new mongoose.Schema(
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
    room_code: {
      type: String,
      default: null,
      index: true,
      alias: 'roomCode',
    },
    recorded_by: {
      type: String,
      default: null,
      alias: 'recordedBy',
    },
    recorded_by_name: {
      type: String,
      default: null,
      alias: 'recordedByName',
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
    file_name: {
      type: String,
      default: null,
      alias: 'fileName',
    },
    file_size: {
      type: Number,
      default: 0,
      alias: 'fileSize',
    },
  },
  {
    collection: 'recordings',
    bufferCommands: false,
    timestamps: {
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
    versionKey: false,
    strict: false,
  },
);

const Recording = mongoose.models.Recording || mongoose.model('Recording', recordingSchema);

export default Recording;
