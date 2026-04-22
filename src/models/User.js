import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      default: () => randomUUID(),
      unique: true,
      index: true,
    },
    client_user_id: {
      type: String,
      required: true,
      unique: true,
      index: true,
      alias: 'clientUserId',
    },
    display_name: {
      type: String,
      required: true,
      alias: 'displayName',
    },
    full_name: {
      type: String,
      default: null,
      alias: 'fullName',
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
  },
  {
    collection: 'users',
    bufferCommands: false,
    timestamps: {
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
    versionKey: false,
    strict: false,
  },
);

const User = mongoose.models.User || mongoose.model('User', userSchema);

export default User;
