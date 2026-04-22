import cors from 'cors';
import express from 'express';
import path from 'node:path';
import env from './config/env.js';
import { getMongoConnectionSnapshot } from './utils/mongoWriteTrace.js';
import { requireAuth } from './middleware/authMiddleware.js';
import authRoutes from './routes/authRoutes.js';
import messageRoutes from './routes/messageRoutes.js';
import qualityRoutes from './routes/qualityRoutes.js';
import recordingRoutes from './routes/recordingRoutes.js';
import roomRoutes from './routes/roomRoutes.js';
import summaryRoutes from './routes/summaryRoutes.js';
import transcriptRoutes from './routes/transcriptRoutes.js';

const app = express();
const allowedOrigins = new Set(env.clientUrls);
const localDevelopmentOriginPattern = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;
const htmlPayloadPattern = /<!doctype html|<html[\s>]/i;
const recordingsStaticRoot = path.resolve(process.cwd(), 'storage', 'recordings');

function sanitizeErrorText(value) {
  if (typeof value !== 'string') {
    return value;
  }

  if (!htmlPayloadPattern.test(value)) {
    return value;
  }

  return 'Upstream service returned a non-JSON response.';
}

function sanitizeErrorExtra(extra) {
  if (!extra || typeof extra !== 'object' || Array.isArray(extra)) {
    return {};
  }

  return Object.entries(extra).reduce((result, [key, value]) => {
    if (typeof value === 'string') {
      result[key] = sanitizeErrorText(value);
      return result;
    }

    result[key] = value;
    return result;
  }, {});
}

function isAllowedOrigin(origin) {
  if (!origin || allowedOrigins.has(origin)) {
    return true;
  }

  if (env.nodeEnv !== 'production' && localDevelopmentOriginPattern.test(origin)) {
    return true;
  }

  return false;
}

const corsOptions = {
  origin(origin, callback) {
    if (isAllowedOrigin(origin)) {
      callback(null, true);
      return;
    }

    const corsError = new Error(`CORS blocked for origin: ${origin}`);
    corsError.statusCode = 403;
    corsError.code = 'CORS_BLOCKED';
    callback(corsError);
  },
  credentials: true,
};

app.use(cors(corsOptions));
app.use(express.json());
app.use('/uploads', express.static(recordingsStaticRoot));

app.get('/api/health', (_req, res) => {
  const mongo = getMongoConnectionSnapshot();

  res.status(200).json({
    success: true,
    message: 'Server is running',
    status: 'ok',
    service: 'meeting-signaling-api',
    timestamp: new Date().toISOString(),
    environment: env.nodeEnv,
    mongo: {
      readyState: mongo.readyState,
      readyStateLabel: mongo.readyStateLabel,
      databaseName: mongo.databaseName,
      driverDatabaseName: mongo.driverDatabaseName,
      host: mongo.host,
      port: mongo.port,
      registeredModels: mongo.models,
    },
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/rooms', requireAuth, roomRoutes);
app.use('/api/messages', requireAuth, messageRoutes);
app.use('/api/recordings', requireAuth, recordingRoutes);
app.use('/api/transcripts', requireAuth, transcriptRoutes);
app.use('/api/summaries', requireAuth, summaryRoutes);
app.use('/api/quality', requireAuth, qualityRoutes);

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
});

app.use((error, _req, res, _next) => {
  const statusCode = error.statusCode ?? 500;
  const safeMessage = sanitizeErrorText(error.message) ?? 'Internal server error.';
  const safeExtra = sanitizeErrorExtra(error.extra);

  console.error('[http] Request failed:', {
    statusCode,
    code: error.code ?? 'INTERNAL_SERVER_ERROR',
    message: safeMessage,
    extra: safeExtra,
  });

  const responseExtra = Object.keys(safeExtra).length > 0 ? safeExtra : {};

  res.status(statusCode).json({
    success: false,
    code: error.code ?? 'INTERNAL_SERVER_ERROR',
    message: safeMessage,
    ...responseExtra,
  });
});

export default app;
