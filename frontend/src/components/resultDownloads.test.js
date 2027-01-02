import assert from 'node:assert/strict';
import test from 'node:test';
import { downloadResultArtifact } from './resultDownloads.js';

const file = { href: '/api/submissions/example/files/output.zip', name: 'output.zip' };

function mockBrowser(t) {
  const saved = [];
  const link = {
    click() {
      saved.push({ href: this.href, name: this.download });
    },
    remove() {},
  };
  globalThis.document = { createElement: () => link, body: { appendChild() {} } };
  globalThis.window = { setTimeout: (callback) => callback() };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
  });
  const createUrl = t.mock.method(URL, 'createObjectURL', () => 'blob:artifact');
  const revokeUrl = t.mock.method(URL, 'revokeObjectURL', () => {});
  return { saved, createUrl, revokeUrl };
}

test('downloads an extracted archive and releases its object URL', async (t) => {
  const { saved, createUrl, revokeUrl } = mockBrowser(t);
  t.mock.method(globalThis, 'fetch', async () =>
    new Response('archive bytes', { headers: { 'Content-Type': 'application/zip' } }),
  );

  await downloadResultArtifact(file);
  assert.deepEqual(saved, [{ href: 'blob:artifact', name: file.name }]);
  assert.equal(await createUrl.mock.calls[0].arguments[0].text(), 'archive bytes');
  assert.deepEqual(revokeUrl.mock.calls[0].arguments, ['blob:artifact']);
});

test('reports the read cooldown and the same artifact can be downloaded after retry', async (t) => {
  const { saved } = mockBrowser(t);
  const clock = t.mock.method(Date, 'now', () => 1000);
  const fetchFile = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ limit: '1/minute' }, { status: 429, headers: { 'Retry-After': '60' } }),
  );
  await assert.rejects(downloadResultArtifact(file), {
    rateLimit: { scope: 'reads', rule: '1/minute', until: 61000 },
  });
  assert.equal(saved.length, 0);
  clock.mock.mockImplementation(() => 61000);
  fetchFile.mock.mockImplementation(async () => new Response('archive bytes'));
  await downloadResultArtifact(file);
  assert.deepEqual(fetchFile.mock.calls.map((call) => call.arguments[0]), [file.href, file.href]);
  assert.equal(saved.length, 1);
});

test('missing and expired artifacts report an error without saving a file', async (t) => {
  const { saved } = mockBrowser(t);
  const fetchFile = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
  await assert.rejects(downloadResultArtifact(file), /no longer available/);
  fetchFile.mock.mockImplementation(async () => new Response(null, { status: 410 }));
  await assert.rejects(downloadResultArtifact(file), /expired/);
  assert.equal(saved.length, 0);
});
