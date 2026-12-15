import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import { Miniflare } from 'miniflare';
import { key, makeUnit, sha, signedHeaders, uploadUnit } from './workshop_client.mjs';
import { createS3Mock } from './transfer_s3.mjs';
import { s3Signer } from '../api/mods_s3.js';
import { SLICE } from '../api/mods_transport.js';
import { stripe, verifyTransfer } from '../api/mods_transfer.js';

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

test('a full slice keeps both frame hashes and a lone frame keeps its range hash', () => {
  const frames = [SLICE / 2, SLICE / 2, 41].map((stored_size, i) => ({
    stored_size, raw_size: stored_size + 1024, stored_sha256: sha('part' + i)
  }));
  const entry = { object: 'mixed', offset: 0, total: SLICE + 41, codec: 'spk1', frames };
  const [pair, single] = stripe([entry]);
  assert.equal(pair.size, SLICE);
  assert.equal('sha256' in pair, false);
  assert.deepEqual(pair.entries.map(e => e.stored_sha256), frames.slice(0, 2).map(f => f.stored_sha256));
  assert.equal(single.offset, SLICE);
  assert.equal(single.sha256, frames[2].stored_sha256);
  assert.equal(single.entries[0].raw_offset, SLICE + 2048);
  const other = { ...entry, offset: SLICE + 42, frames: [frames[2]], codec: 'zstd' };
  assert.equal(stripe([entry, other]).length, 3, 'never bridge a gap');
  assert.equal(stripe([entry, { ...other, offset: SLICE + 41, object: 'other' }]).length, 3);
  const together = stripe([entry, { ...other, offset: SLICE + 41 }]);
  assert.equal(together.length, 2);
  assert.deepEqual(together[1].entries.map(e => e.codec), ['spk1', 'zstd']);
  assert.equal('sha256' in together[1], false);
});

function pack(entries) {
  const data = Buffer.concat(entries.map(([bytes, stored]) => stored || bytes));
  const part = { size: data.length, sha256: sha(data) };
  let offset = 0;
  const parts = [];
  for (let start = 0; start < data.length || start === 0; start += SLICE) {
    const slice = data.subarray(start, start + SLICE);
    parts.push({ size: slice.length, sha256: sha(slice) });
  }
  return { data, layout: { ...part, parts, entries: entries.map(([bytes, stored, codec = stored ? 'zstd' : 'raw']) => {
    const e = { raw_size: bytes.length, raw_sha256: sha(bytes), stored_sha256: sha(stored || bytes),
      stored_size: (stored || bytes).length, codec, offset };
    offset += e.stored_size;
    return e;
  }) } };
}

// The Worker checks SPK1 framing and transport integrity. The opaque payload
// is deliberately arbitrary here so these tests cannot depend on its decoder.
function snapFrame(rawSize, storedSize, fill = 71) {
  const frame = Buffer.alloc(storedSize, fill);
  frame.write('SPK1');
  frame.writeUInt8(1, 4);
  frame.writeUInt8(1, 5);
  frame.writeUInt16LE(0, 6);
  frame.writeBigUInt64LE(BigInt(rawSize), 8);
  frame.writeBigUInt64LE(BigInt(storedSize - 32), 16);
  frame.writeUInt16LE(1, 24);
  frame.writeUInt16LE(8, 26);
  sealSnapHeader(frame);
  return frame;
}

function sealSnapHeader(frame) {
  frame.writeUInt32LE(crc32(frame.subarray(0, 28)), 28);
}

function setFrameTable(entry, frames, rawSizes) {
  entry.frames = frames.map((f, i) => ({ raw_size: rawSizes[i], stored_size: f.length, stored_sha256: sha(f) }));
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
  // Single-segment frames made from 128 KiB run-length blocks.
  function constant(value, count) {
    const frame = Buffer.alloc(9 + count * 4);
    frame.set([0x28, 0xb5, 0x2f, 0xfd, 0xa0]);
    frame.writeUInt32LE(count * 128 * 1024, 5);
    for (let i = 0; i < count; i++) frame.set([2 + Number(i === count - 1), 0, 16, value], 9 + i * 4);
    return frame;
  }
  const n = SLICE / 2;
  const rawSizes = [n, n / 2];
  const data = Buffer.alloc(rawSizes[0] + rawSizes[1], 42);
  data.fill(9, n);
  const u = unit('frames', { 'animations/frames.bmd6anim': data });
  const { plan } = await s.begin([u]);
  const frames = [constant(42, 128), constant(9, 64)];
  const p = pack([[data, Buffer.concat(frames)]]);
  const e = p.layout.entries[0];
  setFrameTable(e, frames, rawSizes);
  e.frames[0].raw_size--;
  await s.plan(plan, [p.layout], 422);
  e.frames[0].raw_size++;
  const { puts } = await s.plan(plan, [p.layout]);
  await s.commit(plan, [await put(puts[0], p.data)]);
  const { ranges } = await s.download([u]);
  assert.equal(ranges.length, 1);
  assert.equal(ranges[0].sha256, undefined);
  assert.deepEqual(await bytes(await slice(ranges[0]), 206), p.data);
  assert.deepEqual(ranges[0].entries.map(e => e.stored_sha256), frames.map(f => sha(f)));
  assert.deepEqual(ranges[0].entries.map(e => e.raw_offset), [0, n]);
  assert.deepEqual(ranges[0].entries.map(e => e.frame_size), rawSizes);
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

const newer = 'This mod requires a newer Snapmap+. Run the installer to update.';
const noScript = 'Scripts cannot use SnapPack compression.';

test('SnapPack packed frames stay seekable and survive mixed-codec shared-pack compaction', async t => {
  const s = await store(t, false);
  const data = Buffer.alloc(4400, 19), small = Buffer.alloc(250, 22);
  const rawSizes = [1900, 2500];
  const frames = [snapFrame(rawSizes[0], 103, 2), snapFrame(rawSizes[1], 84, 3)];
  const implicit = snapFrame(small.length, 56);
  const dead = Buffer.from('release this member');
  // Seventeen disjoint surviving spans exercise compactPackStream's one-pass
  // path, beyond the range copier's sixteen-span threshold.
  const slack = Array.from({ length: 17 }, (_, i) => Buffer.from('slack ' + i));
  const kept = Array.from({ length: 17 }, (_, i) => Buffer.from('retained ' + i));
  const files = (prefix, contents) => Object.fromEntries(contents.map((data, i) => ['entities/' + prefix + i + '.decl', data]));
  const removed = unit('obsolete', { 'entities/gone.decl': dead, ...files('slack-', slack) });
  const live = unit('survivor', {
    'virtual-textures/framed.mega2': data, 'virtual-textures/unindexed.mega2': small,
    'entities/shared.decl': raw, 'animations/a.bmd6anim': asset, ...files('retained-', kept)
  });
  const p = pack([[dead], [data, Buffer.concat(frames), 'spk1'], [raw], [asset, compressed], [small, implicit, 'spk1'],
    ...slack.flatMap((bytes, i) => [[bytes], [kept[i]]])]);
  const e = p.layout.entries[1];
  setFrameTable(e, frames, rawSizes);
  const { plan } = await s.begin([removed, live]);
  for (const [field, value] of [['raw_size', 0], ['raw_size', SLICE + 1], ['raw_size', rawSizes[0] - 1],
    ['stored_size', SLICE + 1], ['stored_size', frames[0].length - 1]]) {
    const before = e.frames[0][field];
    e.frames[0][field] = value;
    await s.plan(plan, [p.layout], 422);
    e.frames[0][field] = before;
  }
  const { puts } = await s.plan(plan, [p.layout]);
  assert.equal(puts.length, 1);
  const receipt = await put(puts[0], p.data);
  assert.equal((await s.commit(plan, [receipt])).held, true);
  assert.equal((await s.commit(plan, [receipt])).held, true);

  async function checkRanges(base, compacted) {
    const { ranges } = await s.download([live]);
    const [r] = ranges;
    assert.equal(r.offset, base);
    assert.equal(r.sha256, undefined);
    for (const [i, frame] of frames.entries()) {
      assert.equal(r.entries[i].stored_sha256, sha(frame));
      assert.equal(r.entries[i].offset, base + (i ? frames[0].length : 0));
      assert.equal(r.entries[i].codec, 'spk1');
      assert.equal(r.entries[i].raw_offset, i === 0 ? 0 : rawSizes[0]);
      assert.equal(r.entries[i].frame_size, rawSizes[i]);
    }
    assert.deepEqual(r.entries.slice(2, 5).map(e => e.codec), ['raw', 'zstd', 'spk1']);
    assert.deepEqual(await bytes(await slice(r), 206), Buffer.concat([...frames, raw, compressed, implicit, ...(compacted ? kept : [])]));
    return ranges[0].object;
  }

  const archivePath = '/mods/unit/' + live.hash + '/archive';
  for (const path of [archivePath, '/mods/blob/' + sha(data)]) {
    const r = await s.request(path);
    assert.equal(r.status, 409);
    assert.deepEqual(await r.json(), { error: newer });
  }
  // A legacy client that owns both SnapPack members can still request only
  // the raw and Zstandard entries. The mask follows canonical path order.
  const list = JSON.parse(live.manifest).files;
  const mask = Buffer.alloc(Math.ceil(list.length / 8));
  for (const [i, f] of list.entries()) {
    if (f.sha256 === sha(raw) || f.sha256 === sha(asset)) mask[i >> 3] |= 1 << (i & 7);
  }
  const archive = await bytes(await s.request(archivePath + '?want=' + mask.toString('base64url')));
  assert.ok(archive.includes(raw) && archive.includes(asset));
  assert.ok(!archive.includes(frames[0]));
  const old = await checkRanges(dead.length);
  for (const [ref, u] of [['obsolete', removed], ['survivor', live]]) {
    await s.post('/mods/map/claim', { ref, secret: sha(ref), rev: 1, units: [u.hash] }, 201);
  }
  await s.post('/mods/map/release', { ref: 'obsolete', secret: sha('obsolete'), rev: 2 }, 204);
  const compacted = await checkRanges(0, true);
  assert.notEqual(compacted, old);
  assert.deepEqual(Buffer.from(await (await s.bucket.get(compacted)).arrayBuffer()),
    Buffer.concat([...frames, raw, compressed, implicit, ...kept]));
  assert.ok(await s.bucket.head(old), 'the original pack remains during its drain window');
});

test('SnapPack checks packed headers, bounds and stored frame digests before indexing', async t => {
  const s = await store(t, false);
  const data = Buffer.alloc(256, 9);
  const u = unit('bad-frame', { 'virtual-textures/bad.mega2': data });
  const mutations = [
    ['magic', f => { f[0] ^= 1; }],
    ['version', f => { f[4]++; }],
    ['solid', f => { f[5] = 0; }],
    ['module', f => { f[5] = 6; }],
    ['flags', f => { f[6]++; }],
    ['raw size', f => { f.writeBigUInt64LE(257n, 8); }],
    ['huge raw size', f => { f.writeBigUInt64LE(1n << 63n, 8); }],
    ['payload size', f => { f.writeBigUInt64LE(999n, 16); }],
    ['stream count', f => { f.writeUInt16LE(0, 24); }],
    ['metadata size', f => { f.writeUInt16LE(33, 26); }]
  ];
  const valid = snapFrame(data.length, 64);
  const cases = mutations.map(([name, mutate]) => {
    const frame = Buffer.from(valid);
    mutate(frame);
    sealSnapHeader(frame);
    return [name, frame];
  });
  const badCRC = Buffer.from(valid);
  badCRC[28] ^= 1;
  cases.push(['crc', badCRC], ['short header', valid.subarray(0, 31)], ['short payload', valid.subarray(0, -1)]);
  for (const [name, frame] of cases) {
    const { plan } = await s.begin([u]);
    const p = pack([[data, frame, 'spk1']]);
    const { puts } = await s.plan(plan, [p.layout]);
    const refusal = await s.commit(plan, [await put(puts[0], p.data)], 422);
    assert.match(refusal.error, /SnapPack frame has (an invalid|a truncated) header/, name);
  }
  const second = snapFrame(156, 42);
  const first = snapFrame(100, 44);
  const p = pack([[data, Buffer.concat([first, second]), 'spk1']]);
  setFrameTable(p.layout.entries[0], [first, second], [100, 156]);
  p.layout.entries[0].frames[1].stored_sha256 = sha('incorrect frame digest');
  const { plan } = await s.begin([u]);
  const { puts } = await s.plan(plan, [p.layout]);
  const refusal = await s.commit(plan, [await put(puts[0], p.data)], 422);
  assert.match(refusal.error, /frame has the wrong SHA-256/);
  assert.equal((await s.admin('stats')).blobs, 0);
});

test('long page sequences expose the header and compact suffix without reordering the plan', () => {
  const frames = Array.from({ length: 15 }, (_, i) => ({
    raw_size: i < 12 ? 2 << 20 : 20 << 20, stored_size: i < 12 ? 1500000 : 4096, stored_sha256: sha(String(i))
  }));
  const entry = { object: 'board', offset: 0, codec: 'spk1', frames,
    stored_size: frames.reduce((n, f) => n + f.stored_size, 0) };
  const ranges = stripe([entry]);
  assert.deepEqual(ranges.map(r => r.entries.length), [1, 5, 5, 1, 3]);
  assert.equal(ranges[0].sha256, frames[0].stored_sha256);
  assert.equal(ranges.at(-1).offset, 18000000);
  assert.equal(ranges.at(-1).size, 12288);
  assert.deepEqual(ranges.flatMap(r => r.entries.map(e => e.stored_sha256)), frames.map(f => f.stored_sha256));
  assert.equal(stripe([{ ...entry, codec: 'zstd' }]).length, 1);
});

test('MEGA2 tail coalesces by stored bytes while raw offsets cover several slices', async t => {
  const s = await store(t);
  const rawSizes = [2 << 20, SLICE, 20 << 20, 16 << 20];
  const data = Buffer.alloc(rawSizes.reduce((a, b) => a + b), 17);
  const u = unit('pyramid', { 'virtual-textures/board.mega2': data });
  const frames = rawSizes.map((raw, i) => {
    const frame = snapFrame(raw, [200000, 96, 96, 4096][i]);
    frame[5] = 1;
    if (i) frame.writeUInt32LE(i === 3 ? 10 : 8, 40);
    sealSnapHeader(frame);
    return frame;
  });
  const p = pack([[data, Buffer.concat(frames), 'spk1']]);
  setFrameTable(p.layout.entries[0], frames, rawSizes);
  const { plan } = await s.begin([u]);
  const { puts } = await s.plan(plan, [p.layout]);
  await s.commit(plan, [await put(puts[0], p.data)]);
  const { ranges } = await s.download([u]);
  assert.equal(ranges.length, 1);
  assert.deepEqual(ranges[0].entries.map(e => e.raw_offset), [0, 2 << 20, 34 << 20, 54 << 20]);
  assert.deepEqual(ranges[0].entries.map(e => e.frame_size), rawSizes);
  assert.deepEqual(ranges[0].entries.map(e => e.stored_sha256), frames.map(f => sha(f)));
  assert.deepEqual(await bytes(await slice(ranges[0]), 206), p.data);
});

for (const direct of [false, true]) {
  test((direct ? 'direct' : 'ticket') + ' SnapPack multipart checks headers across PUT parts and retries', async t => {
    const s = await store(t, direct);
    const rawSizes = [SLICE / 2, SLICE / 2, 1024, 1024];
    const data = Buffer.alloc(SLICE + 2048, 32);
    const frames = [snapFrame(rawSizes[0], SLICE / 2 - 4), snapFrame(rawSizes[1], SLICE / 2 - 8),
      snapFrame(1024, 70, 81), snapFrame(1024, 60)];
    for (const [i, frame] of frames.entries()) {
      frame[5] = i + 2;
      sealSnapHeader(frame);
    }
    const u = unit('multipart-vt', { 'virtual-textures/multipart.mega2': data });
    const p = pack([[data, Buffer.concat(frames), 'spk1']]);
    const e = p.layout.entries[0];
    const { plan } = await s.begin([u]);
    await s.plan(plan, [p.layout], 422);
    setFrameTable(e, frames, rawSizes);
    const { puts } = await s.plan(plan, [p.layout]);
    assert.deepEqual(puts.map(p => p.size), [SLICE, 118]);
    const tail = p.data.subarray(SLICE);
    await put(puts[1], Buffer.alloc(tail.length), direct ? 400 : 422);
    const receipts = [await put(puts[0], p.data.subarray(0, SLICE)), await put(puts[1], tail)];
    await s.commit(plan, receipts.slice().reverse(), direct ? 503 : 422);
    assert.equal((await s.commit(plan, receipts)).held, true);
    assert.equal((await s.commit(plan, receipts)).held, true);
    const { ranges } = await s.download([u]);
    assert.deepEqual(ranges.map(r => r.offset), [0, SLICE - 12]);
    assert.deepEqual(ranges.map(r => r.size), [SLICE - 12, 130]);
    assert.ok(ranges.every(r => !r.sha256 && r.entries.length === 2));
    const entries = ranges.flatMap(r => r.entries);
    assert.deepEqual(entries.map(e => e.raw_offset), [0, SLICE / 2, SLICE, SLICE + 1024]);
    assert.deepEqual(entries.map(e => e.frame_size), rawSizes);
    assert.deepEqual(entries.map(e => e.stored_sha256), frames.map(f => sha(f)));
    for (const r of ranges) assert.equal(sha(await bytes(await slice(r), 206)), sha(p.data.subarray(r.offset, r.offset + r.size)));
    const retry = await slice(ranges[1]);
    if (!direct) assert.equal(retry.headers.get('X-Transfer-Cache'), 'hit');
    assert.deepEqual(await bytes(retry, 206), Buffer.concat(frames.slice(2)));
  });
}

test('multipart SnapPack commit only reads 32 bytes per frame and can retry a sealed object', async () => {
  const frames = [snapFrame(SLICE, 72), snapFrame(100, 48)];
  const spans = [0, SLICE - 12];
  const object = 'multipart';
  const entry = { offset: 0, raw_sha256: sha('decoded'), raw_size: SLICE + 100, codec: 'spk1',
    stored_size: spans[1] + frames[1].length, stored_sha256: sha('stored') };
  frames[0].writeBigUInt64LE(BigInt(spans[1] - 32), 16);
  sealSnapHeader(frames[0]);
  setFrameTable(entry, frames, [SLICE, 100]);
  entry.frames[0].stored_size = spans[1];
  const parts = [{ size: SLICE, sha256: sha('part one') }, { size: entry.stored_size - SLICE, sha256: sha('part two') }];
  const batch = { direct: true, scripts: [], objects: [{ object, uploadId: 'upload', entries: [entry], parts, size: entry.stored_size }] };
  const receipts = [{ etag: 'one' }, { etag: 'two' }];
  const reads = [];
  let completeCalls = 0, heads = 0;
  const env = { MODS: {
    resumeMultipartUpload(key, id) {
      assert.equal(key, object);
      assert.equal(id, 'upload');
      return { complete: async parts => {
        assert.deepEqual(parts, [{ partNumber: 1, etag: 'one' }, { partNumber: 2, etag: 'two' }]);
        if (completeCalls++ > 0) throw Error('already completed');
        return { size: entry.stored_size };
      } };
    },
    async head(key) {
      assert.equal(key, object);
      heads++;
      return { size: entry.stored_size };
    },
    async get(key, { range }) {
      assert.equal(key, object);
      assert.equal(range.length, 32);
      assert.ok(spans.includes(range.offset));
      reads.push(range.offset);
      const frame = frames[spans.indexOf(range.offset)];
      return { async arrayBuffer() { return Uint8Array.from(frame.subarray(0, 32)).buffer; } };
    }
  } };
  const [index] = await verifyTransfer(env, batch, receipts, {});
  assert.equal(index.blobs[0].crc, -1);
  assert.deepEqual(JSON.parse(index.blobs[0].frames), entry.frames);
  assert.deepEqual(JSON.parse(index.blobs[0].part_sha256), parts.map(p => p.sha256));
  assert.deepEqual(await verifyTransfer(env, batch, receipts, {}), [index]);
  assert.equal(heads, 1);
  frames[1][31] ^= 1;
  await assert.rejects(verifyTransfer(env, batch, receipts, {}), { status: 422, message: 'A SnapPack frame has an invalid header.' });
  assert.deepEqual(reads, [...spans, ...spans, ...spans]);
});

test('packed SnapPack checks a split header in one stream and rejects an early end', async () => {
  const data = Buffer.alloc(256, 73);
  const frame = snapFrame(data.length, 72);
  const p = pack([[raw], [data, frame, 'spk1']]);
  const object = { ...p.layout, object: 'pack' };
  const batch = { objects: [object], direct: true, scripts: [] };
  const receipts = [{ etag: 'uploaded' }];
  const header = object.entries[1].offset;
  let reads = 0, payload = p.data;
  const env = { MODS: {
    head: async () => ({ size: p.data.length, etag: 'uploaded' }),
    get: async (key, options) => {
      reads++;
      assert.equal(key, object.object);
      assert.equal(options, undefined);
      return { body: new ReadableStream({ start(controller) {
        for (const chunk of [payload.subarray(0, header + 5), payload.subarray(header + 5, header + 31), payload.subarray(header + 31)]) {
          controller.enqueue(chunk);
        }
        controller.close();
      } }) };
    }
  } };
  class StreamHash {
    hash = createHash('sha256');
    write(bytes) { this.hash.update(bytes); }
    end() { return this.hash.digest('hex'); }
  }
  const [indexed] = await verifyTransfer(env, batch, receipts, { StreamHash });
  assert.equal(indexed.blobs[1].crc, -1);
  assert.equal(reads, 1);
  const storedDigest = object.entries[1].stored_sha256;
  object.entries[1].stored_sha256 = sha('incorrect stored digest');
  await assert.rejects(verifyTransfer(env, batch, receipts, { StreamHash }), { status: 422, message: 'A stored file has the wrong SHA-256.' });
  object.entries[1].stored_sha256 = storedDigest;
  payload = payload.subarray(0, -1);
  await assert.rejects(verifyTransfer(env, batch, receipts, { StreamHash }), { status: 422, message: 'The pack ended inside a file.' });
  assert.equal(reads, 3);
});

test('SnapPack refuses Lua hashes in a batch, across pending batches and when reusing a stored asset', async t => {
  const s = await store(t, false);
  const data = Buffer.from('return 1\n'.repeat(64));
  const p = pack([[data, snapFrame(data.length, 64), 'spk1']]);
  const artwork = unit('artwork', { 'virtual-textures/alias.mega2': data });
  const script = unit('script', { 'scripts/alias.lua': data });
  const both = unit('both', { 'virtual-textures/alias.mega2': data, 'scripts/alias.lua': data });
  for (const units of [[both], [artwork, script]]) {
    const { plan } = await s.begin(units);
    assert.deepEqual(await s.plan(plan, [p.layout], 422), { error: noScript });
  }
  const { plan } = await s.begin([artwork]);
  const { puts } = await s.plan(plan, [p.layout]);
  assert.deepEqual(await s.commit(plan, [await put(puts[0], p.data)], 422), { error: noScript });
  assert.equal((await s.download([artwork, script])).units[0].state, 'missing');

  const otherData = Buffer.from('return 2\n'.repeat(64));
  const otherAsset = unit('stored', { 'virtual-textures/reuse.mega2': otherData });
  const otherScript = unit('reused-script', { 'scripts/reuse.lua': otherData });
  const otherPack = pack([[otherData, snapFrame(otherData.length, 64), 'spk1']]);
  const storedPlan = await s.begin([otherAsset]);
  const targets = await s.plan(storedPlan.plan, [otherPack.layout]);
  await s.commit(storedPlan.plan, [await put(targets.puts[0], otherPack.data)]);
  assert.deepEqual(await s.begin([otherScript], 422), { error: noScript });
  const scriptPath = '/mods/unit/' + otherScript.hash + '/begin';
  const legacy = await s.request(scriptPath, { method: 'POST', body: otherScript.manifest,
    headers: signedHeaders(signer, 'POST', scriptPath, otherScript.manifest) });
  assert.equal(legacy.status, 422);
  assert.deepEqual(await legacy.json(), { error: noScript });
  assert.deepEqual((await s.download([otherAsset, otherScript])).units.map(u => u.state), ['held', 'missing']);
});
