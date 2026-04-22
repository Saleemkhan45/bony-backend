import 'dotenv/config';

const DEFAULT_CLIENT_URL = 'http://localhost:5173';
const DEFAULT_DEV_JWT_SECRET = 'bony-dev-meeting-secret';

function parsePositiveInteger(value, fallback) {
  const parsedValue = Number.parseInt(value, 10);

  if (!Number.isFinite(parsedValue) || parsedValue <= 0) {
    return fallback;
  }

  return parsedValue;
}

function parseRequiredString(value, envName) {
  const normalizedValue = typeof value === 'string' ? value.trim() : '';

  if (!normalizedValue) {
    throw new Error(`Missing required environment variable: ${envName}`);
  }

  return normalizedValue;
}

function parseOptionalString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function parseBoolean(value, fallback = false) {
  if (typeof value !== 'string') {
    return fallback;
  }

  const normalizedValue = value.trim().toLowerCase();

  if (normalizedValue === 'true') {
    return true;
  }

  if (normalizedValue === 'false') {
    return false;
  }

  return fallback;
}

const clientUrls = (process.env.CLIENT_URL ?? DEFAULT_CLIENT_URL)
  .split(',')
  .map((url) => url.trim())
  .filter(Boolean);
const nodeEnv = process.env.NODE_ENV ?? 'development';
const isDevelopment = nodeEnv !== 'production';
const jwtSecret = parseOptionalString(process.env.JWT_SECRET);
const mongoUri = parseOptionalString(process.env.MONGO_URI);
const mongoDbName = parseOptionalString(process.env.MONGO_DB_NAME);

parseRequiredString(mongoUri, 'MONGO_URI');

if (!isDevelopment) {
  parseRequiredString(jwtSecret, 'JWT_SECRET');
}

const env = {
  nodeEnv,
  port: parsePositiveInteger(process.env.PORT, 5000),
  clientUrl: clientUrls[0] ?? DEFAULT_CLIENT_URL,
  clientUrls: clientUrls.length > 0 ? clientUrls : [DEFAULT_CLIENT_URL],
  maxParticipants: parsePositiveInteger(process.env.MAX_PARTICIPANTS, 12),
  jwtSecret: jwtSecret || DEFAULT_DEV_JWT_SECRET,
  jwtExpiresInSeconds: parsePositiveInteger(process.env.JWT_EXPIRES_IN_SECONDS, 60 * 60 * 24 * 30),
  mongoUri,
  mongoDbName,
  recordingsBucket: process.env.RECORDINGS_BUCKET?.trim() || 'meeting-recordings',
  recordingProvider: parseOptionalString(process.env.RECORDING_PROVIDER) || 'manual',
  captionsProvider: parseOptionalString(process.env.CAPTIONS_PROVIDER) || 'manual',
  summaryProvider: parseOptionalString(process.env.SUMMARY_PROVIDER) || 'manual',
  waitingRoomDefaultEnabled: parseBoolean(process.env.WAITING_ROOM_DEFAULT_ENABLED, false),
  meetingHistoryLimit: parsePositiveInteger(process.env.MEETING_HISTORY_LIMIT, 200),
  qualitySampleIntervalMs: parsePositiveInteger(process.env.QUALITY_SAMPLE_INTERVAL_MS, 15000),
  transcriptExportLimit: parsePositiveInteger(process.env.TRANSCRIPT_EXPORT_LIMIT, 5000),
};

export default env;
