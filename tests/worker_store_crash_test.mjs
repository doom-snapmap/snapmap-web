/* Bounded crash enumeration. Every cut runs with an independent content identity on real workerd storage. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { test, before, after } from 'node:test';
import { Miniflare, Log, LogLevel } from 'miniflare';
import { key, makeUnit, sha, signedHeaders, uploadUnit } from './workshop_client.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const signer = key();
let mf, world, bucket;
async function request(route, options) {
  const response = await mf.dispatchFetch('http://local.test' + route, options);
  assert.notEqual(response.headers.get('x-invalid-delete'), 'true', 'S2: attempted deletion of a referenced R2 object');
  return response;
}
const inspect = () => request('/snapshot').then(r => r.json());
const caseId = () => randomBytes(16).toString('hex');

before(async () => {
  mf = new Miniflare({
    name: 'store-crash-test', modules: true, modulesRoot: root, scriptPath: path.join(root, 'tests/fixtures/store_crash_worker.js'),
    modulesRules: [{type: 'ESModule', include: ['**/*.js']}], compatibilityDate: '2026-07-01',
    durableObjects: {UNIT_REGISTRY: {className: 'InspectionRegistry', useSQLite: true}, WRITE_QUOTAS: {className: 'CommunityQuota', useSQLite: true}},
    r2Buckets: ['MODS'], d1Databases: ['WORLD'], log: new Log(LogLevel.ERROR),
    outboundService: () => { throw new Error('unexpected external request'); },
  });
  bucket = await mf.getR2Bucket('MODS');
  world = await mf.getD1Database('WORLD');
  await world.exec('CREATE TABLE journal (ref TEXT PRIMARY KEY, unit TEXT, item TEXT); CREATE TABLE item (id TEXT PRIMARY KEY, owner TEXT, unit TEXT)');
});
after(async () => mf?.dispose());

async function send(route, method, data, headers = {}) {
  const body = Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data));
  return request(route, {method, body, headers: signedHeaders(signer, method, route, body,
    {'Content-Type': 'application/json', 'Content-Length': String(body.length), ...headers})});
}
async function expect(response, statuses) {
  const text = await response.text();
  assert.ok(statuses.includes(response.status), response.status + ' ' + text);
  return text ? JSON.parse(text) : null;
}
async function cut(response) {
  await response.arrayBuffer();
  assert.equal(response.headers.get('x-cut-reached'), 'true', 'requested persistence boundary was not reached');
}
async function s2() {
  const snapshot = await inspect();
  const objects = new Set((await bucket.list()).objects.map(x => x.key));
  for (const key of snapshot.packs) assert.ok(objects.has(key), 'S2: missing named pack ' + key);
  for (const key of snapshot.uploads) assert.ok(!snapshot.packs.includes(key), 'pack still belongs to an upload');
}
const edges = (route, methods) => methods.flatMap(method => ['before', 'after'].map(side => [route, side + ' ' + method]));
const multipart = [
  ...edges('start', ['r2.createMultipartUpload', 'registry.openUpload']),
  ...edges('part', ['registry.touchUpload', 'multipart.uploadPart', 'registry.recordPart']),
  ...edges('complete', ['registry.touchUpload', 'multipart.complete', 'r2.get', 'registry.commitBlob']),
];

for (const [step, label] of multipart) {
  test('multipart ' + step + ' interrupted ' + label, async () => {
    const bytes = Buffer.from(caseId()), blob = sha(bytes);
    const unit = makeUnit({'entities/large.decl': bytes}, {kind:'entity', name:'large'});
    await expect(await send('/mods/unit/' + unit.hash + '/begin', 'POST', unit.manifest), [200]);
    const base = '/mods/blob/' + blob;
    const operations = {
      start: headers => send(base + '/parts', 'POST', {size: bytes.length}, headers),
      part: headers => send(base + '/parts/1', 'PUT', bytes, {'Content-Type':'application/octet-stream','X-Blob-Size':String(bytes.length), ...headers}),
      complete: headers => send(base + '/complete', 'POST', {size:bytes.length}, headers),
    };
    for (const [name, run] of Object.entries(operations)) {
      if (name === step) {
        await cut(await run({'x-cut':label}));
        await s2();
      }
      await expect(await run({}), [200,201]);
    }
    const res = await request(base);
    assert.equal(res.status, 200);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes);
    await s2();
  });
}

for (const [, label] of edges('release', ['registry.release', 'r2.delete', 'registry.forgetDead'])) {
  test('last release interrupted ' + label + ' leaves a retryable claim or durable delete', async () => {
    const ref = caseId();
    const unit = makeUnit({ 'entities/a.decl': ref }, { kind: 'entity', name: 'reap' });
    await uploadUnit(request, signer, unit);
    await claimRef(ref, unit.hash);
    const prefix = 'pack/' + unit.hash + '/';
    const object = (await bucket.list({ prefix })).objects[0].key;
    await cut(await send('/mods/map/release', 'POST', { ref, secret: sha(ref), rev: 2 }, { 'x-cut': label }));
    await s2();
    if (label === 'before registry.release') {
      assert.ok(await bucket.head(object));
      await releaseRef(ref);
    } else {
      assert.equal((await request('/mods/unit/' + unit.hash + '/manifest')).status, 404);
      if (label === 'before r2.delete') assert.ok(await bucket.head(object));
    }
    await expect(await request('/purge'), [200]);
    assert.equal(await bucket.head(object), null);
    await releaseRef(ref);
    await s2();
  });
}

test('a blocked release survives final claim loss and purge until moderation clears it', async () => {
  const ref = caseId(), blob = sha(ref);
  const unit = makeUnit({ 'entities/a.decl': ref }, { kind: 'entity', name: 'blocked' });
  await uploadUnit(request, signer, unit);
  await claimRef(ref, unit.hash);
  const block = (blocked, fence) => request('/block', { method: 'POST', body: JSON.stringify({ sha: blob, blocked, fence }) });
  await expect(await block(true, 1), [200]);
  await releaseRef(ref);
  await expect(await request('/purge'), [200]);
  assert.equal((await request('/mods/blob/' + blob)).status, 451);
  await expect(await block(false, 2), [200]);
  assert.equal(await (await request('/mods/blob/' + blob)).text(), ref);
  await expect(await request('/purge'), [200]);
  assert.equal((await request('/mods/blob/' + blob)).status, 404);
});

const compaction = [
  ...edges('compact', ['registry.purgeUnits', 'registry.compactionPlan', 'r2.put', 'registry.switchPack']),
  ...edges('delete', ['registry.dueDead', 'r2.delete', 'registry.forgetDead']),
];
for (const [phase, label] of compaction) {
  test('compaction ' + phase + ' interrupted ' + label, async () => {
    const live = Buffer.from(caseId()), garbage = Buffer.from(caseId());
    const old = makeUnit({'entities/a.decl': garbage, 'entities/b.decl': live}, {kind:'entity',name:'both'});
    const keep = makeUnit({'entities/b.decl':live}, {kind:'entity',name:'one'});
    await uploadUnit(request, signer, old);
    await uploadUnit(request, signer, keep);
    const claim = await send('/mods/map/claim', 'POST', {ref:caseId(), secret:sha(live), rev:1, units:[keep.hash]});
    await expect(claim, [201]);
    await request('/expire?unit=' + old.hash);
    if (phase === 'delete') {
      await expect(await request('/purge'), [200]);
      await request('/expire?unit=' + old.hash);
    }
    await cut(await request('/purge', {headers:{'x-cut':label}}));
    await s2();
    await expect(await request('/purge'), [200]);
    await s2();
    assert.deepEqual(Buffer.from(await (await request('/mods/blob/' + sha(live))).arrayBuffer()), live);
  });
}

// D1 stands in for two systems outside this repository: the client's durable journal and Bethesda's listing.
// Only the protocol driver simulates those systems. All store calls go to the real Worker and registry.
const mapSteps = ['persist pending', 'claim pending', 'Bethesda accepts', 'persist item', 'claim item', 'release pending', 'clear journal'];
const provisionalMargin = 10 * 60 * 1000;
async function mapFixture() {
  const owner = caseId(), ref = 'pending:' + caseId(), item = 'item-' + caseId();
  const unit = makeUnit({}, {kind:'stock',name:owner});
  await uploadUnit(request, signer, unit);
  return {owner, ref, item, unit:unit.hash};
}
async function claimRef(ref, hash) {
  return expect(await send('/mods/map/claim', 'POST', {ref, secret:sha(ref), rev:1, units:[hash]}), [200,201]);
}
async function releaseRef(ref) {
  return expect(await send('/mods/map/release', 'POST', {ref, secret:sha(ref), rev:2}), [204,404]);
}
async function publishMap(m, stop) {
  const operations = [
    () => world.prepare('INSERT INTO journal VALUES(?,?,NULL)').bind(m.ref,m.unit).run(),
    () => claimRef(m.ref,m.unit),
    () => world.prepare('INSERT INTO item VALUES(?,?,?)').bind(m.item,m.owner,m.unit).run(),
    () => world.prepare('UPDATE journal SET item=? WHERE ref=?').bind(m.item,m.ref).run(),
    () => claimRef(m.item,m.unit), () => releaseRef(m.ref),
    () => world.prepare('DELETE FROM journal WHERE ref=?').bind(m.ref).run(),
  ];
  for (let index=0; index<operations.length; ++index) {
    await operations[index]();
    if (mapSteps[index] === stop) return;
  }
}
async function reconcile(m, age, { interruptListing = false, inFlight = false } = {}) {
  let after = '';
  for (;;) {
    const page = await world.prepare('SELECT id,unit FROM item WHERE owner=? AND id>? ORDER BY id LIMIT 1').bind(m.owner,after).first();
    if (!page) break;
    await claimRef(page.id,page.unit);
    after = page.id;
    if (interruptListing) return;
  }
  if (inFlight || age <= provisionalMargin) return;
  await releaseRef(m.ref);
  await world.prepare('DELETE FROM journal WHERE ref=?').bind(m.ref).run();
}
for (const stop of mapSteps) {
  test('claim first recovery after ' + stop, async () => {
    const m = await mapFixture();
    await publishMap(m,stop);
    const {claims} = await inspect();
    const item = await world.prepare('SELECT unit FROM item WHERE id=?').bind(m.item).first();
    if (item) assert.ok(claims.some(c => [m.item,m.ref].includes(c.ref) && c.unit === item.unit && c.state === 'active'), 'S1');
    // Force a second page so that an interrupted listing cannot release a provisional claim.
    const firstPageItem = '0-' + caseId();
    await claimRef(firstPageItem,m.unit);
    await world.prepare('INSERT INTO item VALUES(?,?,?)').bind(firstPageItem,m.owner,m.unit).run();
    await reconcile(m, provisionalMargin + 1, { interruptListing: true });
    await reconcile(m, provisionalMargin - 1);
    await reconcile(m, provisionalMargin + 1, { inFlight: true });
    const protectedBefore = claims.some(c => c.ref===m.ref && c.state==='active');
    if (protectedBefore) assert.ok((await inspect()).claims.some(c => c.ref===m.ref && c.state==='active'), 'margin/listing');
    await reconcile(m, provisionalMargin + 1);
    const final = (await inspect()).claims;
    assert.ok(!final.some(c => c.ref===m.ref && c.state==='active'), 'L1');
    if (item) assert.ok(final.some(c => c.ref===m.item && c.unit===item.unit && c.state==='active'), 'S1 item');
    assert.equal(await world.prepare('SELECT ref FROM journal WHERE ref=?').bind(m.ref).first(),null);
  });
}


test('a day-long upload keeps its pending unit and renews before completion', async () => {
  const bytes = Buffer.from(caseId()), blob = sha(bytes), base='/mods/blob/'+blob;
  const unit=makeUnit({'rules/slow/rule.json':bytes},{kind:'rule',name:'slow'});
  await expect(await send('/mods/unit/'+unit.hash+'/begin','POST',unit.manifest),[200]);
  await expect(await send(base+'/parts','POST',{size:bytes.length}),[201]);
  await request('/expire?unit='+unit.hash);
  await expect(await request('/purge'),[200]);
  const part=() => send(base+'/parts/1','PUT',bytes,{'Content-Type':'application/octet-stream','X-Blob-Size':String(bytes.length)});
  await expect(await part(),[200]);
  await request('/expire?unit='+unit.hash);
  await request('/idle?sha='+blob);
  // The completion reacquires an old session, then fails immediately before R2. A cron in this window cannot evict it.
  await cut(await send(base+'/complete','POST',{size:bytes.length},{'x-cut':'before multipart.complete'}));
  await expect(await request('/purge'),[200]);
  await expect(await send(base+'/complete','POST',{size:bytes.length}),[201]);
  await s2();
});

test('edge-cached blobs and archives still consult moderation on every hit', async () => {
  const bytes=Buffer.from(caseId()), blob=sha(bytes), unit=makeUnit({'entities/cache.decl':bytes},{kind:'entity',name:'cache'});
  await uploadUnit(request,signer,unit);
  const routes=['/mods/blob/'+blob,'/mods/unit/'+unit.hash+'/archive'];
  for(const route of routes) {
    const response=await request(route);
    const content=Buffer.from(await response.arrayBuffer());
    assert.equal(response.status,200);
    const hit=await request(route,{headers:{'x-cut':'before r2.get'}});
    assert.deepEqual(Buffer.from(await hit.arrayBuffer()),content,'cached body needs no R2 read');
    assert.equal(hit.headers.get('x-cut-reached'),'false');
  }
  const block=(blocked,fence)=>request('/block',{method:'POST',body:JSON.stringify({sha:blob,blocked,fence})});
  await expect(await block(true,4),[200]);
  for(const route of routes) assert.equal((await request(route)).status,451);
  assert.equal((await send('/mods/unit/'+unit.hash+'/complete','POST',{})).status,451);
  assert.equal((await send('/mods/map/claim','POST',{ref:'blocked',secret:sha('blocked'),rev:1,units:[unit.hash]})).status,451);
  assert.deepEqual(await (await block(false,1)).json(),{stale:true});
  for(const route of routes) assert.equal((await request(route)).status,451);
  await expect(await block(false,5),[200]);
  for(const route of routes) assert.equal((await request(route)).status,200);
});

for (const point of ['before registry.commitTransfer', 'after registry.commitTransfer']) {
  test('batched commit interrupted ' + point + ' is atomic and repeatable', async () => {
    const files = [Buffer.from(caseId()), Buffer.from(caseId())];
    const units = files.map((data, i) => makeUnit({ 'entities/x.decl': data }, { kind: 'entity', name: 'transfer-' + i }));
    const planPath = '/mods/upload-plan', commitPath = '/mods/upload-commit';
    const { plan } = await expect(await send(planPath, 'POST', {
      units: units.map(u => ({ hash: u.hash, manifest: u.manifest.toString() }))
    }), [200]);
    const objects = files.map(data => {
      const part = { size: data.length, sha256: sha(data) };
      return { ...part, parts: [part], entries: [{ offset: 0, codec: 'raw', raw_sha256: part.sha256, stored_sha256: part.sha256,
        raw_size: part.size, stored_size: part.size }] };
    });
    const { puts } = await expect(await send(planPath, 'POST', { plan, objects }), [200]);
    const receipts = [];
    for (const [i, target] of puts.entries()) {
      const result = await request(new URL(target.url).pathname, {
        method: 'PUT', body: files[i], headers: { 'Content-Length': String(files[i].length),
          'x-cut': 'before registry.touchUpload' }
      });
      assert.equal(result.status, 200, await result.text());
      receipts.push({ etag: result.headers.get('etag'), receipt: result.headers.get('x-transfer-receipt') });
    }
    const commit = headers => send(commitPath, 'POST', { plan, receipts }, headers);
    await cut(await commit({ 'x-cut': point }));
    const snapshot = async () => (await expect(await send('/mods/download-plan', 'POST', {
      units: units.map(u => u.hash)
    }), [200])).units.map(u => u.state);
    assert.deepEqual(await snapshot(), Array(2).fill(point.startsWith('before') ? 'missing' : 'held'));
    // Even a simulated stale R2 listing may not delete a still-leased object.
    await expect(await request('/purge'), [200]);
    await expect(await commit(), [200]);
    assert.deepEqual(await snapshot(), ['held', 'held']);
    await s2();
  });
}
