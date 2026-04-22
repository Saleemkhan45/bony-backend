import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';

const roomParticipantSchema = new mongoose.Schema(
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
    user_id: {
      type: String,
      required: true,
      index: true,
      alias: 'userId',
    },
    client_user_id: {
      type: String,
      default: null,
      index: true,
      alias: 'clientUserId',
    },
    display_name_snapshot: {
      type: String,
      default: 'Participant',
      alias: 'displayName',
    },
    email: {
      type: String,
      default: null,
    },
    avatar_url: {
      type: String,
      default: null,
      alias: 'avatarUrl',
    },
    socket_id: {
      type: String,
      default: null,
      alias: 'socketId',
    },
    is_host: {
      type: Boolean,
      default: false,
      alias: 'isHost',
    },
    role: {
      type: String,
      default: 'participant',
    },
    mic_enabled: {
      type: Boolean,
      default: true,
      alias: 'micEnabled',
    },
    camera_enabled: {
      type: Boolean,
      default: true,
      alias: 'cameraEnabled',
    },
    hand_raised: {
      type: Boolean,
      default: false,
      alias: 'handRaised',
    },
    hand_raised_at: {
      type: Date,
      default: null,
      alias: 'handRaisedAt',
    },
    is_presenting: {
      type: Boolean,
      default: false,
      alias: 'isPresenting',
    },
    admission_status: {
      type: String,
      default: 'admitted',
      alias: 'admissionStatus',
    },
    joined_at: {
      type: Date,
      default: Date.now,
      alias: 'joinedAt',
    },
    admitted_at: {
      type: Date,
      default: null,
      alias: 'admittedAt',
    },
    denied_at: {
      type: Date,
      default: null,
      alias: 'deniedAt',
    },
    left_at: {
      type: Date,
      default: null,
      alias: 'leftAt',
    },
  },
  {
    collection: 'room_participants',
    bufferCommands: false,
    timestamps: {
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
    versionKey: false,
    strict: false,
  },
);

roomParticipantSchema.index(
  { room_id: 1, user_id: 1, left_at: 1 },
  {
    unique: true,
    partialFilterExpression: { left_at: null },
  },
);

const RoomParticipant = mongoose.models.RoomParticipant
  || mongoose.model('RoomParticipant', roomParticipantSchema);

export default RoomParticipant;
