function normalizeValue(value) {
  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Array.isArray(value)) {
    return value.map((entry) => normalizeValue(entry));
  }

  if (value && typeof value === 'object') {
    return Object.entries(value).reduce((result, [key, nestedValue]) => {
      result[key] = normalizeValue(nestedValue);
      return result;
    }, {});
  }

  return value;
}

export function normalizeMongoRecord(record) {
  if (!record) {
    return null;
  }

  const rawRecord = typeof record.toObject === 'function'
    ? record.toObject()
    : { ...record };
  const normalizedRecord = normalizeValue(rawRecord);

  delete normalizedRecord._id;
  delete normalizedRecord.__v;

  return normalizedRecord;
}

export function normalizeMongoRecords(records) {
  return (records ?? [])
    .map((record) => normalizeMongoRecord(record))
    .filter(Boolean);
}
