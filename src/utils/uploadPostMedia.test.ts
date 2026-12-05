import assert from 'node:assert/strict';
import test from 'node:test';
import { uploadPostMedia } from './uploadPostMedia';

test('file upload reports transmitted bytes, supports unknown length and rejects transport failures', async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'XMLHttpRequest');
  const requests: FakeRequest[] = [];
  class FakeRequest {
    status = 204;
    timeout = 0;
    upload = { onprogress: null as null | ((event: Partial<ProgressEvent>) => void) };
    onload?: () => void;
    onerror?: () => void;
    ontimeout?: () => void;
    onabort?: () => void;
    method = '';
    url = '';
    body?: FormData;
    constructor() { requests.push(this); }
    open(method: string, url: string) { this.method = method; this.url = url; }
    send(body: FormData) { this.body = body; }
  }
  Object.defineProperty(globalThis, 'XMLHttpRequest', { configurable: true, writable: true, value: FakeRequest });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'XMLHttpRequest', previous);
    else delete (globalThis as any).XMLHttpRequest;
  });
  const form = new FormData();
  form.append('file', new Blob(['image']), 'photo.png');
  const progress: Array<number | null> = [];
  const done = uploadPostMedia('https://storage.example/upload', form, (fraction) => progress.push(fraction));
  const first = requests[0];
  assert.equal(first.method, 'POST');
  assert.equal(first.timeout, 60_000);
  assert.equal(first.body, form);
  first.upload.onprogress?.({ lengthComputable: true, loaded: 25, total: 100 });
  first.upload.onprogress?.({ lengthComputable: false, loaded: 50, total: 0 });
  assert.deepEqual(progress, [0.25, null]);
  first.onload?.();
  await done;
  for (const event of ['onerror', 'ontimeout', 'onabort', 'onload'] as const) {
    const failed = uploadPostMedia('https://storage.example/private-url', form);
    const request = requests.at(-1)!;
    if (event === 'onload') request.status = 503;
    const rejected = assert.rejects(failed, (error: unknown) => error instanceof Error && !error.message.includes('private-url'));
    request[event]?.();
    await rejected;
  }
});
