import mongoose from 'mongoose';
import { connectDB, getMongoStartupHealth } from '../config/db.js';
import Message from '../models/Message.js';
import Recording from '../models/Recording.js';
import Room from '../models/Room.js';
import RoomParticipant from '../models/RoomParticipant.js';
import User from '../models/User.js';
import { generateRoomCode } from '../utils/generateRoomCode.js';
import { normalizeMongoRecord } from '../utils/mongoNormalize.js';

async function generateUnusedRoomCode(maxAttempts = 50) {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const roomCode = generateRoomCode();
    const existingRoom = await Room.findOne({ room_code: roomCode }).select({ id: 1 }).lean();

    if (!existingRoom) {
      return roomCode;
    }
  }

  throw new Error('Unable to generate a unique room code for smoke test.');
}

async function runMongoPersistenceSmokeTest() {
  const connected = await connectDB();

  if (!connected) {
    throw new Error('MongoDB connection failed before smoke test writes.');
  }

  const suffix = Date.now();
  const roomCode = await generateUnusedRoomCode();
  const clientUserId = `smoke-user-${suffix}`;
  const displayName = `Smoke User ${suffix}`;

  const user = normalizeMongoRecord(await User.create({
    client_user_id: clientUserId,
    display_name: displayName,
    full_name: displayName,
    email: `smoke+${suffix}@example.test`,
  }));

  const room = normalizeMongoRecord(await Room.create({
    room_code: roomCode,
    title: `Smoke Room ${roomCode}`,
    host_user_id: user.id,
    is_active: true,
  }));

  const participant = normalizeMongoRecord(await RoomParticipant.create({
    room_id: room.id,
    room_code: room.room_code,
    user_id: user.id,
    client_user_id: user.client_user_id,
    display_name_snapshot: user.display_name,
    is_host: true,
    role: 'host',
    admission_status: 'admitted',
    admitted_at: new Date().toISOString(),
    left_at: null,
    mic_enabled: true,
    camera_enabled: true,
  }));

  const message = normalizeMongoRecord(await Message.create({
    room_id: room.id,
    room_code: room.room_code,
    user_id: user.id,
    client_user_id: user.client_user_id,
    sender_name: user.display_name,
    content: `Smoke test message created at ${new Date().toISOString()}`,
    message: `Smoke test message created at ${new Date().toISOString()}`,
  }));

  const recording = normalizeMongoRecord(await Recording.create({
    room_id: room.id,
    room_code: room.room_code,
    recorded_by: user.id,
    recorded_by_name: user.display_name,
    file_url: `/uploads/meeting-recordings/${room.room_code}/smoke-${suffix}.webm`,
    file_path: `${room.room_code}/smoke-${suffix}.webm`,
    file_name: `smoke-${suffix}.webm`,
    file_size: 1024,
  }));

  const mongoHealth = getMongoStartupHealth();

  console.info('[smoke] Mongo persistence smoke test passed', {
    databaseName: mongoHealth.databaseName,
    host: mongoHealth.host,
    port: mongoHealth.port,
    collections: {
      users: User.collection.name,
      rooms: Room.collection.name,
      roomParticipants: RoomParticipant.collection.name,
      messages: Message.collection.name,
      recordings: Recording.collection.name,
    },
    ids: {
      userId: user.id,
      roomId: room.id,
      participantId: participant.id,
      messageId: message.id,
      recordingId: recording.id,
    },
    roomCode: room.room_code,
    clientUserId: user.client_user_id,
  });
}

runMongoPersistenceSmokeTest()
  .then(async () => {
    await mongoose.disconnect();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error('[smoke] Mongo persistence smoke test failed', {
      message: error?.message ?? 'Unknown error',
      stack: error?.stack ?? null,
      code: error?.code ?? null,
    });

    try {
      await mongoose.disconnect();
    } catch {
      // Ignore disconnect errors during smoke-test teardown.
    }

    process.exit(1);
  });
