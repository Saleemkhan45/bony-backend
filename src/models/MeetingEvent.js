import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';

const meetingEventSchema = new mongoose.Schema(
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
    event_type: {
      type: String,
      required: true,
      alias: 'eventType',
    },
    actor_user_id: {
      type: String,
      default: null,
      alias: 'actorUserId',
    },
    actor_user_name: {
      type: String,
      default: null,
      alias: 'actorUserName',
    },
    target_user_id: {
      type: String,
      default: null,
      alias: 'targetUserId',
    },
    target_user_name: {
      type: String,
      default: null,
      alias: 'targetUserName',
    },
    payload: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  {
    collection: 'meeting_events',
    bufferCommands: false,
    timestamps: {
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
    versionKey: false,
    strict: false,
  },
);

const MeetingEvent = mongoose.models.MeetingEvent || mongoose.model('MeetingEvent', meetingEventSchema);

export default MeetingEvent;
