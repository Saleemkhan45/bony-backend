import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';

const transcriptSegmentSchema = new mongoose.Schema(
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
    speaker_user_id: {
      type: String,
      default: null,
      alias: 'speakerUserId',
    },
    speaker_user_name: {
      type: String,
      default: null,
      alias: 'speakerUserName',
    },
    speaker_label: {
      type: String,
      default: null,
      alias: 'speakerLabel',
    },
    content: {
      type: String,
      required: true,
    },
    is_final: {
      type: Boolean,
      default: false,
      alias: 'isFinal',
    },
    started_at: {
      type: Date,
      default: null,
      alias: 'startedAt',
    },
    ended_at: {
      type: Date,
      default: null,
      alias: 'endedAt',
    },
  },
  {
    collection: 'transcript_segments',
    bufferCommands: false,
    timestamps: {
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
    versionKey: false,
    strict: false,
  },
);

const TranscriptSegment = mongoose.models.TranscriptSegment
  || mongoose.model('TranscriptSegment', transcriptSegmentSchema);

export default TranscriptSegment;
