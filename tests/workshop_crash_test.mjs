import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Miniflare, Log, LogLevel, Response as RuntimeResponse } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import { key, makeUnit, uploadUnit, sha, signedHeaders, zip } from './workshop_client.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
let paused, resume;
async function hold() {
  paused.resolve();
  await resume.promise;
  return new RuntimeResponse('ok');
}
const mf = new Miniflare({
  name: 'workshop-proof',
  modules: true,
  modulesRoot: root,
  scriptPath: join(root, 'tests/workshop_fault_worker.js'),
  serviceBindings: { GATE: hold },
  modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
  compatibilityDate: '2026-07-01',
  durableObjects: {
    UNIT_REGISTRY: { className: 'InspectRegistry', useSQLite: true },
    MOD_CHECKER: { className: 'ModChecker', useSQLite: true },
    WRITE_QUOTAS: { className: 'CommunityQuota', useSQLite: true }
  },
  d1Databases: ['DB'],
  r2Buckets: ['MODS', 'MEDIA'],
  kvNamespaces: ['SESSIONS'],
  bindings: { LOCAL_DEVELOPMENT: '1' },
  log: new Log(LogLevel.ERROR),
  outboundService: () => {
    throw new Error('Unexpected external request');
  }
});
const fetcher = (path, options) => mf.dispatchFetch('http://127.0.0.1' + path, options);
const author = key(),
  modKey = key(),
  now = Math.floor(Date.now() / 1000);
let db,
  registry,
  count = 0;
const nextId = () => 'p' + String(++count).padStart(7, '0');
async function request(path, method, data, k = author, extra = {}) {
  const raw = JSON.stringify(data);
  return fetcher(path, {
    method,
    body: raw,
    headers: signedHeaders(k, method, path, raw, { 'Content-Type': 'application/json', ...extra })
  });
}
async function ok(r) {
  const text = await r.text();
  assert.ok(r.ok, r.status + ' ' + text);
  return text ? JSON.parse(text) : null;
}
const release = (id, version, files = {}) =>
  makeUnit(
    { 'entities/champion.decl': 'champion-' + id, 'images/skin.bimage': 'skin-' + id + '-' + version, ...files },
    { kind: 'release', name: id, mod: { name: 'Arena champions' } }
  );
async function publish(id, i, extra = {}) {
  const u = release(id, i);
  const upload = await uploadUnit(fetcher, author, u);
  const response = await request(
    '/workshop/mods/' + id + '/releases',
    'POST',
    { unit: u.hash, label: 'v' + i },
    author,
    extra
  );
  return { response, u, upload };
}
async function s3(id, exact = false) {
  const wanted = (
    await db.prepare("SELECT unit FROM release WHERE mod=? AND state='live' ORDER BY unit").bind(id).all()
  ).results.map((r) => r.unit);
  const actual = await registry.claimed('ws:' + id);
  for (const hash of wanted) assert.ok(actual.includes(hash), 'S3 ' + id + ' lost ' + hash);
  if (exact) assert.deepEqual(actual, wanted, 'Reconcile retains precisely the catalog set');
}
async function reconcile(stop = 0) {
  return fetcher('/__reconcile', { headers: { 'X-Test-Stop': String(stop) } });
}
async function start() {
  db = await mf.getD1Database('DB');
  for (const f of ['0001_accounts.sql', '0002_workshop.sql']) {
    const sql = readFileSync(join(root, 'api/migrations', f), 'utf8');
    await db.batch(unstable_splitSqlQuery(sql).map((s) => db.prepare(s)));
  }
  for (const [id, k, role] of [
    ['author', author, 'user'],
    ['moderator', modKey, 'mod']
  ]) {
    await db
      .prepare('INSERT INTO account (id,handle,display,created,role) VALUES(?,?,?,?,?)')
      .bind(id, id, id, now, role)
      .run();
    await db
      .prepare('INSERT INTO device(key,account,name,linked,last_seen) VALUES(?,?,?,?,?)')
      .bind(k.pub, id, id, now, now)
      .run();
  }
  const ns = await mf.getDurableObjectNamespace('UNIT_REGISTRY');
  registry = ns.get(ns.idFromName('registry'));
}
async function versions() {
  const id = nextId(),
    blobs = new Map();
  const bucket = await mf.getR2Bucket('MODS');
  let physical = 0,
    map,
    archive;
  const mapPath = () => '/mods/unit/' + map.hash + '/archive';
  for (let version = 1; version <= 20; version++) {
    const { response, u, upload } = await publish(id, version);
    const result = await ok(response);
    assert.equal(result.seq, version);
    const needed = u.list.filter((f) => !blobs.has(f.sha256));
    assert.deepEqual([...upload.missing].sort(), needed.map((f) => f.sha256).sort());
    physical += zip([
      { name: 'unit.json', data: u.manifest },
      ...needed.map((f) => ({ name: f.path, data: Buffer.from(u.files[f.path]) }))
    ]).length;
    for (const f of needed) blobs.set(f.sha256, f.size);
    if (version === 1) {
      map = makeUnit({ 'images/skin.bimage': u.files['images/skin.bimage'] }, { kind: 'map', name: 'map/survival' });
      await uploadUnit(fetcher, author, map);
      await ok(
        await request('/mods/map/claim', 'POST', {
          ref: 'bethesda-survival',
          units: [map.hash],
          secret: sha('survival secret'),
          rev: 1
        })
      );
      archive = Buffer.from(await (await fetcher(mapPath())).arrayBuffer());
    }
    await s3(id, true);
  }
  const all = await db
    .prepare('SELECT state,count(*) AS n FROM release WHERE mod=? GROUP BY state ORDER BY state')
    .bind(id)
    .all();
  assert.deepEqual(all.results, [
    { state: 'live', n: 3 },
    { state: 'retired', n: 17 }
  ]);
  const stats = await registry.stats();
  assert.equal(
    stats.blobBytes,
    [...blobs.values()].reduce((a, b) => a + b, 0)
  );
  assert.equal(stats.blobs, 21);
  const stored = (await bucket.list()).objects.reduce((sum, o) => sum + o.size, 0);
  assert.equal(stored, physical, 'R2 exactly equals the v1 pack plus the nineteen delta packs, including ZIP overhead');
  let res = await fetcher(mapPath());
  assert.equal(res.status, 200);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), archive);
  await ok(await request('/workshop/mods/' + id, 'PATCH', { state: 'unpublished' }));
  await s3(id, true);
  res = await fetcher(mapPath());
  assert.equal(res.status, 200);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), archive);
  await ok(await request('/workshop/admin/takedown', 'POST', { id, reason: 'Removed from distribution' }, modKey));
  assert.equal((await fetcher(mapPath())).status, 451);
  await ok(await request('/workshop/admin/restore', 'POST', { id, reason: 'Appeal accepted' }, modKey));
  assert.equal((await fetcher(mapPath())).status, 200);
  console.log(
    'PASS 20 releases, 17 retired, ' +
      stats.blobBytes +
      ' unique payload bytes, ' +
      stored +
      ' physical R2 bytes; v1 pinned map remains byte-identical after retirement and unpublish, takedown 451, restored 200'
  );
}
async function catalogAndPolicy() {
  const id = nextId(),
    other = key(),
    id2 = nextId();
  await db.prepare("INSERT INTO account(id,handle,display,created) VALUES('other','other','Other',?)").bind(now).run();
  await db
    .prepare("INSERT INTO device(key,account,name,linked,last_seen) VALUES(?,'other','device',?,?)")
    .bind(other.pub, now, now)
    .run();
  const share = 'multiple owners',
    u = release(id, 1, { 'images/shared.bimage': share });
  await uploadUnit(fetcher, author, u);
  await ok(await request('/workshop/mods/' + id + '/releases', 'POST', { unit: u.hash, notes: 'First release' }));
  await ok(
    await request('/workshop/mods/' + id, 'PATCH', {
      name: 'Plasma champion',
      slug: 'plasma-champion',
      summary: 'A DOOM arena fighter.',
      tags: ['Arena', 'co-op']
    })
  );
  const bad = await request('/workshop/mods/' + id + '/releases', 'POST', { unit: u.hash }, other);
  assert.equal(bad.status, 409);
  await bad.text();
  assert.equal((await request('/workshop/admin/delist', 'POST', { id, reason: 'Role test' })).status, 403);
  const list = await ok(await fetcher('/workshop/mods?q=plasma&tag=arena&sort=newest'));
  assert.deepEqual(
    list.mods.map((m) => m.id),
    [id]
  );
  const anon = await (await fetcher('/workshop/plasma-champion')).text();
  assert.ok(anon.includes('property="og:title" content="Plasma champion'));
  assert.ok(anon.includes('snapmapplus://subscribe/' + id));
  const cookie = randomBytes(32).toString('hex');
  await db
    .prepare("INSERT INTO session VALUES(?,'other',?,?)")
    .bind(sha(cookie), now, now + 1200)
    .run();
  const browser = { Cookie: 'sp_session=' + cookie, Origin: 'http://127.0.0.1', 'Content-Type': 'application/json' };
  const signedIn = await (await fetcher('/workshop/plasma-champion', { headers: browser })).text();
  assert.ok(signedIn.includes('data-subscribe="' + id + '"'));
  assert.ok(signedIn.includes('data-report="' + id + '"'));
  const report = await ok(
    await fetcher('/workshop/mods/' + id + '/report', {
      method: 'POST',
      headers: browser,
      body: JSON.stringify({ reason: 'Check this listing' })
    })
  );
  const second = release(id2, 1, { 'images/shared.bimage': share });
  await uploadUnit(fetcher, other, second);
  await ok(await request('/workshop/mods/' + id2 + '/releases', 'POST', { unit: second.hash }, other));
  await ok(
    await request('/workshop/admin/delist', 'POST', { id, reason: 'Under review', report_id: report.id }, modKey)
  );
  assert.deepEqual((await ok(await fetcher('/workshop/mods?q=plasma'))).mods, []);
  assert.equal((await fetcher('/workshop/plasma-champion')).status, 200);
  assert.equal((await request('/workshop/mods/' + id, 'PATCH', { state: 'listed' })).status, 403);
  await ok(await request('/workshop/admin/restore', 'POST', { id, reason: 'Review completed' }, modKey));
  await ok(await request('/workshop/admin/takedown', 'POST', { id, reason: 'Removed by moderator' }, modKey));
  assert.equal((await fetcher('/mods/blob/' + sha(share))).status, 200);
  assert.equal((await fetcher('/mods/unit/' + second.hash + '/archive')).status, 200);
  assert.equal((await fetcher('/workshop/plasma-champion')).status, 451);
  await ok(await request('/workshop/admin/restore', 'POST', { id, reason: 'Reinstated' }, modKey));
  await s3(id, true);
  assert.equal((await ok(await request('/workshop/heads', 'POST', { mods: [id] })))[id].state, 'listed');
  await ok(await request('/workshop/mods/' + id, 'PATCH', { state: 'unpublished' }));
  const republished = await ok(await request('/workshop/mods/' + id + '/releases', 'POST', { unit: u.hash }));
  assert.equal(republished.seq, 2);
  assert.equal((await db.prepare('SELECT state FROM report WHERE id=?').bind(report.id).first()).state, 'closed');
  assert.equal((await db.prepare('SELECT count(*) AS n FROM audit WHERE target=?').bind(id).first()).n, 4);
  console.log(
    'PASS listing ownership, FTS/tag/sort, anonymous and session SSR, reports, delist/restore, other-owner shared blob exclusion, takedown audit, republish'
  );
}
async function quotaLimits() {
  // 4,097 file entries reuse one 1 MiB object; real manifest, hash, archive and readiness checks.
  const id = nextId(),
    data = Buffer.alloc(1024 * 1024, 1),
    files = {};
  for (let i = 0; i < 4097; i++) files['images/skin-' + i + '.bimage'] = data;
  const u = makeUnit(files, { kind: 'release', name: id });
  await uploadUnit(fetcher, author, u);
  const refusal = await request('/workshop/mods/' + id + '/releases', 'POST', { unit: u.hash });
  assert.equal(refusal.status, 403);
  const error = await refusal.json();
  assert.equal(error.error, 'quota');
  assert.equal(error.limit, 4 * 1024 ** 3);
  // Exercise the same D1 transaction triggers with a large retained-byte ledger.
  const exact = 10 * 1024 ** 3;
  const existing = (await db.prepare("SELECT id FROM mod WHERE owner='author' LIMIT 1").first()).id;
  await assert.rejects(
    db
      .prepare('UPDATE mod SET retained_bytes=? WHERE id=?')
      .bind(exact + 1, existing)
      .run(),
    /workshop mod quota/
  );
  await db.prepare("INSERT INTO account(id,handle,display,created) VALUES('caps','caps','Caps',?)").bind(now).run();
  const ids = [];
  for (let i = 0; i < 6; i++) {
    const token = nextId();
    ids.push(token);
    await db
      .prepare("INSERT INTO mod(id,owner,slug,name,state,created,updated) VALUES(?,'caps',?,?,'unpublished',?,?)")
      .bind(token, token, token, now, now)
      .run();
  }
  for (const token of ids.slice(0, 5))
    await db.prepare('UPDATE mod SET retained_bytes=? WHERE id=?').bind(exact, token).run();
  await assert.rejects(
    db.prepare('UPDATE mod SET retained_bytes=1 WHERE id=?').bind(ids[5]).run(),
    /workshop account quota/
  );
  const middle = nextId();
  await ok((await publish(middle, 1)).response);
  await db.prepare('INSERT INTO workshop_blob(mod,sha,bytes,last_seq) VALUES(?,randomblob(32),?,1)').bind(middle,exact).run();
  const overMod = (await publish(middle,2)).response;
  assert.equal(overMod.status,403);
  assert.equal((await overMod.json()).scope,'mod');
  await ok(await reconcile());
  await s3(middle,true);
  const capsKey = key();
  await db.prepare("INSERT INTO device(key,account,name,linked,last_seen) VALUES(?,'caps','device',?,?)").bind(capsKey.pub,now,now).run();
  const accountUnit = release(ids[5],1);
  await uploadUnit(fetcher,capsKey,accountUnit);
  const overAccount = await request('/workshop/mods/'+ids[5]+'/releases','POST',{unit:accountUnit.hash},capsKey);
  assert.equal(overAccount.status,403);
  assert.equal((await overAccount.json()).scope,'account');
  await ok(await reconcile());
  await s3(ids[5],true);
  console.log('PASS 4 GiB actual release, 10 / 50 GiB ledger boundaries, HTTP 403 quota and post-rejection S3 for all caps');
}
async function longRoots() {
  const id = nextId(),
    files = {},
    prefix = 'entities/' + 'section/'.repeat(70);
  for (let i = 0; i < 4000; i++) files[prefix + i + '.decl'] = 'one shared decl';
  const unit = makeUnit(files, { kind: 'release', name: id });
  await uploadUnit(fetcher, author, unit);
  await ok(await request('/workshop/mods/' + id + '/releases', 'POST', { unit: unit.hash }));
  const found = await ok(await fetcher('/workshop/mods/' + id));
  assert.equal(found.releases[0].roots.length, 4000);
  assert.ok(JSON.stringify(found.releases[0].roots).length > 2e6);
  const next = release(id, 2);
  await uploadUnit(fetcher, author, next);
  await ok(await request('/workshop/mods/' + id + '/releases', 'POST', { unit: next.hash }));
  const result = await ok(await request('/workshop/heads', 'POST', { mods: [id] }));
  assert.deepEqual(result[id].removed_roots, found.releases[0].roots);
  console.log('PASS 4,000 placeable roots exceeding 2 MB in a release and heads diff, with one stored decl blob');
}
async function concurrent() {
  for (const boundary of [1, 2, 3]) {
    const id = nextId();
    await ok((await publish(id, 1)).response);
    paused = Promise.withResolvers();
    resume = Promise.withResolvers();
    const first = publish(id, 2, { 'X-Test-Stop': '0', 'X-Test-Hold': String(boundary) });
    try {
      await Promise.race([
        paused.promise,
        first.then(() => {
          throw new Error('Publication did not reach its barrier');
        })
      ]);
      await s3(id);
      await ok((await publish(id, 3)).response);
      await s3(id, true);
    } finally {
      resume.resolve();
    }
    const stale = await first;
    assert.ok(stale.response.ok || stale.response.status === 409);
    await stale.response.text();
    const newest = await ok(await fetcher('/workshop/mods/' + id));
    assert.equal(newest.releases[0].label, 'v3');
    await s3(id, true);
  }
  console.log(
    'PASS stale publisher interleaved at generation, protect, and catalog commit; newer head and claims survive'
  );
}
async function publicationCrashes() {
  async function trial(stop, n) {
    const id = nextId();
    for (let v = 1; v < n; v++) await ok((await publish(id, v)).response);
    const { response, u } = await publish(id, n, { 'X-Test-Stop': String(stop) });
    const trace = JSON.parse(response.headers.get('X-Test-Trace'));
    if (stop) {
      assert.equal(response.status, 599, JSON.stringify(trace));
      await response.text();
    } else await ok(response);
    await s3(id);
    await ok(await reconcile());
    await s3(id, true);
    const replay = await ok(
      await request('/workshop/mods/' + id + '/releases', 'POST', { unit: u.hash, label: 'v' + n })
    );
    assert.equal(replay.seq, n);
    await s3(id, true);
    return trace;
  }
  for (const n of [1, 4]) {
    const trace = await trial(0, n);
    for (let i = 1; i <= trace.length; i++) await trial(i, n);
    console.log('PASS S3 publish v' + n + ', ' + trace.length + ' durable boundaries: ' + trace.join(' / '));
  }
}
async function reconcileCrashes() {
  async function trial(stop) {
    const id = nextId();
    for (let v = 1; v <= 3; v++) await ok((await publish(id, v)).response);
    const cut = await publish(id, 4, { 'X-Test-Stop': '2' });
    assert.equal(cut.response.status, 599);
    await cut.response.text();
    const r = await reconcile(stop);
    const trace = JSON.parse(r.headers.get('X-Test-Trace'));
    if (stop) {
      assert.equal(r.status, 599);
      await r.text();
    } else await ok(r);
    await s3(id);
    await ok(await reconcile());
    await s3(id, true);
    return trace;
  }
  const trace = await trial(0);
  for (let i = 1; i <= trace.length; i++) await trial(i);
  console.log('PASS S3 reconcile, ' + trace.length + ' durable boundaries: ' + trace.join(' / '));
}
async function moderationRecovery() {
  for (const action of ['takedown', 'restore']) {
    async function trial(stop) {
      const id = nextId();
      const {response, u} = await publish(id, 1);
      await ok(response);
      const data = {id, reason:'Review decision'};
      if (action === 'restore') await ok(await request('/workshop/admin/takedown', 'POST', data, modKey));
      // Once the catalog transaction commits, a persisted moderation job must
      // eventually finish every blob page, even if the original browser closes.
      const cut = await request('/workshop/admin/' + action, 'POST', data, modKey, {'X-Test-Stop':'2'});
      assert.equal(cut.status, 599); await cut.text();
      await s3(id);
      const recovery = await reconcile(stop);
      const trace = JSON.parse(recovery.headers.get('X-Test-Trace'));
      if (stop) { assert.equal(recovery.status, 599); await recovery.text(); } else await ok(recovery);
      await s3(id);
      await ok(await reconcile());
      await s3(id, true);
      const blob = await fetcher('/mods/blob/' + u.list[0].sha256);
      assert.equal(blob.status, action === 'takedown' ? 451 : 200);
      await blob.arrayBuffer();
      return trace;
    }
    const trace = await trial(0);
    for (let stop=1;stop<=trace.length;stop++) await trial(stop);
    console.log('PASS ' + action + ' reconcile, ' + trace.length + ' durable boundaries: ' + trace.join(' / '));
  }
}
try {
  await start();
  await versions();
  await catalogAndPolicy();
  await quotaLimits();
  await longRoots();
  await concurrent();
  await publicationCrashes();
  await reconcileCrashes();
  await moderationRecovery();
} finally {
  await mf.dispose();
}
