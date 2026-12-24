import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { refreshReleases } from '../api/product_releases.js';

const url = 'https://api.github.com/repos/doom-snapmap/snapmap-plus/releases?per_page=100';

function fixture(t, response, cached = { value: 'old', metadata: { etag: '"previous"', paged: 2 } }) {
  const requests = [], targets = [], writes = [], logs = [];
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
    assert.equal(init.redirect, 'manual');
    targets.push(target);
    requests.push(new Headers(init.headers));
    if (typeof response === 'function') return response(target, init);
    assert.equal(target, url);
    return response;
  });
  t.mock.method(console, 'info', (...args) => logs.push(args.join(' ')));
  return { env, requests, targets, writes, logs };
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
  assert.deepEqual(writes[0].metadata, { etag: '"next"', paged: 2 });
  const { latest, releases: list } = writes[0].data;
  assert.equal(latest.tag_name, 'stable');
  assert.deepEqual(list.map(r => r.tag_name), ['new', 'stable']);
  assert.deepEqual(list[0].assets, [asset]);
  assert.doesNotMatch(JSON.stringify({ writes, logs }), /demo-app|fixture only|Basic /);
});

test('legacy unpaged ETag is bypassed and multi-page Link rel="next" stays on the fixed endpoint', async t => {
  const pages = [
    Response.json(
      [{ tag_name: 'v1.0.0-beta.23', prerelease: true }, { tag_name: 'v1.0.0', prerelease: false }],
      {
        headers: {
          etag: '"paged-etag"',
          link: '<https://api.github.com/repositories/1284253406/releases?per_page=100&page=2>; rel="next"'
        }
      }
    ),
    Response.json(
      [{ tag_name: 'v0.9.0', prerelease: false }],
      {
        headers: {
          link: '<https://api.github.com/repositories/1284253406/releases?per_page=100&page=1>; rel="prev"'
        }
      }
    )
  ];
  let idx = 0;
  const { env, requests, targets, writes } = fixture(
    t,
    () => pages[idx++],
    { value: 'legacy-30', metadata: { etag: '"legacy-30-etag"' } }
  );
  await refreshReleases(env);
  assert.deepEqual(targets, [url, url + '&page=2']);
  assert.equal(requests[0].has('if-none-match'), false);
  assert.equal(requests[1].has('if-none-match'), false);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].metadata, { etag: '"paged-etag"', paged: 2 });
  assert.deepEqual(writes[0].data.releases.map(r => r.tag_name), ['v1.0.0-beta.23', 'v1.0.0', 'v0.9.0']);
  assert.equal(writes[0].data.latest.tag_name, 'v1.0.0');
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

test('changelog client renders 10 releases per page with Workshop pagination, ?page=N, and #tag anchors', async () => {
  const script = readFileSync(new URL('../site/assets/site.js', import.meta.url), 'utf8');
  const releases = Array.from({ length: 85 }, (_, i) => ({
    tag_name: 'v1.0.0-beta.' + (85 - i),
    prerelease: i !== 5,
    published_at: '2026-12-01T00:00:00Z',
    html_url: 'https://github.com/doom-snapmap/snapmap-plus/releases/tag/v1.0.0-beta.' + (85 - i),
    body: '**Release ' + (85 - i) + '**\n\n### New\n- Feature ' + (85 - i),
    assets: []
  }));

  function runAt(href) {
    const u = new URL(href, 'https://www.snapmapplus.com');
    const winListeners = {};
    const hostListeners = {};
    const scrolled = [];
    const pushed = [];
    const host = {
      innerHTML: '',
      addEventListener(type, fn) { hostListeners[type] = fn; },
      contains() { return true; },
      closest() { return { scrollIntoView() { scrolled.push('top'); } }; }
    };
    const location = {
      origin: u.origin,
      pathname: u.pathname,
      search: u.search,
      hash: u.hash,
      href: u.toString()
    };
    const sandbox = {
      location,
      history: {
        pushState(_state, _title, nextUrl) {
          pushed.push(nextUrl);
          const nu = new URL(nextUrl, u.origin);
          location.pathname = nu.pathname;
          location.search = nu.search;
          location.hash = nu.hash;
        },
        replaceState() {}
      },
      window: {
        addEventListener(type, fn) { (winListeners[type] ||= []).push(fn); }
      },
      navigator: {},
      URL,
      URLSearchParams,
      fetch: async () => ({ ok: true, json: async () => ({ releases }) }),
      document: {
        readyState: 'complete',
        body: { nodeType: 1, querySelectorAll: () => [], contains: () => false },
        querySelector(sel) { return sel === '[data-releases]' ? host : null; },
        querySelectorAll() { return []; },
        getElementById(id) {
          return host.innerHTML.includes('id="' + id + '"')
            ? { scrollIntoView() { scrolled.push(id); } }
            : null;
        },
        addEventListener() {}
      }
    };
    vm.runInNewContext(script, sandbox);
    return { host, hostListeners, winListeners, scrolled, pushed, location };
  }

  // Page 1 default: 10 cards, Showing 1-10 of 85 releases, Workshop 7-slot pagination 1 2 3 4 5 ... 9
  const p1 = runAt('/changelog');
  await new Promise(r => setImmediate(r));
  assert.match(p1.host.innerHTML, /Showing 1-10 of 85 releases/);
  assert.equal((p1.host.innerHTML.match(/<article class="release"/g) || []).length, 10);
  assert.match(p1.host.innerHTML, /id="v1\.0\.0-beta\.85"/);
  assert.match(p1.host.innerHTML, /id="v1\.0\.0-beta\.76"/);
  assert.doesNotMatch(p1.host.innerHTML, /id="v1\.0\.0-beta\.75"/);
  assert.match(p1.host.innerHTML, /<nav class="wk-pagination" aria-label="Pagination">/);
  assert.match(p1.host.innerHTML, /aria-label="Previous page" aria-disabled="true"/);
  assert.match(p1.host.innerHTML, /aria-label="Page 1" aria-current="page">1<\/span>/);
  assert.match(p1.host.innerHTML, /href="\/changelog\?page=9" data-changelog-page="9"/);

  // Clicking page 5 updates history and renders 41-50 with ellipses on both sides (1 ... 4 5 6 ... 9)
  let prevented = false;
  p1.hostListeners.click({
    button: 0,
    defaultPrevented: false,
    preventDefault() { prevented = true; },
    target: {
      closest(sel) {
        return sel === 'a[data-changelog-page]'
          ? { getAttribute: () => '5' }
          : null;
      }
    }
  });
  assert.equal(prevented, true);
  assert.deepEqual(p1.pushed, ['/changelog?page=5']);
  assert.match(p1.host.innerHTML, /Showing 41-50 of 85 releases/);
  assert.equal((p1.host.innerHTML.match(/class="wk-gap"/g) || []).length, 2);
  assert.match(p1.host.innerHTML, /aria-label="Page 5" aria-current="page">5<\/span>/);

  // Deep link by hash (#v1.0.0-beta.3 -> index 82 -> page 9) opens page 9 and scrolls to the release
  const deep = runAt('/changelog#v1.0.0-beta.3');
  await new Promise(r => setImmediate(r));
  assert.match(deep.host.innerHTML, /Showing 81-85 of 85 releases/);
  assert.equal((deep.host.innerHTML.match(/<article class="release"/g) || []).length, 5);
  assert.match(deep.host.innerHTML, /id="v1\.0\.0-beta\.3"/);
  assert.deepEqual(deep.scrolled, ['v1.0.0-beta.3']);
});
