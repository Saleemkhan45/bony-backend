import { createServer } from 'node:http';
import { Server } from 'socket.io';
import app from './app.js';
import env from './config/env.js';
import { connectDB, getMongoStartupHealth } from './config/db.js';
import { createSocketAuthMiddleware } from './middleware/socketAuthMiddleware.js';
import Room from './models/Room.js';
import registerMeetingSocketHandlers from './sockets/meetingSocket.js';

const httpServer = createServer(app);
const allowedOrigins = new Set(env.clientUrls);
const localDevelopmentOriginPattern = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

function isAllowedSocketOrigin(origin) {
  if (!origin || allowedOrigins.has(origin)) {
    return true;
  }

  if (env.nodeEnv !== 'production' && localDevelopmentOriginPattern.test(origin)) {
    return true;
  }

  return false;
}

const io = new Server(httpServer, {
  cors: {
    origin(origin, callback) {
      if (isAllowedSocketOrigin(origin)) {
        callback(null, true);
        return;
      }

      callback(new Error(`Socket CORS blocked for origin: ${origin}`), false);
    },
    credentials: true,
  },
  transports: ['websocket', 'polling'],
});

app.set('io', io);

io.use(createSocketAuthMiddleware());

io.on('connection', (socket) => {
  registerMeetingSocketHandlers(io, socket);
});

function formatMongoError(error) {
  if (!error || typeof error !== 'object') {
    return { message: String(error) };
  }

  return {
    message: error.message ?? 'Unknown MongoDB error',
    code: error.code ?? null,
    details: error.details ?? null,
    name: error.name ?? null,
  };
}

async function testMongoConnection() {
  try {
    const rooms = await Room.find().limit(1).lean();
    console.info('[mongo] Startup test query result', {
      roomsFetched: rooms.length,
    });
  } catch (error) {
    console.error('[mongo] Startup test query failed', formatMongoError(error));
    throw error;
  }
}

function printMongoStartupHealth() {
  const mongoHealth = getMongoStartupHealth();

  console.info('[mongo] Startup health check', {
    readyState: mongoHealth.readyStateLabel,
    databaseName: mongoHealth.databaseName,
    driverDatabaseName: mongoHealth.driverDatabaseName,
    host: mongoHealth.host,
    port: mongoHealth.port,
    registeredModels: mongoHealth.models,
  });
}

async function initializeStorage() {
  const isConnected = await connectDB();

  if (!isConnected) {
    throw new Error('MongoDB connection failed. Backend startup requires a healthy MongoDB connection.');
  }

  printMongoStartupHealth();
  await testMongoConnection();
}

async function startServer() {
  await initializeStorage();

  httpServer.listen(env.port, () => {
    console.log(`[server] Signaling server listening on port ${env.port}`);
    console.log(`[server] Allowed client origin(s): ${env.clientUrls.join(', ')}`);
    console.log(`[server] Max participants per room: ${env.maxParticipants}`);
    console.log('[server] Storage mode: mongodb');
  });
}

startServer().catch((error) => {
  console.error('[server] Startup failed:', formatMongoError(error));
  process.exit(1);
});

function shutdown(signal) {
  console.log(`[server] ${signal} received. Closing signaling server.`);

  io.close(() => {
    httpServer.close(() => {
      process.exit(0);
    });
  });

  setTimeout(() => {
    process.exit(1);
  }, 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

export { httpServer, io };
