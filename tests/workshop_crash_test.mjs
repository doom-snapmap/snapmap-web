import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Miniflare, Log, LogLevel, Response as RuntimeResponse } from 'miniflare';
import { migrate } from '../scripts/local_stack.mjs';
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
  await migrate(db);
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
    prior,
    map,
    archive;
  const mapPath = () => '/mods/unit/' + map.hash + '/archive';
  for (let version = 1; version <= 20; version++) {
    const { response, u, upload } = await publish(id, version);
    const result = await ok(response);
    assert.equal(result.seq, version);
    const needed = u.list.filter((f) => !blobs.has(f.sha256));
    assert.deepEqual([...upload.missing].sort(), needed.map((f) => f.sha256).sort());
    if (version === 1 || version === 20) physical += zip([
      { name: 'unit.json', data: u.manifest },
      ...needed.map((f) => ({ name: f.path, data: Buffer.from(u.files[f.path]) }))
    ]).length;
    for (const f of needed) blobs.set(f.sha256, f.size);
    const current = await db.prepare("SELECT head_seq,retained_bytes FROM mod WHERE id=?").bind(id).first();
    assert.deepEqual(current, { head_seq: version, retained_bytes: result.bytes });
    assert.deepEqual(await registry.claimed('ws:' + id), [u.hash]);
    if (prior) {
      assert.equal((await fetcher('/mods/unit/' + prior.hash + '/manifest')).status, 404);
      if (version > 2) {
        assert.equal((await fetcher('/mods/blob/' + sha(prior.files['images/skin.bimage']))).status, 404);
        const old = await bucket.list({ prefix: 'pack/' + prior.hash + '/' });
        assert.equal(old.objects.length, 0, 'empty pack is gone before the next publish');
      }
    }
    prior = u;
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
    { state: 'live', n: 1 },
    { state: 'retired', n: 19 }
  ]);
  const stats = await registry.stats();
  assert.equal(
    stats.blobBytes,
    [...new Map([1, 20].flatMap(v => release(id, v).list.map(f => [f.sha256, f.size]))).values()]
      .reduce((a, b) => a + b, 0)
  );
  assert.equal(stats.blobs, 3);
  const stored = (await bucket.list()).objects.reduce((sum, o) => sum + o.size, 0);
  assert.equal(stored, physical, 'R2 holds only the shared v1 pack and the current delta');
  let res = await fetcher(mapPath());
  assert.equal(res.status, 200);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), archive);
  await ok(await request('/workshop/admin/takedown', 'POST', { id, reason: 'Removed from distribution' }, modKey));
  assert.equal((await fetcher(mapPath())).status, 451);
  assert.equal((await request('/workshop/mods/' + id, 'PATCH', { state: 'unpublished' })).status, 403);
  await ok(await request('/workshop/admin/restore', 'POST', { id, reason: 'Appeal accepted' }, modKey));
  await ok(await request('/workshop/mods/' + id, 'PATCH', { state: 'unpublished' }));
  await s3(id, true);
  res = await fetcher(mapPath());
  assert.equal(res.status, 200);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), archive);
  assert.equal((await registry.stats()).blobs, 1);
  console.log(
    'PASS 20 releases, 19 retired, ' +
      stats.blobBytes +
      ' unique payload bytes, ' +
      stored +
      ' physical R2 bytes; v1 pinned map remains byte-identical after retirement and unpublish, takedown 451, restored 200'
  );
}
async function migrateRetainedReleases() {
  const live = nextId(), removed = nextId();
  const action = { id: removed, reason: 'Review pre-migration listing' };
  for (const id of [live, removed]) {
    await ok((await publish(id, 1)).response);
    // Stop between the D1 commit and cleanup. Both units are protected here.
    const cut = await publish(id, 2, { 'X-Test-Stop': '3' });
    assert.equal(cut.response.status, 599);
    await cut.response.text();
    await db.batch([
      db.prepare("UPDATE release SET state='live' WHERE mod=?").bind(id),
      db.prepare('UPDATE mod SET retained_bytes=(SELECT SUM(bytes) FROM workshop_blob WHERE mod=?) WHERE id=?').bind(id, id),
      db.prepare('UPDATE workshop_generation SET dirty=0 WHERE id=?').bind(id)
    ]);
    assert.equal((await registry.claimed('ws:' + id)).length, 2);
    await s3(id, true);
  }
  await ok(await request('/workshop/admin/takedown', 'POST', action, modKey));
  assert.equal((await registry.stats()).moderationHolds, 2);
  await db.prepare("DELETE FROM d1_migrations WHERE name='0006_workshop_single_release.sql'").run();
  await migrate(db);
  assert.equal((await db.prepare('SELECT dirty FROM workshop_generation WHERE id=?').bind(live).first()).dirty, 1);
  await ok(await reconcile());
  assert.equal((await registry.stats()).moderationHolds, 2);
  await ok(await request('/workshop/admin/restore', 'POST', action, modKey));
  assert.equal((await registry.stats()).moderationHolds, 0);
  for (const id of [live, removed]) {
    const head = release(id, 2);
    const expected = head.list.reduce((n, f) => n + f.size, 0);
    assert.equal((await db.prepare('SELECT retained_bytes FROM mod WHERE id=?').bind(id).first()).retained_bytes, expected);
    assert.deepEqual(await registry.claimed('ws:' + id), [head.hash]);
    assert.equal((await fetcher('/mods/unit/' + release(id, 1).hash + '/archive')).status, 404);
    await s3(id, true);
  }
  console.log('PASS pre-existing releases retire on migration or moderation restore, preserving holds until restore');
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
  assert.equal((await bad.json()).error, 'This salt belongs to another author.');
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
  const remove = () => request('/workshop/mods/' + id, 'PATCH', { state: 'unpublished' });
  const open = await remove();
  assert.equal(open.status, 409);
  assert.equal((await open.json()).error, 'This listing has an open report pending review.');
  assert.equal((await db.prepare('SELECT state FROM report WHERE id=?').bind(report.id).first()).state, 'open');
  await uploadUnit(fetcher, other, second);
  await ok(await request('/workshop/mods/' + id2 + '/releases', 'POST', { unit: second.hash }, other));
  await ok(
    await request('/workshop/admin/delist', 'POST', { id, reason: 'Under review', report_id: report.id }, modKey)
  );
  assert.deepEqual((await ok(await fetcher('/workshop/mods?q=plasma'))).mods, []);
  assert.equal((await fetcher('/workshop/plasma-champion')).status, 200);
  assert.equal((await request('/workshop/mods/' + id, 'PATCH', { state: 'listed' })).status, 403);
  assert.equal((await remove()).status, 403);
  await ok(await request('/workshop/admin/restore', 'POST', { id, reason: 'Review completed' }, modKey));
  await ok(await request('/workshop/admin/takedown', 'POST', { id, reason: 'Removed by moderator' }, modKey));
  assert.equal((await fetcher('/mods/blob/' + sha(share))).status, 200);
  assert.equal((await fetcher('/mods/unit/' + second.hash + '/archive')).status, 200);
  assert.equal((await fetcher('/workshop/plasma-champion')).status, 451);
  await ok(await request('/workshop/admin/restore', 'POST', { id, reason: 'Reinstated' }, modKey));
  await s3(id, true);
  assert.equal((await ok(await request('/workshop/heads', 'POST', { mods: [id] })))[id].state, 'listed');
  assert.deepEqual(await ok(await remove()), { id, state: 'unpublished', deleted: true });
  assert.equal((await fetcher('/workshop/plasma-champion')).status, 404);
  assert.equal((await fetcher('/mods/unit/' + u.hash + '/archive')).status, 404);
  assert.deepEqual((await ok(await fetcher('/workshop/mods?q=plasma'))).mods, []);
  assert.equal(await db.prepare("SELECT rowid FROM mod_fts WHERE mod_fts MATCH 'plasma'").first(), null);
  assert.equal(await db.prepare('SELECT state FROM report WHERE id=?').bind(report.id).first(), null);
  const owner = await db.prepare('SELECT owner,dirty FROM workshop_generation WHERE id=?').bind(id).first();
  assert.deepEqual(owner, { owner: 'author', dirty: 0 });
  const subscribed = { mod: id2, state: 'subscribed', changed_at: Date.now() };
  const sync = await ok(await request('/account/subscriptions', 'POST', {
    subscriptions: [subscribed, { ...subscribed, mod: id }, { ...subscribed, mod: 'missing1', state: 'unsubscribed' }]
  }, other));
  assert.deepEqual(sync.subscriptions, [subscribed]);
  assert.equal(await db.prepare('SELECT 1 FROM subscription WHERE mod=?').bind(id).first(), null);
  await uploadUnit(fetcher, other, u);
  const reserved = await request('/workshop/publish', 'POST', { id, unit: u.hash }, other);
  assert.equal(reserved.status, 403);
  assert.equal((await reserved.json()).error, 'That mod id belongs to another publisher.');
  const desktop = await request('/workshop/mods/' + id + '/releases', 'POST', { unit: u.hash }, other);
  assert.equal(desktop.status, 409);
  assert.equal((await desktop.json()).error, 'This salt belongs to another author.');
  const republished = await ok(await request('/workshop/mods/' + id + '/releases', 'POST', { unit: u.hash }));
  assert.equal(republished.seq, 1);
  assert.equal((await ok(await fetcher('/workshop/mods/' + id))).head_seq, 1);
  assert.equal((await ok(await fetcher('/workshop/mods/' + id))).subscribers, 0);
  assert.ok((await ok(await fetcher('/workshop/mods?q=champions'))).mods.some(m => m.id === id));
  assert.deepEqual((await ok(await fetcher('/workshop/mods?q=plasma'))).mods, []);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM audit WHERE target=?').bind(id).first()).n, 4);
  console.log(
    'PASS listing ownership, FTS/tag/sort, anonymous and session SSR, reports, delist/restore, other-owner shared blob exclusion, takedown audit, republish'
  );
}
async function fullySharedRestore() {
  const ids = [nextId(), nextId()];
  const files = { 'entities/shared.decl': 'shared across two owners' };
  for (const [index, k] of [author, modKey].entries()) {
    const id = ids[index];
    const u = makeUnit(files, { kind: 'release', name: id });
    await uploadUnit(fetcher, k, u);
    await ok(await request('/workshop/mods/' + id + '/releases', 'POST', { unit: u.hash }, k));
  }
  const action = { id: ids[0], reason: 'Review shared files' };
  await ok(await request('/workshop/admin/takedown', 'POST', action, modKey));
  await s3(ids[0], true);
  assert.equal((await registry.stats()).moderationHolds, 1);
  await registry.purgeUnits(500);
  assert.equal((await fetcher('/mods/blob/' + sha(files['entities/shared.decl']))).status, 200);
  const restored = await ok(await request('/workshop/admin/restore', 'POST', action, modKey));
  assert.equal(restored.state, 'listed');
  assert.equal((await registry.stats()).moderationHolds, 0);
  for (const id of ids) await s3(id, true);
  console.log('PASS moderation preserves a release made entirely of another publisher\'s shared blobs');
}

async function legacyListings() {
  const media = await mf.getR2Bucket('MEDIA');
  const packs = await mf.getR2Bucket('MODS');
  const id = nextId();
  const { response, u } = await publish(id, 1);
  await ok(response);
  const object = (await packs.list({ prefix: 'pack/' + u.hash + '/' })).objects[0].key;
  const key = 'workshop/' + id + '/' + 'a'.repeat(32) + '.png';
  await media.put(key, 'screenshot');
  await db.batch([
    db.prepare("UPDATE mod SET state='unpublished' WHERE id=?").bind(id),
    db.prepare('UPDATE workshop_generation SET owner=NULL WHERE id=?').bind(id),
    db.prepare("INSERT INTO mod_media VALUES(?,?,'image',0)").bind(id, key),
    db.prepare("INSERT INTO subscription VALUES('author',?,'subscribed',1)").bind(id)
  ]);
  const protectedIds = [nextId(), nextId(), nextId(), nextId()];
  for (const token of protectedIds) {
    await db.prepare("INSERT INTO mod(id,owner,slug,name,state,created,updated) VALUES(?,'author',?,?,'unpublished',1,1)")
      .bind(token, token, token).run();
  }
  await db.batch([
    db.prepare('UPDATE mod SET moderated=1 WHERE id=?').bind(protectedIds[0]),
    db.prepare("INSERT INTO report(mod,reporter,reason,state,created) VALUES(?,'other','review','open',1)").bind(protectedIds[1]),
    db.prepare('INSERT INTO workshop_block VALUES(?,randomblob(32))').bind(protectedIds[2]),
    db.prepare("INSERT INTO workshop_block_job(mod,fence,blocked,reason) VALUES(?,1,1,'review')").bind(protectedIds[3])
  ]);
  for (const [i, token] of protectedIds.entries()) {
    const refused = await request('/workshop/mods/' + token, 'PATCH', { state: 'unpublished' });
    assert.equal(refused.status, i === 1 ? 409 : 403);
  }
  // Keep the last job blocked after its registry page is applied.
  await db.prepare('INSERT INTO workshop_block VALUES(?,randomblob(32))').bind(protectedIds[3]).run();
  await ok(await reconcile());
  for (const token of protectedIds) assert.ok(await db.prepare('SELECT id FROM mod WHERE id=?').bind(token).first());
  assert.equal(await db.prepare('SELECT id FROM mod WHERE id=?').bind(id).first(), null);
  assert.deepEqual(await db.prepare('SELECT owner,dirty FROM workshop_generation WHERE id=?').bind(id).first(),
    { owner: 'author', dirty: 0 });
  assert.equal(await media.head(key), null);
  assert.equal(await packs.head(object), null);
  assert.equal(await db.prepare('SELECT * FROM subscription WHERE mod=?').bind(id).first(), null);
  await s3(id, true);
  console.log('PASS legacy stub cleanup, owner, media, claims, moderation holds and open reports');
}

async function unpublishRecovery() {
  const remove = (id, stop, hold = 0) => request('/workshop/mods/' + id, 'PATCH', { state: 'unpublished' }, author,
    { 'X-Test-Stop': String(stop), 'X-Test-Hold': String(hold) });
  for (const stop of [1, 2, 3, 4]) {
    const id = nextId();
    const { response, u } = await publish(id, 1);
    await ok(response);
    const cut = await remove(id, stop);
    assert.equal(cut.status, 599);
    await cut.text();
    await ok(await reconcile());
    await s3(id, true);
    const exists = stop === 1;
    assert.equal((await fetcher('/workshop/mods/' + id)).status, exists ? 200 : 404);
    assert.equal((await fetcher('/mods/unit/' + u.hash + '/manifest')).status, exists ? 200 : 404);
    assert.deepEqual(await db.prepare('SELECT owner,dirty FROM workshop_generation WHERE id=?').bind(id).first(),
      { owner: 'author', dirty: 0 });
  }
  // A report does not acquire a generation. The deletion transaction itself must refuse it.
  const id = nextId();
  await ok((await publish(id, 1)).response);
  paused = Promise.withResolvers();
  resume = Promise.withResolvers();
  const deletion = remove(id, 0, 1);
  try {
    await Promise.race([paused.promise, deletion.then(() => { throw new Error('missed deletion barrier'); })]);
    await db.prepare("INSERT INTO report(mod,reporter,reason,state,created) VALUES(?,'other','race','open',1)").bind(id).run();
  } finally { resume.resolve(); }
  const refused = await deletion;
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).error, 'This listing has an open report pending review.');
  assert.ok(await db.prepare('SELECT * FROM release WHERE mod=?').bind(id).first());
  assert.ok(await db.prepare('SELECT * FROM workshop_blob WHERE mod=?').bind(id).first());
  await ok(await reconcile());
  await s3(id, true);
  console.log('PASS interrupted unpublish at all four writes and concurrent report rollback');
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
      .prepare("INSERT INTO mod(id,owner,slug,name,state,created,updated) VALUES(?,'caps',?,?,'listed',?,?)")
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
  const replaced = await ok((await publish(middle, 2)).response);
  assert.equal((await db.prepare('SELECT retained_bytes FROM mod WHERE id=?').bind(middle).first()).retained_bytes,
    replaced.bytes, 'historical data does not consume the mod quota');
  // Simulate a full ledger on a blob reused by the incoming release to exercise the HTTP quota fault.
  await db.prepare('UPDATE workshop_blob SET bytes=? WHERE mod=? AND sha=unhex(?)')
    .bind(exact, middle, sha('champion-' + middle)).run();
  const overMod = (await publish(middle, 3)).response;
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
  assert.equal((await db.prepare('SELECT retained_bytes FROM mod WHERE id=?').bind(id).first()).retained_bytes,
    Buffer.byteLength('one shared decl'), 'duplicate files count once toward quota');
  const next = release(id, 2);
  await uploadUnit(fetcher, author, next);
  await ok(await request('/workshop/mods/' + id + '/releases', 'POST', { unit: next.hash }));
  const result = await ok(await request('/workshop/heads', 'POST', { mods: [id] }));
  assert.equal(result[id].unit, next.hash);
  assert.ok(JSON.stringify(result).length < 256, 'heads does not carry multi-megabyte manifest sections');
  const detail = await ok(await fetcher('/workshop/mods/' + id));
  assert.equal(detail.releases.length, 1);
  assert.deepEqual(detail.releases[0].removed_roots, found.releases[0].roots);
  assert.ok(await db.prepare('SELECT 1 FROM release_section WHERE mod=?').bind(id).first());
  await ok(await request('/workshop/mods/' + id, 'PATCH', { state: 'unpublished' }));
  assert.equal(await db.prepare('SELECT 1 FROM release_section WHERE mod=?').bind(id).first(), null);
  console.log('PASS 4,000 roots, one charged blob, head-only detail and compact background check');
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
    // A protected but uncommitted release lost its only claim during reconciliation.
    await uploadUnit(fetcher, author, u);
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
  await migrateRetainedReleases();
  await catalogAndPolicy();
  await fullySharedRestore();
  await legacyListings();
  await unpublishRecovery();
  await quotaLimits();
  await longRoots();
  await concurrent();
  await publicationCrashes();
  await reconcileCrashes();
  await moderationRecovery();
} finally {
  await mf.dispose();
}
