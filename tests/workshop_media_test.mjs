// Workshop multi-image screenshot API and Author Screenshots Manager UI tests on the live local stack.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startLocalStack } from '../scripts/local_stack.mjs';
import { key, makeUnit, uploadUnit, signedHeaders } from './workshop_client.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const browserPath = [
  process.env.SNAPMAP_BROWSER,
  chromium.executablePath(),
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser'
].find((s) => s && existsSync(s));

// Valid minimal 1x1 PNG, JPEG header fixture, WebP fixture, and forbidden payloads.
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cf000000040001c1662b100000000049454e44ae426082',
  'hex'
);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('JFIF workshop fixture jpeg')]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([20, 0, 0, 0]), Buffer.from('WEBPVP8 workshop fixture')]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const HTML = Buffer.from('<!doctype html><script>alert(1)</script>');
const GIF = Buffer.from('GIF89a workshop fixture gif');

async function checked(res, status = 200) {
  const text = await res.text();
  assert.equal(res.status, status, text);
  return text ? JSON.parse(text) : null;
}

test('Workshop mod screenshots API, auth, validation, caps, ordering, caching and UI', async (t) => {
  const parent = path.join(root, 'build', 'workshop-media');
  mkdirSync(parent, { recursive: true });
  const stateDir = mkdtempSync(path.join(parent, 'run-'));
  let stack, browser;
  const modId = 'shotpack';
  const modSlug = 'shot-gallery';
  const mediaBase = '/workshop/mods/' + modId + '/media';
  const authorKey = key();
  const otherKey = key();

  try {
    stack = await startLocalStack({ port: 0, stateDir, mockIdentity: true });
    const { url, db } = stack;
    const mediaBucket = await stack.mf.getR2Bucket('MEDIA');
    const get = (p, init = {}) => {
      const headers = new Headers(init.headers || {});
      if (!headers.has('Connection')) headers.set('Connection', 'close');
      return fetch(url + p, { redirect: 'manual', ...init, headers });
    };

    async function signIn(provider, subject) {
      const first = await get('/auth/login/' + provider + '?return=%2Fworkshop');
      assert.equal(first.status, 303);
      const binder = first.headers.getSetCookie().find((s) => s.startsWith('sp_login=')).split(';')[0];
      const consent = await fetch(first.headers.get('location'), {
        method: 'POST',
        redirect: 'manual',
        body: new URLSearchParams({ subject })
      });
      assert.equal(consent.status, 303);
      const done = await fetch(consent.headers.get('location'), { redirect: 'manual', headers: { Cookie: binder } });
      assert.equal(done.status, 303, await done.text());
      return done.headers.getSetCookie().find((s) => s.startsWith('sp_session=')).split(';')[0];
    }

    async function linkKey(k, cookie, name) {
      const startBody = JSON.stringify({ name });
      const startRes = await get('/account/device/start', {
        method: 'POST',
        body: startBody,
        headers: signedHeaders(k, 'POST', '/account/device/start', startBody, { 'Content-Type': 'application/json' })
      });
      const started = await checked(startRes, 200);
      const confirm = await get('/link', {
        method: 'POST',
        headers: { Cookie: cookie, Origin: url },
        body: new URLSearchParams({ code: started.user_code })
      });
      assert.equal(confirm.status, 200, await confirm.text());
    }

    const signedJson = (k, method, p, value) => {
      const body = value === undefined ? '' : JSON.stringify(value);
      return get(p, {
        method,
        body: method === 'GET' || method === 'DELETE' ? undefined : body,
        headers: signedHeaders(k, method, p, body, { 'Content-Type': 'application/json', Accept: 'application/json' })
      });
    };

    const signedRaw = (k, method, p, bytes, contentType = 'image/png') =>
      get(p, {
        method,
        body: bytes,
        headers: signedHeaders(k, method, p, bytes, { 'Content-Type': contentType, Accept: 'application/json' })
      });

    const cookieReq = (p, cookie, { method = 'POST', body, type, origin = url, accept = 'application/json' } = {}) =>
      get(p, {
        method,
        body,
        headers: {
          ...(cookie ? { Cookie: cookie } : {}),
          ...(origin ? { Origin: origin } : {}),
          ...(type ? { 'Content-Type': type } : {}),
          ...(accept ? { Accept: accept } : {})
        }
      });

    const authorCookie = await signIn('github', '8101');
    const otherCookie = await signIn('github', '8102');
    const modCookie = await signIn('github', '8103');
    await db.prepare("UPDATE account SET role='mod' WHERE id='github:8103'").run();

    await linkKey(authorKey, authorCookie, 'Author Desktop');
    await linkKey(otherKey, otherCookie, 'Other Desktop');

    // Publish one listed mod under authorKey.
    const unit = makeUnit(
      { 'entities/lamp.decl': 'lamp decl' },
      { kind: 'release', name: modId, mod: { name: 'Shot Gallery Mod' } }
    );
    await uploadUnit((p, init) => fetch(url + p, init), authorKey, unit);
    await checked(
      await signedJson(authorKey, 'POST', '/workshop/mods/' + modId + '/releases', { unit: unit.hash, label: 'v1' }),
      201
    );
    await checked(
      await signedJson(authorKey, 'PATCH', '/workshop/mods/' + modId, {
        slug: modSlug,
        summary: 'Mod for testing multi-screenshot galleries.',
        tags: ['gallery']
      }),
      200
    );

    const rev = async () => (await db.prepare('SELECT revision FROM workshop_revision').first()).revision;

    await t.test('empty initial state in browse, detail, media endpoint and owner vs visitor HTML', async () => {
      const mediaRes = await checked(await get(mediaBase), 200);
      assert.deepEqual(mediaRes, { media: [] });

      const browse = await checked(await get('/workshop/mods?q=gallery'), 200);
      assert.equal(browse.mods.length, 1);
      assert.equal(browse.mods[0].cover, '');
      assert.equal(browse.mods[0].media_count, 0);

      const det = await checked(await get('/workshop/mods/' + modId), 200);
      assert.deepEqual(det.media, []);

      const anonHtml = await (await get('/workshop/' + modSlug)).text();
      assert.ok(!anonHtml.includes('id="ws-media-mgr"'), 'anonymous visitors do not see media manager');
      assert.ok(!anonHtml.includes('github:8101'), 'account id never leaks into HTML');

      const otherHtml = await (await get('/workshop/' + modSlug, { headers: { Cookie: otherCookie } })).text();
      assert.ok(!otherHtml.includes('id="ws-media-mgr"'), 'non-owners do not see media manager');

      const ownerHtml = await (await get('/workshop/' + modSlug, { headers: { Cookie: authorCookie } })).text();
      assert.ok(ownerHtml.includes('id="ws-media-mgr"'), 'owner sees media manager');
      assert.ok(!ownerHtml.includes('github:8101'), 'owner account id never leaks into HTML');

      const modHtml = await (await get('/workshop/' + modSlug, { headers: { Cookie: modCookie } })).text();
      assert.ok(modHtml.includes('id="ws-media-mgr"'), 'moderators see media manager');
      assert.match(ownerHtml, /id="ws-editor".*Edit listing details.*id="ws-media-mgr"/);
      for (const html of [anonHtml, otherHtml, modHtml]) assert.doesNotMatch(html, /ws-editor|ws-details-form/);
      await checked(await cookieReq('/workshop/mods/' + modId, otherCookie, {
        method: 'PATCH', body: JSON.stringify({ tags: ['other'] }), type: 'application/json'
      }), 403);
    });

    await t.test('authentication, ownership and origin enforcement', async () => {
      // Unauthenticated -> 401
      for (const res of [
        await get(mediaBase, { method: 'POST', body: PNG, headers: { 'Content-Type': 'image/png', Origin: url } }),
        await get(mediaBase + '/order', { method: 'PUT', body: '{"keys":[]}', headers: { 'Content-Type': 'application/json', Origin: url } }),
        await get(mediaBase + '/00000000000000000000000000000000.png', { method: 'DELETE', headers: { Origin: url } })
      ]) {
        assert.equal(res.status, 401, await res.text());
      }

      // Bad or missing Origin on browser session -> 403
      for (const res of [
        await cookieReq(mediaBase, authorCookie, { body: PNG, type: 'image/png', origin: 'https://evil.invalid' }),
        await cookieReq(mediaBase, authorCookie, { body: PNG, type: 'image/png', origin: null }),
        await cookieReq(mediaBase + '/order', authorCookie, { method: 'PUT', body: '{"keys":[]}', type: 'application/json', origin: 'https://evil.invalid' }),
        await cookieReq(mediaBase + '/00000000000000000000000000000000.png', authorCookie, { method: 'DELETE', origin: 'https://evil.invalid' })
      ]) {
        assert.equal(res.status, 403, await res.text());
      }

      // Non-owner (browser session AND signed linked-PC key) -> 403
      for (const res of [
        await cookieReq(mediaBase, otherCookie, { body: PNG, type: 'image/png' }),
        await signedRaw(otherKey, 'POST', mediaBase, PNG, 'image/png'),
        await cookieReq(mediaBase + '/order', otherCookie, { method: 'PUT', body: '{"keys":[]}', type: 'application/json' }),
        await signedJson(otherKey, 'PUT', mediaBase + '/order', { keys: [] }),
        await cookieReq(mediaBase + '/00000000000000000000000000000000.png', otherCookie, { method: 'DELETE' }),
        await signedJson(otherKey, 'DELETE', mediaBase + '/00000000000000000000000000000000.png')
      ]) {
        assert.equal(res.status, 403, await res.text());
      }

      // Unknown mod -> 404
      for (const res of [
        await get('/workshop/mods/notfound/media'),
        await cookieReq('/workshop/mods/notfound/media', authorCookie, { body: PNG, type: 'image/png' })
      ]) {
        assert.equal(res.status, 404, await res.text());
      }
    });

    await t.test('magic-byte validation (SVG, HTML, GIF, truncated) and 4 MiB size cap', async () => {
      for (const [bytes, label] of [
        [SVG, 'svg'],
        [HTML, 'html'],
        [GIF, 'gif'],
        [Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'truncated-png'],
        [Buffer.from([0xff, 0xd8, 0xff]), 'truncated-jpeg'],
        [Buffer.concat([Buffer.from('RIFF'), Buffer.from([8, 0, 0, 0]), Buffer.from('WEBP')]), 'truncated-webp'],
        [Buffer.alloc(0), 'empty']
      ]) {
        const res = await cookieReq(mediaBase, authorCookie, { body: bytes, type: 'image/png' });
        assert.equal(res.status, 415, label);
        assert.equal((await res.json()).error, 'media_type', label);
      }

      // Raw >4 MiB -> 413 media_size
      const tooBig = Buffer.concat([PNG, Buffer.alloc(4 * 1024 * 1024)]);
      const bigRaw = await cookieReq(mediaBase, authorCookie, { body: tooBig, type: 'image/png' });
      assert.equal(bigRaw.status, 413);
      assert.equal((await bigRaw.json()).error, 'media_size');

      // Multipart >4 MiB -> 413 media_size
      const bigFd = new FormData();
      bigFd.append('image', new Blob([tooBig], { type: 'image/png' }), 'huge.png');
      const bigMp = await cookieReq(mediaBase, authorCookie, { body: bigFd });
      assert.equal(bigMp.status, 413);
      assert.equal((await bigMp.json()).error, 'media_size');

      // Signed >4 MiB -> 413 media_size
      const bigSigned = await signedRaw(authorKey, 'POST', mediaBase, tooBig, 'image/png');
      assert.equal(bigSigned.status, 413);
      assert.equal((await bigSigned.json()).error, 'media_size');

      // Nothing stored in R2
      assert.equal((await mediaBucket.list({ prefix: 'workshop/' + modId + '/' })).objects.length, 0);
    });

    const uploadedKeys = [];
    await t.test('raw, multipart (JSON + no-JS redirect), signed ECDSA (>512 KiB) uploads and max-8 cap', async () => {
      const rev0 = await rev();

      // 1. Browser session raw PNG
      const r1 = await checked(await cookieReq(mediaBase, authorCookie, { body: PNG, type: 'image/png' }), 201);
      assert.equal(r1.ok, true);
      assert.equal(r1.position, 0);
      assert.match(r1.key, new RegExp('^workshop/' + modId + '/[0-9a-f]{32}\\.png$'));
      assert.equal(r1.url, '/media/' + r1.key);
      assert.equal(r1.media.length, 1);
      assert.ok((await rev()) > rev0, 'upload bumps workshop_revision');
      uploadedKeys.push(r1.key);

      // Verify /media/<key> serving headers and exact bytes
      const served1 = await get(r1.url);
      assert.equal(served1.status, 200);
      assert.equal(served1.headers.get('content-type'), 'image/png');
      assert.equal(served1.headers.get('x-content-type-options'), 'nosniff');
      assert.match(served1.headers.get('content-security-policy'), /default-src 'none'/);
      assert.deepEqual(Buffer.from(await served1.arrayBuffer()), PNG);

      // 2. Browser session multipart JPEG (with Accept: application/json -> 201 JSON)
      const fd2 = new FormData();
      fd2.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'shot2.jpg');
      const r2 = await checked(await cookieReq(mediaBase, authorCookie, { body: fd2 }), 201);
      assert.equal(r2.position, 1);
      assert.match(r2.key, /\.jpg$/);
      assert.equal((await get(r2.url)).headers.get('content-type'), 'image/jpeg');
      uploadedKeys.push(r2.key);

      // 3. Linked-PC ECDSA signed WebP upload larger than 512 KiB (exceeds accounts.js 384 KiB cap)
      const largeWebp = Buffer.concat([WEBP, Buffer.alloc(600 * 1024, 0x42)]);
      const r3 = await checked(await signedRaw(authorKey, 'POST', mediaBase, largeWebp, 'image/webp'), 201);
      assert.equal(r3.position, 2);
      assert.match(r3.key, /\.webp$/);
      assert.equal((await get(r3.url)).headers.get('content-type'), 'image/webp');
      uploadedKeys.push(r3.key);

      // 4. Browser session no-JS multipart POST (no Accept: application/json -> 303 redirect)
      const fd4 = new FormData();
      fd4.append('image', new Blob([PNG], { type: 'image/png' }), 'nojs.png');
      const r4 = await cookieReq(mediaBase, authorCookie, { body: fd4, accept: 'text/html' });
      assert.equal(r4.status, 303);
      assert.equal(r4.headers.get('location'), '/workshop/' + modSlug + '?notice=media_added');

      // No-JS bad type redirects with ?error=media_type
      const fdBad = new FormData();
      fdBad.append('image', new Blob([SVG], { type: 'image/svg+xml' }), 'bad.svg');
      const rBad = await cookieReq(mediaBase, authorCookie, { body: fdBad, accept: 'text/html' });
      assert.equal(rBad.status, 303);
      assert.equal(rBad.headers.get('location'), '/workshop/' + modSlug + '?error=media_type');

      const after4 = await checked(await get(mediaBase), 200);
      assert.equal(after4.media.length, 4);
      uploadedKeys.push(after4.media[3].key);

      // 5..8 Fill remaining 4 slots (using octet-stream and moderator upload to verify both)
      for (let i = 4; i < 8; i++) {
        const cookie = i === 7 ? modCookie : authorCookie;
        const r = await checked(
          await cookieReq(mediaBase, cookie, { body: i % 2 === 0 ? PNG : JPEG, type: 'application/octet-stream' }),
          201
        );
        assert.equal(r.position, i);
        uploadedKeys.push(r.key);
      }
      assert.equal(uploadedKeys.length, 8);
      assert.equal((await mediaBucket.list({ prefix: 'workshop/' + modId + '/' })).objects.length, 8);

      // 9th upload fails 400 media_limit and leaves NO orphaned R2 object!
      const ninth = await cookieReq(mediaBase, authorCookie, { body: PNG, type: 'image/png' });
      assert.equal(ninth.status, 400);
      assert.deepEqual(await ninth.json(), { error: 'media_limit', limit: 8 });
      assert.equal((await mediaBucket.list({ prefix: 'workshop/' + modId + '/' })).objects.length, 8, 'no orphaned R2 object');
    });

    await t.test('reorder updates cover, API responses, and cached catalog/detail HTML', async () => {
      // Bad order payloads -> 400
      assert.equal((await cookieReq(mediaBase + '/order', authorCookie, { method: 'PUT', body: JSON.stringify({ keys: uploadedKeys.slice(0, 7) }), type: 'application/json' })).status, 400);
      assert.equal((await cookieReq(mediaBase + '/order', authorCookie, { method: 'PUT', body: JSON.stringify({ keys: [...uploadedKeys.slice(0, 7), uploadedKeys[0]] }), type: 'application/json' })).status, 400);
      assert.equal((await cookieReq(mediaBase + '/order', authorCookie, { method: 'PUT', body: JSON.stringify({ keys: [...uploadedKeys.slice(0, 7), 'workshop/other/00000000000000000000000000000000.png'] }), type: 'application/json' })).status, 400);

      // Prime anonymous HTML cache before reorder
      const catalogBefore = await (await get('/workshop')).text();
      assert.ok(catalogBefore.includes('src="/media/' + uploadedKeys[0] + '"'));
      const detailBefore = await (await get('/workshop/' + modSlug)).text();
      assert.ok(detailBefore.includes('id="ws-shot" src="/media/' + uploadedKeys[0] + '"'));
      assert.ok(detailBefore.includes('property="og:image" content="https://www.snapmapplus.com/media/' + uploadedKeys[0] + '"'));

      const revBefore = await rev();
      // Move index 2 (WebP) to cover (position 0) using signed linked-PC request
      const reordered = [uploadedKeys[2], uploadedKeys[0], uploadedKeys[1], ...uploadedKeys.slice(3)];
      const orderRes = await checked(await signedJson(authorKey, 'PUT', mediaBase + '/order', { keys: reordered }), 200);
      assert.equal(orderRes.ok, true);
      assert.deepEqual(orderRes.media.map((m) => m.key), reordered);
      assert.deepEqual(orderRes.media.map((m) => m.position), [0, 1, 2, 3, 4, 5, 6, 7]);
      assert.ok((await rev()) > revBefore, 'reorder bumps workshop_revision');

      // Browse JSON reflects new cover and media_count
      const browse = await checked(await get('/workshop/mods?q=gallery'), 200);
      assert.equal(browse.mods[0].cover, '/media/' + reordered[0]);
      assert.equal(browse.mods[0].media_count, 8);

      // Detail JSON reflects new order
      const det = await checked(await get('/workshop/mods/' + modId), 200);
      assert.deepEqual(det.media.map((m) => m.key), reordered);

      // Anonymous catalog and detail HTML reflect new cover immediately (cache busted by workshop_revision)
      const catalogAfter = await (await get('/workshop')).text();
      assert.ok(catalogAfter.includes('src="/media/' + reordered[0] + '"'), 'catalog card cover updated');
      const detailAfter = await (await get('/workshop/' + modSlug)).text();
      assert.ok(detailAfter.includes('id="ws-shot" src="/media/' + reordered[0] + '"'), 'detail hero shot updated');
      assert.ok(detailAfter.includes('property="og:image" content="https://www.snapmapplus.com/media/' + reordered[0] + '"'), 'og:image updated');
    });

    await t.test('delete removes DB row, repacks positions, deletes R2 object, and updates cached HTML', async () => {
      // Invalid filename -> 400; missing valid filename -> 404
      assert.equal((await cookieReq(mediaBase + '/bad.svg', authorCookie, { method: 'DELETE' })).status, 400);
      assert.equal((await cookieReq(mediaBase + '/ABCDEF0123456789ABCDEF0123456789.png', authorCookie, { method: 'DELETE' })).status, 400);
      assert.equal((await cookieReq(mediaBase + '/00000000000000000000000000000000.png', authorCookie, { method: 'DELETE' })).status, 404);

      const current = (await checked(await get(mediaBase), 200)).media;
      const coverKey = current[0].key;
      const coverFile = coverKey.split('/').pop();
      const nextCoverKey = current[1].key;

      const revBefore = await rev();
      const delRes = await checked(await cookieReq(mediaBase + '/' + coverFile, authorCookie, { method: 'DELETE' }), 200);
      assert.equal(delRes.ok, true);
      assert.equal(delRes.media.length, 7);
      assert.deepEqual(delRes.media.map((m) => m.position), [0, 1, 2, 3, 4, 5, 6], 'positions repacked to 0..N-1');
      assert.equal(delRes.media[0].key, nextCoverKey);
      assert.ok((await rev()) > revBefore, 'delete bumps workshop_revision');

      // R2 object deleted
      assert.equal(await mediaBucket.head(coverKey), null, 'deleted screenshot removed from R2');
      assert.equal((await get('/media/' + coverKey)).status, 404);
      assert.equal((await mediaBucket.list({ prefix: 'workshop/' + modId + '/' })).objects.length, 7);

      // Cached anonymous catalog & detail HTML updated
      const catalogHtml = await (await get('/workshop')).text();
      assert.ok(catalogHtml.includes('src="/media/' + nextCoverKey + '"'));
      assert.ok(!catalogHtml.includes(coverKey));

      // No-JS POST .../delete fallback redirects with ?notice=media_removed
      const secondFile = delRes.media[1].key.split('/').pop();
      const secondKey = delRes.media[1].key;
      const noJsDel = await cookieReq(mediaBase + '/' + secondFile + '/delete', authorCookie, {
        method: 'POST',
        accept: 'text/html'
      });
      assert.equal(noJsDel.status, 303);
      assert.equal(noJsDel.headers.get('location'), '/workshop/' + modSlug + '?notice=media_removed');
      assert.equal(await mediaBucket.head(secondKey), null);
      const afterNoJs = await checked(await get(mediaBase), 200);
      assert.equal(afterNoJs.media.length, 6);
      assert.deepEqual(afterNoJs.media.map((m) => m.position), [0, 1, 2, 3, 4, 5]);
    });

    if (browserPath) {
      await t.test('Playwright browser UI: upload, set as cover, reorder, gallery switch, remove with zero CSP/page errors', async () => {
        browser = await chromium.launch({
          executablePath: browserPath,
          headless: true,
          args: ['--disable-background-networking']
        });
        const context = await browser.newContext();
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const errors = [];
        page.on('pageerror', (err) => errors.push(err.message));
        await context.route('**/*', async (route) => {
          const u = new URL(route.request().url());
          if (u.hostname === '127.0.0.1' || u.protocol === 'data:') return route.continue();
          return route.abort();
        });

        // Sign in as author (github 8101)
        await page.goto(url + '/auth/login/github?return=%2Fworkshop%2F' + modSlug);
        await page.locator('input[name=subject]').fill('8101');
        await page.getByRole('button', { name: 'Sign in', exact: true }).click();
        await page.waitForURL(url + '/workshop/' + modSlug);

        // The owner can edit metadata without reloading the gallery or uploading another unit.
        const editor = page.locator('#ws-editor');
        await editor.locator('summary').click();
        await editor.getByLabel('Title').fill('Gallery & props');
        await editor.getByLabel('Summary').fill('A <new> summary');
        await editor.getByRole('button', { name: 'gallery', exact: true }).click();
        await editor.getByRole('button', { name: 'props', exact: true }).click();
        await editor.getByLabel('Custom tag').fill('  Skybox, props ');
        await editor.getByLabel('Custom tag').press('Enter');
        const patch = page.waitForResponse((r) => r.url().endsWith('/workshop/mods/' + modId) && r.request().method() === 'PATCH');
        await editor.getByRole('button', { name: 'Save changes' }).click();
        const saved = await (await patch).json();
        assert.deepEqual(saved.tags, ['props', 'skybox']);
        assert.equal(saved.head_seq, 1);
        await editor.getByText('Listing saved.').waitFor();
        assert.equal(await page.locator('.wk-title').textContent(), 'Gallery & props');
        assert.equal(await page.locator('.wk-lead').textContent(), 'A <new> summary');
        assert.deepEqual(await page.locator('.wk-hero .wk-tags a').allTextContents(), saved.tags);
        assert.equal(await page.locator('.wk-tags a').last().getAttribute('href'), '/workshop?tag=skybox');
        assert.equal(await page.locator('#ws-shot').getAttribute('alt'), 'Screenshot 1 of Gallery & props');
        await editor.getByLabel('Title').fill('Unsaved title');
        await editor.getByLabel('Title').press('Escape');
        assert.equal(await editor.getByLabel('Title').inputValue(), saved.name);
        assert.equal(await editor.evaluate((el) => el.open), false);
        assert.match(await (await get('/workshop/' + modSlug)).text(), /Gallery &amp; props.*A &lt;new&gt; summary/);

        // Open Manage screenshots drawer
        const mgr = page.locator('#ws-media-mgr');
        await mgr.locator('summary').click();
        assert.equal(await page.locator('#ws-media-count').textContent(), '6 / 8');
        assert.equal(await mgr.locator('.wk-mgr-remove-form').count(), 6);
        assert.equal(await mgr.locator('#ws-media-input').evaluate((el) => el.form.id), 'ws-media-form');

        // Upload a new PNG through the file input
        const uploadDone = page.waitForResponse((r) => r.url().endsWith(mediaBase) && r.request().method() === 'POST');
        await page.locator('#ws-media-input').setInputFiles({
          name: 'browser-shot.png',
          mimeType: 'image/png',
          buffer: PNG
        });
        assert.equal((await uploadDone).status(), 201);
        await page.waitForFunction(() => document.getElementById('ws-media-count')?.textContent === '7 / 8');

        // Set the newly added last screenshot as cover
        const lastKey = await page.locator('#ws-media-list .wk-mgr-item').last().getAttribute('data-media-key');
        const coverReq = page.waitForResponse((r) => r.url().endsWith(mediaBase + '/order') && r.request().method() === 'PUT');
        await page.locator('#ws-media-list .wk-mgr-item').last().getByRole('button', { name: 'Set as cover' }).click();
        assert.equal((await coverReq).status(), 200);
        await page.waitForFunction(
          (k) => document.querySelector('#ws-media-list .wk-mgr-item')?.getAttribute('data-media-key') === k,
          lastKey
        );
        assert.equal(await page.locator('#ws-shot').getAttribute('src'), '/media/' + lastKey);

        // Move first screenshot right, then back left
        const moveRightReq = page.waitForResponse((r) => r.url().endsWith(mediaBase + '/order') && r.request().method() === 'PUT');
        await page.locator('#ws-media-list .wk-mgr-item').first().locator('[data-media-right]').click();
        assert.equal((await moveRightReq).status(), 200);
        await page.waitForFunction(
          (k) => document.querySelectorAll('#ws-media-list .wk-mgr-item')[1]?.getAttribute('data-media-key') === k,
          lastKey
        );

        const moveLeftReq = page.waitForResponse((r) => r.url().endsWith(mediaBase + '/order') && r.request().method() === 'PUT');
        await page.locator('#ws-media-list .wk-mgr-item').nth(1).locator('[data-media-left]').click();
        assert.equal((await moveLeftReq).status(), 200);
        await page.waitForFunction(
          (k) => document.querySelector('#ws-media-list .wk-mgr-item')?.getAttribute('data-media-key') === k,
          lastKey
        );

        // Click second thumbnail in gallery to switch active hero image
        const firstThumbHref = await page.locator('#ws-gallery [data-shot]').nth(0).getAttribute('href');
        const secondThumbHref = await page.locator('#ws-gallery [data-shot]').nth(1).getAttribute('href');
        const thirdThumbHref = await page.locator('#ws-gallery [data-shot]').nth(2).getAttribute('href');
        await page.locator('#ws-gallery [data-shot]').nth(1).click();
        assert.equal(await page.locator('#ws-shot').getAttribute('src'), secondThumbHref);

        // Tap main carousel image to open lightbox, cycle with lightbox arrows, and verify inline sync
        await page.locator('#ws-shot').click();
        await page.waitForSelector('dialog.wk-lightbox[open]');
        assert.equal(await page.locator('dialog.wk-lightbox img').getAttribute('src'), secondThumbHref);
        await page.locator('dialog.wk-lightbox .wk-shot-next').click();
        assert.equal(await page.locator('dialog.wk-lightbox img').getAttribute('src'), thirdThumbHref);
        assert.equal(await page.locator('#ws-shot').getAttribute('src'), thirdThumbHref);
        await page.locator('dialog.wk-lightbox .wk-shot-prev').click();
        await page.locator('dialog.wk-lightbox .wk-shot-prev').click();
        assert.equal(await page.locator('dialog.wk-lightbox img').getAttribute('src'), firstThumbHref);
        assert.equal(await page.locator('#ws-shot').getAttribute('src'), firstThumbHref);
        await page.locator('dialog.wk-lightbox .lightbox-close').click();
        assert.equal(await page.locator('dialog.wk-lightbox[open]').count(), 0);

        // Remove the first screenshot via UI button
        const delReq = page.waitForResponse((r) => r.url().includes(mediaBase + '/') && r.request().method() === 'DELETE');
        await page.locator('#ws-media-list .wk-mgr-item').first().locator('[data-media-remove]').click();
        assert.equal((await delReq).status(), 200);
        await page.waitForFunction(() => document.getElementById('ws-media-count')?.textContent === '6 / 8');

        assert.deepEqual(errors, [], 'no runtime or CSP page errors');
      });
    }

    await t.test('delisted (moderated), unpublished, and removed mods enforce media visibility and locks', async () => {
      const current = await checked(await get(mediaBase), 200);
      assert.ok(current.media.length > 0);
      const sampleUrl = current.media[0].url;
      const sampleKey = current.media[0].key;

      // 1. Moderator delist (moderated=1): owner cannot mutate screenshots or see manager UI.
      await checked(
        await cookieReq('/workshop/admin/delist', modCookie, {
          method: 'POST',
          body: JSON.stringify({ id: modId, reason: 'Delist lock check' }),
          type: 'application/json'
        }),
        200
      );
      assert.equal((await cookieReq(mediaBase, authorCookie, { body: PNG, type: 'image/png' })).status, 403);
      assert.equal((await cookieReq(mediaBase + '/' + sampleKey.split('/').pop(), authorCookie, { method: 'DELETE' })).status, 403);
      const delistedOwnerHtml = await (await get('/workshop/' + modSlug, { headers: { Cookie: authorCookie } })).text();
      assert.ok(!delistedOwnerHtml.includes('id="ws-media-mgr"'), 'delisted moderated mod hides manager from owner');
      assert.doesNotMatch(delistedOwnerHtml, /ws-editor/);

      // Restore listing so author can unpublish.
      await checked(
        await cookieReq('/workshop/admin/restore', modCookie, {
          method: 'POST',
          body: JSON.stringify({ id: modId, reason: 'Restore after lock check' }),
          type: 'application/json'
        }),
        200
      );

      // 2. Unpublishing deletes the listing. The browser must leave the old slug.
      await checked(
        await cookieReq('/workshop/mods/' + modId, authorCookie, {
          method: 'PATCH',
          body: JSON.stringify({
            body_md: 'Detailed **markdown** readme.',
            homepage: 'https://example.com/shotpack'
          }),
          type: 'application/json'
        }),
        200
      );
      if (browser) {
        const page = browser.contexts()[0].pages()[0];
        await page.goto(url + '/workshop/' + modSlug);
        await page.locator('[data-manage-open]').click();
        await page.locator('[data-unpublish]').click();
        await page.locator('[data-unpublish]').click();
        await page.waitForURL(url + '/account#mods');
        assert.equal(await page.locator('#mods-empty').count(), 1);
      } else {
        await checked(await signedJson(authorKey, 'PATCH', '/workshop/mods/' + modId, { state: 'unpublished' }));
      }
      assert.equal((await mediaBucket.list({ prefix: 'workshop/' + modId + '/' })).objects.length, 0, 'R2 MEDIA purged');
      assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM mod_media WHERE mod=?').bind(modId).first()).n, 0);
      assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM release WHERE mod=?').bind(modId).first()).n, 0);
      assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM release_section WHERE mod=?').bind(modId).first()).n, 0);
      assert.equal((await get(mediaBase)).status, 404);
      assert.equal((await get(mediaBase, { headers: { Cookie: otherCookie } })).status, 404);
      assert.equal((await get(mediaBase, { headers: { Cookie: authorCookie } })).status, 404);
      assert.equal((await get('/workshop/mods/' + modId)).status, 404);
      assert.equal((await get('/workshop/mods/' + modId, { headers: { Cookie: authorCookie } })).status, 404);
      assert.equal((await get(sampleUrl)).status, 404);
      assert.equal((await get(sampleUrl, { headers: { Cookie: otherCookie } })).status, 404);
      assert.equal((await get(sampleUrl, { headers: { Cookie: authorCookie } })).status, 404, 'purged R2 screenshot is 404 for owner too');
      assert.equal((await cookieReq(mediaBase, authorCookie, { body: PNG, type: 'image/png' })).status, 404, 'cannot upload media while unpublished');
      assert.equal(
        (
          await cookieReq('/workshop/mods/' + modId, authorCookie, {
            method: 'PATCH',
            body: JSON.stringify({ summary: 'blocked while unpublished' }),
            type: 'application/json'
          })
        ).status,
        404,
        'cannot edit listing metadata while unpublished'
      );
      assert.equal((await get('/workshop/' + modSlug, { headers: { Cookie: authorCookie } })).status, 404);

      // Republishing restores listing from mod.json and accepts new screenshots cleanly.
      await uploadUnit(get, authorKey, unit);
      const republished = await checked(
        await signedJson(authorKey, 'POST', '/workshop/mods/' + modId + '/releases', { unit: unit.hash, label: 'v2' }),
        201
      );
      assert.equal(republished.seq, 1);
      const freshShot = await checked(await cookieReq(mediaBase, authorCookie, { body: PNG, type: 'image/png' }), 201);

      // 3. Removed (takedown): returns 451 everywhere including direct /media/workshop/<id>/<file>.
      await checked(
        await cookieReq('/workshop/admin/takedown', modCookie, {
          method: 'POST',
          body: JSON.stringify({ id: modId, reason: 'Takedown media check' }),
          type: 'application/json'
        }),
        200
      );
      const detRes = await get('/workshop/mods/' + modId);
      assert.equal(detRes.status, 451);
      const det = await detRes.json();
      assert.deepEqual(det.media, []);
      assert.equal((await get(mediaBase)).status, 451);
      assert.equal((await get(freshShot.url)).status, 451);
      assert.equal((await get(sampleUrl)).status, 451);
      assert.equal((await cookieReq(mediaBase, authorCookie, { body: PNG, type: 'image/png' })).status, 451);
    });
  } finally {
    await browser?.close();
    await stack?.close();
    if (path.dirname(stateDir) === parent) rmSync(stateDir, { recursive: true, force: true });
  }
});
