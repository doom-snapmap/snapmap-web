import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { Miniflare, Response as WorkerResponse } from 'miniflare';
import { receiveReleaseHook } from '../api/product_releases.js';
import { enqueueRelease, runReleaseBatch } from '../api/release_queue.js';

const repository = { id: 1284253406, full_name: 'doom-snapmap/snapmap-plus' };
const release = { repository, action: 'published', release: { id: 42, name: 'An update' } };
const ping = { repository, hook_id: 7 };

function setup() {
  const alarms = [];
  const kv = new Map();
  kv.put = kv.set;
  const storage = { kv, setAlarm: async time => alarms.push(time) };
  const env = {
    RELEASE_WEBHOOK_SECRET: 'local signing fixture',
    GITHUB_CLIENT_ID: 'demo',
    GITHUB_CLIENT_SECRET: 'demo',
    RELEASE_SYNC: {
      getByName(name) {
        assert.equal(name, repository.full_name);
        return { enqueue: id => enqueueRelease(storage, id) };
      }
    }
  };
  return { env, alarms, storage };
}

function notification(event, payload, id = randomUUID(), headers = {}) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return new Request('https://api.snapmapplus.com/hooks/github/releases', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-GitHub-Event': event,
      'X-GitHub-Delivery': id,
      'X-Hub-Signature-256': 'sha256=' + createHmac('sha256', 'local signing fixture').update(body).digest('hex'),
      ...headers
    },
    body
  });
}

test('ping and public release changes schedule one read without taking content from the event', async () => {
  const { env, alarms, storage } = setup();
  assert.equal((await receiveReleaseHook(notification('ping', ping), env)).status, 202);
  for (const action of ['created', 'published', 'released', 'prereleased', 'unpublished', 'edited', 'deleted']) {
    const result = await receiveReleaseHook(notification('release', { ...release, action }), env);
    assert.equal(result.status, 202);
  }
  for (const action of ['created', 'prereleased', 'edited', 'deleted']) {
    const draftEvent = notification('release', { ...release, action, release: { ...release.release, draft: true } });
    assert.equal((await receiveReleaseHook(draftEvent, env)).status, 204);
  }
  assert.equal(alarms.length, 1);
  assert.equal(storage.kv.get('pending').length, 8);
  const unpub = notification('release', { ...release, action: 'unpublished', release: { ...release.release, draft: true } });
  assert.equal((await receiveReleaseHook(unpub, env)).status, 202);
  assert.equal(storage.kv.get('pending').length, 9);
  let reads = 0;
  await runReleaseBatch(storage, async () => { reads++; });
  await runReleaseBatch(storage, async () => { reads++; });
  assert.equal(reads, 1);
  assert.equal(alarms.length, 1);
});

test('require the exact signed bytes, expected repository, bounded body and configured app', async () => {
  const { env, alarms } = setup();
  const original = notification('release', release);
  const changed = notification('release', { ...release, action: 'edited' }, randomUUID(), {
    'X-Hub-Signature-256': original.headers.get('X-Hub-Signature-256')
  });
  await assert.rejects(receiveReleaseHook(changed, env), { status: 401 });
  const missing = notification('release', release);
  missing.headers.delete('X-Hub-Signature-256');
  await assert.rejects(receiveReleaseHook(missing, env), { status: 401 });
  await assert.rejects(receiveReleaseHook(original.clone(), { ...env, RELEASE_WEBHOOK_SECRET: '' }), { status: 503 });
  await assert.rejects(receiveReleaseHook(original, { ...env, GITHUB_CLIENT_ID: '' }), { status: 503 });
  for (const other of [{ ...repository, id: 1 }, { ...repository, full_name: 'another/repo' }]) {
    await assert.rejects(receiveReleaseHook(notification('release', { ...release, repository: other }), env), { status: 403 });
  }
  await assert.rejects(receiveReleaseHook(notification('ping', 'not JSON'), env), { status: 400 });
  await assert.rejects(receiveReleaseHook(notification('ping', release), env), { status: 400 });
  await assert.rejects(receiveReleaseHook(notification('release', ping), env), { status: 400 });
  await assert.rejects(receiveReleaseHook(notification('release', release, 'bad'), env), { status: 400 });
  await assert.rejects(receiveReleaseHook(notification('release', 'a'.repeat(1024 * 1024 + 1)), env), { status: 413 });
  assert.equal((await receiveReleaseHook(notification('push', { repository }), env)).status, 204);
  assert.equal((await receiveReleaseHook(new Request(original.url), env)).status, 405);
  assert.deepEqual(alarms, []);
});

test('redelivery is idempotent and a notification during a read produces one follow-up', async () => {
  const { env, alarms, storage } = setup();
  const delivery = randomUUID();
  const deliver = () => receiveReleaseHook(notification('release', release, delivery), env);
  await deliver();
  await deliver();
  assert.deepEqual(storage.kv.get('pending'), [delivery]);
  await runReleaseBatch(storage, async () => {
    await deliver();
    await receiveReleaseHook(notification('release', { ...release, action: 'edited' }), env);
  });
  assert.equal(storage.kv.get('pending').length, 1);
  assert.equal(alarms.length, 2);
  await runReleaseBatch(storage, async () => {});
  await deliver();
  assert.equal(alarms.length, 2);
  assert.equal(storage.kv.has('pending'), false);
});

test('backoff survives a failed attempt, respects GitHub reset time and stops after recovery', async t => {
  t.mock.method(console, 'error', () => {});
  const { alarms, storage } = setup();
  await enqueueRelease(storage, 'a');
  const reset = Date.now() + 3_600_000;
  await runReleaseBatch(storage, async () => { throw Object.assign(new Error('limit'), { retryAt: reset }); });
  assert.equal(alarms.at(-1), reset);
  await enqueueRelease(storage, 'b');
  assert.equal(alarms.length, 2);
  await runReleaseBatch(storage, async () => {});
  assert.equal(storage.kv.has('pending'), false);
  assert.equal(storage.kv.has('attempt'), false);
  assert.deepEqual(storage.kv.get('done'), ['a', 'b']);
});

test('persistent failure stops retrying, keeps newer events and permits explicit redelivery', async t => {
  t.mock.method(console, 'error', () => {});
  const { alarms, storage } = setup();
  await enqueueRelease(storage, 'a');
  for (let i = 0; i < 6; i++) {
    await runReleaseBatch(storage, async () => {
      if (i === 5) await enqueueRelease(storage, 'b');
      throw new Error('offline');
    });
  }
  assert.deepEqual(storage.kv.get('pending'), ['b']);
  assert.equal(alarms.length, 7);
  await runReleaseBatch(storage, async () => {});
  await enqueueRelease(storage, 'a');
  assert.equal(alarms.length, 8);
  assert.deepEqual(storage.kv.get('pending'), ['a']);
});

test('the Worker publishes, edits and removes cached releases only through signed events', async t => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const { env } = setup();
  delete env.RELEASE_SYNC;
  const calls = [];
  let records = [];
  const mf = new Miniflare({
    modules: true,
    modulesRoot: root,
    scriptPath: fileURLToPath(new URL('../api/worker.js', import.meta.url)),
    modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    compatibilityDate: '2026-07-01',
    bindings: env,
    kvNamespaces: ['SESSIONS'],
    durableObjects: { RELEASE_SYNC: { className: 'ReleaseSync', useSQLite: true } },
    outboundService: async request => {
      assert.equal(request.url, 'https://api.github.com/repos/doom-snapmap/snapmap-plus/releases?per_page=100');
      assert.equal(request.headers.get('authorization'), 'Basic ' + btoa('demo:demo'));
      calls.push(request.headers.get('if-none-match'));
      return WorkerResponse.json(records, { headers: { etag: '"revision-' + calls.length + '"' } });
    }
  });
  t.after(() => mf.dispose());
  const feed = () => mf.dispatchFetch('https://www.snapmapplus.com/releases/latest');
  async function post(req) {
    const result = await mf.dispatchFetch(req.url, {
      method: 'POST', headers: Object.fromEntries(req.headers), body: await req.text()
    });
    await result.text();
    return result.status;
  }
  const bad = notification('release', release);
  bad.headers.delete('X-Hub-Signature-256');
  assert.equal(await post(bad), 401);
  assert.equal((await feed()).status, 503);
  assert.equal(calls.length, 0);

  const stable = { tag_name: 'stable', body: 'Original' };
  for (const [action, list] of [
    ['published', [stable]],
    ['edited', [{ ...stable, body: 'Amended' }]],
    ['deleted', []]
  ]) {
    records = list;
    const event = notification('release', { ...release, action });
    assert.equal(await post(event.clone()), 202);
    assert.equal(await post(event), 202);
    const deadline = Date.now() + 20_000;
    for (;;) {
      const data = await (await feed()).json();
      if (data.releases && (data.latest?.body ?? null) === (list[0]?.body ?? null)) {
        assert.equal(data.releases.length, list.length);
        break;
      }
      assert.ok(Date.now() < deadline, 'timed out waiting for ' + action);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  assert.deepEqual(calls, [null, '"revision-1"', '"revision-2"']);
});
