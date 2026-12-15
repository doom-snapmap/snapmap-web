'use strict';
/* The mod store's unit routes (SPEC-distribution section 10) against in-memory R2, SQLite-backed
 * Durable Object doubles and the Worker itself: begin, archive upload, parts, status, the manifest,
 * blob and archive reads with ranges, claims with signatures and revs, release, upload staging
 * and purge, remixes, moderation, forget-key, the first-come name, asked paths, per-key limits and
 * the retired routes. */
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { createHash, generateKeyPairSync, sign: nodeSign } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const modsModule = import('../api/mods_store.js');
const quotaModule = import('../api/quota_store.js');
const registryModule = import('../api/mods_registry_store.js');
const packModule = import('../api/mods_pack.js');

const DAY = 86400000;
const HOUR = 3600000;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

const MIB = 1024 * 1024;

/* ---------------- workerd stream primitives absent from Node ---------------- */

if (!globalThis.FixedLengthStream) {
  globalThis.FixedLengthStream = class FixedLengthStream extends TransformStream {
    constructor(length) {
      let seen = 0;
      super({
        transform(chunk, controller) {
          seen += chunk.byteLength;
          if (seen > length) throw new Error('stream longer than declared');
          controller.enqueue(chunk);
        },
        flush() { if (seen !== length) throw new Error('stream shorter than declared'); },
      });
      this.readable.declaredLength = length;
    }
  };
}

/* workerd's streaming SHA-256 (crypto.DigestStream), over node:crypto. */
if (!globalThis.crypto.DigestStream) {
  globalThis.crypto.DigestStream = class DigestStream extends WritableStream {
    constructor(algorithm) {
      assert.equal(algorithm, 'SHA-256');
      const h = createHash('sha256');
      let resolve;
      const digest = new Promise(r => { resolve = r; });
      super({ write(chunk) { h.update(chunk); }, close() { const d = h.digest(); resolve(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)); } });
      this.digest = digest;
    }
  };
}

/* ---------------- storage doubles ---------------- */

function sqliteStorage() {
  const db = new DatabaseSync(':memory:');
  const writes = [];
  return {
    db, writes,
    sql: { exec(query, ...bindings) {
      if (/^\s*(INSERT|UPDATE|DELETE)\b/i.test(query)) writes.push(query);
      const rows = db.prepare(query).all(...bindings);
      return { toArray: () => rows };
    } },
    transactionSync(callback) {
      db.exec('BEGIN');
      try { const result = callback(); db.exec('COMMIT'); return result; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
  };
}

/* Like R2, a stream of declared length is committed once that many bytes have arrived,
 * even if the stream fails afterwards (miniflare shows the same). */
function memoryBucket() {
  async function readPut(key, stream) {
    const chunks = [];
    let got = 0;
    const reader = stream.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.byteLength;
      }
    } catch (error) {
      if (stream.declaredLength !== undefined && got === stream.declaredLength) {
        objects.set(key, { bytes: new Uint8Array(Buffer.concat(chunks)), uploaded: new Date() });
      }
      throw error;
    }
    return new Uint8Array(Buffer.concat(chunks));
  }
  const objects = new Map();
  const uploads = new Map();
  const log = [];
  let etagCounter = 0;
  /* R2 multipart: parts of one size but the last, joined by complete() in part order. */
  function multipart(key, uploadId) {
    return {
      key, uploadId,
      async uploadPart(partNumber, value) {
        log.push(['part', key, partNumber]);
        const upload = uploads.get(uploadId);
        if (!upload) throw new Error('uploadPart: no such upload');
        const chunks = [];
        const reader = value instanceof Uint8Array ? new Response(value).body.getReader() : value.getReader();
        for (;;) { const { value: chunk, done } = await reader.read(); if (done) break; chunks.push(chunk); }
        const etag = 'e' + (++etagCounter);
        upload.parts.set(partNumber, { bytes: new Uint8Array(Buffer.concat(chunks)), etag });
        return { partNumber, etag };
      },
      async abort() { log.push(['abort', key]); if (!uploads.delete(uploadId)) throw new Error('abort: no such upload'); },
      async complete(parts) {
        log.push(['complete', key]);
        const upload = uploads.get(uploadId);
        if (!upload) throw new Error('complete: no such upload');
        const joined = [];
        for (const { partNumber, etag } of parts) {
          const part = upload.parts.get(partNumber);
          if (!part || part.etag !== etag) throw new Error('complete: a part does not match its etag');
          joined.push(part.bytes);
        }
        uploads.delete(uploadId);
        objects.set(key, { bytes: new Uint8Array(Buffer.concat(joined)), uploaded: new Date(), httpMetadata: upload.httpMetadata });
        return meta(key, objects.get(key));
      },
    };
  }
  const meta = (key, o) => ({ key, size: o.bytes.byteLength, uploaded: o.uploaded, httpEtag: '"x"', httpMetadata: o.httpMetadata });
  return {
    objects, log, uploads,
    async createMultipartUpload(key, options = {}) {
      log.push(['create', key]);
      const uploadId = 'u' + (++etagCounter);
      uploads.set(uploadId, { key, parts: new Map(), httpMetadata: options.httpMetadata });
      return multipart(key, uploadId);
    },
    resumeMultipartUpload(key, uploadId) { return multipart(key, uploadId); },
    async head(key) { log.push(['head', key]); const o = objects.get(key); return o ? meta(key, o) : null; },
    async get(key, options = {}) {
      log.push(['get', key]);
      const o = objects.get(key);
      if (!o) return null;
      let cancelled = false;
      const r = options.range;
      const bytes = r ? o.bytes.subarray(r.offset, r.offset + (r.length ?? o.bytes.byteLength - r.offset)) : o.bytes;
      /* Several chunks, as R2 streams them, so readers that join or cut chunks are exercised. */
      const body = new ReadableStream({ start(c) {
        for (let at = 0; at < bytes.byteLength; at += 65536) c.enqueue(bytes.slice(at, at + 65536));
        c.close();
      }, cancel() { cancelled = true; } });
      return { ...meta(key, o), body, arrayBuffer: async () => bytes.slice().buffer, get cancelled() { return cancelled; } };
    },
    async put(key, value, options = {}) {
      log.push(['put', key]);
      const bytes = value instanceof Uint8Array ? value : await readPut(key, value);
      if (options.sha256 && sha(bytes) !== options.sha256) throw new Error('put: The SHA-256 checksum you specified did not match');
      objects.set(key, { bytes, uploaded: new Date(), httpMetadata: options.httpMetadata });
      return meta(key, objects.get(key));
    },
    async delete(keys) {
      for (const key of [].concat(keys)) { log.push(['delete', key]); objects.delete(key); }
    },
    async list({ prefix = '', limit = 1000, cursor } = {}) {
      log.push(['list', prefix]);
      const keys = [...objects.keys()].filter(key => key.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0;
      const page = keys.slice(start, start + limit);
      const truncated = start + limit < keys.length;
      return { objects: page.map(key => ({ key, uploaded: objects.get(key).uploaded })), truncated, cursor: truncated ? String(start + limit) : undefined };
    },
  };
}

async function modsEnv(extra = {}) {
  const { initializeQuota, consumeModQuota, modQuotaOverrides } = await quotaModule;
  const r = await registryModule;
  const clock = { offset: 0, base: null, now() { return (this.base ?? Date.now()) + this.offset; } };
  const quotaObjects = new Map();
  const names = [];
  const s = sqliteStorage();
  r.initializeRegistry(s);
  const now = () => clock.now();
  const quotaOverrides = modQuotaOverrides(extra);
  const maxKeyClaimed = r.keyClaimedBytesMax(extra);
  /* The methods of mods_registry.js UnitRegistry, on the same functions, with the test's clock. */
  const methods = {
    unitStatus: h => r.unitStatus(s, h, now()), unitManifests: h => r.unitManifests(s, h, now()), unitRow: h => r.unitRow(s, h), unitServed: (h, b) => r.unitServed(s, h, b, now()),
    beginUnit: u => r.beginUnit(s, u, now()), beginUnits: q => r.beginUnits(s, q, now()), unitBlobs: h => r.unitBlobs(s, h),
    commitUnitArchive: (h, o, n, b) => r.commitUnitArchive(s, h, o, n, b, now()), completeUnit: h => r.completeUnit(s, h, now()),
    blobWanted: (sha, n) => r.blobWanted(s, sha, n), commitBlob: (sha, n, c, o) => r.commitBlob(s, sha, n, c, o, now()),
    blobLocation: sha => r.blobLocation(s, sha), markBroken: o => r.markBroken(s, o, now()), purgeUnits: l => r.purgeUnits(s, now(), l),
    compactionPlan: (l, ids) => r.compactionPlan(s, l, ids), switchPack: q => r.switchPack(s, q, now()), dueDead: l => r.dueDead(s, now(), l),
    workshopClaim: (id, units, fence, holds) => r.workshopClaim(s, id, units, fence, now(), holds),
    claim: q => r.claimUnits(s, q, now(), maxKeyClaimed), release: q => r.releaseClaim(s, q, now()),
    releaseRef: ref => r.releaseRef(s, ref, now()), releaseByKey: k => r.releaseByKey(s, k, now()),
    publisherSeen: (k, n, f) => r.publisherSeen(s, k, n, f, now()), forgetKey: k => r.forgetKey(s, k),
    block: (h, why) => r.blockUnit(s, h, why, now()), unblock: h => r.unblockUnit(s, h),
    uploadSession: (sha, n) => r.uploadSession(s, sha, n), openUpload: q => r.openUpload(s, q, now()),
    touchUpload: (sha, n) => r.touchUpload(s, sha, n, now()), failUpload: (sha, n, o) => r.failUpload(s, sha, n, o, now()),
    inspectClaim: (ref, secret) => r.inspectClaim(s, ref, secret),
    recordPart: (sha, n, u, p, e) => r.recordPart(s, sha, n, u, p, e, now()),
    abandonUploads: l => r.abandonUploads(s, now(), l), deadObjects: l => r.deadObjects(s, l), forgetDead: o => r.forgetDead(s, o),
    unnamedObjects: k => r.unnamedObjects(s, k), stats: () => r.storeStats(s, now()),
    meta: (key, value) => {
      if (value !== undefined) { s.sql.exec('INSERT INTO store_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value)); return true; }
      return s.sql.exec('SELECT value FROM store_meta WHERE key = ?', key).toArray()[0]?.value ?? null;
    },
  };
  const stub = Object.fromEntries(Object.entries(methods).map(([k, f]) => [k, async (...a) => structuredClone(f(...a))]));
  return {
    clock, names, storage: s,
    MODS: memoryBucket(),
    MODS_ADMIN_TOKEN: 'admin-token',
    WRITE_QUOTAS: {
      idFromName(name) { names.push(name); return name; },
      get(name) {
        if (!quotaObjects.has(name)) { const q = sqliteStorage(); initializeQuota(q); quotaObjects.set(name, q); }
        const q = quotaObjects.get(name);
        return { consumeMods: async entries => consumeModQuota(q, entries, clock.now(), quotaOverrides) };
      },
    },
    UNIT_REGISTRY: { idFromName(name) { assert.equal(name, 'registry'); return name; }, get() { return stub; } },
    ...extra,
  };
}

/* ---------------- requests ---------------- */

const ADDRESS = '203.0.113.7';

function call(method, route, { body, headers = {} } = {}) {
  return new Request('https://service.test' + route, { method, body, duplex: 'half', headers: { 'CF-Connecting-IP': ADDRESS, ...headers } });
}

async function fetchWorker(env, request) {
  return (await modsModule).handleMods(request, env, new URL(request.url).pathname);
}

/* A publishing key as the product makes one (SPEC 4.2): P-256, the raw point base64url. */
function makeKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
  return { privateKey, pub: point.toString('base64url') };
}

/* The three headers of a signed request (SPEC 4.3). */
function signed(key, method, route, body, name = '') {
  const header = name ? encodeURIComponent(name) : '';
  const message = 'snapmap-plus/request/1\n' + method + '\n' + route + '\n' + header + '\n' + sha(body || Buffer.alloc(0));
  const signature = nodeSign('sha256', Buffer.from(message), { key: key.privateKey, dsaEncoding: 'ieee-p1363' });
  const h = { 'X-Publisher-Key': key.pub, 'X-Publisher-Signature': signature.toString('base64url') };
  if (header) h['X-Publisher-Name'] = header;
  return h;
}

function signedCall(key, method, route, body, { headers = {}, name = '' } = {}) {
  const bytes = body === undefined ? Buffer.alloc(0) : Buffer.from(body);
  return call(method, route, { body: method === 'GET' ? undefined : bytes, headers: { ...signed(key, method, route, bytes, name), ...headers } });
}

function signedJson(key, route, value, opts = {}) {
  return signedCall(key, 'POST', route, JSON.stringify(value), { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
}

/* ---------------- units, written as the product's modunit.c and modzip.c write them ---------------- */

/* The canonical manifest (SPEC 3.4): keys sorted, no whitespace. */
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  return JSON.stringify(value);
}

let counter = 0;
/* A unit of `files` ({ path: bytes }); returns { hash, manifest, blobs: Map(sha -> bytes), files }. */
function makeUnit(files, { kind = 'entity', name = 'entities/thing' + (++counter), game = [], mod = {}, spelled, format = 2 } = {}) {
  const list = Object.keys(files).sort().map(p => ({ path: p, sha256: sha(files[p]), size: Buffer.from(files[p]).length }));
  const doc = { files: list, format, game, mod, root: { kind, name } };
  if (spelled) doc.spelled = spelled;
  const manifest = Buffer.from(canonical(doc));
  const blobs = new Map(Object.values(files).map(b => [sha(b), Buffer.from(b)]));
  return { hash: sha(manifest), manifest, blobs, files: list, doc };
}

/* entries: [{ name, data, crc? }] as modzip.c writes them: stored, sizes in the local header. */
function zip(entries) {
  const parts = [];
  let offset = 0;
  const records = [];
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.from(entry.data);
    const crc = entry.crc ?? zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    records.push({ name, crc, size: data.length, offset });
    parts.push(local, name, data);
    offset += 30 + name.length + data.length;
  }
  const cd = offset;
  for (const r of records) {
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6);
    c.writeUInt32LE(r.crc, 16); c.writeUInt32LE(r.size, 20); c.writeUInt32LE(r.size, 24);
    c.writeUInt16LE(r.name.length, 28); c.writeUInt32LE(r.offset, 42);
    parts.push(c, r.name);
    offset += 46 + r.name.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(records.length, 8); end.writeUInt16LE(records.length, 10);
  end.writeUInt32LE(offset - cd, 12); end.writeUInt32LE(cd, 16);
  parts.push(end);
  return Buffer.concat(parts);
}

/* The archive of a unit's files the store lacks (`missing`, SHA-256s), unit.json first. */
function unitZip(unit, missing, edit = e => e) {
  const want = new Set(missing);
  const entries = [{ name: 'unit.json', data: unit.manifest }];
  for (const f of unit.files) if (want.has(f.sha256)) { entries.push({ name: f.path, data: unit.blobs.get(f.sha256) }); want.delete(f.sha256); }
  return zip(entries.map(edit));
}

/* Reads a stored ZIP (the store's archive answer): [{ name, data }], checking every CRC. */
function unzip(bytes) {
  const b = Buffer.from(bytes);
  const endAt = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const n = b.readUInt16LE(endAt + 10);
  let at = b.readUInt32LE(endAt + 16);
  const out = [];
  for (let i = 0; i < n; i++) {
    assert.equal(b.readUInt32LE(at), 0x02014b50);
    const crc = b.readUInt32LE(at + 16), size = b.readUInt32LE(at + 24), nl = b.readUInt16LE(at + 28), xl = b.readUInt16LE(at + 30);
    const off = b.readUInt32LE(at + 42), name = b.subarray(at + 46, at + 46 + nl).toString('utf8');
    const lnl = b.readUInt16LE(off + 26), lxl = b.readUInt16LE(off + 28);
    const data = b.subarray(off + 30 + lnl + lxl, off + 30 + lnl + lxl + size);
    assert.equal(zlib.crc32(data), crc, 'CRC of ' + name);
    out.push({ name, data });
    at += 46 + nl + xl;
  }
  return out;
}

/* begin, then the archive of what is missing: the publish of one unit. Returns the begin answer. */
async function publishUnit(env, key, unit) {
  const begin = await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + unit.hash + '/begin', unit.manifest));
  assert.equal(begin.status, 200, await begin.clone().text());
  const first = await begin.json();
  if (first.held) return first;
  const archive = unitZip(unit, first.missing);
  const put = await fetchWorker(env, signedCall(key, 'PUT', '/mods/unit/' + unit.hash + '/archive', archive,
    { headers: { 'Content-Type': 'application/zip', 'Content-Length': String(archive.length) } }));
  assert.equal(put.status, 201, await put.clone().text());
  return first;
}

async function status(env, hashes) {
  const res = await fetchWorker(env, call('POST', '/mods/units', { body: JSON.stringify({ units: hashes }) }));
  assert.equal(res.status, 200);
  return res.json();
}

async function claim(env, key, ref, units, secret, rev) {
  return fetchWorker(env, signedJson(key, '/mods/map/claim', { ref, units, secret, rev }));
}

const SECRET_A = 'a'.repeat(64), SECRET_B = 'b'.repeat(64);

function assertSentence(text, what) {
  assert.ok(typeof text === 'string' && /^[\x20-\x7e]+$/.test(text) && /[.?]$/.test(text), what + ': ' + text);
}

function admin(env, route, value) {
  return fetchWorker(env, call('POST', '/mods/admin/' + route, { body: JSON.stringify(value || {}), headers: { Authorization: 'Bearer admin-token' } }));
}

/* ---------------- tests ---------------- */

test('an archive mask names files in the manifest\'s order, bit i of byte i >> 3, and is refused when it does not fit', async () => {
  const { wantedFiles } = await modsModule;
  const files = Array.from({ length: 10 }, (_, i) => ({ path: 'f' + i }));
  const mask = Buffer.from([0b10000101, 0b00000010]).toString('base64url');   /* files 0, 2, 7 and 9 */
  assert.deepEqual(wantedFiles(files, mask).map(f => f.path), ['f0', 'f2', 'f7', 'f9']);
  assert.equal(wantedFiles(files, null), files);
  assert.equal(wantedFiles(files, Buffer.from([1]).toString('base64url')), 'bad');      /* one byte for ten files */
  assert.equal(wantedFiles(files, 'not+base64url'), 'bad');
  assert.deepEqual(wantedFiles(files, Buffer.from([0, 0]).toString('base64url')), []);
});

test('crc32 is the IEEE CRC-32 of any bytes, in any number of pieces', async () => {
  const { crc32 } = await packModule;
  for (const n of [0, 1, 7, 8, 9, 63, 4096, 100003]) {
    const bytes = new Uint8Array(n).map((_, i) => (i * 131 + 7) & 255);
    assert.equal(crc32(bytes), zlib.crc32(bytes));
    assert.equal(crc32(bytes.subarray(Math.floor(n / 3)), crc32(bytes.subarray(0, Math.floor(n / 3)))), zlib.crc32(bytes));
  }
});

test('a unit is begun, its missing files sent in one archive, and served: status, manifest, blob with ranges, archive', async () => {
  const env = await modsEnv();
  const key = makeKey();
  const unit = makeUnit({ 'entities/tyrant.decl': 'entityDef {}', 'images/skin.bimage': Buffer.alloc(70000, 3), 'virtual-textures/t_sq1.mega2': 'sq1' });
  assert.deepEqual(await status(env, [unit.hash]), { [unit.hash]: 'missing' });
  const begin = await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + unit.hash + '/begin', unit.manifest));
  const first = await begin.json();
  assert.deepEqual(first.missing.sort(), [...unit.blobs.keys()].sort());
  assert.equal(first.partSize, 16 * 1024 * 1024);
  assert.deepEqual(await status(env, [unit.hash]), { [unit.hash]: 'missing' });
  const archive = unitZip(unit, first.missing);
  const put = await fetchWorker(env, signedCall(key, 'PUT', '/mods/unit/' + unit.hash + '/archive', archive,
    { headers: { 'Content-Type': 'application/zip', 'Content-Length': String(archive.length) } }));
  assert.equal(put.status, 201);
  assert.deepEqual(await put.json(), { held: true });
  assert.deepEqual(await status(env, [unit.hash]), { [unit.hash]: 'held' });

  /* Manifest-only GET /mods/unit/<hash> is retired (players fetch the archive). */
  const manifest = await fetchWorker(env, call('GET', '/mods/unit/' + unit.hash));
  assert.equal(manifest.status, 404);
  assertSentence((await manifest.json()).error, 'manifest-only route retired');

  const skin = sha(Buffer.alloc(70000, 3));
  const blob = await fetchWorker(env, call('GET', '/mods/blob/' + skin));
  assert.equal(blob.status, 200);
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()), Buffer.alloc(70000, 3));
  const tail = await fetchWorker(env, call('GET', '/mods/blob/' + skin, { headers: { Range: 'bytes=69990-' } }));
  assert.equal(tail.status, 206);
  assert.equal(tail.headers.get('Content-Range'), 'bytes 69990-69999/70000');
  assert.equal((await tail.arrayBuffer()).byteLength, 10);
  assert.equal((await fetchWorker(env, call('GET', '/mods/blob/' + skin, { headers: { Range: 'bytes=70000-' } }))).status, 416);

  const zipRes = await fetchWorker(env, call('GET', '/mods/unit/' + unit.hash + '/archive'));
  assert.equal(zipRes.status, 200);
  const whole = Buffer.from(await zipRes.arrayBuffer());
  const entries = unzip(whole);
  assert.deepEqual(entries.map(e => e.name), ['unit.json', ...unit.files.map(f => f.path)]);
  assert.deepEqual(entries[0].data, unit.manifest);
  for (const f of unit.files) assert.equal(sha(entries.find(e => e.name === f.path).data), f.sha256);
  /* The store's archive is the form its own upload check reads. */
  const { ArchiveWalker } = await modsModule;
  const w = new ArchiveWalker(whole.length, { hash: false });
  w.push(new Uint8Array(whole)); w.finish();
  assert.equal(w.error, null);
  /* Any range of it is that range of the whole. */
  const part = await fetchWorker(env, call('GET', '/mods/unit/' + unit.hash + '/archive', { headers: { Range: 'bytes=100-70100' } }));
  assert.equal(part.status, 206);
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), whole.subarray(100, 70101));
});

test('a second unit sharing files sends only the files the store lacks, and each file is stored once', async () => {
  const env = await modsEnv();
  const key = makeKey();
  const shared = Buffer.alloc(5000, 9);
  const a = makeUnit({ 'entities/a.decl': 'a', 'images/gore.bimage': shared });
  const b = makeUnit({ 'entities/b.decl': 'b', 'images/gore.bimage': shared });
  await publishUnit(env, key, a);
  const first = await publishUnit(env, key, b);
  assert.deepEqual(first.missing, [sha(Buffer.from('b'))]);
  const stats = await (await admin(env, 'stats')).json();
  assert.equal(stats.blobs, 3);
  assert.equal(stats.units, 2);
  /* A begin of a unit the store holds says so and sends nothing. */
  const again = await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + a.hash + '/begin', a.manifest));
  assert.deepEqual(await again.json(), { held: true });
  /* A unit of files the store already holds is held at its begin. */
  const c = makeUnit({ 'entities/c.decl': 'a', 'images/gore.bimage': shared });
  assert.deepEqual(await publishUnit(env, key, c), { held: true });
});

test('the begin checks the manifest against its hash and SPEC 3.4, and needs a signature', async () => {
  const env = await modsEnv();
  const key = makeKey();
  const good = makeUnit({ 'entities/x.decl': 'x' });
  const begin = (hash, bytes, headers) => fetchWorker(env, call('POST', '/mods/unit/' + hash + '/begin', { body: bytes, headers }));
  let res = await begin(good.hash, good.manifest, {});
  assert.equal(res.status, 403);
  assertSentence((await res.json()).error, 'unsigned');
  res = await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + 'f'.repeat(64) + '/begin', good.manifest));
  assert.equal(res.status, 422);
  /* A signature over other bytes. */
  const other = makeKey();
  res = await begin(good.hash, good.manifest, { ...signed(other, 'POST', '/mods/unit/' + good.hash + '/begin', Buffer.from('x')), 'X-Publisher-Key': other.pub });
  assert.equal(res.status, 403);
  const bad = async (doc, why) => {
    const bytes = Buffer.from(typeof doc === 'string' ? doc : canonical(doc));
    const r = await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + sha(bytes) + '/begin', bytes));
    assert.equal(r.status, 422, why);
    assertSentence((await r.json()).error, why);
  };
  const doc = good.doc;
  await bad('not json', 'not JSON');
  await bad({ ...doc, extra: 1 }, 'an unknown key');
  await bad({ ...doc, format: 3 }, 'an unknown format');
  // Retired format 1 manifests are refused with 410 Gone and the upgrade sentence.
  const { RETIRED } = await modsModule;
  for (const [label, retiredDoc] of [
    ['retired format 1 entity', { ...doc, format: 1 }],
    ['retired format 1 mod root', { ...doc, format: 1, root: { kind: 'mod', name: 'legacy-mod' } }],
  ]) {
    const b = Buffer.from(canonical(retiredDoc));
    const r = await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + sha(b) + '/begin', b));
    assert.equal(r.status, 410, label);
    assert.equal((await r.json()).error, RETIRED, label);
  }
  // Format 2 units accept entity, toybox, module, asset and map roots and audio/ files.
  for (const [label, okDoc] of [
    ['format 2 toybox root', { ...doc, format: 2, root: { kind: 'toybox', name: 'toybox/imp' } }],
    ['format 2 module root', { ...doc, format: 2, root: { kind: 'module', name: 'map-modules/arena' } }],
    ['format 2 map root', { ...doc, format: 2, root: { kind: 'map', name: 'map' } }],
    ['format 2 asset root', { ...doc, format: 2, root: { kind: 'asset', name: 'asset/materials/rust' } }],
    ['format 2 audio folder', { ...doc, format: 2, files: [{ path: 'audio/tone.wav', sha256: 'a'.repeat(64), size: 44 }] }],
  ]) {
    const b = Buffer.from(canonical(okDoc));
    const r = await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + sha(b) + '/begin', b));
    assert.equal(r.status, 200, label);
  }
  await bad({ ...doc, files: [{ path: '../x.decl', sha256: 'a'.repeat(64), size: 1 }] }, 'a climbing path');
  await bad({ ...doc, files: [{ path: 'Entities/x.decl', sha256: 'a'.repeat(64), size: 1 }] }, 'upper case');
  await bad({ ...doc, files: [{ path: 'assets/x.decl', sha256: 'a'.repeat(64), size: 1 }] }, 'no mod folder');
  await bad({ ...doc, files: [{ path: 'entities/a\u0001.decl', sha256: 'a'.repeat(64), size: 1 }] }, 'a control byte');
  await bad({ ...doc, files: [{ path: 'entities/b.decl', sha256: 'a'.repeat(64), size: 1 }, { path: 'entities/a.decl', sha256: 'b'.repeat(64), size: 1 }] }, 'out of order');
  await bad({ ...doc, files: [{ path: 'entities/a.decl', sha256: 'a'.repeat(64), size: 1 }, { path: 'entities/b.decl', sha256: 'a'.repeat(64), size: 2 }] }, 'one sha two sizes');
  await bad({ ...doc, root: { kind: 'mod', name: 'legacy-mod' } }, 'retired mod root kind');
  await bad({ ...doc, root: { kind: 'weapon', name: 'x' } }, 'a root kind');
  await bad({ ...doc, game: [{ path: 'generated/x.decl', sha256: 'a'.repeat(64) }] }, 'a pointer without source');
  await bad({ ...doc, spelled: 'BAD' }, 'a bad namespace');
});

test('the archive check refuses anything the begun manifest does not say, and keeps nothing it refused', async () => {
  const env = await modsEnv();
  const key = makeKey();
  const unit = makeUnit({ 'entities/x.decl': 'x', 'images/x.bimage': 'pixels', 'scripts/x.lua': 'return 1' });
  const first = await (await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + unit.hash + '/begin', unit.manifest))).json();
  const put = (bytes, k = key) => fetchWorker(env, signedCall(k, 'PUT', '/mods/unit/' + unit.hash + '/archive', bytes,
    { headers: { 'Content-Type': 'application/zip', 'Content-Length': String(bytes.length) } }));
  const refused = async (bytes, why, code = 422) => {
    const res = await put(bytes);
    assert.equal(res.status, code, why);
    assertSentence((await res.json()).error, why);
  };
  await refused(unitZip(unit, first.missing, e => e.name === 'images/x.bimage' ? { ...e, name: 'images/y.bimage' } : e), 'a file not listed');
  await refused(unitZip(unit, first.missing, e => e.name === 'images/x.bimage' ? { ...e, data: 'pixelz' } : e), 'other bytes');
  await refused(unitZip(unit, first.missing, e => e.name === 'images/x.bimage' ? { ...e, crc: 1234 } : e), 'a wrong CRC');
  await refused(unitZip(unit, first.missing, e => e.name === 'unit.json' ? { ...e, data: 'x' } : e), 'another unit.json');
  await refused(zip(unitZip(unit, []).length ? [{ name: 'entities/x.decl', data: 'x' }] : []), 'no unit.json');
  /* A forged signature: the archive's hash is not what was signed. */
  const archive = unitZip(unit, first.missing);
  const forged = signed(key, 'PUT', '/mods/unit/' + unit.hash + '/archive', Buffer.from('other'));
  const res = await fetchWorker(env, call('PUT', '/mods/unit/' + unit.hash + '/archive', { body: archive,
    headers: { ...forged, 'Content-Type': 'application/zip', 'Content-Length': String(archive.length) } }));
  assert.equal(res.status, 403);
  assert.equal([...env.MODS.objects.keys()].filter(k => k.startsWith('pack/')).length, 0, 'every refused archive deleted');
  assert.deepEqual(await status(env, [unit.hash]), { [unit.hash]: 'missing' });
  /* Lua bytecode is refused (a script is source text). */
  const compiled = makeUnit({ 'scripts/c.lua': Buffer.from([0x1b, 0x4c, 0x75, 0x61, 0x54, 0]) });
  const cb = await (await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + compiled.hash + '/begin', compiled.manifest))).json();
  const cz = unitZip(compiled, cb.missing);
  const cr = await fetchWorker(env, signedCall(key, 'PUT', '/mods/unit/' + compiled.hash + '/archive', cz, { headers: { 'Content-Type': 'application/zip', 'Content-Length': String(cz.length) } }));
  assert.equal(cr.status, 422);
  assertSentence((await cr.json()).error, 'bytecode');
  /* An archive of only some of the missing files leaves the rest missing; complete says which. */
  const some = unitZip(unit, [first.missing[0]]);
  const partial = await put(some);
  assert.equal(partial.status, 200);
  assert.equal((await partial.json()).missing.length, first.missing.length - 1);
  const complete = await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + unit.hash + '/complete', ''));
  assert.equal(complete.status, 409);
  assert.equal((await put(unitZip(unit, first.missing.slice(1)))).status, 201);
  assert.equal((await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + unit.hash + '/complete', ''))).status, 201);
});

test('a file over one request goes up in parts, resumes, is checked whole and completes its unit', async () => {
  const env = await modsEnv();
  const key = makeKey();
  const big = Buffer.alloc(16 * 1024 * 1024 + 5, 0);
  for (let i = 0; i < big.length; i += 4096) big[i] = i & 255;
  const unit = makeUnit({ 'entities/x.decl': 'x', 'virtual-textures/big_sq1.mega2': big });
  const first = await (await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + unit.hash + '/begin', unit.manifest))).json();
  const bigSha = sha(big);
  assert.ok(first.missing.includes(bigSha));
  /* Parts of a file no begun unit needs are refused. */
  let res = await fetchWorker(env, signedJson(key, '/mods/blob/' + 'c'.repeat(64) + '/parts', { size: 100 }));
  assert.equal(res.status, 409);
  res = await fetchWorker(env, signedJson(key, '/mods/blob/' + bigSha + '/parts', { size: big.length }));
  assert.equal(res.status, 201);
  const session = await res.json();
  assert.equal(session.parts, 2);
  const sendPart = n => {
    const bytes = big.subarray((n - 1) * session.partSize, n * session.partSize);
    return fetchWorker(env, signedCall(key, 'PUT', '/mods/blob/' + bigSha + '/parts/' + n, bytes, {
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.length), 'X-Blob-Size': String(big.length) } }));
  };
  const last = big.subarray(session.partSize), lastPath = '/mods/blob/' + bigSha + '/parts/2';
  const hdrs = {'Content-Type':'application/octet-stream','Content-Length':String(last.length),'X-Blob-Size':String(big.length)};
  assert.equal((await fetchWorker(env, call('PUT',lastPath,{body:last,headers:hdrs}))).status,403);
  const forged = {...hdrs,...signed(key,'PUT',lastPath,Buffer.alloc(0))};
  assert.equal((await fetchWorker(env, call('PUT',lastPath,{body:last,headers:forged}))).status,403);
  assert.equal(env.MODS.log.filter(([op]) => op === 'part').length,0);
  assert.equal((await sendPart(1)).status, 200);
  res = await fetchWorker(env, signedJson(key, '/mods/blob/' + bigSha + '/parts', { size: big.length }));
  assert.deepEqual((await res.json()).have, [1]);
  assert.equal((await fetchWorker(env, signedJson(key, '/mods/blob/' + bigSha + '/complete', { size: big.length }))).status, 409);
  assert.equal((await sendPart(2)).status, 200);
  res = await fetchWorker(env, signedJson(key, '/mods/blob/' + bigSha + '/complete', { size: big.length }));
  assert.equal(res.status, 201, await res.clone().text());
  const rest = first.missing.filter(s => s !== bigSha);
  assert.equal((await fetchWorker(env, signedCall(key, 'PUT', '/mods/unit/' + unit.hash + '/archive', unitZip(unit, rest),
    { headers: { 'Content-Type': 'application/zip', 'Content-Length': String(unitZip(unit, rest).length) } }))).status, 201);
  assert.deepEqual(await status(env, [unit.hash]), { [unit.hash]: 'held' });
  const blob = await fetchWorker(env, call('GET', '/mods/blob/' + bigSha, { headers: { Range: 'bytes=16777215-16777220' } }));
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()), big.subarray(16777215, 16777221));
  const zipRes = await fetchWorker(env, call('GET', '/mods/unit/' + unit.hash + '/archive'));
  const entries = unzip(Buffer.from(await zipRes.arrayBuffer()));
  assert.equal(sha(entries.find(e => e.name === 'virtual-textures/big_sq1.mega2').data), bigSha);
  const { replaceWorkshopClaim } = await modsModule;
  assert.equal(env.MODS.objects.size, 2);
  assert.ok([...env.MODS.objects.keys()].some(k => k.startsWith('blob/')));
  assert.deepEqual(await replaceWorkshopClaim(env, 'workshop', [unit.hash], 1), { ok: true });
  assert.deepEqual(await replaceWorkshopClaim(env, 'workshop', [], 2), { ok: true });
  assert.equal(env.MODS.objects.size, 0, 'multipart object and ZIP pack deleted in the same request');
  assert.equal((await (await admin(env, 'stats')).json()).dead, 0);
});

test('claims: rev 1 makes, rev + 1 replaces, a stale rev and a missing unit change nothing; release', async () => {
  const env = await modsEnv();
  const key = makeKey();
  const a = makeUnit({ 'entities/a.decl': 'a' }), b = makeUnit({ 'entities/b.decl': 'b' });
  await publishUnit(env, key, a);
  let res = await claim(env, key, 'item-1', [a.hash, b.hash], SECRET_A, 1);
  assert.equal(res.status, 409);
  assert.deepEqual((await res.json()).missing, [b.hash]);
  await publishUnit(env, key, b);
  res = await claim(env, key, 'item-1', [a.hash, b.hash], SECRET_A, 2);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).rev, 0);
  res = await claim(env, key, 'item-1', [a.hash, b.hash], SECRET_A, 1);
  assert.equal(res.status, 201);
  assert.equal((await res.json()).rev, 1);
  res = await claim(env, key, 'item-1', [a.hash], SECRET_A, 1);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).rev, 1);
  /* An unsigned claim is refused. */
  res = await fetchWorker(env, call('POST', '/mods/map/claim', { body: JSON.stringify({ ref: 'item-1', units: [a.hash], secret: SECRET_A, rev: 2 }) }));
  assert.equal(res.status, 403);
  /* The republish leaves b out. Only a remains. */
  res = await claim(env, key, 'item-1', [a.hash], SECRET_A, 2);
  assert.equal(res.status, 200);
  assert.equal(env.storage.sql.exec('SELECT hash FROM unit WHERE hash = ?', b.hash).toArray().length, 0);
  assert.deepEqual(await status(env, [b.hash]), { [b.hash]: 'missing' });
  assert.equal(env.MODS.objects.size, 1);
  /* A release needs the secret and rev + 1. */
  res = await fetchWorker(env, signedJson(key, '/mods/map/release', { ref: 'item-1', secret: SECRET_B, rev: 3 }));
  assert.equal(res.status, 404);
  res = await fetchWorker(env, signedJson(key, '/mods/map/release', { ref: 'item-1', secret: SECRET_A, rev: 2 }));
  assert.equal(res.status, 409);
  res = await fetchWorker(env, signedJson(key, '/mods/map/release', { ref: 'item-1', secret: SECRET_A, rev: 3 }));
  assert.equal(res.status, 204);
  assert.equal(env.MODS.objects.size, 0);
});

test('staging lasts a day, release compacts immediately and only the previous key drains for 15 minutes', async () => {
  const env = await modsEnv();
  env.clock.base = Date.now();
  const key = makeKey();
  const shared = Buffer.from('shared bytes');
  const a = makeUnit({ 'entities/a.decl': 'a', 'images/s.bimage': shared });
  const b = makeUnit({ 'entities/b.decl': 'b', 'images/s.bimage': shared });
  await publishUnit(env, key, a);
  await publishUnit(env, key, b);
  assert.equal((await claim(env, key, 'map-b', [b.hash], SECRET_B, 1)).status, 201);
  const { purgeMods } = await modsModule;
  env.clock.offset = 23 * HOUR;
  await purgeMods(env);
  assert.deepEqual(await status(env, [a.hash]), { [a.hash]: 'held' }, 'kept within the delay');
  /* A claim within the delay clears it. */
  assert.equal((await claim(env, key, 'map-a', [a.hash], SECRET_A, 1)).status, 201);
  env.clock.offset = 49 * HOUR;
  await purgeMods(env);
  assert.deepEqual(await status(env, [a.hash, b.hash]), { [a.hash]: 'held', [b.hash]: 'held' });
  const previous = [...env.MODS.objects.keys()].find(k => k.startsWith('pack/' + a.hash + '/'));
  const path = '/mods/unit/' + b.hash + '/archive';
  const archive = Buffer.from(await (await fetchWorker(env, call('GET', path))).arrayBuffer());
  const inFlight = await fetchWorker(env, call('GET', path));
  assert.equal((await fetchWorker(env, signedJson(key, '/mods/map/release', { ref: 'map-a', secret: SECRET_A, rev: 2 }))).status, 204);
  assert.ok([...env.MODS.objects.keys()].some(k => k.startsWith(previous + '.')));
  assert.equal(env.MODS.objects.size, 3);
  assert.deepEqual(Buffer.from(await inFlight.arrayBuffer()), archive);
  env.clock.offset += 15 * 60 * 1000 - 1;
  assert.equal((await purgeMods(env)).released, 0);
  assert.ok(env.MODS.objects.has(previous));
  env.clock.offset++;
  assert.equal((await purgeMods(env)).released, 1);
  assert.ok(!env.MODS.objects.has(previous));
  assert.deepEqual(Buffer.from(await (await fetchWorker(env, call('GET', path))).arrayBuffer()), archive);
  assert.deepEqual(await status(env, [a.hash, b.hash]), { [a.hash]: 'missing', [b.hash]: 'held' });
  assert.equal((await fetchWorker(env, call('GET', '/mods/unit/' + a.hash + '/archive'))).status, 404);
  assert.equal((await fetchWorker(env, call('GET', '/mods/blob/' + sha(shared)))).status, 200);
  assert.equal((await fetchWorker(env, call('GET', '/mods/blob/' + sha(Buffer.from('a'))))).status, 404);
  /* The staging TTL still expires when no claim arrives. */
  const c = makeUnit({ 'entities/c.decl': 'c' });
  await publishUnit(env, key, c);
  env.clock.offset += DAY + 1000;
  await purgeMods(env);
  assert.deepEqual(await status(env, [c.hash]), { [c.hash]: 'missing' });
  /* Packs nothing names any more are deleted. */
  const stats = await (await admin(env, 'stats')).json();
  assert.equal(stats.units, 1);
  assert.equal(stats.blobs, 2);
});

test('compaction: slack is counted where blobs leave or arrive twice; a switch checks what was copied; the old object waits a delay', async () => {
  const r = await registryModule;
  const s = sqliteStorage();
  r.initializeRegistry(s);
  const h = c => c.repeat(64);
  const S = h('5'), A1 = h('a'), C1 = h('c');
  const unit = (hash, files) => ({ hash, manifest: '{}', mlen: 2, size: 0, files, rootKind: 'entity', rootName: 'x' });
  const blob = (sha, at, size) => ({ sha, size, crc: 1, at, hlen: 40, hdr: '' });
  const packA = 'pack/' + h('1') + '/' + '0'.repeat(32), packC = 'pack/' + h('3') + '/' + '0'.repeat(32);
  r.beginUnit(s, unit(h('1'), [[A1, 10], [S, 100]]), 0);
  assert.equal(r.commitUnitArchive(s, h('1'), packA, 500, [blob(A1, 60, 10), blob(S, 110, 100)], 0).held, true);
  r.beginUnit(s, unit(h('2'), [[S, 100]]), 0);
  /* A blob that arrives twice is slack in the later pack. */
  r.beginUnit(s, unit(h('3'), [[C1, 7], [S, 100]]), 0);
  r.commitUnitArchive(s, h('3'), packC, 400, [blob(C1, 60, 7), blob(S, 107, 100)], 0);
  assert.equal(r.storeStats(s).slackBytes, 140);
  /* Unit 1 purged: A1's header and bytes are slack in packA, which S keeps. */
  r.claimUnits(s, { ref: 'm', units: [h('2'), h('3')], secretHash: h('e'), rev: 1, id: 'f'.repeat(32) }, 0);
  assert.equal(r.purgeUnits(s, DAY + 1, 10).units, 1);
  assert.equal(r.storeStats(s).slackBytes, 140 + 50);
  const plan = r.compactionPlan(s, 10);
  const a = plan.find(p => p.object === packA);
  assert.deepEqual(a.blobs, [{ sha: S, at: 110, hlen: 40, size: 100 }]);
  const newA = packA + '.' + 'b'.repeat(32);
  /* A copy of what the pack no longer holds is not switched in: it is queued for deletion. */
  const stale = packA + '.' + 'd'.repeat(32);
  assert.deepEqual(r.switchPack(s, { pack: a.pack, object: packA, newObject: stale, newSize: 140, blobs: [{ sha: S, at: 999, newAt: 0 }] }, DAY, 1000),
    { switched: false, freed: 0, discard: [stale] });
  assert.equal(r.blobLocation(s, S).object, packA);
  const done = r.switchPack(s, { pack: a.pack, object: packA, newObject: newA, newSize: 140, blobs: [{ sha: S, at: 110, newAt: 0 }] }, DAY, 1000);
  assert.deepEqual(done, { switched: true, freed: 360, discard: [] });
  assert.deepEqual(r.blobLocation(s, S), { object: newA, at: 40, size: 100, crc: 1 });
  assert.deepEqual(r.unnamedObjects(s, [packA, newA]), [], 'the old object is named while it waits');
  assert.equal(r.dueDead(s, DAY + 999, 10), 0);
  assert.equal(r.dueDead(s, DAY + 1000, 10), 1);
  assert.ok(r.deadObjects(s, 10).includes(packA));
  assert.equal(r.storeStats(s).slackBytes, 140, "packC's copy of S is still slack until it is compacted");
});

test('only staging uses the local delay override, defaulting to a day', async () => {
  const { stagingDelayMs, SHARED_PACK_DRAIN_MS } = await registryModule;
  assert.equal(SHARED_PACK_DRAIN_MS, 900000);
  for (const unset of [undefined, {}, { MODS_DELETE_DELAY_MS: '' }, { MODS_DELETE_DELAY_MS: '0' }, { MODS_DELETE_DELAY_MS: '-5' },
    { MODS_DELETE_DELAY_MS: '1.5' }, { MODS_DELETE_DELAY_MS: '60s' }, { MODS_DELETE_DELAY_MS: 0 }, { MODS_DELETE_DELAY_MS: NaN }]) {
    assert.equal(stagingDelayMs(unset), DAY, JSON.stringify(unset));
  }
  assert.equal(stagingDelayMs({ MODS_DELETE_DELAY_MS: '60000' }), 60000);
  assert.equal(stagingDelayMs({ MODS_DELETE_DELAY_MS: ' 60000\n' }), 60000);
  assert.equal(stagingDelayMs({ MODS_DELETE_DELAY_MS: 60000 }), 60000);
});

test('a remix by another publisher claims the same unit; each claim keeps it; a deleted unit is uploaded again', async () => {
  const env = await modsEnv();
  const author = makeKey(), player = makeKey();
  const tyrant = makeUnit({ 'entities/tyrant.decl': 'tyrant', 'images/t.bimage': Buffer.alloc(3000, 1) });
  await publishUnit(env, author, tyrant);
  assert.equal((await claim(env, author, 'original', [tyrant.hash], SECRET_A, 1)).status, 201);
  /* The remix: the store holds the unit, so nothing uploads. */
  assert.deepEqual(await publishUnit(env, player, tyrant), { held: true });
  assert.equal((await claim(env, player, 'remix', [tyrant.hash], SECRET_B, 1)).status, 201);
  assert.equal(env.storage.sql.exec('SELECT claims FROM unit WHERE hash = ?', tyrant.hash).toArray()[0].claims, 2);
  assert.equal((await fetchWorker(env, signedJson(author, '/mods/map/release', { ref: 'original', secret: SECRET_A, rev: 2 }))).status, 204);
  const { purgeMods } = await modsModule;
  env.clock.offset = 2 * DAY;
  await purgeMods(env);
  assert.deepEqual(await status(env, [tyrant.hash]), { [tyrant.hash]: 'held' });
  assert.equal((await fetchWorker(env, signedJson(player, '/mods/map/release', { ref: 'remix', secret: SECRET_B, rev: 2 }))).status, 204);
  env.clock.offset = 4 * DAY;
  await purgeMods(env);
  assert.deepEqual(await status(env, [tyrant.hash]), { [tyrant.hash]: 'missing' });
  /* Someone who kept the map republishes it: the unit uploads again from their copy. */
  const first = await publishUnit(env, player, tyrant);
  assert.equal(first.missing.length, 2);
  assert.equal((await claim(env, player, 'remix-2', [tyrant.hash], SECRET_B, 1)).status, 201);
});

test('moderation removes a unit: 451 everywhere, no upload puts it back, a claim keeps the rest; unblock', async () => {
  const env = await modsEnv();
  const key = makeKey();
  const bad = makeUnit({ 'entities/bad.decl': 'bad' }), good = makeUnit({ 'entities/good.decl': 'good' });
  await publishUnit(env, key, bad);
  await publishUnit(env, key, good);
  assert.equal((await claim(env, key, 'm', [bad.hash, good.hash], SECRET_A, 1)).status, 201);
  assert.equal((await fetchWorker(env, call('POST', '/mods/admin/block', { body: JSON.stringify({ unit: bad.hash }) }))).status, 403, 'refused without the token');
  const blocked = await admin(env, 'block', { unit: bad.hash, reason: 'test' });
  assert.equal(blocked.status, 200);
  assert.deepEqual(await status(env, [bad.hash, good.hash]), { [bad.hash]: 'removed', [good.hash]: 'held' });
  assert.equal((await fetchWorker(env, call('GET', '/mods/unit/' + bad.hash + '/archive'))).status, 451);
  assert.equal((await fetchWorker(env, call('GET', '/mods/blob/' + sha(Buffer.from('bad'))))).status, 404);
  const again = await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + bad.hash + '/begin', bad.manifest));
  assert.equal(again.status, 451);
  assertSentence((await again.json()).error, 'blocked begin');
  const res = await claim(env, key, 'm', [bad.hash, good.hash], SECRET_A, 2);
  assert.equal(res.status, 451);
  const body = await res.json();
  assert.deepEqual(body.removed, [bad.hash]);
  assert.equal(body.rev, 2);
  assert.equal((await admin(env, 'unblock', { unit: bad.hash })).status, 200);
  assert.deepEqual(await status(env, [bad.hash]), { [bad.hash]: 'missing' });
  /* release-ref: every claim of one item. */
  assert.deepEqual(await (await admin(env, 'release-ref', { ref: 'm' })).json(), { claims: 1 });
});

test('the account name binds first come, first served; forget-key frees it', async () => {
  const env = await modsEnv();
  const alice = makeKey(), other = makeKey();
  const u = makeUnit({ 'entities/n.decl': 'n' });
  await fetchWorker(env, signedCall(alice, 'POST', '/mods/unit/' + u.hash + '/begin', u.manifest, { name: '\xc5lice' }));
  const row = k => env.storage.sql.exec('SELECT display FROM publisher_name WHERE key = ?', k.pub).toArray()[0]?.display ?? null;
  assert.equal(row(alice), '\xc5lice');
  await fetchWorker(env, signedCall(other, 'POST', '/mods/unit/' + u.hash + '/begin', u.manifest, { name: '\xe5lice' }));
  assert.equal(row(other), null, 'a name another key holds is not bound');
  /* A key presenting a new free name binds it and releases its old one. */
  await fetchWorker(env, signedCall(alice, 'POST', '/mods/unit/' + u.hash + '/begin', u.manifest, { name: 'Alice2' }));
  assert.equal(row(alice), 'Alice2');
  await fetchWorker(env, signedCall(other, 'POST', '/mods/unit/' + u.hash + '/begin', u.manifest, { name: '\xe5lice' }));
  assert.equal(row(other), '\xe5lice');
  /* The owner forgets a key: its name is free; its claims stay. */
  await publishUnit(env, other, u);
  assert.equal((await claim(env, other, 'x', [u.hash], SECRET_A, 1)).status, 201);
  const forgot = await (await admin(env, 'forget-key', { key: other.pub })).json();
  assert.deepEqual(forgot, { forgotten: true, name: '\xe5lice' });
  assert.equal(env.storage.sql.exec("SELECT count(*) AS n FROM map_claim WHERE state = 'active'").toArray()[0].n, 1);
  await fetchWorker(env, signedCall(alice, 'POST', '/mods/unit/' + u.hash + '/begin', u.manifest, { name: '\xc5lice' }));
  assert.equal(row(alice), '\xc5lice');
  /* Signed out: no name, nothing changes. */
  await fetchWorker(env, signedCall(other, 'POST', '/mods/unit/' + u.hash + '/begin', u.manifest));
  assert.equal(row(other), null);
});

test('retired asked routes return 404 cleanly and the asked table is absent', async () => {
  const env = await modsEnv();
  const key = makeKey();
  const u = makeUnit({ 'entities/a.decl': 'a' }, { name: 'entities/a' });
  await publishUnit(env, key, u);
  assert.equal((await claim(env, key, 'm', [u.hash], SECRET_A, 1)).status, 201);
  const report = await fetchWorker(env, call('POST', '/mods/unit/' + u.hash + '/asked', { body: JSON.stringify({ path: 'materials/a_skin.decl' }) }));
  assert.equal(report.status, 404);
  assertSentence((await report.json()).error, 'unit asked retired');
  const list = await fetchWorker(env, signedJson(key, '/mods/asked', { claims: [{ ref: 'm', secret: SECRET_A }] }));
  assert.equal(list.status, 404);
  assertSentence((await list.json()).error, 'asked list retired');
  const tables = env.storage.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table'").toArray().map(r => r.name);
  assert.equal(tables.includes('asked'), false, 'asked table is not created');
  const stats = await (await admin(env, 'stats')).json();
  assert.equal('asked' in stats, false, 'asked counter is removed from stats');
});

test('per-address daily byte cap refuses uploads across keys with 403 and resets on the next UTC day', async () => {
  const u1 = makeUnit({ 'entities/d1.decl': 'a'.repeat(300) });
  const u2 = makeUnit({ 'entities/d2.decl': 'b'.repeat(600) });
  const u3 = makeUnit({ 'entities/d3.decl': 'c'.repeat(300) });
  const arch1 = unitZip(u1, [...u1.blobs.keys()]);
  const arch2 = unitZip(u2, [...u2.blobs.keys()]);
  const cap = arch2.length + 100;   // each archive fits alone, but arch1 + arch2 exceeds cap
  assert.ok(arch1.length < cap && arch2.length < cap && arch1.length + arch2.length > cap);
  const env = await modsEnv({ MODS_DAILY_BYTES_LIMIT: String(cap) });
  env.clock.base = 100 * DAY + 1000;
  const keyA = makeKey(), keyB = makeKey();
  // First archive fits under cap.
  await publishUnit(env, keyA, u1);
  // Different key from the same IP in the next UTC hour: hourly resets, daily cap still blocks!
  env.clock.offset = 2 * HOUR;
  const b2 = await fetchWorker(env, signedCall(keyB, 'POST', '/mods/unit/' + u2.hash + '/begin', u2.manifest));
  assert.equal(b2.status, 200);
  const over = await fetchWorker(env, signedCall(keyB, 'PUT', '/mods/unit/' + u2.hash + '/archive', arch2,
    { headers: { 'Content-Type': 'application/zip', 'Content-Length': String(arch2.length) } }));
  assert.equal(over.status, 403);
  assert.equal(over.headers.get('Retry-After'), null);
  assert.equal((await over.json()).error, 'quota');
  // Every part transmission spends bytes, including retransmits.
  const u2Sha = u2.files[0].sha256;
  assert.equal((await fetchWorker(env, signedJson(keyB, '/mods/blob/' + u2Sha + '/parts', { size: 600 }))).status, 201);
  const sendPart = () => fetchWorker(env, signedCall(keyB, 'PUT', '/mods/blob/' + u2Sha + '/parts/1', Buffer.alloc(600, 'b'),
    { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': '600', 'X-Blob-Size': '600' } }));
  let partsOver = await sendPart();
  if (partsOver.status === 200) partsOver = await sendPart();
  assert.equal(partsOver.status, 403);
  assert.equal((await partsOver.json()).limitBytes, cap);
  // A different IP is not blocked.
  const otherIp = await fetchWorker(env, signedCall(keyB, 'PUT', '/mods/unit/' + u2.hash + '/archive', arch2,
    { headers: { 'Content-Type': 'application/zip', 'Content-Length': String(arch2.length), 'CF-Connecting-IP': '198.51.100.77' } }));
  assert.equal(otherIp.status, 201);
  // Next UTC day: the original IP's daily counter resets.
  env.clock.offset = DAY;
  await publishUnit(env, keyA, u3);
});

test('per-key total claimed bytes cap bounds distinct claimed bytes, allows shrinking, and frees on release', async () => {
  const u1 = makeUnit({ 'entities/k1.decl': 'x'.repeat(500) });
  const u2 = makeUnit({ 'entities/k2.decl': 'y'.repeat(500) });
  const unit1Bytes = 500 + u1.manifest.length;
  const cap = unit1Bytes + 100;   // fits u1 alone, not u1 + u2
  const env = await modsEnv({ MODS_KEY_CLAIMED_BYTES_MAX: String(cap) });
  const keyA = makeKey(), keyB = makeKey();
  await publishUnit(env, keyA, u1);
  await publishUnit(env, keyA, u2);
  // Claiming u1 under two different maps deduplicates u1's bytes for keyA.
  assert.equal((await claim(env, keyA, 'map-1', [u1.hash], SECRET_A, 1)).status, 201);
  assert.equal((await claim(env, keyA, 'map-2', [u1.hash], SECRET_B, 1)).status, 201);
  // Adding u2 pushes keyA over its claimed-bytes cap -> 403 with claimedBytes and limitBytes.
  const over = await claim(env, keyA, 'map-3', [u2.hash], 'c'.repeat(64), 1);
  assert.equal(over.status, 403);
  assert.equal(over.headers.get('Retry-After'), null);
  const body = await over.json();
  assert.equal(body.error, 'quota');
  assert.equal(body.claimedBytes, unit1Bytes);
  assert.equal(body.limitBytes, cap);
  assert.equal(env.storage.sql.exec("SELECT count(*) AS n FROM map_claim WHERE state = 'active'").toArray()[0].n, 2, 'refused claim changed nothing');
  // Another key has its own independent cap.
  assert.equal((await claim(env, keyB, 'map-b', [u2.hash], SECRET_A, 1)).status, 201);
  // Releasing keyA's claims frees capacity so keyA can claim u2.
  assert.equal((await fetchWorker(env, signedJson(keyA, '/mods/map/release', { ref: 'map-1', secret: SECRET_A, rev: 2 }))).status, 204);
  assert.equal((await fetchWorker(env, signedJson(keyA, '/mods/map/release', { ref: 'map-2', secret: SECRET_B, rev: 2 }))).status, 204);
  assert.equal((await claim(env, keyA, 'map-3', [u2.hash], 'c'.repeat(64), 1)).status, 201);
});

test('admin release-by-key releases every claim of an abusive key in one operation without disturbing other keys', async () => {
  const env = await modsEnv();
  const abusive = makeKey(), honest = makeKey();
  const u1 = makeUnit({ 'entities/ab1.decl': 'ab1' });
  const u2 = makeUnit({ 'entities/ab2.decl': 'ab2' });
  const shared = makeUnit({ 'entities/sh.decl': 'sh' });
  await publishUnit(env, abusive, u1);
  await publishUnit(env, abusive, u2);
  await publishUnit(env, abusive, shared);
  assert.equal((await claim(env, abusive, 'spam-1', [u1.hash, shared.hash], SECRET_A, 1)).status, 201);
  assert.equal((await claim(env, abusive, 'spam-2', [u2.hash], SECRET_B, 1)).status, 201);
  assert.equal((await claim(env, honest, 'legit-1', [shared.hash], SECRET_A, 1)).status, 201);
  // Auth and validation.
  assert.equal((await fetchWorker(env, call('POST', '/mods/admin/release-by-key', { body: JSON.stringify({ key: abusive.pub }) }))).status, 403);
  assert.equal((await admin(env, 'release-by-key', { key: 'not-a-key' })).status, 400);
  // Release every claim of abusive in one call.
  const res = await admin(env, 'release-by-key', { key: abusive.pub });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { claims: 2 });
  assert.deepEqual(await (await admin(env, 'release-by-key', { key: abusive.pub })).json(), { claims: 0 });
  assert.equal(env.MODS.objects.size, 1, 'only the shared content remains');
  assert.deepEqual(await status(env, [u1.hash, u2.hash, shared.hash]), { [u1.hash]: 'missing', [u2.hash]: 'missing', [shared.hash]: 'held' });
  assert.equal(env.storage.sql.exec("SELECT count(*) AS n FROM map_claim WHERE state = 'active'").toArray()[0].n, 1);
});

test('day-granular last_wanted and last_asserted throttle to at most 1 write per UTC day and expose retention stats without expiring claims', async () => {
  const env = await modsEnv();
  const day0 = 20000 * DAY;
  env.clock.base = day0 + 3600000;   // 01:00 UTC on day0
  const key = makeKey();
  const u = makeUnit({ 'entities/ret.decl': 'ret'.repeat(100) });
  await publishUnit(env, key, u);
  assert.equal((await claim(env, key, 'ret-map', [u.hash], SECRET_A, 1)).status, 201);

  const unitWanted = () => env.storage.sql.exec('SELECT last_wanted FROM unit WHERE hash = ?', u.hash).toArray()[0].last_wanted;
  const claimAsserted = () => env.storage.sql.exec('SELECT last_asserted FROM map_claim WHERE ref = ?', 'ret-map').toArray()[0].last_asserted;
  assert.equal(unitWanted(), day0);
  assert.equal(claimAsserted(), day0);

  // Same UTC day: repeated status, archive and begin checks write 0 rows for last_wanted / last_asserted.
  env.storage.writes.length = 0;
  for (let i = 0; i < 5; i++) {
    assert.deepEqual(await status(env, [u.hash]), { [u.hash]: 'held' });
    assert.equal((await fetchWorker(env, call('GET', '/mods/unit/' + u.hash + '/archive'))).status, 200);
    assert.equal((await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + u.hash + '/begin', u.manifest))).status, 200);
  }
  assert.equal(env.storage.writes.filter(q => q.includes('last_wanted')).length, 0, '0 last_wanted writes on same UTC day');
  assert.equal(env.storage.writes.filter(q => q.includes('last_asserted')).length, 0, '0 last_asserted writes on same UTC day');

  // Next UTC day (day1): first status writes last_wanted once, subsequent reads write 0; first begin writes last_asserted once, subsequent begins write 0.
  const day1 = day0 + DAY;
  env.clock.offset = DAY;
  env.storage.writes.length = 0;
  for (let i = 0; i < 5; i++) {
    assert.deepEqual(await status(env, [u.hash]), { [u.hash]: 'held' });
    assert.equal((await fetchWorker(env, call('GET', '/mods/unit/' + u.hash + '/archive'))).status, 200);
  }
  assert.equal(unitWanted(), day1);
  assert.equal(env.storage.writes.filter(q => q.includes('last_wanted')).length, 1, 'at most 1 last_wanted write per UTC day');

  env.storage.writes.length = 0;
  for (let i = 0; i < 5; i++) {
    assert.equal((await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + u.hash + '/begin', u.manifest))).status, 200);
  }
  assert.equal(claimAsserted(), day1);
  assert.equal(env.storage.writes.filter(q => q.includes('last_asserted')).length, 1, 'at most 1 last_asserted write per UTC day');

  // Day2: archive read directly updates last_wanted once, then throttles.
  const day2 = day0 + 2 * DAY;
  env.clock.offset = 2 * DAY;
  env.storage.writes.length = 0;
  assert.equal((await fetchWorker(env, call('GET', '/mods/unit/' + u.hash + '/archive'))).status, 200);
  assert.equal((await fetchWorker(env, call('GET', '/mods/unit/' + u.hash + '/archive'))).status, 200);
  assert.equal(unitWanted(), day2);
  assert.equal(env.storage.writes.filter(q => q.includes('last_wanted')).length, 1, 'archive read throttles last_wanted to 1 write/day');

  // Retention buckets in admin stats at 0m, >12m, and >24m; claimed units never expire.
  let stats = await (await admin(env, 'stats')).json();
  assert.deepEqual(stats.retention, {
    wanted: { oldest: day2, newest: day2, stale12mUnits: 0, stale12mBytes: 0, stale24mUnits: 0, stale24mBytes: 0 },
    asserted: { oldest: day1, newest: day1, stale12mClaims: 0, stale24mClaims: 0 },
  });
  env.clock.offset = 400 * DAY;
  stats = await (await admin(env, 'stats')).json();
  assert.equal(stats.retention.wanted.stale12mUnits, 1);
  assert.equal(stats.retention.wanted.stale12mBytes, 300);
  assert.equal(stats.retention.wanted.stale24mUnits, 0);
  assert.equal(stats.retention.asserted.stale12mClaims, 1);
  assert.equal(stats.retention.asserted.stale24mClaims, 0);

  const { purgeMods } = await modsModule;
  env.clock.offset = 800 * DAY;
  await purgeMods(env);
  stats = await (await admin(env, 'stats')).json();
  assert.equal(stats.units, 1, 'claimed units never expire automatically');
  assert.equal(stats.claims, 1);
  assert.equal(stats.retention.wanted.stale24mUnits, 1);
  assert.equal(stats.retention.wanted.stale24mBytes, 300);
  assert.equal(stats.retention.asserted.stale24mClaims, 1);
});

test('per-key and per-address limits: a key that spent its hour is refused with Retry-After, another is not', async () => {
  const env = await modsEnv();
  const a = makeKey(), b = makeKey();
  for (let i = 0; i < 256; i++) {
    const res = await fetchWorker(env, signedJson(a, '/mods/map/release', { ref: 'r' + i, secret: SECRET_A, rev: 1 }));
    assert.equal(res.status, 404);
  }
  const over = await fetchWorker(env, signedJson(a, '/mods/map/release', { ref: 'r', secret: SECRET_A, rev: 1 }));
  assert.equal(over.status, 429);
  assert.ok(Number(over.headers.get('Retry-After')) > 0);
  /* The address spent its 256 too; from another address the second key goes through. */
  const res = await fetchWorker(env, signedJson(b, '/mods/map/release', { ref: 'r', secret: SECRET_A, rev: 1 }, { headers: { 'CF-Connecting-IP': '198.51.100.9' } }));
  assert.equal(res.status, 404);
  assert.ok(env.names.some(n => n.startsWith('mods-key:')) && env.names.every(n => !n.includes(a.pub)), 'keys are hashed in quota names');
});

test('the retired routes answer 410 with the sentence for an old Snapmap+', async () => {
  const env = await modsEnv();
  const { RETIRED } = await modsModule;
  for (const [method, route] of [['GET', '/mods/build/' + 'a'.repeat(64)], ['PUT', '/mods/build/' + 'a'.repeat(64)], ['POST', '/mods/claim'],
    ['POST', '/mods/release'], ['PUT', '/mods/blob/' + 'a'.repeat(64)], ['GET', '/mods/bundle/x'], ['POST', '/mods/missing'],
    ['POST', '/mods/author/x/key']]) {
    const res = await fetchWorker(env, call(method, route, { body: method === 'GET' ? undefined : '{}' }));
    assert.equal(res.status, 410, route);
    assert.equal((await res.json()).error, RETIRED);
  }
});

test('every refusal on the unit routes is one plain sentence', async () => {
  const env = await modsEnv();
  const key = makeKey();
  const h = 'd'.repeat(64);
  const cases = [
    call('GET', '/mods/unit/' + h), call('GET', '/mods/unit/' + h + '/archive'), call('GET', '/mods/blob/' + h),
    call('POST', '/mods/units', { body: '{"units":"x"}' }), call('POST', '/mods/units', { body: JSON.stringify({ units: Array(4097).fill(h) }) }),
    call('GET', '/mods/unit/' + h.toUpperCase() + '/archive'), call('DELETE', '/mods/unit/' + h + '/archive'), call('POST', '/mods/unit/' + h + '/complete'),
    signedCall(key, 'PUT', '/mods/unit/' + h + '/archive', 'x', { headers: { 'Content-Type': 'text/plain' } }),
    signedCall(key, 'POST', '/mods/unit/' + h + '/complete', ''),
    signedJson(key, '/mods/map/claim', { ref: '', units: [], secret: 'x', rev: 0 }),
    signedJson(key, '/mods/map/claim', { ref: 'r', units: ['x'], secret: SECRET_A, rev: 1 }),
    signedJson(key, '/mods/map/release', { ref: 'r', secret: 'short', rev: 1 }),
    call('POST', '/mods/unit/' + h + '/asked', { body: '{"path":"images/x.bimage"}' }),
    signedJson(key, '/mods/asked', { claims: 'x' }), call('POST', '/mods/admin/stats', { headers: { Authorization: 'Bearer wrong' } }),
    call('POST', '/mods/admin/release-by-key', { body: '{"key":"bad"}', headers: { Authorization: 'Bearer admin-token' } }),
    call('GET', '/mods/nothing'),
  ];
  for (const req of cases) {
    const res = await fetchWorker(env, req);
    assert.ok(res.status >= 400, req.url);
    assertSentence((await res.json()).error, req.method + ' ' + req.url);
  }
});

test('the oldest product version the store serves rides on every answer when it is set (D41)', async () => {
  const { MINIMUM_HEADER } = await modsModule;
  const plain = await modsEnv();
  const none = await fetchWorker(plain, call('POST', '/mods/units', { body: '{"units":[]}' }));
  assert.equal(none.headers.get(MINIMUM_HEADER), null);
  const env = await modsEnv({ MODS_MINIMUM_VERSION: '1.0.2' });
  const ok = await fetchWorker(env, call('POST', '/mods/units', { body: JSON.stringify({ units: ['d'.repeat(64)] }) }));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get(MINIMUM_HEADER), '1.0.2');
  const missing = await fetchWorker(env, call('GET', '/mods/unit/' + 'd'.repeat(64) + '/archive'));
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get(MINIMUM_HEADER), '1.0.2');
  const retired = await fetchWorker(env, call('POST', '/mods/claim', { body: '{}' }));
  assert.equal(retired.status, 410);
  assert.equal(retired.headers.get(MINIMUM_HEADER), '1.0.2');
  const bad = await modsEnv({ MODS_MINIMUM_VERSION: 'soon' });
  assert.equal((await fetchWorker(bad, call('POST', '/mods/units', { body: '{"units":[]}' }))).headers.get(MINIMUM_HEADER), null);
});

test('a request its key did not sign spends nothing of that key\'s hour (B10)', async () => {
  const env = await modsEnv();
  const a = makeKey(), forger = makeKey();
  /* Signed by another key, under a's name: refused, and a's quota object is never charged. */
  for (let i = 0; i < 300; i++) {
    const req = signedJson(forger, '/mods/map/claim', { ref: 'r' + i, units: [], secret: SECRET_A, rev: 1 });
    req.headers.set('X-Publisher-Key', a.pub);
    const res = await fetchWorker(env, req);
    assert.equal(res.status, 403);
    assertSentence((await res.json()).error, 'forged claim');
  }
  const res = await fetchWorker(env, signedJson(a, '/mods/map/release', { ref: 'r', secret: SECRET_A, rev: 1 },
    { headers: { 'CF-Connecting-IP': '198.51.100.10' } }));
  assert.equal(res.status, 404, 'a\'s own release still has its hour');
});

test('a claim the registry made is answered as made though recording its publisher failed (B10)', async () => {
  const env = await modsEnv();
  const key = makeKey();
  const unit = makeUnit({ 'entities/b10.decl': 'b10' });
  await publishUnit(env, key, unit);
  const stub = env.UNIT_REGISTRY.get();
  const original = stub.publisherSeen;
  stub.publisherSeen = async () => { throw new Error('storage unavailable'); };
  try {
    const res = await fetchWorker(env, signedJson(key, '/mods/map/claim', { ref: 'map-b10', units: [unit.hash], secret: SECRET_A, rev: 1 }));
    assert.equal(res.status, 201);
    const rel = await fetchWorker(env, signedJson(key, '/mods/map/release', { ref: 'map-b10', secret: SECRET_A, rev: 2 }));
    assert.equal(rel.status, 204);
  } finally { stub.publisherSeen = original; }
});

test('the body reader\'s refusals reach a publisher as sentences, and a completion body is small', async () => {
  const env = await modsEnv();
  const key = makeKey();
  const h = 'e'.repeat(64);
  const big = Buffer.alloc(70000, 32);
  const complete = await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + h + '/complete', big));
  assert.equal(complete.status, 413);
  assertSentence((await complete.json()).error, 'a large completion body');
  const badLength = call('POST', '/mods/map/claim', { body: '{}', headers: { 'Content-Length': 'many' } });
  const res = await fetchWorker(env, badLength);
  assert.ok(res.status >= 400);
  assertSentence((await res.json()).error, 'a bad Content-Length');
});

test('a pack found missing breaks its files until an upload repairs them', async () => {
  const env = await modsEnv();
  const key = makeKey();
  const u = makeUnit({ 'entities/r.decl': 'r', 'images/r.bimage': 'rr' });
  await publishUnit(env, key, u);
  assert.equal((await claim(env, key, 'r', [u.hash], SECRET_A, 1)).status, 201);
  const packKey = [...env.MODS.objects.keys()].find(k => k.startsWith('pack/'));
  env.MODS.objects.delete(packKey);
  assert.equal((await fetchWorker(env, call('GET', '/mods/blob/' + sha(Buffer.from('rr'))))).status, 404);
  assert.deepEqual(await status(env, [u.hash]), { [u.hash]: 'missing' });
  const first = await publishUnit(env, key, u);
  assert.equal(first.missing.length, 2);
  assert.deepEqual(await status(env, [u.hash]), { [u.hash]: 'held' });
  assert.equal((await claim(env, key, 'r', [u.hash], SECRET_A, 2)).status, 200);
});

test('upgrading unit registry from schema 5 drops asked, adds retention columns and preserves existing rows', async () => {
  const r = await registryModule;
  const storage = sqliteStorage();
  try {
    storage.sql.exec('CREATE TABLE store_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    storage.sql.exec("INSERT INTO store_meta VALUES ('schema', '5')");
    storage.sql.exec('CREATE TABLE unit (id INTEGER PRIMARY KEY, hash TEXT NOT NULL UNIQUE, manifest TEXT, manifest_object TEXT, ' +
      'mlen INTEGER NOT NULL, size INTEGER NOT NULL, files INTEGER NOT NULL, spelled TEXT, root_kind TEXT NOT NULL, ' +
      'root_name TEXT NOT NULL, created INTEGER NOT NULL, claims INTEGER NOT NULL DEFAULT 0, unclaimed_at INTEGER, state TEXT NOT NULL, uploaded_by TEXT)');
    storage.sql.exec('CREATE TABLE map_claim (id TEXT PRIMARY KEY, ref TEXT NOT NULL, secret TEXT NOT NULL, key TEXT, ' +
      'rev INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL)');
    storage.sql.exec('CREATE TABLE asked (unit TEXT NOT NULL, path TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (unit, path))');
    const h = 'a'.repeat(64);
    storage.sql.exec("INSERT INTO unit VALUES (1, ?, '{}', NULL, 2, 10, 0, NULL, 'entity', 'entities/x', 100, 1, NULL, 'held', NULL)", h);
    storage.sql.exec("INSERT INTO map_claim VALUES ('" + 'b'.repeat(32) + "', 'map-1', '" + 'c'.repeat(64) + "', NULL, 1, 100, 100)");
    storage.sql.exec("INSERT INTO asked VALUES (?, 'images/miss.bimage', 100)", h);

    r.initializeRegistry(storage);
    const tables = storage.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table'").toArray().map(row => row.name);
    assert.equal(tables.includes('asked'), false, 'asked table dropped');
    assert.equal(storage.sql.exec("SELECT value FROM store_meta WHERE key = 'schema'").toArray()[0].value, '8');
    assert.equal(storage.sql.exec('SELECT hash, last_wanted FROM unit WHERE id = 1').toArray()[0].hash, h);
    assert.equal(storage.sql.exec('SELECT hash, last_wanted FROM unit WHERE id = 1').toArray()[0].last_wanted, null);
    assert.equal(storage.sql.exec('SELECT ref, last_asserted FROM map_claim').toArray()[0].ref, 'map-1');
    assert.equal(storage.sql.exec('SELECT ref, last_asserted FROM map_claim').toArray()[0].last_asserted, null);

    // Second initializeRegistry is idempotent and writes nothing to store_meta.
    storage.writes.length = 0;
    r.initializeRegistry(storage);
    assert.equal(storage.writes.length, 0);

    // An idempotent claim retry populates a migrated row's NULL last_asserted.
    const day0 = r.utcDayStart(1700000000000);
    storage.sql.exec("INSERT INTO map_claim_unit VALUES ('" + 'b'.repeat(32) + "', ?)", h);
    const retried = r.claimUnits(storage, { ref: 'map-1', units: [h], secretHash: 'c'.repeat(64), rev: 1, key: null, id: 'd'.repeat(32) }, day0);
    assert.equal(retried.rev, 1);
    assert.equal(storage.sql.exec('SELECT last_asserted FROM map_claim').toArray()[0].last_asserted, day0);
  } finally { storage.db.close(); }
});

test('schema 8 upgrade preserves pre-SnapPack script references in inline and external manifests', async () => {
  const { unitVerdict, storedScriptHashes } = await modsModule;
  const r = await registryModule;
  const env = await modsEnv();
  const storage = env.storage;
  try {
    const source = 'return 42\n'.repeat(24);
    const script = makeUnit({ 'scripts/original.lua': source });
    const asset = makeUnit({ 'virtual-textures/alias.mega2': source });
    const unrelated = makeUnit({ 'entities/legacy.decl': source });
    function begin(unit, manifestObject = null, known = true) {
      const verdict = unitVerdict(unit.manifest);
      return { hash: unit.hash, manifest: manifestObject ? null : unit.manifest.toString(), manifestObject,
        mlen: unit.manifest.length, size: verdict.size, files: verdict.distinct, scripts: known ? verdict.scripts : undefined,
        rootKind: verdict.root.kind, rootName: verdict.root.name };
    }
    const now = 1700000000000;
    const scriptObject = 'manifest/' + script.hash + '/' + '1'.repeat(32);
    await env.MODS.put(scriptObject, Uint8Array.from(script.manifest));
    r.beginUnit(storage, begin(script, scriptObject, false), now);
    r.beginUnit(storage, begin(unrelated, null, false), now);
    storage.db.exec('ALTER TABLE unit_blob DROP COLUMN script');
    r.initializeRegistry(storage);
    assert.deepEqual(storage.sql.exec('SELECT script FROM unit_blob').toArray().map(r => r.script), [null, null]);
    const plan = '1'.repeat(32);
    const key = 'a'.repeat(87);
    r.beginUnits(storage, { units: [begin(asset)], publisher: { key }, transfer: { id: plan, scripts: [] } }, now);
    const blob = { sha: sha(source), size: Buffer.byteLength(source), codec: 'spk1', stored_size: 64, crc: -1, at: 0, hlen: 0, hdr: '' };
    const packs = [{ object: 'pack/' + sha('pack') + '/' + '2'.repeat(32), size: 64, blobs: [blob] }];
    assert.deepEqual(r.commitTransfer(storage, plan, key, packs, now), { snapPackManifestMissing: true });
    const legacy = new Map();
    const units = r.legacySnapPackUnitHashes(storage, packs);
    assert.deepEqual(new Set(units), new Set([script.hash, unrelated.hash]));
    for (const hash of units) {
      const hashes = await storedScriptHashes(env, r.unitRow(storage, hash));
      assert.ok(hashes);
      legacy.set(hash, new Set(hashes));
    }
    assert.deepEqual([...legacy.get(script.hash)], [blob.sha]);
    assert.deepEqual([...legacy.get(unrelated.hash)], []);
    assert.deepEqual(r.commitTransfer(storage, plan, key, packs, now, legacy), { snapPackScript: true });
    assert.equal(r.storeStats(storage, now).packs, 0);
    legacy.delete(script.hash);
    // Once the old script reference is gone the harmless older asset can
    // share the SnapPack object, even if its marker was never backfilled.
    storage.db.prepare('DELETE FROM unit_blob WHERE unit=(SELECT id FROM unit WHERE hash=?)').run(script.hash);
    storage.db.prepare('DELETE FROM unit WHERE hash=?').run(script.hash);
    assert.equal(r.commitTransfer(storage, plan, key, packs, now, legacy).committed, true);
  } finally { storage.db.close(); }
});

test('a failed reference update rolls back claim, unit, blob and pack together', async () => {
  const env = await modsEnv(), key = makeKey(), r = await registryModule;
  const unit = makeUnit({ 'entities/rollback.decl': 'shared transaction' });
  await publishUnit(env, key, unit);
  await claim(env, key, 'rollback', [unit.hash], SECRET_A, 1);
  const s = env.storage;
  s.db.exec("CREATE TRIGGER interrupt BEFORE DELETE ON blob BEGIN SELECT RAISE(ABORT,'reference failure'); END");
  const q = { ref: 'rollback', secretHash: sha(SECRET_A), rev: 2 };
  assert.throws(() => r.releaseClaim(s, q, env.clock.now()), /reference failure/);
  assert.deepEqual(r.inspectClaim(s, q.ref, q.secretHash), { state: 'active', rev: 1, units: [unit.hash] });
  assert.equal(r.unitRow(s, unit.hash).claims, 1);
  assert.equal(r.storeStats(s).dead, 0);
  assert.equal(r.unitServed(s, unit.hash).state, 'held');
  s.db.exec('DROP TRIGGER interrupt');
  assert.equal((await fetchWorker(env, signedJson(key, '/mods/map/release', { ref: q.ref, secret: SECRET_A, rev: 2 }))).status, 204);
  assert.equal(env.MODS.objects.size, 0);
});

test('schema 7 first purge reaps a recent release and keeps new, renewed and pending stages', async () => {
  const env = await modsEnv(), r = await registryModule, key = makeKey();
  const [old, fresh, renewed, pending] = ['old', 'fresh', 'renewed', 'pending'].map(n => makeUnit({ 'entities/x.decl': n }));
  env.clock.base = Date.now();
  for (const u of [old, fresh, renewed]) await publishUnit(env, key, u);
  await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + pending.hash + '/begin', pending.manifest));
  env.clock.offset = 100;
  await publishUnit(env, key, renewed);
  // Recreate the rows written by the old final-release transaction, 23h59m before expiry.
  const s = env.storage;
  s.sql.exec("UPDATE store_meta SET value='7' WHERE key='schema'");
  s.sql.exec('UPDATE unit SET unclaimed_at=? WHERE hash=?', env.clock.base + 200, old.hash);
  s.sql.exec("INSERT INTO map_claim(id,ref,secret,state,rev,created,updated) VALUES('a','old',?,'released',2,?,?)",
    SECRET_A, env.clock.base + 1, env.clock.base + 200);
  s.sql.exec("INSERT INTO dead_later VALUES('old-pack',?)", env.clock.base + DAY);
  env.clock.offset = 60000;
  r.initializeRegistry(s);
  r.initializeRegistry(s);
  assert.equal(s.sql.exec('SELECT after FROM dead_later').toArray()[0].after, env.clock.base + 900000);
  assert.equal((await (await modsModule).purgeMods(env)).units, 1);
  assert.equal(r.unitRow(s, old.hash), null);
  assert.equal(env.MODS.objects.size, 2);
  for (const u of [fresh, renewed, pending]) assert.ok(r.unitRow(s, u.hash));
  assert.equal((await claim(env, key, 'fresh', [fresh.hash], SECRET_A, 1)).status, 201);
});

test('the unit registry refuses an incompatible database without changing its rows or version', async () => {
  const r = await registryModule;
  for (const version of [null, '3', '4', '9']) {
    const storage = sqliteStorage();
    try {
      storage.sql.exec('CREATE TABLE mod_claim (id TEXT PRIMARY KEY)');
      storage.sql.exec("INSERT INTO mod_claim VALUES ('old-claim')");
      if (version !== null) {
        storage.sql.exec('CREATE TABLE store_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
        storage.sql.exec("INSERT INTO store_meta VALUES ('schema', ?)", version);
      }
      const schema = () => storage.sql.exec("SELECT * FROM sqlite_master ORDER BY name").toArray();
      const before = schema();
      assert.throws(() => r.initializeRegistry(storage), /unexpected unit registry schema/i);
      assert.deepEqual(schema(), before);
      assert.equal(storage.sql.exec('SELECT id FROM mod_claim').toArray()[0].id, 'old-claim');
      if (version !== null) assert.equal(storage.sql.exec('SELECT value FROM store_meta').toArray()[0].value, version);
    } finally { storage.db.close(); }
  }
});

test('bulk reset and manual purge are unavailable even with the maintainer token', async () => {
  const env = await modsEnv();
  const key = makeKey();
  const unit = makeUnit({ 'entities/z.decl': 'z' });
  await publishUnit(env, key, unit);
  await claim(env, key, 'published', [unit.hash], SECRET_A, 1);
  const snapshot = async () => (await admin(env, 'stats')).json();
  const before = await snapshot();
  assert.equal(before.claims, 1);
  assert.equal(before.publishers, 1);
  const objects = [...env.MODS.objects.keys()];
  for (const route of ['reset', 'purge']) assert.equal((await admin(env, route)).status, 404);
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual([...env.MODS.objects.keys()], objects);
});

test('a unit archive is read in a few long ranges of its packs, whatever its number of files', async () => {
  const env = await modsEnv();
  const key = makeKey();
  const files = {};
  for (let i = 0; i < 300; i++) files['images/f' + String(i).padStart(3, '0') + '.bimage'] = Buffer.alloc(1000 + i, i & 255);
  const u = makeUnit(files);
  await publishUnit(env, key, u);
  const { archivePlanIn } = await modsModule;
  const made = await archivePlanIn(env, u.hash);
  const packRanges = made.plan.filter(p => p[0] !== null).length;
  assert.ok(packRanges <= 2, 'pack ranges: ' + packRanges);
  const before = env.MODS.log.filter(l => l[0] === 'get').length;
  const whole = Buffer.from(await (await fetchWorker(env, call('GET', '/mods/unit/' + u.hash + '/archive'))).arrayBuffer());
  assert.ok(env.MODS.log.filter(l => l[0] === 'get').length - before <= 3, 'R2 reads for one archive answer');
  const entries = unzip(whole);
  assert.equal(entries.length, 301);
  for (const f of u.files) assert.equal(sha(entries.find(e => e.name === f.path).data), f.sha256);
  const { ArchiveWalker } = await modsModule;
  const w = new ArchiveWalker(whole.length, { hash: false });
  w.push(new Uint8Array(whole)); w.finish();
  assert.equal(w.error, null);
});

test('lifted compaction compacts a pack with >150 discontiguous live ranges in one R2 read, byte-identically', async () => {
  const env = await modsEnv();
  const key = makeKey();
  const allFiles = {};
  const keepFiles = {};
  for (let i = 0; i < 200; i++) {
    const pad = String(i).padStart(3, '0');
    const kept = Buffer.alloc(120 + (i % 37), (i + 1) & 255);
    const dead = Buffer.alloc(150 + (i % 29), (i + 97) & 255);
    allFiles['images/f' + pad + '_0keep.bimage'] = kept;
    allFiles['images/f' + pad + '_1dead.bimage'] = dead;
    keepFiles['images/f' + pad + '_0keep.bimage'] = kept;
  }
  const full = makeUnit(allFiles, { name: 'entities/frag_full' });
  const live = makeUnit(keepFiles, { name: 'entities/frag_live' });
  await publishUnit(env, key, full);
  assert.deepEqual(await publishUnit(env, key, live), { held: true }, 'live shares every kept blob from full\'s pack');
  assert.equal((await claim(env, key, 'frag-map', [live.hash], SECRET_A, 1)).status, 201);
  const beforeArchive = Buffer.from(await (await fetchWorker(env, call('GET', '/mods/unit/' + live.hash + '/archive'))).arrayBuffer());

  const { purgeMods, ArchiveWalker } = await modsModule;
  env.clock.offset = DAY + 1000;
  const getsBefore = env.MODS.log.filter(l => l[0] === 'get').length;
  const purged = await purgeMods(env);
  const getsAfter = env.MODS.log.filter(l => l[0] === 'get').length;
  assert.equal(purged.units, 1);
  assert.equal(purged.compacted.packs, 1, 'pack with 200 discontiguous ranges compacted instead of skipping');
  assert.ok(purged.compacted.bytes > 0);
  assert.equal(getsAfter - getsBefore, 1, 'fragmented pack compacted in a single sequential R2 read');

  const stats = await (await admin(env, 'stats')).json();
  assert.equal(stats.slackPacks, 0);
  assert.equal(stats.slackBytes, 0);
  assert.equal(stats.deadLater, 1);

  const afterArchive = Buffer.from(await (await fetchWorker(env, call('GET', '/mods/unit/' + live.hash + '/archive'))).arrayBuffer());
  assert.deepEqual(afterArchive, beforeArchive, 'surviving unit archive is byte-identical after streaming compaction');
  const entries = unzip(afterArchive);
  assert.equal(entries.length, 201);
  for (const f of live.files) assert.equal(sha(entries.find(e => e.name === f.path).data), f.sha256);
  const w = new ArchiveWalker(afterArchive.length, { hash: false });
  w.push(new Uint8Array(afterArchive)); w.finish();
  assert.equal(w.error, null);
});

test('lifted compaction handles >10 packs in one run and drains larger backlogs across runs without skipping', async () => {
  const env = await modsEnv();
  const key = makeKey();
  const keptUnits = [];
  for (let i = 0; i < 15; i++) {
    const shared = Buffer.from('shared-pack-' + i + '-' + 'x'.repeat(200));
    const drop = Buffer.from('drop-pack-' + i + '-' + 'y'.repeat(300));
    const a = makeUnit({ 'entities/a.decl': drop, 'images/s.bimage': shared }, { name: 'entities/batch_a_' + i });
    const b = makeUnit({ 'images/s.bimage': shared }, { name: 'entities/batch_b_' + i });
    await publishUnit(env, key, a);
    assert.deepEqual(await publishUnit(env, key, b), { held: true });
    keptUnits.push(b);
  }
  assert.equal((await claim(env, key, 'batch-keep', keptUnits.map(u => u.hash), SECRET_A, 1)).status, 201);
  const { purgeMods } = await modsModule;
  env.clock.offset = DAY + 1000;
  // Default Workers Paid run compacts all 15 packs in one pass (previously capped at 10).
  const first = await purgeMods(env);
  assert.equal(first.units, 15);
  assert.equal(first.compacted.packs, 15);
  let stats = await (await admin(env, 'stats')).json();
  assert.equal(stats.slackPacks, 0);
  assert.equal(stats.slackBytes, 0);

  // When a run's per-run pack budget is smaller than the backlog, successive runs drain every pack to zero.
  const moreKept = [];
  for (let i = 0; i < 7; i++) {
    const shared = Buffer.from('drain-shared-' + i + '-' + 'z'.repeat(180));
    const drop = Buffer.from('drain-drop-' + i + '-' + 'w'.repeat(240));
    const a = makeUnit({ 'entities/a.decl': drop, 'images/s.bimage': shared }, { name: 'entities/drain_a_' + i });
    const b = makeUnit({ 'images/s.bimage': shared }, { name: 'entities/drain_b_' + i });
    await publishUnit(env, key, a);
    assert.deepEqual(await publishUnit(env, key, b), { held: true });
    moreKept.push(b);
  }
  assert.equal((await claim(env, key, 'drain-keep', moreKept.map(u => u.hash), SECRET_B, 1)).status, 201);
  env.clock.offset += DAY + 1000;
  const r1 = await purgeMods(env, { compactPacks: 3 });
  assert.equal(r1.compacted.packs, 3);
  const r2 = await purgeMods(env, { compactPacks: 3 });
  assert.equal(r2.compacted.packs, 3);
  const r3 = await purgeMods(env, { compactPacks: 3 });
  assert.equal(r3.compacted.packs, 1);
  stats = await (await admin(env, 'stats')).json();
  assert.equal(stats.slackPacks, 0);
  assert.equal(stats.slackBytes, 0);
});
test('claim lookup, revision tombstones, reserved refs and key transfer caps', async () => {
  const units = ['a','b'].map(name => makeUnit({ ['entities/' + name + '.decl']: name.repeat(100) }));
  const cap = Math.max(...units.map(u => u.manifest.length + 100)) + 1;
  const env = await modsEnv({ MODS_KEY_CLAIMED_BYTES_MAX: cap });
  const [a,b] = units, first = makeKey(), second = makeKey();
  for (const u of units) await publishUnit(env, first, u);
  const ref = 'pending:' + '0'.repeat(32);
  const get = secret => fetchWorker(env, signedCall(first, 'GET', '/mods/map/claim?ref=' + encodeURIComponent(ref),
    undefined, {headers:{'X-Claim-Secret':secret}}));
  assert.equal((await claim(env, first, ref, [a.hash], SECRET_A, 1)).status, 201);
  assert.equal((await claim(env, first, 'ws:example1', [b.hash], SECRET_B, 1)).status, 400);
  assert.equal((await fetchWorker(env, signedJson(first,'/mods/map/release',{ref:'ws:example1',secret:SECRET_A,rev:2}))).status,400);
  assert.deepEqual(await (await get(SECRET_A)).json(),{rev:1,state:'active',digest:sha(a.hash)});
  assert.equal((await get(SECRET_B)).status,404);
  assert.equal((await claim(env, first, ref, [a.hash], SECRET_A, 58)).status,200);
  assert.equal((await claim(env, second, 'other', [b.hash], SECRET_B, 1)).status,201);
  assert.equal((await claim(env, second, ref, [a.hash], SECRET_A, 2)).status,403);
  assert.equal((await fetchWorker(env,signedJson(first,'/mods/map/release',{ref,secret:SECRET_A,rev:2}))).status,204);
  assert.deepEqual(await (await get(SECRET_A)).json(),{rev:2,state:'released',digest:sha('')});
  assert.equal((await claim(env, first, ref, [a.hash], SECRET_A, 1)).status,409);
  assert.equal((await claim(env, first, ref, [a.hash], SECRET_A, 3)).status,409);
  await publishUnit(env, first, a);
  assert.equal((await (await claim(env, first, ref, [a.hash], SECRET_A, 3)).json()).rev,3);
});

test('large external manifest repair preserves its claim, archive and digest', async () => {
  const env = await modsEnv(), key = makeKey();
  const unit = makeUnit({}, {kind:'support', mod:{body:'x'.repeat(MIB+1)}});
  await publishUnit(env,key,unit);
  assert.equal((await claim(env,key,'huge',[unit.hash],SECRET_A,1)).status,201);
  const row = () => env.storage.sql.exec('SELECT manifest_object,claims FROM unit WHERE hash=?',unit.hash).toArray()[0];
  const original = row().manifest_object;
  await env.MODS.delete(original);
  await publishUnit(env,key,unit);
  assert.equal(row().claims,1);
  assert.notEqual(row().manifest_object,original);
  const archive = await fetchWorker(env,call('GET','/mods/unit/'+unit.hash+'/archive'));
  assert.equal(sha(unzip(Buffer.from(await archive.arrayBuffer()))[0].data),unit.hash);
  assert.deepEqual(await (await admin(env, 'release-ref', { ref: 'huge' })).json(), { claims: 1 });
  assert.equal(env.MODS.objects.size, 0, 'external manifest removed with its last claim');
});

test('readiness checks manifest byte length when two pending units disagree',async () => {
  const env = await modsEnv(), key = makeKey(), good = makeUnit({'entities/size.decl':'three'});
  const doc = structuredClone(good.doc);
  doc.files[0].size++;
  const bytes=Buffer.from(canonical(doc)), wrong=sha(bytes);
  const begun=await fetchWorker(env,signedCall(key,'POST','/mods/unit/'+wrong+'/begin',bytes));
  assert.equal(begun.status,200);
  await publishUnit(env,key,good);
  assert.deepEqual(await status(env,[wrong,good.hash]),{[wrong]:'missing',[good.hash]:'held'});
  assert.equal((await claim(env,key,'wrong',[wrong],SECRET_A,1)).status,409);
});

test('compaction skips a broken leading pack before taking its batch limit',async () => {
  const env=await modsEnv(), key=makeKey();
  const reg=await registryModule;
  for(const n of [0,1]) {
    const unit=makeUnit({['entities/'+n+'.decl']:'pack'+n});
    await publishUnit(env,key,unit);
  }
  const packs=env.storage.sql.exec('SELECT id,object FROM pack ORDER BY id').toArray();
  for(const p of packs) env.storage.sql.exec('INSERT INTO pack_slack VALUES(?,1)',p.id);
  reg.markBroken(env.storage,packs[0].object,Date.now());
  assert.equal(reg.compactionPlan(env.storage,1)[0].object,packs[1].object);
});

test('orphaned legacy upload cannot mark a committed live object for deletion',async () => {
  const env=await modsEnv(), key=makeKey(), reg=await registryModule;
  const u=makeUnit({'entities/p.decl':'already committed'});
  await publishUnit(env,key,u);
  const sha=u.files[0].sha256, size=u.files[0].size, loc=reg.blobLocation(env.storage,sha);
  reg.openUpload(env.storage,{sha,size,object:loc.object,upload:'stale',partSize:16,parts:2},0);
  assert.deepEqual(reg.abandonUploads(env.storage,DAY+1,10),[]);
  assert.deepEqual(reg.commitBlob(env.storage,sha,size,0,loc.object,DAY+1),{held:[],discard:[]});
  assert.ok(await env.MODS.head(loc.object));
});

test('POST /mods/units/manifests and GET /mods/unit/<hash>/manifest serve exact canonical manifests without MOD_CHECKER', async () => {
  const env = await modsEnv();
  const key = makeKey();
  const inlineUnit = makeUnit(
    { 'entities/hero.decl': 'entityDef hero {}', 'images/hero.bimage': Buffer.alloc(1024, 7) },
    { name: 'entities/hero', mod: { title: 'Caf\u00e9 \u2014 Mod' } },
  );
  const externalUnit = makeUnit(
    { 'entities/big.decl': 'big' },
    { kind: 'support', name: 'support/big', mod: { body: 'x'.repeat(MIB + 32) } },
  );
  const removedUnit = makeUnit({ 'entities/bad.decl': 'bad' }, { name: 'entities/bad' });
  const pendingUnit = makeUnit({ 'entities/pend.decl': 'pend' }, { name: 'entities/pend' });
  const missingHash = '9'.repeat(64);

  await publishUnit(env, key, inlineUnit);
  await publishUnit(env, key, externalUnit);
  await publishUnit(env, key, removedUnit);
  assert.equal((await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + pendingUnit.hash + '/begin', pendingUnit.manifest))).status, 200);
  assert.equal((await admin(env, 'block', { unit: removedUnit.hash, reason: 'policy' })).status, 200);

  // Attach a throwing MOD_CHECKER to prove manifest reads never invoke MOD_CHECKER.plan.
  const noCheckerEnv = {
    ...env,
    MOD_CHECKER: {
      idFromName() { throw new Error('MOD_CHECKER must not be called for manifest reads'); },
      get() { throw new Error('MOD_CHECKER must not be called for manifest reads'); },
    },
  };

  // Batch endpoint: inline held, external R2-backed held, pending (missing), unknown (missing), removed.
  const batchRes = await fetchWorker(noCheckerEnv, call('POST', '/mods/units/manifests', {
    body: JSON.stringify({ units: [inlineUnit.hash, externalUnit.hash, pendingUnit.hash, missingHash, removedUnit.hash, inlineUnit.hash] }),
  }));
  assert.equal(batchRes.status, 200);
  const { manifests } = await batchRes.json();
  assert.deepEqual(Object.keys(manifests).sort(), [inlineUnit.hash, externalUnit.hash, pendingUnit.hash, missingHash, removedUnit.hash].sort());
  assert.equal(manifests[inlineUnit.hash].state, 'held');
  assert.equal(manifests[inlineUnit.hash].manifest, inlineUnit.manifest.toString('utf8'));
  assert.equal(sha(Buffer.from(manifests[inlineUnit.hash].manifest, 'utf8')), inlineUnit.hash);
  assert.equal('manifestObject' in manifests[inlineUnit.hash], false);
  assert.equal(manifests[externalUnit.hash].state, 'held');
  assert.equal(manifests[externalUnit.hash].manifest, externalUnit.manifest.toString('utf8'));
  assert.equal(sha(Buffer.from(manifests[externalUnit.hash].manifest, 'utf8')), externalUnit.hash);
  assert.equal('manifestObject' in manifests[externalUnit.hash], false);
  assert.deepEqual(manifests[pendingUnit.hash], { state: 'missing' });
  assert.deepEqual(manifests[missingHash], { state: 'missing' });
  assert.deepEqual(manifests[removedUnit.hash], { state: 'removed' });

  // Empty batch returns empty manifests map.
  const emptyRes = await fetchWorker(noCheckerEnv, call('POST', '/mods/units/manifests', { body: '{"units":[]}' }));
  assert.equal(emptyRes.status, 200);
  assert.deepEqual(await emptyRes.json(), { manifests: {} });

  // Validation and batch cap (128).
  const { MANIFESTS_MAX } = await modsModule;
  assert.equal(MANIFESTS_MAX, 128);
  for (const req of [
    call('POST', '/mods/units/manifests', { body: 'not json' }),
    call('POST', '/mods/units/manifests', { body: '{}' }),
    call('POST', '/mods/units/manifests', { body: '{"units":"bad"}' }),
    call('POST', '/mods/units/manifests', { body: JSON.stringify({ units: ['not-a-hash'] }) }),
    call('POST', '/mods/units/manifests', { body: JSON.stringify({ units: [inlineUnit.hash.toUpperCase()] }) }),
    call('POST', '/mods/units/manifests', { body: JSON.stringify({ units: Array(MANIFESTS_MAX + 1).fill(missingHash) }) }),
  ]) {
    const r = await fetchWorker(noCheckerEnv, req);
    assert.equal(r.status, 400);
    assertSentence((await r.json()).error, 'bad manifests request');
  }
  const wrongMethod = await fetchWorker(noCheckerEnv, call('GET', '/mods/units/manifests'));
  assert.equal(wrongMethod.status, 405);
  assertSentence((await wrongMethod.json()).error, 'wrong method on /mods/units/manifests');

  // Single-unit direct manifest route: inline, external, HEAD, Range (206 & 416), 404, 451, 405.
  for (const u of [inlineUnit, externalUnit]) {
    const res = await fetchWorker(noCheckerEnv, call('GET', '/mods/unit/' + u.hash + '/manifest'));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Content-Type'), 'application/json');
    assert.equal(res.headers.get('ETag'), '"' + u.hash + '.json"');
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.deepEqual(bytes, u.manifest);
    assert.equal(sha(bytes), u.hash);
  }
  const headRes = await fetchWorker(noCheckerEnv, call('HEAD', '/mods/unit/' + inlineUnit.hash + '/manifest'));
  assert.equal(headRes.status, 200);
  assert.equal(Number(headRes.headers.get('Content-Length')), inlineUnit.manifest.length);
  const rangeRes = await fetchWorker(noCheckerEnv, call('GET', '/mods/unit/' + inlineUnit.hash + '/manifest', { headers: { Range: 'bytes=5-24' } }));
  assert.equal(rangeRes.status, 206);
  assert.deepEqual(Buffer.from(await rangeRes.arrayBuffer()), inlineUnit.manifest.subarray(5, 25));
  assert.equal((await fetchWorker(noCheckerEnv, call('GET', '/mods/unit/' + inlineUnit.hash + '/manifest', { headers: { Range: 'bytes=999999-' } }))).status, 416);
  assert.equal((await fetchWorker(noCheckerEnv, call('GET', '/mods/unit/' + missingHash + '/manifest'))).status, 404);
  assert.equal((await fetchWorker(noCheckerEnv, call('GET', '/mods/unit/' + pendingUnit.hash + '/manifest'))).status, 404);
  const removedRes = await fetchWorker(noCheckerEnv, call('GET', '/mods/unit/' + removedUnit.hash + '/manifest'));
  assert.equal(removedRes.status, 451);
  assert.deepEqual((await removedRes.json()).removed, [removedUnit.hash]);
  assert.equal((await fetchWorker(noCheckerEnv, call('POST', '/mods/unit/' + inlineUnit.hash + '/manifest', { body: '{}' }))).status, 405);

  // Missing external R2 manifest object reports missing cleanly instead of crashing or leaking key.
  const extKey = env.storage.sql.exec('SELECT manifest_object FROM unit WHERE hash = ?', externalUnit.hash).toArray()[0].manifest_object;
  await env.MODS.delete(extKey);
  const afterDel = await (await fetchWorker(noCheckerEnv, call('POST', '/mods/units/manifests', { body: JSON.stringify({ units: [externalUnit.hash] }) }))).json();
  assert.deepEqual(afterDel.manifests[externalUnit.hash], { state: 'missing' });
  assert.equal((await fetchWorker(noCheckerEnv, call('GET', '/mods/unit/' + externalUnit.hash + '/manifest'))).status, 404);
});

test('planStream coalesces 200+ discontiguous spans of a monolithic pack with small and large gaps, preserving exact ZIP bytes and ranges', async () => {
  const { ArchiveWalker } = await modsModule;
  const { PACK_MAX_RANGES, PLAN_MAX_RANGES, buildPlanOps, planStream } = await packModule;

  // Case 1: 220 discontiguous kept spans interleaved with dead files (small gaps <= 256 KiB) in one monolithic pack.
  {
    const env = await modsEnv();
    const key = makeKey();
    const allFiles = {};
    const subFiles = {};
    for (let i = 0; i < 220; i++) {
      const pad = String(i).padStart(3, '0');
      const kept = Buffer.alloc(130 + (i % 53), (i * 7 + 3) & 255);
      const skipped = Buffer.alloc(400 + (i % 41), (i * 11 + 5) & 255);
      allFiles['images/s' + pad + '_a.bimage'] = kept;
      allFiles['images/s' + pad + '_b.bimage'] = skipped;
      subFiles['images/s' + pad + '_a.bimage'] = kept;
    }
    const mono = makeUnit(allFiles, { name: 'entities/mono_small_gaps' });
    const sub = makeUnit(subFiles, { name: 'entities/sub_small_gaps' });
    await publishUnit(env, key, mono);
    assert.deepEqual(await publishUnit(env, key, sub), { held: true });

    const getsBefore = env.MODS.log.filter(l => l[0] === 'get').length;
    const res = await fetchWorker(env, call('GET', '/mods/unit/' + sub.hash + '/archive'));
    assert.equal(res.status, 200);
    const whole = Buffer.from(await res.arrayBuffer());
    const getsUsed = env.MODS.log.filter(l => l[0] === 'get').length - getsBefore;
    assert.equal(getsUsed, 1, '220 small-gap spans coalesce into 1 R2 read (used ' + getsUsed + ')');
    assert.equal(Number(res.headers.get('Content-Length')), whole.length);

    const entries = unzip(whole);
    assert.equal(entries.length, 221);
    assert.deepEqual(entries[0].data, sub.manifest);
    for (const f of sub.files) assert.equal(sha(entries.find(e => e.name === f.path).data), f.sha256);
    const w = new ArchiveWalker(whole.length, { hash: false });
    w.push(new Uint8Array(whole)); w.finish();
    assert.equal(w.error, null);

    // HTTP 206 range slices across header, coalesced middle spans, and central directory match byte-for-byte.
    for (const [start, end] of [[0, 38], [39, 12000], [10000, 30000], [whole.length - 5000, whole.length - 1]]) {
      const rGetsBefore = env.MODS.log.filter(l => l[0] === 'get').length;
      const part = await fetchWorker(env, call('GET', '/mods/unit/' + sub.hash + '/archive', { headers: { Range: 'bytes=' + start + '-' + end } }));
      assert.equal(part.status, 206);
      assert.deepEqual(Buffer.from(await part.arrayBuffer()), whole.subarray(start, end + 1));
      assert.ok(env.MODS.log.filter(l => l[0] === 'get').length - rGetsBefore <= 1);
    }
  }

  // Case 2: 40 discontiguous spans in one pack with EVERY gap > 256 KiB (300 KiB dead blobs) -> bounded by PACK_MAX_RANGES (16).
  {
    const env = await modsEnv();
    const key = makeKey();
    const allFiles = {};
    const subFiles = {};
    for (let i = 0; i < 40; i++) {
      const pad = String(i).padStart(3, '0');
      const kept = Buffer.alloc(1024 + i, (i * 13 + 1) & 255);
      const dead = Buffer.alloc(300 * 1024, (i * 17 + 9) & 255);
      allFiles['images/g' + pad + '_0keep.bimage'] = kept;
      allFiles['images/g' + pad + '_1dead.bimage'] = dead;
      subFiles['images/g' + pad + '_0keep.bimage'] = kept;
    }
    const mono = makeUnit(allFiles, { name: 'entities/mono_large_gaps' });
    const sub = makeUnit(subFiles, { name: 'entities/sub_large_gaps' });
    await publishUnit(env, key, mono);
    assert.deepEqual(await publishUnit(env, key, sub), { held: true });

    const getsBefore = env.MODS.log.filter(l => l[0] === 'get').length;
    const res = await fetchWorker(env, call('GET', '/mods/unit/' + sub.hash + '/archive'));
    assert.equal(res.status, 200);
    const whole = Buffer.from(await res.arrayBuffer());
    const getsUsed = env.MODS.log.filter(l => l[0] === 'get').length - getsBefore;
    assert.ok(getsUsed <= PACK_MAX_RANGES, 'large-gap spans bounded by PACK_MAX_RANGES: ' + getsUsed);

    const entries = unzip(whole);
    assert.equal(entries.length, 41);
    for (const f of sub.files) assert.equal(sha(entries.find(e => e.name === f.path).data), f.sha256);
    const w = new ArchiveWalker(whole.length, { hash: false });
    w.push(new Uint8Array(whole)); w.finish();
    assert.equal(w.error, null);

    const midStart = Math.floor(whole.length / 3);
    const midEnd = Math.floor((whole.length * 2) / 3);
    const part = await fetchWorker(env, call('GET', '/mods/unit/' + sub.hash + '/archive', { headers: { Range: 'bytes=' + midStart + '-' + midEnd } }));
    assert.equal(part.status, 206);
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), whole.subarray(midStart, midEnd + 1));
  }

  // Case 3: Renamed paths (interleaved inline local headers) + duplicate blobs in one unit + mid-duplicate Range slice.
  {
    const env = await modsEnv();
    const key = makeKey();
    const origFiles = {};
    const remixedFiles = {};
    for (let i = 0; i < 80; i++) {
      const pad = String(i).padStart(3, '0');
      const data = Buffer.alloc(300 + i * 3, (i * 29 + 11) & 255);
      const skip = Buffer.alloc(250, (i + 50) & 255);
      origFiles['images/o' + pad + '_a.bimage'] = data;
      origFiles['images/o' + pad + '_b.bimage'] = skip;
      // Rename forces synthesized local headers ([null, ...]) between pack spans; add duplicate path sharing the same blob.
      remixedFiles['images/r' + pad + '_1.bimage'] = data;
      remixedFiles['images/r' + pad + '_2.bimage'] = data;
    }
    const orig = makeUnit(origFiles, { name: 'entities/orig_dup' });
    const remixed = makeUnit(remixedFiles, { name: 'entities/remixed_dup' });
    await publishUnit(env, key, orig);
    assert.deepEqual(await publishUnit(env, key, remixed), { held: true });

    const getsBefore = env.MODS.log.filter(l => l[0] === 'get').length;
    const res = await fetchWorker(env, call('GET', '/mods/unit/' + remixed.hash + '/archive'));
    assert.equal(res.status, 200);
    const whole = Buffer.from(await res.arrayBuffer());
    const getsUsed = env.MODS.log.filter(l => l[0] === 'get').length - getsBefore;
    assert.equal(getsUsed, 1, 'interleaved headers and duplicate blobs served in 1 R2 read (used ' + getsUsed + ')');

    const entries = unzip(whole);
    assert.equal(entries.length, 161);
    for (const f of remixed.files) assert.equal(sha(entries.find(e => e.name === f.path).data), f.sha256);
    const w = new ArchiveWalker(whole.length, { hash: false });
    w.push(new Uint8Array(whole)); w.finish();
    assert.equal(w.error, null);

    // Slice starting in the middle of the first copy of a duplicated blob (forces clean split + exact output).
    const firstEntryStart = 30 + 'unit.json'.length + remixed.manifest.length + 30 + 'images/r000_1.bimage'.length;
    const midFirstDup = firstEntryStart + 100;
    const part = await fetchWorker(env, call('GET', '/mods/unit/' + remixed.hash + '/archive', {
      headers: { Range: 'bytes=' + midFirstDup + '-' + (midFirstDup + 2000) },
    }));
    assert.equal(part.status, 206);
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), whole.subarray(midFirstDup, midFirstDup + 2001));
  }

  // Case 4: Global PLAN_MAX_RANGES cap across 20 packs x 10 large-gap spans = 200 spans.
  {
    const bucket = memoryBucket();
    const plan = [];
    const expectedParts = [];
    const raw = Buffer.from('HDR!');
    for (let p = 0; p < 20; p++) {
      const objKey = 'pack/' + String(p).padStart(64, '0') + '/' + 'a'.repeat(32);
      // 10 spans of 64 bytes each, separated by 300 KiB gaps (> 256 KiB).
      const stride = 64 + 300 * 1024;
      const objBytes = Buffer.alloc(10 * stride);
      for (let s = 0; s < 10; s++) {
        const at = s * stride;
        const val = Buffer.alloc(64, (p * 11 + s) & 255);
        val.copy(objBytes, at);
        plan.push([null, 0, raw.length]);
        expectedParts.push(raw);
        plan.push([objKey, at, 64]);
        expectedParts.push(val);
      }
      await bucket.put(objKey, objBytes);
    }
    const expected = Buffer.concat(expectedParts);
    const ops = buildPlanOps(plan, 0, expected.length);
    const rangeOps = ops.filter(o => o.kind === 'range').length;
    assert.ok(rangeOps <= PLAN_MAX_RANGES, 'global range ops bounded by PLAN_MAX_RANGES: ' + rangeOps);

    bucket.log.length = 0;
    const stream = planStream({ MODS: bucket }, plan, raw, 0, expected.length, () => { throw new Error('unexpected missing'); });
    const actual = Buffer.from(await new Response(stream).arrayBuffer());
    const getsUsed = bucket.log.filter(l => l[0] === 'get').length;
    assert.equal(getsUsed, rangeOps);
    assert.ok(getsUsed <= PLAN_MAX_RANGES);
    assert.deepEqual(actual, expected);
  }
});

test('POST /mods/units/begin handles a 54-unit batch in 1 registry RPC, supports bounded gzip, and enforces auth and 64-unit cap', async () => {
  const env = await modsEnv();
  const key = makeKey();
  const otherKey = makeKey();
  const reg = await registryModule;
  const { BEGIN_UNITS_MAX, RETIRED } = await modsModule;
  assert.equal(BEGIN_UNITS_MAX, 64);

  // Pre-seed shared blobs, held units, a blocked unit, and a blocked blob (>150 distinct blobs total across the 54 units).
  const sharedBlob = Buffer.from('shared-across-many-units');
  const sharedSha = sha(sharedBlob);
  const conflictBlob = Buffer.from('exact-five-bytes');
  const conflictSha = sha(conflictBlob);
  const blockedBlobBytes = Buffer.from('sanctioned-payload');
  const blockedBlobSha = sha(blockedBlobBytes);

  const heldUnits = [];
  for (let i = 0; i < 16; i++) {
    const u = makeUnit({
      ['entities/held_' + i + '.decl']: 'held-' + i,
      'images/shared.bimage': sharedBlob,
      ...(i === 0 ? { 'images/conflict.bimage': conflictBlob } : {}),
    }, { name: 'entities/held_' + i });
    await publishUnit(env, key, u);
    heldUnits.push(u);
  }

  // 4 brand-new units whose blobs are ALL already held in the store -> immediately promoted to held in beginUnits!
  const instantHeldUnits = [];
  for (let i = 0; i < 4; i++) {
    instantHeldUnits.push(makeUnit({
      ['entities/instant_' + i + '.decl']: 'held-' + i,
      'images/shared.bimage': sharedBlob,
    }, { name: 'entities/instant_' + i }));
  }

  // 28 pending units with 5 unique missing blobs each (140 new distinct blobs > 100 SQLite parameter limit) + 1 shared held blob.
  const pendingUnits = [];
  for (let i = 0; i < 28; i++) {
    const files = { 'images/shared.bimage': sharedBlob };
    for (let j = 0; j < 5; j++) {
      files['images/p' + i + '_' + j + '.bimage'] = Buffer.from('pending-blob-' + i + '-' + j);
    }
    pendingUnits.push(makeUnit(files, { name: 'entities/pend_' + i }));
  }

  // 2 removed units: 1 blocked unit hash, 1 unit referencing a blocked_blob.
  const blockedUnit = makeUnit({ 'entities/removed_u.decl': 'removed-unit' }, { name: 'entities/removed_u' });
  await publishUnit(env, key, blockedUnit);
  assert.equal((await admin(env, 'block', { unit: blockedUnit.hash, reason: 'policy' })).status, 200);
  reg.workshopBlocks(env.storage, 'waw2016p', [blockedBlobSha], 'dmca', true, 1, env.clock.now());
  const blockedBlobUnit = makeUnit({ 'entities/has_blocked_blob.decl': 'ok', 'images/bad.bimage': blockedBlobBytes }, { name: 'entities/has_blocked_blob' });

  // 4 refused units: bad SHA-256 hash, bad script path (uppercase), bad script path (climbing), and blob size conflict.
  const goodForBadHash = makeUnit({ 'entities/mismatch.decl': 'mismatch' }, { name: 'entities/mismatch' });
  const badHash = '0'.repeat(63) + (goodForBadHash.hash.endsWith('0') ? '1' : '0');
  const makeRawEntry = doc => {
    const text = canonical(doc);
    return { hash: sha(Buffer.from(text, 'utf8')), manifest: text };
  };
  const badScriptUpper = makeRawEntry({
    files: [{ path: 'Scripts/BadUpper.lua', sha256: 'a'.repeat(64), size: 12 }],
    format: 2, game: [], mod: {}, root: { kind: 'entity', name: 'entities/bad_script_1' },
  });
  const badScriptClimb = makeRawEntry({
    files: [{ path: 'scripts/../escape.lua', sha256: 'b'.repeat(64), size: 12 }],
    format: 2, game: [], mod: {}, root: { kind: 'entity', name: 'entities/bad_script_2' },
  });
  const sizeConflictEntry = makeRawEntry({
    files: [{ path: 'images/conflict.bimage', sha256: conflictSha, size: conflictBlob.length + 99 }],
    format: 2, game: [], mod: {}, root: { kind: 'entity', name: 'entities/bad_conflict' },
  });

  const batchItems = [
    ...heldUnits.map(u => ({ hash: u.hash, manifest: u.manifest.toString('utf8') })),
    ...instantHeldUnits.map(u => ({ hash: u.hash, manifest: u.manifest.toString('utf8') })),
    ...pendingUnits.map(u => ({ hash: u.hash, manifest: u.manifest.toString('utf8') })),
    { hash: blockedUnit.hash, manifest: blockedUnit.manifest.toString('utf8') },
    { hash: blockedBlobUnit.hash, manifest: blockedBlobUnit.manifest.toString('utf8') },
    { hash: badHash, manifest: goodForBadHash.manifest.toString('utf8') },
    badScriptUpper,
    badScriptClimb,
    sizeConflictEntry,
  ];
  assert.equal(batchItems.length, 54);

  // Instrument UNIT_REGISTRY RPCs and attach a throwing MOD_CHECKER to prove 1 DO RPC and 0 MOD_CHECKER calls.
  const registryCalls = [];
  const baseStub = env.UNIT_REGISTRY.get();
  const countedStub = Object.fromEntries(Object.entries(baseStub).map(([method, fn]) => [
    method,
    async (...args) => { registryCalls.push(method); return fn(...args); },
  ]));
  const instrumentedEnv = {
    ...env,
    UNIT_REGISTRY: { idFromName: name => env.UNIT_REGISTRY.idFromName(name), get: () => countedStub },
    MOD_CHECKER: {
      idFromName() { throw new Error('MOD_CHECKER must not be called for batch begin'); },
      get() { throw new Error('MOD_CHECKER must not be called for batch begin'); },
    },
  };

  const res = await fetchWorker(instrumentedEnv, signedJson(key, '/mods/units/begin', { units: batchItems }, { name: 'BatchAuthor' }));
  assert.equal(res.status, 200, await res.clone().text());
  assert.deepEqual(registryCalls, ['beginUnits'], 'entire 54-unit batch executes in 1 single UNIT_REGISTRY RPC');
  assert.equal(
    env.storage.sql.exec('SELECT display FROM publisher_name WHERE key = ?', key.pub).toArray()[0]?.display,
    'BatchAuthor',
    'publisherSeen bound inline in the same transaction',
  );

  const body = await res.json();
  assert.equal(Object.keys(body.units).length, 54);
  for (const u of [...heldUnits, ...instantHeldUnits]) {
    assert.deepEqual(body.units[u.hash], { held: true, missing: [] });
  }
  assert.deepEqual(
    await status(env, instantHeldUnits.map(u => u.hash)),
    Object.fromEntries(instantHeldUnits.map(u => [u.hash, 'held'])),
  );
  for (const u of pendingUnits) {
    const entry = body.units[u.hash];
    assert.equal(entry.held, false);
    const expectedMissing = u.files.map(f => f.sha256).filter(s => s !== sharedSha).sort();
    assert.deepEqual(entry.missing, expectedMissing);
  }
  for (const h of [blockedUnit.hash, blockedBlobUnit.hash]) {
    assert.equal(body.units[h].removed, true);
    assertSentence(body.units[h].why, 'removed why');
  }
  for (const h of [badHash, badScriptUpper.hash, badScriptClimb.hash, sizeConflictEntry.hash]) {
    assert.equal(body.units[h].refused, true);
    assertSentence(body.units[h].why, 'refused why');
  }

  // Content-Encoding: gzip (signed over compressed wire body, AND signed over plain JSON body before compression).
  const gzUnitA = makeUnit({ 'entities/gz_a.decl': 'gzip-unit-a' }, { name: 'entities/gz_a' });
  const gzUnitB = makeUnit({ 'entities/gz_b.decl': 'gzip-unit-b' }, { name: 'entities/gz_b' });
  const gzPayload = JSON.stringify({
    units: [
      { hash: gzUnitA.hash, manifest: gzUnitA.manifest.toString('utf8') },
      { hash: gzUnitB.hash, manifest: gzUnitB.manifest.toString('utf8') },
    ],
  });
  const compressed = zlib.gzipSync(Buffer.from(gzPayload, 'utf8'));

  registryCalls.length = 0;
  const gzRes1 = await fetchWorker(instrumentedEnv, signedCall(key, 'POST', '/mods/units/begin', compressed, {
    headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
  }));
  assert.equal(gzRes1.status, 200, await gzRes1.clone().text());
  assert.deepEqual(registryCalls, ['beginUnits']);
  const gzBody1 = await gzRes1.json();
  assert.deepEqual(gzBody1.units[gzUnitA.hash], { held: false, missing: [gzUnitA.files[0].sha256] });
  assert.deepEqual(gzBody1.units[gzUnitB.hash], { held: false, missing: [gzUnitB.files[0].sha256] });

  const plainSigHeaders = signed(key, 'POST', '/mods/units/begin', Buffer.from(gzPayload, 'utf8'));
  const gzRes2 = await fetchWorker(instrumentedEnv, call('POST', '/mods/units/begin', {
    body: compressed,
    headers: { ...plainSigHeaders, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
  }));
  assert.equal(gzRes2.status, 200);

  // Oversized >16 MiB gzip bomb cancels cleanly with 413; corrupt gzip returns 400; unsupported encoding returns 415.
  const bomb = zlib.gzipSync(Buffer.alloc(16 * MIB + 4096, 0x61));
  assert.ok(bomb.length < 128 * 1024, 'gzip bomb is tiny on the wire');
  const bombRes = await fetchWorker(instrumentedEnv, signedCall(key, 'POST', '/mods/units/begin', bomb, {
    headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
  }));
  assert.equal(bombRes.status, 413);
  assertSentence((await bombRes.json()).error, 'gzip bomb refused with 413');

  const corruptGz = await fetchWorker(instrumentedEnv, signedCall(key, 'POST', '/mods/units/begin', Buffer.from('not-a-gzip-stream'), {
    headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
  }));
  assert.equal(corruptGz.status, 400);
  assertSentence((await corruptGz.json()).error, 'corrupt gzip refused with 400');

  const brRes = await fetchWorker(instrumentedEnv, signedCall(key, 'POST', '/mods/units/begin', Buffer.from('{}'), {
    headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'br' },
  }));
  assert.equal(brRes.status, 415);
  assertSentence((await brRes.json()).error, 'unsupported content-encoding');

  // Auth signature checks: unsigned, wrong key signature, forged gzip signature.
  assert.equal((await fetchWorker(instrumentedEnv, call('POST', '/mods/units/begin', { body: '{"units":[]}' }))).status, 403);
  const forgedHeaders = { ...signed(otherKey, 'POST', '/mods/units/begin', Buffer.from('{"units":[]}')), 'X-Publisher-Key': key.pub };
  assert.equal((await fetchWorker(instrumentedEnv, call('POST', '/mods/units/begin', { body: '{"units":[]}', headers: forgedHeaders }))).status, 403);
  assert.equal((await fetchWorker(instrumentedEnv, call('POST', '/mods/units/begin', {
    body: bomb,
    headers: { ...forgedHeaders, 'Content-Encoding': 'gzip' },
  }))).status, 403);

  // >64 cap check, malformed inputs, wrong method, and retired format-1 manifest.
  const tooMany = Array.from({ length: BEGIN_UNITS_MAX + 1 }, (_, i) => ({
    hash: String(i).padStart(64, '0'),
    manifest: '{}',
  }));
  const capRes = await fetchWorker(instrumentedEnv, signedJson(key, '/mods/units/begin', { units: tooMany }));
  assert.equal(capRes.status, 400);
  assertSentence((await capRes.json()).error, 'over 64 cap');

  for (const badBody of ['{}', '{"units":"nope"}', JSON.stringify({ units: [{ hash: 'not-hex', manifest: '{}' }] }), JSON.stringify({ units: [{ hash: 'a'.repeat(64), manifest: 123 }] })]) {
    const r = await fetchWorker(instrumentedEnv, signedCall(key, 'POST', '/mods/units/begin', badBody, { headers: { 'Content-Type': 'application/json' } }));
    assert.equal(r.status, 400);
    assertSentence((await r.json()).error, 'malformed batch begin');
  }
  assert.equal((await fetchWorker(instrumentedEnv, call('GET', '/mods/units/begin'))).status, 405);

  const retiredEntry = makeRawEntry({
    files: [], format: 1, game: [], mod: {}, root: { kind: 'entity', name: 'entities/old' },
  });
  const retRes = await fetchWorker(instrumentedEnv, signedJson(key, '/mods/units/begin', { units: [retiredEntry] }));
  assert.equal(retRes.status, 410);
  assert.equal((await retRes.json()).error, RETIRED);
});

test('single-pass streaming putUnitArchive performs zero r2.get() reads, cleans up R2 on refusal, and commits 4 concurrent parallel packs', async () => {
  const env = await modsEnv();
  const key = makeKey();

  // Attach throwing MOD_CHECKER and count UNIT_REGISTRY calls to verify single-pass Worker execution and 1-RPC getUnitArchive.
  const registryCalls = [];
  const baseStub = env.UNIT_REGISTRY.get();
  const countedStub = Object.fromEntries(Object.entries(baseStub).map(([method, fn]) => [
    method,
    async (...args) => { registryCalls.push(method); return fn(...args); },
  ]));
  const fastEnv = {
    ...env,
    UNIT_REGISTRY: { idFromName: name => env.UNIT_REGISTRY.idFromName(name), get: () => countedStub },
    MOD_CHECKER: {
      idFromName() { throw new Error('MOD_CHECKER must not be called for streaming archive upload or single-RPC archive read'); },
      get() { throw new Error('MOD_CHECKER must not be called for streaming archive upload or single-RPC archive read'); },
    },
  };

  // 1. Single-pass upload makes 0 r2.get() and 0 r2.head() calls, and cleans up pack objects on every refusal.
  const checkUnit = makeUnit({
    'entities/stream.decl': 'entityDef stream {}',
    'images/tex.bimage': Buffer.alloc(140000, 0x5a),
    'scripts/logic.lua': 'return "clean utf-8 script"\n',
  }, { name: 'entities/stream' });
  const begun = await (await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + checkUnit.hash + '/begin', checkUnit.manifest))).json();
  assert.equal(begun.missing.length, 3);

  const sendArchive = (unit, archiveBytes, method = 'PUT', extraHeaders = {}, overrideSig = null) => {
    const route = '/mods/unit/' + unit.hash + '/archive';
    const sigHeaders = overrideSig || signed(key, method, route, archiveBytes);
    return fetchWorker(fastEnv, call(method, route, {
      body: archiveBytes,
      headers: { ...sigHeaders, 'Content-Type': 'application/zip', 'Content-Length': String(archiveBytes.length), ...extraHeaders },
    }));
  };

  env.MODS.log.length = 0;
  // Bad CRC-32
  const badCrc = unitZip(checkUnit, begun.missing, e => e.name === 'images/tex.bimage' ? { ...e, crc: (zlib.crc32(e.data) ^ 0xffffffff) >>> 0 } : e);
  let res = await sendArchive(checkUnit, badCrc);
  assert.equal(res.status, 422);
  assertSentence((await res.json()).error, 'bad CRC refusal');

  // Bad SHA-256 (content differs from manifest)
  const badSha = unitZip(checkUnit, begun.missing, e => e.name === 'images/tex.bimage' ? { ...e, data: Buffer.alloc(140000, 0x5b) } : e);
  res = await sendArchive(checkUnit, badSha);
  assert.equal(res.status, 422);
  assertSentence((await res.json()).error, 'bad SHA refusal');

  // Script safety refusals (compiled bytecode, NUL byte, invalid UTF-8)
  for (const [label, badScriptBytes] of [
    ['lua bytecode', Buffer.from([0x1b, 0x4c, 0x75, 0x61, 0x54, 0x00])],
    ['lua nul byte', Buffer.from('local x = 1\0return x')],
    ['lua bad utf8', Buffer.from([0x2d, 0x2d, 0xff, 0xfe])],
  ]) {
    const su = makeUnit({ 'scripts/bad.lua': badScriptBytes }, { name: 'entities/' + label.replace(/ /g, '_') });
    const sb = await (await fetchWorker(env, signedCall(key, 'POST', '/mods/unit/' + su.hash + '/begin', su.manifest))).json();
    const sz = unitZip(su, sb.missing);
    const sr = await sendArchive(su, sz);
    assert.equal(sr.status, 422, label);
    assertSentence((await sr.json()).error, label);
  }

  // Bad signature and truncated/overflow stream refusals
  const goodZip = unitZip(checkUnit, begun.missing);
  const wrongSig = signed(key, 'PUT', '/mods/unit/' + checkUnit.hash + '/archive', Buffer.from('tampered'));
  assert.equal((await sendArchive(checkUnit, goodZip, 'PUT', {}, wrongSig)).status, 403);
  assert.equal((await fetchWorker(fastEnv, call('PUT', '/mods/unit/' + checkUnit.hash + '/archive', {
    body: goodZip.subarray(0, goodZip.length - 10),
    headers: { ...signed(key, 'PUT', '/mods/unit/' + checkUnit.hash + '/archive', goodZip), 'Content-Type': 'application/zip', 'Content-Length': String(goodZip.length) },
  }))).status, 400);
  assert.equal((await fetchWorker(fastEnv, call('PUT', '/mods/unit/' + checkUnit.hash + '/archive', {
    body: Buffer.concat([goodZip, Buffer.from('extra')]),
    headers: { ...signed(key, 'PUT', '/mods/unit/' + checkUnit.hash + '/archive', goodZip), 'Content-Type': 'application/zip', 'Content-Length': String(goodZip.length) },
  }))).status, 400);

  // Every refused upload cleaned up its R2 pack object and performed 0 r2.get() reads!
  assert.equal([...env.MODS.objects.keys()].filter(k => k.startsWith('pack/')).length, 0, 'all refused pack objects deleted from R2');
  assert.equal(env.MODS.log.filter(([op]) => op === 'get').length, 0, 'zero r2.get() calls across all refused uploads');

  // Valid single-pass upload: 0 r2.get() calls, 0 r2.head() calls, 201 held!
  env.MODS.log.length = 0;
  res = await sendArchive(checkUnit, goodZip);
  assert.equal(res.status, 201, await res.clone().text());
  assert.deepEqual(await res.json(), { held: true });
  assert.equal(env.MODS.log.filter(([op]) => op === 'get').length, 0, 'zero r2.get() calls during valid streaming archive PUT');
  assert.equal(env.MODS.log.filter(([op]) => op === 'head').length, 0, 'zero r2.head() calls during valid streaming archive PUT');

  // 2. Concurrent 4-way parallel multi-pack uploads for one pending unit (mixing PUT and POST).
  const multiFiles = {};
  for (let i = 0; i < 40; i++) {
    const pad = String(i).padStart(2, '0');
    multiFiles['images/chunk_' + pad + '.bimage'] = Buffer.alloc(4096 + i * 37, (i * 19 + 3) & 255);
  }
  const multiUnit = makeUnit(multiFiles, { name: 'entities/parallel_4pack' });
  const batchBeginRes = await fetchWorker(fastEnv, signedJson(key, '/mods/units/begin', {
    units: [{ hash: multiUnit.hash, manifest: multiUnit.manifest.toString('utf8') }],
  }));
  assert.equal(batchBeginRes.status, 200);
  const allMissing = (await batchBeginRes.json()).units[multiUnit.hash].missing;
  assert.equal(allMissing.length, 40);

  const slices = [0, 1, 2, 3].map(k => allMissing.slice(k * 10, (k + 1) * 10));
  env.MODS.log.length = 0;
  const packResponses = await Promise.all(slices.map((slice, idx) =>
    sendArchive(multiUnit, unitZip(multiUnit, slice), idx % 2 === 0 ? 'PUT' : 'POST')));
  const statuses = packResponses.map(r => r.status).sort();
  assert.deepEqual(statuses, [200, 200, 200, 201], '3 partial packs return 200 and the completing 4th pack promotes unit with 201');
  assert.equal(env.MODS.log.filter(([op]) => op === 'get').length, 0, 'zero r2.get() calls across 4 concurrent pack uploads');

  const bodies = await Promise.all(packResponses.map(r => r.json()));
  assert.equal(bodies.filter(b => b.held === true).length, 1);
  assert.equal(bodies.filter(b => b.held === false && Array.isArray(b.missing) && b.missing.length > 0).length, 3);
  assert.deepEqual(await status(env, [multiUnit.hash]), { [multiUnit.hash]: 'held' });

  // 3. Single-RPC getUnitArchive verification (1 UNIT_REGISTRY RPC: unitServed, 0 unitStatus, 0 MOD_CHECKER).
  registryCalls.length = 0;
  const dlRes = await fetchWorker(fastEnv, call('GET', '/mods/unit/' + multiUnit.hash + '/archive'));
  assert.equal(dlRes.status, 200);
  const dlBytes = Buffer.from(await dlRes.arrayBuffer());
  assert.deepEqual(registryCalls, ['unitServed'], 'GET /mods/unit/<hash>/archive makes 1 single DO lookup (unitServed)');
  const unzipped = unzip(dlBytes);
  assert.equal(unzipped.length, 41);
  assert.deepEqual(unzipped[0].data, multiUnit.manifest);
  for (const f of multiUnit.files) assert.equal(sha(unzipped.find(e => e.name === f.path).data), f.sha256);

  // Missing and removed archives also execute in 1 single unitServed DO RPC.
  registryCalls.length = 0;
  assert.equal((await fetchWorker(fastEnv, call('GET', '/mods/unit/' + 'f'.repeat(64) + '/archive'))).status, 404);
  assert.deepEqual(registryCalls, ['unitServed']);

  assert.equal((await admin(env, 'block', { unit: checkUnit.hash, reason: 'test' })).status, 200);
  registryCalls.length = 0;
  assert.equal((await fetchWorker(fastEnv, call('GET', '/mods/unit/' + checkUnit.hash + '/archive'))).status, 451);
  assert.deepEqual(registryCalls, ['unitServed']);
});
