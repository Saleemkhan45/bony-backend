import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';

const meetingSummarySchema = new mongoose.Schema(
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
    status: {
      type: String,
      default: 'pending',
    },
    summary_text: {
      type: String,
      default: '',
      alias: 'summaryText',
    },
    action_items: {
      type: [String],
      default: [],
      alias: 'actionItems',
    },
    decisions: {
      type: [String],
      default: [],
    },
    generated_by: {
      type: String,
      default: 'system',
      alias: 'generatedBy',
    },
  },
  {
    collection: 'meeting_summaries',
    timestamps: {
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
    versionKey: false,
    strict: false,
  },
);

const MeetingSummary = mongoose.models.MeetingSummary
  || mongoose.model('MeetingSummary', meetingSummarySchema);

export default MeetingSummary;
