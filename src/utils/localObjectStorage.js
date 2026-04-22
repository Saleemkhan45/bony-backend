import fs from 'node:fs/promises';
import path from 'node:path';

const STORAGE_ROOT = path.resolve(process.cwd(), 'storage', 'recordings');

function normalizeBucketName(bucketName) {
  const normalizedBucketName = typeof bucketName === 'string'
    ? bucketName.trim()
    : '';

  if (!normalizedBucketName || !/^[a-zA-Z0-9-_]+$/.test(normalizedBucketName)) {
    throw new Error('Invalid bucket name.');
  }

  return normalizedBucketName;
}

function normalizeRelativeFilePath(filePath) {
  const normalizedRelativePath = String(filePath ?? '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean)
    .join('/');

  if (!normalizedRelativePath || normalizedRelativePath.includes('..')) {
    throw new Error('Invalid file path.');
  }

  return normalizedRelativePath;
}

function resolveSafeBucketPath(bucketName) {
  const normalizedBucketName = normalizeBucketName(bucketName);
  return path.resolve(STORAGE_ROOT, normalizedBucketName);
}

function resolveSafeFilePath(bucketName, filePath) {
  const bucketPath = resolveSafeBucketPath(bucketName);
  const relativeFilePath = normalizeRelativeFilePath(filePath);
  const absoluteFilePath = path.resolve(bucketPath, relativeFilePath);
  const relativeFromBucket = path.relative(bucketPath, absoluteFilePath);

  if (relativeFromBucket.startsWith('..') || path.isAbsolute(relativeFromBucket)) {
    throw new Error('Invalid file path.');
  }

  return {
    bucketPath,
    relativeFilePath,
    absoluteFilePath,
  };
}

export async function ensureLocalBucket(bucketName) {
  const bucketPath = resolveSafeBucketPath(bucketName);

  await fs.mkdir(bucketPath, {
    recursive: true,
  });
}

export async function uploadLocalObject({ bucketName, filePath, fileBuffer }) {
  const { bucketPath, absoluteFilePath, relativeFilePath } = resolveSafeFilePath(bucketName, filePath);

  await fs.mkdir(bucketPath, {
    recursive: true,
  });
  await fs.mkdir(path.dirname(absoluteFilePath), {
    recursive: true,
  });
  await fs.writeFile(absoluteFilePath, fileBuffer);

  return {
    path: relativeFilePath,
  };
}

export function buildLocalPublicUrl({ bucketName, filePath }) {
  const normalizedBucketName = normalizeBucketName(bucketName);
  const normalizedFilePath = normalizeRelativeFilePath(filePath);

  return `/uploads/${normalizedBucketName}/${normalizedFilePath}`;
}
