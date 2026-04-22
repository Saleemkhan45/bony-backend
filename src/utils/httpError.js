export class HttpError extends Error {
  constructor(statusCode, message, code = 'REQUEST_FAILED', extra = {}) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = code;
    this.extra = extra;
  }
}

export function createHttpError(statusCode, message, code, extra) {
  return new HttpError(statusCode, message, code, extra);
}
