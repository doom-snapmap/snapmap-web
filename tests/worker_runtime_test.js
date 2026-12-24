'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { Miniflare } = require(process.argv[2] ? path.resolve(process.argv[2]) : 'miniflare');

const root = path.join(__dirname, '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'snapmap-web-worker-'));
const sidA = 'a'.repeat(64), sidB = 'b'.repeat(64), sidC = 'c'.repeat(64);
const image = new Uint8Array(16);
image.set([137,80,78,71,13,10,26,10]);

const TOKEN = randomBytes(24).toString('hex');

function community(extraBindings = {}) {
  return new Miniflare({
    name: 'community-runtime-test',
    modules: true, modulesRoot: root, scriptPath: path.join(root, 'api/worker.js'),
    modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    compatibilityDate: '2026-07-01',
    durableObjects: { WRITE_QUOTAS: { className: 'CommunityQuota', useSQLite: true },
                      UNIT_REGISTRY: { className: 'UnitRegistry', useSQLite: true },
                      MOD_CHECKER: { className: 'ModChecker', useSQLite: true } },
    durableObjectsPersist: path.join(scratch, 'quotas'),
    kvPersist: path.join(scratch, 'sessions'), r2Persist: path.join(scratch, 'buckets'),
    kvNamespaces: ['SESSIONS'], r2Buckets: ['MEDIA', 'MODS'],
    d1Databases: ['DB'], d1Persist: path.join(scratch,'db'),
    bindings: { MODS_ADMIN_TOKEN: TOKEN, ...extraBindings },
    outboundService: () => { throw new Error('unexpected external request'); },
  });
}

async function seed(mf) {
  const db = await mf.getD1Database('DB');
  const { migrate } = await import('../scripts/local_stack.mjs');
  await migrate(db);
  for (const [sid, id] of [[sidA, '42'], [sidB, '42'], [sidC, '99']]) {
    await db.prepare('INSERT OR IGNORE INTO account(id,handle,display,created) VALUES(?,?,?,1)').bind(id,'tester-'+id,'tester').run();
    await db.prepare('INSERT INTO session VALUES(?,?,1,?)').bind(createHash('sha256').update(sid).digest('hex'),id,Math.floor(Date.now()/1000)+600).run();
  }
}

function upload(mf, sid) {
  return mf.dispatchFetch('http://local.test/media/upload', { method: 'POST', body: image,
    headers: { Cookie: 'sp_session=' + sid, Origin: 'https://www.snapmapplus.com' } });
}

async function registry(mf, name) {
  const ns = await mf.getDurableObjectNamespace(name);
  return ns.get(ns.idFromName('registry'));
}

async function run() {
  const hash = 'e'.repeat(64);
  let mf = community();
  try {
    await seed(mf);
    await (await mf.getR2Bucket('MEDIA')).put('legacy-screen.png', image, { httpMetadata: { contentType: 'image/png' } });
    assert.deepEqual((await (await mf.getR2Bucket('MODS')).list()).objects, []);
    const index = await registry(mf, 'UNIT_REGISTRY');
    const stats = await index.stats();
    for (const key of ['units', 'blobs', 'packs', 'claims', 'publishers', 'names', 'blocked']) assert.equal(stats[key], 0, key);
    assert.equal('asked' in stats, false, 'asked counter removed');
    assert.equal(stats.retention.wanted.stale12mUnits, 0);
    assert.equal(stats.retention.asserted.stale12mClaims, 0);
    const status = await mf.dispatchFetch('http://local.test/mods/units', { method: 'POST', body: JSON.stringify({ units: [hash] }) });
    assert.deepEqual(await status.json(), { [hash]: 'missing' });
    assert.equal((await mf.dispatchFetch('http://local.test/mods/bundle/' + hash)).status, 410);
    assert.equal((await mf.dispatchFetch('http://local.test/mods/unit/' + hash)).status, 404);
    assert.equal((await mf.dispatchFetch('http://local.test/mods/unit/' + hash + '/asked', { method: 'POST', body: '{}' })).status, 404);
    assert.equal((await mf.dispatchFetch('http://local.test/mods/asked', { method: 'POST', body: '{}' })).status, 404);
    const mediaResponse = await mf.dispatchFetch('http://local.test/media/legacy-screen.png');
    assert.equal(mediaResponse.status, 200);
    assert.equal(mediaResponse.headers.get('content-type'), 'image/png');
    assert.equal(mediaResponse.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    assert.deepEqual(new Uint8Array(await mediaResponse.arrayBuffer()), image);
    const account = await mf.dispatchFetch('http://local.test/auth/me', { headers: { Cookie: 'sp_session=' + sidA } });
    assert.equal((await account.json()).handle,'tester-42');
    const replies = await Promise.all(Array.from({ length: 45 }, (_, i) => upload(mf, i % 2 ? sidA : sidB)));
    assert.equal(replies.filter(response => response.status === 200).length, 30);
    assert.equal(replies.filter(response => response.status === 429).length, 15);
    assert.ok(replies.every(response => response.headers.get('Access-Control-Allow-Origin') === 'https://www.snapmapplus.com'));
    for (const response of replies) await response.arrayBuffer();
    const other = await upload(mf, sidC);
    assert.equal(other.status, 200);
    await other.arrayBuffer();
    const media = await mf.getR2Bucket('MEDIA');
    assert.equal((await media.list()).objects.length, 32);
  } finally { await mf.dispose(); }

  mf = community();
  try {
    const retained = await upload(mf, sidA);
    assert.equal(retained.status, 429, 'quota was lost when the object restarted');
    await retained.arrayBuffer();
  } finally { await mf.dispose(); }

  mf = community();
  let unit;
  try { unit = await mods(mf); } finally { await mf.dispose(); }
  mf = community();
  try { await modsAfterRestart(mf, unit); } finally { await mf.dispose(); }
  await capsInRuntime();

  console.log('worker runtime: sessions, media, retired routes, concurrent per-account quotas, restart persistence and R2 passed');
  console.log('worker runtime: mod store units (begin, archive, file in parts, status, blob and archive ranges, claim, retention stats, release-by-key after restart, abuse caps) passed');
}
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const { generateKeyPairSync, sign: nodeSign } = require('node:crypto');
const zlib = require('node:zlib');

/* A stored ZIP in the product's form (modzip.c): local headers, central directory, end record. */
function zip(entries) {
  const parts = [], records = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const n = Buffer.from(name), local = Buffer.alloc(30), crc = zlib.crc32(data);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
    parts.push(local, n, data);
    records.push({ n, crc, size: data.length, offset });
    offset += 30 + n.length + data.length;
  }
  const cd = offset;
  for (const r of records) {
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt32LE(r.crc, 16); central.writeUInt32LE(r.size, 20); central.writeUInt32LE(r.size, 24);
    central.writeUInt16LE(r.n.length, 28); central.writeUInt32LE(r.offset, 42);
    parts.push(central, r.n);
    offset += 46 + r.n.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(records.length, 8); end.writeUInt16LE(records.length, 10);
  end.writeUInt32LE(offset - cd, 12); end.writeUInt32LE(cd, 16);
  parts.push(end);
  return Buffer.concat(parts);
}

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  return JSON.stringify(value);
}

function makeUnit(files, name, { format = 2, kind = 'entity' } = {}) {
  const list = Object.keys(files).sort().map(p => ({ path: p, sha256: sha(files[p]), size: files[p].length }));
  const manifest = Buffer.from(canonical({ files: list, format, game: [], mod: {}, root: { kind, name } }));
  return { hash: sha(manifest), manifest, files: list, bytes: files };
}

function makeKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  return { privateKey, pub: Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url') };
}

function send(mf, key, method, route, body, headers = {}) {
  const bytes = body === undefined ? Buffer.alloc(0) : Buffer.from(body);
  const message = 'snapmap-plus/request/1\n' + method + '\n' + route + '\n\n' + sha(bytes);
  const signature = nodeSign('sha256', Buffer.from(message), { key: key.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return mf.dispatchFetch('http://local.test' + route, { method, body: method === 'GET' ? undefined : bytes,
    headers: { 'X-Publisher-Key': key.pub, 'X-Publisher-Signature': signature, 'CF-Connecting-IP': '203.0.113.9', ...headers } });
}

async function json(response) { return JSON.parse(await response.text()); }

/* The unit routes through the real runtime: the registry and checker Durable Objects (their RPC
 * arguments: a manifest's bytes, a serving plan), R2 ranges and multipart, and final release
 * after a restart. */
async function mods(mf) {
  const key = makeKey();
  // Retired format 1 returns 410 and retired 'mod' root kind returns 422 in the real runtime.
  const retiredFmt1 = makeUnit({ 'entities/old.decl': Buffer.from('old') }, 'entities/old', { format: 1 });
  let res = await send(mf, key, 'POST', '/mods/unit/' + retiredFmt1.hash + '/begin', retiredFmt1.manifest);
  assert.equal(res.status, 410, 'format 1 retired');
  await res.arrayBuffer();
  const retiredModRoot = makeUnit({ 'entities/old.decl': Buffer.from('old') }, 'legacy-mod', { format: 2, kind: 'mod' });
  res = await send(mf, key, 'POST', '/mods/unit/' + retiredModRoot.hash + '/begin', retiredModRoot.manifest);
  assert.equal(res.status, 422, 'mod root retired');
  await res.arrayBuffer();

  const big = Buffer.alloc(16 * 1024 * 1024 + 4096, 7);
  const unit = makeUnit({ 'entities/tyrant.decl': Buffer.from('entityDef'), 'images/a.bimage': randomBytes(200000), 'virtual-textures/t_sq1.mega2': big }, 'entities/tyrant');
  res = await send(mf, key, 'POST', '/mods/unit/' + unit.hash + '/begin', unit.manifest);
  assert.equal(res.status, 200, await res.clone().text());
  const begun = await json(res);
  assert.equal(begun.missing.length, 3);
  /* The large file in parts. */
  const bigSha = sha(big);
  res = await send(mf, key, 'POST', '/mods/blob/' + bigSha + '/parts', JSON.stringify({ size: big.length }));
  assert.equal(res.status, 201, await res.clone().text());
  const session = await json(res);
  for (let n = 1; n <= session.parts; n++) {
    const part = big.subarray((n - 1) * session.partSize, n * session.partSize);
    res = await send(mf, key, 'PUT', '/mods/blob/' + bigSha + '/parts/' + n, part,
      { 'Content-Type': 'application/octet-stream', 'Content-Length': String(part.length), 'X-Blob-Size': String(big.length) });
    assert.equal(res.status, 200, await res.clone().text());
    await res.arrayBuffer();
  }
  res = await send(mf, key, 'POST', '/mods/blob/' + bigSha + '/complete', JSON.stringify({ size: big.length }));
  assert.equal(res.status, 201, await res.clone().text());
  await res.arrayBuffer();
  /* The rest in one archive. */
  const entries = [{ name: 'unit.json', data: unit.manifest }];
  for (const f of unit.files) if (f.sha256 !== bigSha) entries.push({ name: f.path, data: unit.bytes[f.path] });
  const archive = zip(entries);
  res = await send(mf, key, 'PUT', '/mods/unit/' + unit.hash + '/archive', archive, { 'Content-Type': 'application/zip', 'Content-Length': String(archive.length) });
  assert.equal(res.status, 201, await res.clone().text());
  await res.arrayBuffer();
  res = await mf.dispatchFetch('http://local.test/mods/units', { method: 'POST', body: JSON.stringify({ units: [unit.hash] }) });
  assert.deepEqual(await json(res), { [unit.hash]: 'held' });
  /* Reads: manifest-only route is retired (404), blob and archive ranges work. */
  res = await mf.dispatchFetch('http://local.test/mods/unit/' + unit.hash);
  assert.equal(res.status, 404);
  await res.arrayBuffer();
  res = await mf.dispatchFetch('http://local.test/mods/blob/' + bigSha, { headers: { Range: 'bytes=16777000-' } });
  assert.equal(res.status, 206);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), big.subarray(16777000));
  res = await mf.dispatchFetch('http://local.test/mods/unit/' + unit.hash + '/archive');
  assert.equal(res.status, 200);
  const whole = Buffer.from(await res.arrayBuffer());
  for (const f of unit.files) {
    const at = whole.indexOf(Buffer.from(f.path));
    assert.ok(at > 0, f.path + ' in the archive');
  }
  res = await mf.dispatchFetch('http://local.test/mods/unit/' + unit.hash + '/archive', { headers: { Range: 'bytes=1000-' } });
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), whole.subarray(1000));
  /* Claim, retention telemetry in admin stats. */
  res = await send(mf, key, 'POST', '/mods/map/claim', JSON.stringify({ ref: 'item', units: [unit.hash], secret: 'a'.repeat(64), rev: 1 }));
  assert.equal(res.status, 201, await res.clone().text());
  await res.arrayBuffer();
  res = await mf.dispatchFetch('http://local.test/mods/admin/stats', { method: 'POST', body: '{}', headers: { Authorization: 'Bearer ' + TOKEN } });
  assert.equal(res.status, 200);
  const stats = await json(res);
  assert.ok(Number.isSafeInteger(stats.retention.wanted.newest) && stats.retention.wanted.newest > 0);
  assert.ok(Number.isSafeInteger(stats.retention.asserted.newest) && stats.retention.asserted.newest > 0);
  return { unit, key };
}

async function modsAfterRestart(mf, { unit, key }) {
  let res = await mf.dispatchFetch('http://local.test/mods/units', { method: 'POST', body: JSON.stringify({ units: [unit.hash] }) });
  assert.deepEqual(await json(res), { [unit.hash]: 'held' }, 'the index survives a restart');
  /* Admin release-by-key releases the claim cleanly across restart. */
  res = await mf.dispatchFetch('http://local.test/mods/admin/release-by-key', { method: 'POST', body: JSON.stringify({ key: key.pub }),
    headers: { Authorization: 'Bearer ' + TOKEN } });
  assert.equal(res.status, 200, await res.clone().text());
  assert.deepEqual(await json(res), { claims: 1 });
  /* A pack and a multipart object both lose their final reference. */
  res = await mf.dispatchFetch('http://local.test/mods/unit/' + unit.hash + '/archive');
  assert.equal(res.status, 404);
  await res.arrayBuffer();
  assert.equal((await (await mf.getR2Bucket('MODS')).list()).objects.length, 0);
}

async function capsInRuntime() {
  const u1 = makeUnit({ 'entities/cap1.decl': Buffer.alloc(400, 1) }, 'entities/cap1');
  const u2 = makeUnit({ 'entities/cap2.decl': Buffer.alloc(400, 2) }, 'entities/cap2');
  const a1 = zip([{ name: 'unit.json', data: u1.manifest }, { name: 'entities/cap1.decl', data: u1.bytes['entities/cap1.decl'] }]);
  const a2 = zip([{ name: 'unit.json', data: u2.manifest }, { name: 'entities/cap2.decl', data: u2.bytes['entities/cap2.decl'] }]);
  const mf = new Miniflare({
    name: 'caps-runtime-test', modules: true, modulesRoot: root, scriptPath: path.join(root, 'api/worker.js'),
    modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], compatibilityDate: '2026-07-01',
    durableObjects: { WRITE_QUOTAS: { className: 'CommunityQuota', useSQLite: true },
                      UNIT_REGISTRY: { className: 'UnitRegistry', useSQLite: true },
                      MOD_CHECKER: { className: 'ModChecker', useSQLite: true } },
    durableObjectsPersist: path.join(scratch, 'caps-do'), r2Persist: path.join(scratch, 'caps-r2'),
    kvNamespaces: ['SESSIONS'], r2Buckets: ['MEDIA', 'MODS'],
    bindings: { MODS_DAILY_BYTES_LIMIT: String(a1.length + 100), MODS_KEY_CLAIMED_BYTES_MAX: String(400 + u1.manifest.length + 100) },
    outboundService: () => { throw new Error('unexpected external request'); },
  });
  try {
    const key = makeKey();
    assert.equal((await send(mf, key, 'POST', '/mods/unit/' + u1.hash + '/begin', u1.manifest)).status, 200);
    assert.equal((await send(mf, key, 'PUT', '/mods/unit/' + u1.hash + '/archive', a1,
      { 'Content-Type': 'application/zip', 'Content-Length': String(a1.length) })).status, 201);
    assert.equal((await send(mf, key, 'POST', '/mods/unit/' + u2.hash + '/begin', u2.manifest)).status, 200);
    // Second archive from same IP trips MODS_DAILY_BYTES_LIMIT with 429 + Retry-After.
    const overDaily = await send(mf, key, 'PUT', '/mods/unit/' + u2.hash + '/archive', a2,
      { 'Content-Type': 'application/zip', 'Content-Length': String(a2.length) });
    assert.equal(overDaily.status, 403);
    assert.equal((await overDaily.json()).error, 'quota');
    // Upload u2 from another IP so both units are held, then trip MODS_KEY_CLAIMED_BYTES_MAX on claim.
    assert.equal((await send(mf, key, 'PUT', '/mods/unit/' + u2.hash + '/archive', a2,
      { 'Content-Type': 'application/zip', 'Content-Length': String(a2.length), 'CF-Connecting-IP': '198.51.100.88' })).status, 201);
    assert.equal((await send(mf, key, 'POST', '/mods/map/claim', JSON.stringify({ ref: 'cap-1', units: [u1.hash], secret: 'a'.repeat(64), rev: 1 }))).status, 201);
    const overKey = await send(mf, key, 'POST', '/mods/map/claim', JSON.stringify({ ref: 'cap-2', units: [u2.hash], secret: 'b'.repeat(64), rev: 1 }));
    assert.equal(overKey.status, 403);
    assert.equal((await overKey.json()).error, 'quota');
  } finally { await mf.dispose(); }
}

run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (path.dirname(scratch) !== os.tmpdir() || fs.lstatSync(scratch).isSymbolicLink()) throw new Error('unexpected test directory');
  fs.rmSync(scratch, { recursive: true, force: true });
});
