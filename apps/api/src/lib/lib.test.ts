import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { chunkText } from './chunk.js';
import { decrypt, encrypt, maskKey } from './crypto.js';

test('encrypt/decrypt round-trips', () => {
  const key = crypto.randomBytes(32).toString('base64');
  const enc = encrypt('sk-test-123456789', key);
  assert.notEqual(enc, 'sk-test-123456789');
  assert.equal(decrypt(enc, key), 'sk-test-123456789');
});

test('decrypt fails with wrong key', () => {
  const enc = encrypt('secret', crypto.randomBytes(32).toString('base64'));
  assert.throws(() => decrypt(enc, crypto.randomBytes(32).toString('base64')));
});

test('maskKey hides the middle', () => {
  assert.equal(maskKey('sk-abcdefghijklmnop'), 'sk-…mnop');
});

test('chunkText keeps short text whole', () => {
  assert.deepEqual(chunkText('Hello world.'), ['Hello world.']);
});

test('chunkText splits long text with bounded size', () => {
  const para = 'This is a sentence about our product. '.repeat(40);
  const text = Array.from({ length: 6 }, () => para).join('\n\n');
  const chunks = chunkText(text, { size: 1000, overlap: 150 });
  assert.ok(chunks.length > 3);
  for (const c of chunks) assert.ok(c.length <= 1000 + 160, `chunk too long: ${c.length}`);
});
