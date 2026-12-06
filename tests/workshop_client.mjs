import zlib from 'node:zlib';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import assert from 'node:assert/strict';

export const sha = (data) => createHash('sha256').update(data).digest('hex');
export function zip(entries) {
  const parts = [],
    records = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const n = Buffer.from(name),
      local = Buffer.alloc(30),
      crc = zlib.crc32(data);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    parts.push(local, n, data);
    records.push({ n, crc, size: data.length, offset });
    offset += 30 + n.length + data.length;
  }
  const cd = offset;
  for (const r of records) {
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x21, 14);
    c.writeUInt32LE(r.crc, 16);
    c.writeUInt32LE(r.size, 20);
    c.writeUInt32LE(r.size, 24);
    c.writeUInt16LE(r.n.length, 28);
    c.writeUInt32LE(r.offset, 42);
    parts.push(c, r.n);
    offset += 46 + r.n.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(records.length, 8);
  end.writeUInt16LE(records.length, 10);
  end.writeUInt32LE(offset - cd, 12);
  end.writeUInt32LE(cd, 16);
  parts.push(end);
  return Buffer.concat(parts);
}

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical(value[k]))
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}

export function key() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const pub = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x, 'base64url'),
    Buffer.from(jwk.y, 'base64url')
  ]).toString('base64url');
  return { privateKey, pub };
}

export function signedHeaders(k, method, path, body = '', extra = {}) {
  const timed = /^\/(account|workshop|media\/workshop)\//.test(path);
  const timestamp = String(extra['X-SP-Timestamp'] ?? Math.floor(Date.now() / 1000));
  const name = extra['X-Publisher-Name'] || '';
  const fields = ['snapmap-plus/request/' + (timed ? 2 : 1), method, path, name];
  if (timed) fields.push(timestamp);
  fields.push(sha(body));
  return {
    'X-Publisher-Key': k.pub,
    'X-Publisher-Signature': sign('sha256', Buffer.from(fields.join('\n')), {
      key: k.privateKey,
      dsaEncoding: 'ieee-p1363'
    }).toString('base64url'),
    ...(timed ? { 'X-SP-Timestamp': timestamp } : {}),
    ...extra
  };
}

export function makeUnit(files, { kind, name, mod = {}, game = [], spelled }) {
  const list = Object.entries(files)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, data]) => ({ path, sha256: sha(data), size: Buffer.byteLength(data) }));
  const doc = { files: list, format: 2, game, mod, root: { kind, name } };
  if (spelled !== undefined) doc.spelled = spelled;
  const manifest = Buffer.from(canonical(doc));
  return { hash: sha(manifest), manifest, files, list };
}

// fetcher accepts a relative path and the usual RequestInit. Upload only missing blobs.
export async function uploadUnit(fetcher, k, unit) {
  const base = '/mods/unit/' + unit.hash;
  async function send(path, method, bytes) {
    const response = await fetcher(path, {
      method,
      body: bytes,
      headers: signedHeaders(k, method, path, bytes, {
        'Content-Type': method === 'PUT' ? 'application/zip' : 'application/json',
        'Content-Length': String(bytes.length)
      })
    });
    const text = await response.text();
    assert.ok(response.ok, path + ' ' + response.status + ' ' + text);
    return JSON.parse(text);
  }
  const begun = await send(base + '/begin', 'POST', unit.manifest);
  if (begun.held) return begun;
  const missing = new Set(begun.missing);
  const entries = [{ name: 'unit.json', data: unit.manifest }];
  for (const f of unit.list)
    if (missing.delete(f.sha256)) entries.push({ name: f.path, data: Buffer.from(unit.files[f.path]) });
  if (entries.length > 1) await send(base + '/archive', 'PUT', zip(entries));
  const completed = await send(base + '/complete', 'POST', Buffer.from('{}'));
  assert.ok(completed.held);
  return begun;
}
