import assert from 'node:assert/strict';
import test from 'node:test';

const {
  buildPreviewErrorContract,
  buildUnknownPreviewStartupErrorContract,
} = await import(new URL('../../lib/preview/preview-error-contract.ts', import.meta.url).href);

test('preview startup runtime failures map to a stable API contract', () => {
  const contract = buildPreviewErrorContract('preview_supervisor_start_failed', 'session_123', null);

  assert.equal(contract.status, 422);
  assert.deepEqual(contract.error, {
    code: 'preview_supervisor_start_failed',
    message: 'Preview failed to start.',
    sessionId: 'session_123',
    requestedVersion: null,
  });
});

test('unknown preview startup failures fall back to the generic startup contract', () => {
  const contract = buildUnknownPreviewStartupErrorContract('session_456', 7);

  assert.equal(contract.status, 422);
  assert.deepEqual(contract.error, {
    code: 'preview_supervisor_start_failed',
    message: 'Preview failed to start.',
    sessionId: 'session_456',
    requestedVersion: 7,
  });
});
