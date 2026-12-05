import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyBody, authOf } from '../api/mods_publisher.js';
import { key, signedHeaders } from './workshop_client.mjs';

const body = '{"subscriptions":[]}',
  method = 'POST',
  route = '/account/subscriptions',
  publisher = key();
function signature(path, age, bytes = body) {
  const at = String(Math.floor(Date.now() / 1000) + age);
  const headers = signedHeaders(publisher, method, path, bytes, { 'X-SP-Timestamp': at });
  const req = new Request('https://www.snapmapplus.com' + path, { method, headers, body: bytes });
  return { ...authOf(req, path), timestamp: at };
}
for (const offset of [-299, 0, 299])
  test('accepts a valid signature at offset ' + offset, async () => {
    assert.equal((await verifyBody(signature(route, offset), Buffer.from(body))).key, publisher.pub);
  });
for (const offset of [-301, 301])
  test('rejects signed timestamp at offset ' + offset, async () => {
    assert.match((await verifyBody(signature(route, offset), Buffer.from(body))).refusal, /timestamp/);
  });
test('method, path and query, name, timestamp, and body bytes are signed', async () => {
  const target = route + '?device=main',
    proof = signature(target, 0);
  for (const modification of [
    { method: 'PATCH' },
    { path: route },
    { nameHeader: 'other' },
    { timestamp: String(Number(proof.timestamp) - 1) }
  ]) {
    assert.ok((await verifyBody({ ...proof, ...modification }, Buffer.from(body))).refusal);
  }
  assert.ok((await verifyBody(proof, Buffer.from(body + '\n'))).refusal);
});
test('timestamps require canonical Unix seconds and signed route version', async () => {
  const proof = signature(route, 0);
  for (const timestamp of ['', '0', ' ' + proof.timestamp, proof.timestamp + '.0', proof.timestamp + '000']) {
    assert.ok((await verifyBody({ ...proof, timestamp }, Buffer.from(body))).refusal);
  }
  delete proof.timestamp;
  assert.ok((await verifyBody(proof, Buffer.from(body))).refusal);
});
