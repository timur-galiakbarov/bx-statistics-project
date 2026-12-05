const { createHmac, timingSafeEqual, randomUUID } = require('node:crypto');

const maxBytes = 5 * 1024 * 1024;
const reply = (statusCode, value) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(value)
});

function allowedUrl(value, isStorage) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) throw new Error('Invalid URL');
  const valid = isStorage
    ? url.hostname === 'storage.yandexcloud.net' && url.pathname.startsWith('/' + process.env.CONTENT_PLAN_MEDIA_BUCKET + '/content-plan/')
    : /(^|\.)(vk\.com|userapi\.com|vkuserphoto\.ru)$/.test(url.hostname);
  if (!valid) throw new Error('Unsupported host');
  return url;
}

function metadataSummary(value) {
  const data = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const photo = data.photo;
  const vkError = data.error_code ?? (data.error && typeof data.error === 'object' ? data.error.error_code : data.error);
  return {
    responseType: value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value,
    photoType: photo === undefined ? 'missing' : photo === null ? 'null' : Array.isArray(photo) ? 'array' : typeof photo,
    photoState: typeof photo !== 'string' ? 'invalid-type' : !photo.trim() ? 'empty' : /^\[\s*\]$/.test(photo.trim()) ? 'empty-array' : 'present',
    photoLength: typeof photo === 'string' ? photo.length : undefined,
    hashPresent: typeof data.hash === 'string' && Boolean(data.hash.trim()),
    serverValid: typeof data.server === 'number' && Number.isSafeInteger(data.server) && data.server > 0,
    vkUploadErrorCode: typeof vkError === 'number' && Number.isSafeInteger(vkError) ? vkError : undefined
  };
}

const safeBytes = (value) => Number.isSafeInteger(value) && value >= 0 ? value : undefined;
function contentType(value, image) {
  if (!value) return 'missing';
  const type = value.split(';')[0].trim().toLowerCase();
  return (image ? { 'image/png': 'png', 'image/jpeg': 'jpeg' }
    : { 'application/json': 'json', 'text/plain': 'text', 'text/html': 'html' })[type] || 'other';
}

exports.handler = async (event) => {
  const validId = (id) => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
  const headerId = Object.entries(event.headers || {}).find(([key]) => key.toLowerCase() === 'x-socstat-request-id')?.[1];
  let requestId = validId(headerId) ? headerId : randomUUID();
  const startedAt = Date.now();
  let stage = 'RELAY_FORBIDDEN';
  const diagnostics = { relayVersion: 'photo-diagnostics-v1' };
  const fail = (statusCode, code, error, exception) => {
    const names = ['Error', 'TypeError', 'SyntaxError', 'AbortError', 'TimeoutError'];
    const networkCodes = ['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'];
    console.error(JSON.stringify({ event: 'vk_photo_relay_failed', requestId, stage, code, statusCode,
      durationMs: Date.now() - startedAt, ...diagnostics,
      ...(exception ? { exceptionType: names.includes(exception.name) ? exception.name : 'Error',
        networkCode: networkCodes.includes(exception.cause?.code) ? exception.cause.code : undefined } : {}) }));
    return reply(statusCode, { error, code, requestId, diagnostics });
  };
  const secret = process.env.VK_PHOTO_RELAY_SECRET;
  const signed = Object.entries(event.headers || {}).find(([key]) => key.toLowerCase() === 'x-socstat-signature')?.[1];
  const body = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body;
  if (!secret || typeof body !== 'string' || body.length > 8192 || typeof signed !== 'string' || !/^[a-f0-9]{64}$/.test(signed)) {
    return fail(403, 'RELAY_FORBIDDEN', 'Forbidden');
  }
  if (!timingSafeEqual(Buffer.from(signed, 'hex'), createHmac('sha256', secret).update(body).digest())) {
    return fail(403, 'RELAY_FORBIDDEN', 'Forbidden');
  }

  stage = 'RELAY_REQUEST_INVALID';
  try {
    const { source, destination, expiresAt, requestId: suppliedId } = JSON.parse(body);
    if (validId(suppliedId)) requestId = suppliedId;
    console.info(JSON.stringify({ event: 'vk_photo_relay_started', requestId, ...diagnostics }));
    const now = Date.now();
    if (!Number.isFinite(expiresAt) || expiresAt < now || expiresAt > now + 60_000) return fail(403, 'RELAY_EXPIRED', 'Expired');
    if (!process.env.CONTENT_PLAN_MEDIA_BUCKET) return fail(503, 'RELAY_BUCKET_MISSING', 'Bucket not configured');
    stage = 'RELAY_SOURCE_URL_INVALID';
    const sourceUrl = allowedUrl(source, true);
    stage = 'RELAY_DESTINATION_URL_INVALID';
    const uploadUrl = allowedUrl(destination, false);
    const signal = AbortSignal.timeout(20_000);
    stage = 'RELAY_SOURCE_FETCH_FAILED';
    const photo = await fetch(sourceUrl, { redirect: 'error', signal });
    const size = Number(photo.headers.get('content-length'));
    const type = photo.headers.get('content-type');
    Object.assign(diagnostics, { sourceStatus: photo.status, sourceBytes: safeBytes(size), sourceType: contentType(type, true) });
    if (!photo.ok || !size || size > maxBytes || !['image/jpeg', 'image/png'].includes(type)) {
      return fail(422, photo.ok ? 'RELAY_IMAGE_INVALID' : 'RELAY_SOURCE_FETCH_FAILED', 'Invalid image metadata');
    }
    const blob = await photo.blob();
    diagnostics.actualBytes = blob.size;
    const head = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
    diagnostics.detectedFormat = head.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => head[i] === b) ? 'png'
      : head[0] === 255 && head[1] === 216 && head[2] === 255 ? 'jpeg'
      : head.length >= 12 && String.fromCharCode(...head.slice(0, 4)) === 'RIFF' && String.fromCharCode(...head.slice(8, 12)) === 'WEBP' ? 'webp' : 'unknown';
    if (diagnostics.detectedFormat === 'png' && head.length >= 24) {
      const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
      diagnostics.width = view.getUint32(16);
      diagnostics.height = view.getUint32(20);
    }
    if (blob.size !== size) return fail(422, 'RELAY_IMAGE_SIZE_INVALID', 'Invalid image size');
    const form = new FormData();
    form.append('photo', blob, type === 'image/png' ? 'photo.png' : 'photo.jpg');
    stage = 'RELAY_VK_UPLOAD_FAILED';
    const result = await fetch(uploadUrl, { method: 'POST', body: form, redirect: 'error', signal });
    Object.assign(diagnostics, { vkStatus: result.status, vkResponseType: contentType(result.headers.get('content-type'), false) });
    const raw = await result.text();
    diagnostics.vkResponseBytes = Buffer.byteLength(raw);
    let data;
    try { data = JSON.parse(raw); diagnostics.vkBodyFormat = 'json'; Object.assign(diagnostics, metadataSummary(data)); }
    catch (error) {
      diagnostics.vkBodyFormat = 'invalid-json';
      if (!result.ok) return fail(502, stage, 'VK upload failed', error);
      stage = 'RELAY_VK_RESPONSE_INVALID';
      throw error;
    }
    if (!result.ok) return fail(502, stage, 'VK upload failed');
    stage = 'RELAY_VK_RESPONSE_INVALID';
    if (!Number.isSafeInteger(data?.server) || data.server <= 0 || typeof data?.photo !== 'string' || !data.photo.trim() || /^\[\s*\]$/.test(data.photo.trim()) ||
        typeof data?.hash !== 'string' || !data.hash.trim()) return fail(502, stage, 'VK upload failed');
    console.info(JSON.stringify({ event: 'vk_photo_relay_completed', requestId, durationMs: Date.now() - startedAt, ...diagnostics }));
    return reply(200, { server: data.server, photo: data.photo, hash: data.hash, requestId, diagnostics });
  } catch (error) {
    return fail(502, stage, 'Photo transfer failed', error);
  }
};
