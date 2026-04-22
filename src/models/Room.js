import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';

const roomSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      default: () => randomUUID(),
      unique: true,
      index: true,
    },
    room_code: {
      type: String,
      required: true,
      unique: true,
      index: true,
      alias: 'roomCode',
    },
    title: {
      type: String,
      default: 'New Meeting',
    },
    host_user_id: {
      type: String,
      default: null,
      alias: 'hostUserId',
    },
    presenter_user_id: {
      type: String,
      default: null,
      alias: 'presenterUserId',
    },
    spotlight_user_id: {
      type: String,
      default: null,
      alias: 'spotlightUserId',
    },
    is_active: {
      type: Boolean,
      default: true,
      alias: 'isActive',
    },
    is_locked: {
      type: Boolean,
      default: false,
      alias: 'isLocked',
    },
    waiting_room_enabled: {
      type: Boolean,
      default: false,
      alias: 'waitingRoomEnabled',
    },
    chat_enabled: {
      type: Boolean,
      default: true,
      alias: 'chatEnabled',
    },
    raise_hand_enabled: {
      type: Boolean,
      default: true,
      alias: 'raiseHandEnabled',
    },
    screen_share_enabled: {
      type: Boolean,
      default: true,
      alias: 'screenShareEnabled',
    },
    ended_at: {
      type: Date,
      default: null,
      alias: 'endedAt',
    },
  },
  {
    collection: 'rooms',
    bufferCommands: false,
    timestamps: {
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
    versionKey: false,
    strict: false,
  },
);

const Room = mongoose.models.Room || mongoose.model('Room', roomSchema);

export default Room;
