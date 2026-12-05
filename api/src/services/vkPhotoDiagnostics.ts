// В журнал попадают только заранее известные поля и значения, без исходного ответа ВК.
export function uploadMetadataSummary(value: unknown) {
  const data = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const photo = data.photo;
  const photoType = photo === undefined ? 'missing' : photo === null ? 'null' : Array.isArray(photo) ? 'array' : typeof photo;
  const photoState = typeof photo !== 'string' ? 'invalid-type' : !photo.trim() ? 'empty'
    : /^\[\s*\]$/.test(photo.trim()) ? 'empty-array' : 'present';
  const vkError = data.error_code ?? (data.error && typeof data.error === 'object' ? (data.error as Record<string, unknown>).error_code : data.error);
  return {
    responseType: value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value,
    photoType, photoState, photoLength: typeof photo === 'string' ? photo.length : undefined,
    hashPresent: typeof data.hash === 'string' && Boolean(data.hash.trim()),
    serverValid: typeof data.server === 'number' && Number.isSafeInteger(data.server) && data.server > 0,
    vkUploadErrorCode: typeof vkError === 'number' && Number.isSafeInteger(vkError) ? vkError : undefined
  };
}

const enums: Record<string, readonly string[]> = {
  relayVersion: ['photo-diagnostics-v1'],
  sourceType: ['png', 'jpeg', 'other', 'missing'],
  detectedFormat: ['png', 'jpeg', 'webp', 'unknown'],
  vkResponseType: ['json', 'text', 'html', 'other', 'missing'],
  vkBodyFormat: ['json', 'invalid-json'],
  responseType: ['object', 'string', 'number', 'boolean', 'undefined', 'null', 'array'],
  photoType: ['missing', 'null', 'string', 'array', 'object', 'number', 'boolean', 'undefined'],
  photoState: ['invalid-type', 'empty', 'empty-array', 'present']
};
const numbers = ['sourceStatus', 'sourceBytes', 'actualBytes', 'width', 'height', 'vkStatus', 'vkResponseBytes', 'vkUploadErrorCode', 'photoLength'];

/** Даже ответ облачной функции проверяется: неизвестные строки и поля нельзя писать в журнал. */
export function safeRelayDiagnostics(value: unknown): Record<string, string | number | boolean> {
  if (!value || typeof value !== 'object') return {};
  const data = value as Record<string, unknown>;
  const safe: Record<string, string | number | boolean> = {};
  for (const [key, values] of Object.entries(enums)) {
    const item = data[key];
    if (typeof item === 'string' && values.includes(item)) safe[key] = item;
  }
  for (const key of numbers) {
    const item = data[key];
    if (typeof item === 'number' && Number.isSafeInteger(item) && item >= 0) safe[key] = item;
  }
  for (const key of ['hashPresent', 'serverValid']) if (typeof data[key] === 'boolean') safe[key] = data[key];
  return safe;
}

export function safeTransportError(error: unknown) {
  const allowedNames = ['Error', 'TypeError', 'SyntaxError', 'AbortError', 'TimeoutError'];
  const allowedCodes = ['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'];
  const name = error instanceof Error && allowedNames.includes(error.name) ? error.name : 'Error';
  const cause = error instanceof Error ? error.cause : undefined;
  const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined;
  return { exceptionType: name, networkCode: typeof code === 'string' && allowedCodes.includes(code) ? code : undefined };
}
