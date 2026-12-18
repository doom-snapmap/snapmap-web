import assert from 'node:assert/strict';
import { test } from 'node:test';
import { refreshReleases } from '../api/product_releases.js';

const url = 'https://api.github.com/repos/doom-snapmap/snapmap-plus/releases?per_page=30';

function fixture(t, response, cached = { value: 'old', metadata: { etag: '"previous"' } }) {
  const requests = [], writes = [], logs = [];
  const env = {
    GITHUB_CLIENT_ID: ' demo-app ',
    GITHUB_CLIENT_SECRET: '"fixture only"',
    SESSIONS: {
      async getWithMetadata(key) {
        assert.equal(key, 'product:releases:1');
        return cached;
      },
      async put(key, value, options) {
        assert.equal(key, 'product:releases:1');
        writes.push({ data: JSON.parse(value), metadata: options.metadata });
      }
    }
  };
  t.mock.method(globalThis, 'fetch', async (target, init) => {
    assert.equal(target, url);
    assert.equal(init.redirect, 'manual');
    requests.push(new Headers(init.headers));
    return response;
  });
  t.mock.method(console, 'info', (...args) => logs.push(args.join(' ')));
  return { env, requests, writes, logs };
}

test('use the site app and keep the stable download ahead of opt-in betas', async t => {
  const asset = { name: 'test.exe', browser_download_url: 'https://github.com/test.exe' };
  const releases = [
    { tag_name: 'draft', draft: true },
    { tag_name: 'new', prerelease: true, assets: [{ ...asset, size: 12 }] },
    { tag_name: 'stable', prerelease: false }
  ];
  const response = Response.json(releases, { headers: { etag: '"next"' } });
  const { env, requests, writes, logs } = fixture(t, response);
  await refreshReleases(env);
  assert.equal(requests.length, 1);
  const auth = 'Basic ' + btoa('demo-app:fixture only');
  assert.equal(requests[0].get('authorization'), auth);
  assert.equal(requests[0].get('if-none-match'), '"previous"');
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].metadata, { etag: '"next"' });
  const { latest, releases: list } = writes[0].data;
  assert.equal(latest.tag_name, 'stable');
  assert.deepEqual(list.map(r => r.tag_name), ['new', 'stable']);
  assert.deepEqual(list[0].assets, [asset]);
  assert.doesNotMatch(JSON.stringify({ writes, logs }), /demo-app|fixture only|Basic /);
});

test('ignore orphaned ETags on an authenticated cold start', async t => {
  const response = Response.json([{ tag_name: 'beta', prerelease: true }]);
  const { env, requests, writes } = fixture(t, response, { value: null, metadata: { etag: '"orphan"' } });
  await refreshReleases(env);
  assert.equal(requests[0].has('authorization'), true);
  assert.equal(requests[0].has('if-none-match'), false);
  assert.equal(writes[0].data.latest.tag_name, 'beta');
});

for (const key of ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET']) {
  test('missing ' + key + ' stops before the network and leaves KV alone', async t => {
    const { env, requests, writes } = fixture(t, Response.json([]));
    env[key] = '  ""  ';
    await assert.rejects(refreshReleases(env), { message: 'release_app_unconfigured', status: 503 });
    assert.equal(requests.length, 0);
    assert.equal(writes.length, 0);
  });
}

test('304 keeps the previous cache without writing', async t => {
  const { env, requests, writes } = fixture(t, new Response(null, { status: 304 }));
  await refreshReleases(env);
  assert.equal(requests.length, 1);
  assert.equal(writes.length, 0);
});

for (const status of [302, 401, 403, 429, 503]) {
  test('HTTP ' + status + ' preserves the last good list without retrying or following redirects', async t => {
    const headers = {
      location: 'https://example.org/elsewhere',
      'x-ratelimit-limit': '60',
      'x-ratelimit-remaining': '0',
      'x-ratelimit-reset': '12345',
      'retry-after': 'not a number'
    };
    const { env, requests, writes } = fixture(t, new Response('private upstream error', { status, headers }));
    await assert.rejects(refreshReleases(env), {
      message: 'Product releases returned HTTP ' + status +
        ' x-ratelimit-limit=60 x-ratelimit-remaining=0 x-ratelimit-reset=12345'
    });
    assert.equal(requests.length, 1);
    assert.equal(writes.length, 0);
  });
}

for (const body of ['not JSON', '{"message":"unexpected"}']) {
  test('invalid response leaves the previous release list intact: ' + body, async t => {
    const { env, writes } = fixture(t, new Response(body));
    await assert.rejects(refreshReleases(env), { message: 'Invalid product release response' });
    assert.equal(writes.length, 0);
  });
}
