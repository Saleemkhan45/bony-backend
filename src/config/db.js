import mongoose from 'mongoose';
import env from './env.js';
import User from '../models/User.js';
import { getMongoConnectionSnapshot } from '../utils/mongoWriteTrace.js';

const DEFAULT_MONGO_DB_NAME = 'meetingapp';

function buildMongoErrorSummary(error) {
  const summary = {
    message: error?.message ?? 'Unknown MongoDB connection error.',
    name: error?.name ?? null,
    code: error?.code ?? null,
  };

  const serverDetails = [];
  const topologyServers = error?.reason?.servers;

  if (topologyServers && typeof topologyServers.forEach === 'function') {
    topologyServers.forEach((serverDescription, address) => {
      serverDetails.push({
        address,
        type: serverDescription?.type ?? null,
        errorMessage: serverDescription?.error?.message ?? null,
        errorCode: serverDescription?.error?.code ?? null,
      });
    });
  }

  if (serverDetails.length > 0) {
    summary.servers = serverDetails;
  }

  if (error?.cause?.message) {
    summary.cause = {
      message: error.cause.message,
      code: error.cause.code ?? null,
    };
  }

  if (error?.expectedDbName || error?.activeDbName) {
    summary.database = {
      expectedDbName: error?.expectedDbName ?? null,
      activeDbName: error?.activeDbName ?? null,
    };
  }

  return summary;
}

function normalizeDatabaseName(value) {
  if (typeof value !== 'string') {
    return null;
  }

  const normalizedValue = value.trim();
  return normalizedValue || null;
}

function extractMongoDatabaseNameFromUri(mongoUri) {
  if (typeof mongoUri !== 'string') {
    return null;
  }

  const normalizedUri = mongoUri.trim();

  if (!normalizedUri) {
    return null;
  }

  const protocolSeparatorIndex = normalizedUri.indexOf('://');

  if (protocolSeparatorIndex < 0) {
    return null;
  }

  const pathStartIndex = normalizedUri.indexOf('/', protocolSeparatorIndex + 3);

  if (pathStartIndex < 0) {
    return null;
  }

  const pathWithOptionalQuery = normalizedUri.slice(pathStartIndex + 1);
  const [pathWithoutQuery] = pathWithOptionalQuery.split('?');
  const [dbNameSegment] = pathWithoutQuery.split('/');
  const normalizedDbName = normalizeDatabaseName(dbNameSegment);

  if (!normalizedDbName) {
    return null;
  }

  try {
    return decodeURIComponent(normalizedDbName);
  } catch {
    return normalizedDbName;
  }
}

function resolveConfiguredMongoDatabaseName({
  mongoUri,
  mongoDbName,
}) {
  const dbNameFromUri = normalizeDatabaseName(extractMongoDatabaseNameFromUri(mongoUri));
  const dbNameFromEnv = normalizeDatabaseName(mongoDbName);

  if (dbNameFromUri) {
    return {
      configuredDbName: dbNameFromUri,
      configuredDbNameSource: 'uri',
      dbNameFromUri,
      dbNameFromEnv,
    };
  }

  if (dbNameFromEnv) {
    return {
      configuredDbName: dbNameFromEnv,
      configuredDbNameSource: 'env',
      dbNameFromUri,
      dbNameFromEnv,
    };
  }

  return {
    configuredDbName: DEFAULT_MONGO_DB_NAME,
    configuredDbNameSource: 'default',
    dbNameFromUri,
    dbNameFromEnv,
  };
}

function assertResolvedMongoDatabaseName({
  expectedDbName,
  activeDbName,
}) {
  const normalizedExpected = normalizeDatabaseName(expectedDbName);
  const normalizedActive = normalizeDatabaseName(activeDbName);

  if (!normalizedExpected) {
    return;
  }

  if (!normalizedActive) {
    const error = new Error('[mongo] Active database name could not be determined from the connection.');
    error.code = 'MONGO_DB_NAME_UNKNOWN';
    error.expectedDbName = normalizedExpected;
    error.activeDbName = normalizedActive;
    throw error;
  }

  if (normalizedExpected.toLowerCase() === normalizedActive.toLowerCase()) {
    return;
  }

  const mismatchError = new Error(
    `[mongo] Active database mismatch. Expected "${normalizedExpected}" but connected to "${normalizedActive}".`,
  );
  mismatchError.code = 'MONGO_DB_NAME_MISMATCH';
  mismatchError.expectedDbName = normalizedExpected;
  mismatchError.activeDbName = normalizedActive;
  throw mismatchError;
}

async function dropLegacyUniqueEmailIndexes() {
  const indexes = await User.collection.indexes();
  const removableIndexes = indexes.filter((index) =>
    index?.unique && index?.key && Object.keys(index.key).length === 1 && index.key.email === 1,
  );

  for (const index of removableIndexes) {
    await User.collection.dropIndex(index.name);
    console.info('[mongo] Dropped legacy users email unique index', {
      indexName: index.name,
    });
  }
}

function applyMongooseGlobalSettings() {
  mongoose.set('strictQuery', true);
  mongoose.set('bufferCommands', false);
}

export async function connectDB() {
  const serverSelectionTimeoutMs = env.nodeEnv === 'production' ? 30000 : 8000;
  const {
    configuredDbName,
    configuredDbNameSource,
    dbNameFromUri,
    dbNameFromEnv,
  } = resolveConfiguredMongoDatabaseName({
    mongoUri: env.mongoUri,
    mongoDbName: env.mongoDbName,
  });

  console.info(`[mongo] Configured DB name: ${configuredDbName}`);
  console.info('[mongo] Database name resolution', {
    configuredDbName,
    configuredDbNameSource,
    dbNameFromUri,
    dbNameFromEnv,
  });

  applyMongooseGlobalSettings();

  try {
    await mongoose.connect(env.mongoUri, {
      serverSelectionTimeoutMS: serverSelectionTimeoutMs,
      dbName: configuredDbName,
      autoIndex: env.nodeEnv !== 'production',
    });

    const connectionSnapshot = getMongoConnectionSnapshot();
    const activeDbName = normalizeDatabaseName(
      connectionSnapshot.driverDatabaseName ?? connectionSnapshot.databaseName,
    );

    console.info(`[mongo] Active database resolved by driver: ${activeDbName ?? 'unknown'}`);

    assertResolvedMongoDatabaseName({
      expectedDbName: configuredDbName,
      activeDbName,
    });

    console.info('[mongo] Connected successfully', {
      readyState: connectionSnapshot.readyStateLabel,
      databaseName: connectionSnapshot.databaseName,
      driverDatabaseName: connectionSnapshot.driverDatabaseName,
      host: connectionSnapshot.host,
      port: connectionSnapshot.port,
      configuredDbName,
      configuredDbNameSource,
    });

    console.info('[mongo] Registered models', {
      models: connectionSnapshot.models,
    });

    try {
      await dropLegacyUniqueEmailIndexes();
    } catch (indexError) {
      if (!String(indexError?.message ?? '').toLowerCase().includes('index not found')) {
        console.warn('[mongo] Unable to apply users index compatibility cleanup', {
          message: indexError?.message ?? 'Unknown index cleanup error.',
        });
      }
    }

    return true;
  } catch (error) {
    console.error('[mongo] Connection failed', buildMongoErrorSummary(error));
    return false;
  }
}

export function getMongoStartupHealth() {
  return getMongoConnectionSnapshot();
}
