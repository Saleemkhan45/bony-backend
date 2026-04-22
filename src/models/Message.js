import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';

const messageSchema = new mongoose.Schema(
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
      default: null,
      index: true,
      alias: 'userId',
    },
    client_user_id: {
      type: String,
      default: null,
      index: true,
      alias: 'clientUserId',
    },
    sender_name: {
      type: String,
      default: 'Participant',
      alias: 'senderName',
    },
    content: {
      type: String,
      required: true,
    },
    message: {
      type: String,
      default: null,
    },
    type: {
      type: String,
      default: 'user',
    },
  },
  {
    collection: 'messages',
    bufferCommands: false,
    timestamps: {
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
    versionKey: false,
    strict: false,
  },
);

const Message = mongoose.models.Message || mongoose.model('Message', messageSchema);

export default Message;
