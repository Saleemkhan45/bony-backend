import mongoose from 'mongoose';

const READY_STATE_LABELS = Object.freeze({
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
});

const MAX_LOG_DEPTH = 4;
const MAX_ARRAY_LOG_ITEMS = 25;
const MAX_STRING_LOG_LENGTH = 500;

function normalizeStringForLog(value) {
  if (value.length <= MAX_STRING_LOG_LENGTH) {
    return value;
  }

  return `${value.slice(0, MAX_STRING_LOG_LENGTH)}...[truncated]`;
}

function normalizeValueForLog(value, depth = 0) {
  if (typeof value === 'string') {
    return normalizeStringForLog(value);
  }

  if (typeof value === 'bigint') {
    return value.toString();
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Buffer.isBuffer(value)) {
    return {
      type: 'Buffer',
      size: value.length,
    };
  }

  if (Array.isArray(value)) {
    if (depth >= MAX_LOG_DEPTH) {
      return `[Array(${value.length}) truncated]`;
    }

    return value
      .slice(0, MAX_ARRAY_LOG_ITEMS)
      .map((entry) => normalizeValueForLog(entry, depth + 1));
  }

  if (value && typeof value === 'object') {
    if (depth >= MAX_LOG_DEPTH) {
      return '[Object truncated]';
    }

    return Object.entries(value).reduce((result, [key, nestedValue]) => {
      result[key] = normalizeValueForLog(nestedValue, depth + 1);
      return result;
    }, {});
  }

  return value;
}

function getModelMetadata(model) {
  return {
    modelName: model?.modelName ?? null,
    collectionName: model?.collection?.name ?? null,
  };
}

export function getMongoConnectionSnapshot() {
  const connection = mongoose.connection;
  const readyState = connection?.readyState ?? 0;
  const driverDatabaseName = connection?.db?.databaseName ?? null;
  const databaseName = driverDatabaseName ?? connection?.name ?? null;

  return {
    readyState,
    readyStateLabel: READY_STATE_LABELS[readyState] ?? 'unknown',
    databaseName,
    driverDatabaseName,
    host: connection?.host ?? null,
    port: connection?.port ?? null,
    models: mongoose.modelNames(),
  };
}

export function ensureMongoWriteReady(operationName) {
  const snapshot = getMongoConnectionSnapshot();

  if (snapshot.readyState === 1) {
    return snapshot;
  }

  const error = new Error(
    `MongoDB is not connected for write operation "${operationName}" (state=${snapshot.readyStateLabel}).`,
  );
  error.code = 'MONGO_NOT_CONNECTED';
  error.mongo = snapshot;
  throw error;
}

export function isMongoDuplicateKeyError(error) {
  return Number(error?.code) === 11000;
}

export function isMongoValidationError(error) {
  return error?.name === 'ValidationError';
}

export function isMongoCastError(error) {
  return error?.name === 'CastError';
}

export function getMongoValidationErrors(error) {
  if (!error?.errors || typeof error.errors !== 'object') {
    return null;
  }

  return Object.entries(error.errors).reduce((result, [path, validationError]) => {
    result[path] = {
      kind: validationError?.kind ?? null,
      message: validationError?.message ?? null,
      value: normalizeValueForLog(validationError?.value),
    };
    return result;
  }, {});
}

export function formatMongoWriteError(error) {
  return {
    name: error?.name ?? null,
    message: error?.message ?? null,
    code: error?.code ?? null,
    codeName: error?.codeName ?? null,
    keyPattern: error?.keyPattern ?? null,
    keyValue: normalizeValueForLog(error?.keyValue),
    path: error?.path ?? null,
    value: normalizeValueForLog(error?.value),
    validationErrors: getMongoValidationErrors(error),
    mongo: error?.mongo ?? null,
  };
}

export function logMongoWriteStart({
  operationName,
  model,
  incomingPayload,
  validatedPayload,
}) {
  console.info('[mongo-write] start', {
    operationName,
    ...getModelMetadata(model),
    connection: getMongoConnectionSnapshot(),
    incomingPayload: normalizeValueForLog(incomingPayload),
    validatedPayload: normalizeValueForLog(validatedPayload),
  });
}

export function logMongoWriteSuccess({
  operationName,
  model,
  result,
}) {
  console.info('[mongo-write] success', {
    operationName,
    ...getModelMetadata(model),
    result: normalizeValueForLog(result),
  });
}

export function logMongoWriteFailure({
  operationName,
  model,
  incomingPayload,
  validatedPayload,
  error,
}) {
  console.error('[mongo-write] failure', {
    operationName,
    ...getModelMetadata(model),
    connection: getMongoConnectionSnapshot(),
    incomingPayload: normalizeValueForLog(incomingPayload),
    validatedPayload: normalizeValueForLog(validatedPayload),
    error: formatMongoWriteError(error),
    stack: error?.stack ?? null,
  });
}
