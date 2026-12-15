import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { test } from 'node:test';
import { Miniflare } from 'miniflare';
import { key, makeUnit, sha, signedHeaders, uploadUnit } from './workshop_client.mjs';
import { createS3Mock } from './transfer_s3.mjs';
import { s3Signer } from '../api/mods_s3.js';
import { SLICE } from '../api/mods_transport.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const signer = key();
const token = randomBytes(32).toString('hex');
const raw = Buffer.from('shared file');
const asset = Buffer.from('animation'.repeat(4096));
// Standard level-1 Zstandard frame, kept as hex for Node versions before node:zlib zstd.
const compressed = Buffer.from('28b52ffd60008f8d000048616e696d6174696f6e0100f40feae508', 'hex');
const unit = (name, files) => makeUnit(files, { kind: 'entity', name });
const a = unit('a', { 'entities/shared.decl': raw, 'animations/a.bmd6anim': asset });
const b = unit('b', { 'animations/b.bmd6anim': asset });

function pack(entries) {
  const data = Buffer.concat(entries.map(([bytes, stored]) => stored || bytes));
  const part = { size: data.length, sha256: sha(data) };
  let offset = 0;
  return { data, layout: { ...part, parts: [part], entries: entries.map(([bytes, stored]) => {
    const e = { raw_size: bytes.length, raw_sha256: sha(bytes), stored_sha256: sha(stored || bytes),
      stored_size: (stored || bytes).length, codec: stored ? 'zstd' : 'raw', offset };
    offset += e.stored_size;
    return e;
  }) } };
}

async function store(t, direct, extra = {}) {
  let mf;
  const bindings = { MODS_ADMIN_TOKEN: token, MODS_TRANSFER_KEY: token, LOCAL_DEVELOPMENT: '1', ...extra };
  if (direct) {
    const mock = await createS3Mock({ accessKeyId: 'test', secretAccessKey: token, getBucket: () => mf.getR2Bucket('MODS') });
    t.after(mock.close);
    Object.assign(bindings, { R2_ACCOUNT_ID: 'account', R2_ACCESS_KEY_ID: 'test', R2_SECRET_ACCESS_KEY: token, R2_S3_ENDPOINT: mock.url });
    const sign = await s3Signer(bindings);
    assert.equal((await fetch(await sign('HEAD'), { method: 'HEAD' })).status, 200);
  }
  mf = new Miniflare({
    name: 'transfer-test', modules: true, modulesRoot: root, scriptPath: path.join(root, 'api/worker.js'),
    modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], compatibilityDate: '2026-07-01',
    durableObjects: { UNIT_REGISTRY: { className: 'UnitRegistry', useSQLite: true },
      WRITE_QUOTAS: { className: 'CommunityQuota', useSQLite: true } },
    r2Buckets: ['MODS'], bindings, outboundService: () => { throw Error('Unexpected network access'); }
  });
  t.after(() => mf.dispose());
  const origin = (await mf.ready).origin;
  const request = (path, init) => fetch(origin + path, init);
  async function post(path, args, status = 200) {
    const body = JSON.stringify(args);
    const res = await request(path, { method: 'POST', body, headers: signedHeaders(signer, 'POST', path, body) });
    const text = await res.text();
    assert.equal(res.status, status, path + ': ' + text.slice(0, 300));
    if (text) return JSON.parse(text);
  }
  const begin = (units, status) => post('/mods/upload-plan', { units: units.map(u => ({ hash: u.hash, manifest: u.manifest.toString() })) }, status);
  const plan = (id, objects, status) => post('/mods/upload-plan', { plan: id, objects }, status);
  const commit = (id, receipts, status) => post('/mods/upload-commit', { plan: id, receipts }, status);
  const download = (units, exclude) => post('/mods/download-plan', { units: units.map(u => u.hash), exclude });
  async function admin(route, body = {}) {
    const r = await request('/mods/admin/' + route, { method: 'POST', body: JSON.stringify(body), headers: { Authorization: 'Bearer ' + token } });
    assert.equal(r.status, 200);
    return r.json();
  }
  return { post, request, begin, plan, commit, download, admin, bucket: await mf.getR2Bucket('MODS') };
}
async function put(target, body, status = 200) {
  const checksum = Buffer.from(target.sha256, 'hex').toString('base64');
  const r = await fetch(target.url, { method: 'PUT', body, headers: { 'x-amz-checksum-sha256': checksum } });
  const text = await r.text();
  assert.equal(r.status, status, text);
  return { etag: r.headers.get('etag')?.replaceAll('"', ''), receipt: r.headers.get('x-transfer-receipt') || '' };
}
function slice(r, offset = r.offset) {
  return fetch(r.url, { headers: { Range: 'bytes=' + offset + '-' + (r.offset + r.size - 1) } });
}
async function bytes(r, status = 200) {
  assert.equal(r.status, status);
  return Buffer.from(await r.arrayBuffer());
}

for (const direct of [false, true]) {
  const mode = direct ? 'direct' : 'ticket';
  test(mode + ' verifies frames, deduplicates units, coalesces, serves old clients, compacts and reaps', async t => {
    const s = await store(t, direct);
    const { plan, missing } = await s.begin([a, b]);
    assert.deepEqual(missing.sort(), [sha(raw), sha(asset)].sort());
    const p = pack([[raw], [asset, compressed]]);
    await s.plan(plan, [{ ...p.layout, entries: p.layout.entries.slice(1) }], 422);
    const { puts } = await s.plan(plan, [p.layout]);
    assert.equal(puts.length, 1);
    await put(puts[0], Buffer.alloc(p.data.length), direct ? 400 : 422);
    const tampered = puts[0].url.replace(/.(.{5})$/, (text, tail) => (text[0] === 'a' ? 'b' : 'a') + tail);
    await put({ ...puts[0], url: tampered }, p.data, 403);
    const receipt = await put(puts[0], p.data);
    if (!direct) await s.commit(plan, [{ ...receipt, receipt: 'bad' }], 422);
    assert.equal((await s.commit(plan, [receipt])).held, true);
    assert.equal((await s.commit(plan, [receipt])).held, true);
    const { units, ranges } = await s.download([a, b, b]);
    assert.deepEqual(units.map(u => u.manifest), [a, b].map(u => u.manifest.toString()));
    assert.equal(ranges.length, 1);
    assert.equal(ranges[0].entries.length, 2);
    assert.deepEqual(await bytes(await slice(ranges[0]), 206), p.data);
    assert.equal((await slice(ranges[0], 1)).status, direct ? 403 : 416);
    const [filtered] = (await s.download([a, b], [sha(raw)])).ranges;
    assert.deepEqual(await bytes(await slice(filtered), 206), compressed);
    const zip = await bytes(await s.request('/mods/unit/' + a.hash + '/archive'));
    const start = zip.indexOf(asset);
    assert.ok(start > 0 && zip.includes(raw));
    const header = { Range: 'bytes=' + (start + 8) + '-' + (start + 902) };
    const part = await s.request('/mods/unit/' + a.hash + '/archive', { headers: header });
    assert.deepEqual(await bytes(part, 206), asset.subarray(8, 903));
    const blob = await s.request('/mods/blob/' + sha(asset), { headers: { Range: 'bytes=12-500' } });
    assert.deepEqual(await bytes(blob, 206), asset.subarray(12, 501));
    for (const [ref, u] of [['first', a], ['second', b]]) {
      await s.post('/mods/map/claim', { ref, secret: sha(ref), rev: 1, units: [u.hash] }, 201);
    }
    const release = ref => s.post('/mods/map/release', { ref, secret: sha(ref), rev: 2 }, 204);
    await release('first');
    const [live] = (await s.download([b])).ranges;
    assert.notEqual(live.object, ranges[0].object);
    assert.equal(live.offset, 0);
    assert.deepEqual(await bytes(await slice(live), 206), compressed);
    await release('second');
    const stats = await s.admin('stats');
    assert.equal(stats.packs, 0);
    assert.equal(stats.blobs, 0);
    assert.equal(stats.deadLater, 1);
    assert.equal(await s.bucket.head(live.object), null);
  });
  test(mode + ' multipart receipts and striped reads' + (direct ? '' : ' with an edge hit above 500 MiB'), async t => {
    const s = await store(t, direct);
    const chunk = Buffer.alloc(SLICE, 27);
    const count = direct ? 1 : 16;
    const last = Buffer.from('end');
    const h = createHash('sha256');
    for (let i = 0; i < count; i++) h.update(chunk);
    const hash = h.update(last).digest('hex');
    const size = chunk.length * count + last.length;
    const manifest = JSON.stringify({ format: 2, game: [], mod: {}, root: { kind: 'asset', name: 'vt' },
      files: [{ path: 'virtual-textures/atlas.mega2', sha256: hash, size }] });
    const u = { hash: sha(manifest), manifest };
    const { plan } = await s.begin([u]);
    const parts = Array(count).fill({ size: chunk.length, sha256: sha(chunk) }).concat({ size: last.length, sha256: sha(last) });
    const { puts } = await s.plan(plan, [{ size, sha256: hash, parts, entries: [{ raw_sha256: hash, raw_size: size,
      stored_size: size, stored_sha256: hash, codec: 'raw', offset: 0 }] }]);
    const receipts = [];
    for (const [i, target] of puts.entries()) receipts.push(await put(target, i === count ? last : chunk));
    await s.commit(plan, receipts);
    const ranges = (await s.download([u])).ranges;
    assert.equal(ranges.length, count + 1);
    assert.deepEqual(ranges.map(r => r.sha256), parts.map(p => p.sha256));
    if (direct) {
      // An old ZIP needs a CRC even when the publisher supplied only part hashes.
      const zip = await bytes(await s.request('/mods/unit/' + u.hash + '/archive'));
      const at = zip.indexOf(Buffer.from('virtual-textures/atlas.mega2'));
      const name = Buffer.from('virtual-textures/atlas.mega2');
      const start = zip.indexOf(name, at + 1) + name.length;
      assert.equal(sha(zip.subarray(start, start + size)), hash);
    }
    assert.deepEqual(await bytes(await slice(ranges[0]), 206), chunk);
    assert.deepEqual(await bytes(await slice(ranges.at(-1)), 206), last);
    if (!direct) {
      const result = await slice(ranges.at(-1));
      assert.match(result.headers.get('Cache-Control'), /immutable/);
      assert.equal(result.headers.get('X-Transfer-Cache'), 'hit');
      assert.deepEqual(await bytes(result, 206), last);
    }
  });
}

test('a large compressed member has seekable independent frames and a checked frame table', async t => {
  const s = await store(t, false);
  // Two 16 MiB single-segment frames made from 128 KiB run-length blocks.
  function constant(value) {
    const frame = Buffer.alloc(9 + 128 * 4);
    frame.set([0x28, 0xb5, 0x2f, 0xfd, 0xa0, 0, 0, 0, 1]);
    for (let i = 0; i < 128; i++) frame.set([2 + Number(i === 127), 0, 16, value], 9 + i * 4);
    return frame;
  }
  const n = SLICE / 2;
  const data = Buffer.alloc(SLICE, 42);
  data.fill(9, n);
  const u = unit('frames', { 'animations/frames.bmd6anim': data });
  const { plan } = await s.begin([u]);
  const frames = [constant(42), constant(9)];
  const p = pack([[data, Buffer.concat(frames)]]);
  const e = p.layout.entries[0];
  e.frames = frames.map(f => ({ raw_size: n, stored_size: f.length, stored_sha256: sha(f) }));
  e.frames[0].raw_size--;
  await s.plan(plan, [p.layout], 422);
  e.frames[0].raw_size++;
  const { puts } = await s.plan(plan, [p.layout]);
  await s.commit(plan, [await put(puts[0], p.data)]);
  const { ranges } = await s.download([u]);
  assert.equal(ranges.length, 2);
  for (const [i, r] of ranges.entries()) {
    assert.equal(r.entries[0].raw_offset, i * n);
    assert.equal(r.entries[0].frame_size, n);
    assert.deepEqual(await bytes(await slice(r), 206), frames[i]);
  }
  const read = await s.request('/mods/blob/' + sha(data), { headers: { Range: 'bytes=' + (n - 8) + '-' + (n + 8) } });
  assert.deepEqual(await bytes(read, 206), data.subarray(n - 8, n + 9));
});

test('legacy ZIP packs, excludes, zero-byte files and signed moderation share the registry', async t => {
  const s = await store(t, false, { MODS_TRANSFER_KEY: '' });
  await uploadUnit(s.request, signer, a);
  const { ranges } = await (await s.request('/mods/unit/' + a.hash + '/download-plan')).json();
  assert.equal(ranges.length, 1);
  const content = await bytes(await slice(ranges[0]), 206);
  for (const e of ranges[0].entries) {
    assert.equal(e.codec, 'raw');
    const start = e.offset - ranges[0].offset;
    assert.equal(sha(content.subarray(start, start + e.raw_size)), e.raw_sha256);
  }
  const held = await s.begin([a, b]);
  assert.deepEqual(held.missing, []);
  await s.commit(held.plan, []);
  const empty = Buffer.alloc(0), p = pack([[empty]]);
  const z = unit('empty', { 'entities/empty.decl': empty });
  const { plan } = await s.begin([z]);
  const { puts } = await s.plan(plan, [p.layout]);
  const receipt = await put(puts[0], empty);
  await s.commit(plan, [receipt]);
  assert.equal((await s.download([z])).units[0].state, 'held');
  assert.deepEqual(await bytes(await s.request('/mods/blob/' + sha(empty))), empty);
  const blocked = unit('blocked', { 'entities/p.decl': raw });
  const pending = await s.begin([blocked]);
  await s.admin('block', { unit: blocked.hash, reason: 'test' });
  await s.commit(pending.plan, [], 451);
  await s.begin([blocked], 451);
  assert.equal((await s.download([blocked])).units[0].state, 'removed');
  assert.equal((await s.request('/mods/unit/' + blocked.hash + '/download-plan')).status, 451);
});

test('a transfer lease covers a concurrent last release, including a deduplicated plan', async t => {
  const s = await store(t, false);
  const ref = 'old', secret = sha(ref);
  await uploadUnit(s.request, signer, a);
  await s.post('/mods/map/claim', { ref, secret, units: [a.hash], rev: 1 }, 201);
  const held = await s.begin([a]);
  await s.post('/mods/map/release', { ref, secret, rev: 2 }, 204);
  await s.commit(held.plan, []);
  assert.equal((await s.download([a])).units[0].state, 'held');
  await s.post('/mods/map/claim', { ref, secret, units: [a.hash], rev: 3 }, 200);
  await s.post('/mods/map/release', { ref, secret, rev: 4 }, 204);
  assert.equal((await s.admin('stats')).packs, 0);
});

test('only missing stored bytes spend the address quota and a retry reuses the same ticket', async t => {
  const s = await store(t, false, { MODS_DAILY_BYTES_LIMIT: String(compressed.length) });
  const offer = await s.begin([b]);
  const p = pack([[asset, compressed]]);
  const { puts } = await s.plan(offer.plan, [p.layout]);
  await put(puts[0], p.data);
  await s.commit(offer.plan, [await put(puts[0], p.data)]);
  const next = await s.begin([a]);
  assert.deepEqual(next.missing, [sha(raw)]);
  const refusal = await s.plan(next.plan, [pack([[raw]]).layout], 403);
  assert.equal(refusal.error, 'quota');
  assert.equal(refusal.claimedBytes, compressed.length);
});

test('a signed container cannot substitute another raw member or upload compiled Lua', async t => {
  const s = await store(t, false);
  const binary = Buffer.from([27, 76, 117, 97]);
  const wrong = Buffer.alloc(asset.length, 1);
  for (const [target, p] of [
    [unit('altered', { 'animations/b.bmd6anim': wrong }), pack([[wrong, compressed]])],
    [unit('script', { 'scripts/a.lua': binary }), pack([[binary]])]
  ]) {
    const { plan } = await s.begin([target]);
    const { puts } = await s.plan(plan, [p.layout]);
    await s.commit(plan, [await put(puts[0], p.data)], 422);
  }
  assert.equal((await s.admin('stats')).blobs, 0);
});
