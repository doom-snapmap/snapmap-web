// Regression tests for all confirmed publishing pipeline, web API, quota, media, and UX bugfixes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { startLocalStack } from '../scripts/local_stack.mjs';
import { key, makeUnit, uploadUnit, signedHeaders, zip } from './workshop_client.mjs';
import { sweepMediaOrphans } from '../api/community.js';
import { unitVerdict } from '../api/mods_store.js';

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

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cf000000040001c1662b100000000049454e44ae426082',
  'hex'
);

async function checked(res, status = 200) {
  const text = await res.text();
  assert.equal(res.status, status, text);
  return text ? JSON.parse(text) : null;
}

function unzipAll(buffer) {
  const program =
    'import io,json,sys,zipfile\nwith zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:\n assert z.testzip() is None\n print(json.dumps({f: z.read(f).decode("utf-8", "replace") for f in z.namelist()}))';
  const run = spawnSync(
    process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
    ['-I', '-B', '-c', program],
    { input: buffer, encoding: 'utf8' }
  );
  assert.equal(run.status, 0, String(run.error || run.stderr));
  return JSON.parse(run.stdout);
}

test('unitVerdict admits collision/ author folder', () => {
  const manifest = new TextEncoder().encode(
    JSON.stringify({
      files: [{ path: 'collision/crate.bmodel', sha256: 'a'.repeat(64), size: 12 }],
      format: 2,
      game: [],
      mod: { name: 'Crate' },
      root: { kind: 'release', name: 'crate001' }
    })
  );
  const verdict = unitVerdict(manifest);
  assert.equal(verdict.error, undefined, verdict.error);
  assert.equal(verdict.files.length, 1);
});

test('publishing pipeline, API security, media lifecycle, and UX regressions on live stack', async (t) => {
  const parent = path.join(root, 'build', 'pipeline-fixes');
  mkdirSync(parent, { recursive: true });
  const stateDir = mkdtempSync(path.join(parent, 'run-'));
  let stack, browser;
  try {
    stack = await startLocalStack({ port: 0, stateDir, mockIdentity: true });
    const { url, db } = stack;
    const mediaBucket = await stack.mf.getR2Bucket('MEDIA');
    const get = (p, init = {}) => {
      const headers = new Headers(init.headers || {});
      if (!headers.has('Connection')) headers.set('Connection', 'close');
      return fetch(url + p, { redirect: 'manual', ...init, headers });
    };
    const signed = (k, method, p, value, extra = {}) => {
      const body = value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value);
      return get(p, {
        method,
        body: method === 'GET' || method === 'HEAD' || method === 'DELETE' ? undefined : body,
        headers: signedHeaders(k, method, p, body, { 'Content-Type': 'application/json', Accept: 'application/json', ...extra })
      });
    };
    const cookieWrite = (p, cookie, value, method = 'POST', extra = {}) =>
      get(p, {
        method,
        body: value === undefined ? undefined : typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value),
        headers: {
          Cookie: cookie,
          Origin: url,
          Accept: 'application/json',
          ...(value !== undefined && !Buffer.isBuffer(value) ? { 'Content-Type': 'application/json' } : {}),
          ...extra
        }
      });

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
      const started = await checked(await signed(k, 'POST', '/account/device/start', { name }), 200);
      const confirm = await get('/link', {
        method: 'POST',
        headers: { Cookie: cookie, Origin: url },
        body: new URLSearchParams({ code: started.user_code })
      });
      assert.equal(confirm.status, 200, await confirm.text());
    }

    const authorCookie = await signIn('github', '9101');
    const visitorCookie = await signIn('github', '9102');
    const authorKey = key();
    await linkKey(authorKey, authorCookie, 'Pipeline PC');

    await t.test('CSP allows Cloudflare Web Analytics, /sign-in redirects 302, trailing slashes normalize', async () => {
      const home = await get('/workshop');
      const csp = home.headers.get('content-security-policy') || '';
      assert.ok(csp.includes('https://static.cloudflareinsights.com'), 'CSP script-src allows cloudflareinsights');
      assert.ok(csp.includes('https://cloudflareinsights.com'), 'CSP connect-src allows cloudflareinsights');

      const red = await get('/sign-in?return=%2Faccount');
      assert.equal(red.status, 302);
      assert.equal(red.headers.get('location'), '/auth/signin?return=%2Faccount');

      const signinPageRes = await get('/auth/signin/');
      assert.equal(signinPageRes.status, 200);
      const signinHtml = await signinPageRes.text();
      assert.ok(!signinHtml.includes('id="signin-dialog"'), 'no redundant sign-in dialog on /auth/signin');
      assert.ok(!signinHtml.includes('class="account-signin"'), 'no redundant header Sign in button on /auth/signin');

      assert.equal((await get('/account/', { headers: { Cookie: authorCookie } })).status, 200);
      assert.equal((await get('/link/', { headers: { Cookie: authorCookie } })).status, 200);
      assert.equal((await get('/workshop/')).status, 200);
    });

    let drainingPack;
    await t.test('collision/ upload, derivative resalted mod (spelled !== id), republish previous files, and unfolded Download ZIP', async () => {
      const modId = 'deriv001';
      const u1 = makeUnit(
        {
          'collision/pillar.bmodel': 'bmodel-bytes',
          'entities/pillar.decl': 'pillar v1'
        },
        {
          kind: 'release',
          name: modId,
          spelled: 'orig0001',
          mod: {
            name: 'Pillar Pack',
            editor: {
              tabs: { custom: { name: 'Custom' } },
              tiles: {
                owned_tile: { entity: 'entities/pillar', title: 'Owned' },
                stock_tile: { decl: 'stock/crate', title: 'Stock' }
              }
            },
            strings: {
              title: 'Direct',
              it: { title: 'Other', extra: 'Pi\u00f9', pillar: 'Pilastro' },
              english: { note: 'Note', pillar: 'Other' },
              en: { '#str_pillar': 'Pillar', title: 'Other' },
              Z: { note: 'Later' }
            }
          }
        }
      );
      const u2 = makeUnit(
        {
          'collision/pillar.bmodel': 'bmodel-bytes',
          'entities/pillar.decl': 'pillar v2'
        },
        { kind: 'release', name: modId, spelled: 'orig0001', mod: { name: 'Pillar Pack', strings: { it: { label: 'Pilastro' } } } }
      );
      await uploadUnit((p, init) => fetch(url + p, init), authorKey, u1);
      await uploadUnit((p, init) => fetch(url + p, init), authorKey, u2);
      const packs = await stack.mf.getR2Bucket('MODS');
      const original = await packs.list({ prefix: 'pack/' + u1.hash + '/' });
      assert.equal(original.objects.length, 1);
      drainingPack = original.objects[0].key;

      // Publish v1 with spelled='orig0001' !== modId='deriv001' and collision/ asset
      const r1 = await checked(
        await signed(authorKey, 'POST', '/workshop/mods/' + modId + '/releases', { unit: u1.hash, label: 'v1' }),
        201
      );
      assert.equal(r1.seq, 1);

      // Verify Download ZIP has snapmap-plus wrapper AND unfolds editor/editor.json + editor/strings.json
      const dlRed = await get('/workshop/mods/' + modId + '/download');
      assert.equal(dlRed.status, 302);
      const dlRes = await fetch(new URL(dlRed.headers.get('location'), url));
      assert.equal(dlRes.status, 200);
      const zip = unzipAll(Buffer.from(await dlRes.arrayBuffer()));
      const modJson = JSON.parse(zip['mod.json']);
      assert.deepEqual(modJson['snapmap-plus'], { format: 2, salt: modId });
      assert.equal(modJson.salt, undefined);
      assert.equal(modJson.format, undefined);
      assert.equal(modJson.editor, undefined);
      assert.equal(modJson.strings, undefined);
      const editorJson = JSON.parse(zip['editor/editor.json']);
      assert.deepEqual(editorJson.tabs, { custom: { name: 'Custom' } });
      assert.equal(editorJson.tiles.owned_tile, undefined, 'owned tile with entity is stripped');
      assert.deepEqual(editorJson.tiles.stock_tile, { decl: 'stock/crate', title: 'Stock' });
      assert.deepEqual(JSON.parse(zip['editor/strings.json']), { title: 'Direct', '#str_pillar': 'Pillar', extra: 'Pi\u00f9', note: 'Note' });
      assert.equal(Object.keys(zip).some(path => path.startsWith('editor/strings/')), false);

      // Publish v2
      const r2 = await checked(
        await signed(authorKey, 'POST', '/workshop/mods/' + modId + '/releases', { unit: u2.hash, label: 'v2' }),
        201
      );
      assert.equal(r2.seq, 2);
      const second = await get('/workshop/mods/' + modId + '/download');
      const download = await fetch(new URL(second.headers.get('location'), url));
      const inline = unzipAll(Buffer.from(await download.arrayBuffer()));
      assert.deepEqual(JSON.parse(inline['mod.json']).strings, { label: 'Pilastro' });

      // Idempotent retry on current head (u2) stays seq=2
      const r2Again = await checked(
        await signed(authorKey, 'POST', '/workshop/mods/' + modId + '/releases', { unit: u2.hash, label: 'v2' }),
        200
      );
      assert.equal(r2Again.seq, 2);

      // Overwriting retired u1. The shared collision model survives, so only the
      // old private decl needs to be reuploaded before publishing it as seq 3.
      assert.equal((await signed(authorKey, 'POST', '/workshop/mods/' + modId + '/releases',
        { unit: u1.hash, label: 'v1 revert' })).status, 409);
      const restored = await uploadUnit((p, init) => fetch(url + p, init), authorKey, u1);
      assert.deepEqual(restored.missing, [u1.list.find(f => f.path === 'entities/pillar.decl').sha256]);
      const r3 = await checked(
        await signed(authorKey, 'POST', '/workshop/mods/' + modId + '/releases', { unit: u1.hash, label: 'v1 revert' }),
        201
      );
      assert.equal(r3.seq, 3);
      const heads = await checked(
        await get('/workshop/heads', { method: 'POST', body: JSON.stringify({ mods: [modId] }) }),
        200
      );
      assert.equal(heads[modId].seq, 3);
      assert.equal(heads[modId].unit, u1.hash);
    });

    await t.test('unauthenticated garbage-signature archive PUT never spends victim key quota', async () => {
      const victim = key();
      const u = makeUnit({ 'entities/test.decl': 'hello' }, { kind: 'entity', name: 'entities/test' });
      // Begin the unit legitimately so checkUnitArchiveIn reaches verifySigned
      const begun = await get('/mods/unit/' + u.hash + '/begin', {
        method: 'POST',
        body: u.manifest,
        headers: signedHeaders(victim, 'POST', '/mods/unit/' + u.hash + '/begin', u.manifest, {
          'Content-Type': 'application/json',
          'Content-Length': String(u.manifest.length)
        })
      });
      assert.equal(begun.status, 200);
      // Send a valid ZIP with victim's X-Publisher-Key and a garbage signature -> 403
      const payload = zip([
        { name: 'unit.json', data: u.manifest },
        { name: 'entities/test.decl', data: Buffer.from('hello') }
      ]);
      const badRes = await get('/mods/unit/' + u.hash + '/archive', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/zip',
          'Content-Length': String(payload.length),
          'X-Publisher-Key': victim.pub,
          'X-Publisher-Name': 'victim',
          'X-Publisher-Signature': 'A'.repeat(86),
          'X-SP-Timestamp': String(Math.floor(Date.now() / 1000))
        },
        body: payload
      });
      assert.equal(badRes.status, 403, await badRes.text());
      // Victim key still completes upload cleanly.
      await uploadUnit((p, init) => fetch(url + p, init), victim, u);
    });

    await t.test('browser clock-skew Subscribe/Unsubscribe always succeeds; linked PC keeps LWW', async () => {
      const modId = 'deriv001';
      const futureTs = Date.now() + 200_000;
      // Linked PC subscribes with a clock +200s ahead of the browser.
      const pcSub = await checked(
        await signed(authorKey, 'POST', '/account/subscriptions', {
          subscriptions: [{ mod: modId, state: 'subscribed', changed_at: futureTs }]
        }),
        200
      );
      assert.equal(pcSub.subscriptions.find((s) => s.mod === modId).state, 'subscribed');

      // Browser sends Date.now() (< futureTs) to unsubscribe — must succeed and advance changed_at!
      const browserUnsub = await checked(
        await cookieWrite('/account/subscriptions', authorCookie, {
          subscriptions: [{ mod: modId, state: 'unsubscribed', changed_at: Date.now() }]
        }),
        200
      );
      const row = browserUnsub.subscriptions.find((s) => s.mod === modId);
      assert.equal(row.state, 'unsubscribed');
      assert.ok(row.changed_at > futureTs, 'changed_at advanced past skewed PC clock');

      // Linked PC sending older timestamp still loses via LWW
      const stalePc = await checked(
        await signed(authorKey, 'POST', '/account/subscriptions', {
          subscriptions: [{ mod: modId, state: 'subscribed', changed_at: futureTs }]
        }),
        200
      );
      assert.equal(stalePc.subscriptions.find((s) => s.mod === modId).state, 'unsubscribed');
    });

    await t.test('unpublish deletes the listing and live R2 packs while preserving the salt owner', async () => {
      const modId = 'deriv001';
      await checked(
        await signed(authorKey, 'PATCH', '/workshop/mods/' + modId, {
          summary: 'Architectural pillars for SnapMap.',
          body_md: '# Pillar Pack\nFull readme.',
          homepage: 'https://example.com/pillars',
          tags: ['props', 'architecture']
        }),
        200
      );
      const up = await checked(
        await get('/workshop/mods/' + modId + '/media', {
          method: 'POST',
          body: PNG,
          headers: signedHeaders(authorKey, 'POST', '/workshop/mods/' + modId + '/media', PNG, {
            'Content-Type': 'image/png',
            Accept: 'application/json'
          })
        }),
        201
      );
      assert.notEqual(await mediaBucket.head(up.key), null);

      const packs = await stack.mf.getR2Bucket('MODS');
      const units = (await db.prepare('SELECT DISTINCT unit FROM release WHERE mod=?').bind(modId).all()).results;
      const before = (await packs.list()).objects.map(o => o.key);
      const ours = k => units.some(r => k.startsWith('pack/' + r.unit + '/'));
      // Compaction of the original shared model pack keeps its previous key
      // for in-flight downloads. worker_purge_test covers the drain alarm.
      assert.ok(before.includes(drainingPack));
      assert.equal(before.filter(k => ours(k) && k !== drainingPack).length, 2);
      const deleted = await checked(await signed(authorKey, 'PATCH', '/workshop/mods/' + modId,
        { state: 'unpublished', name: 'Ignored field' }), 200);
      assert.deepEqual(deleted, { id: modId, state: 'unpublished', deleted: true });
      assert.deepEqual((await packs.list()).objects.map(o => o.key), before.filter(k => !ours(k) || k === drainingPack));
      const ns = await stack.mf.getDurableObjectNamespace('UNIT_REGISTRY');
      assert.equal((await ns.get(ns.idFromName('registry')).stats()).deadLater, 1);

      // R2 MEDIA object and D1 media/release/listing payloads are wiped
      assert.equal(await mediaBucket.head(up.key), null, 'R2 screenshot object deleted on unpublish');
      assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM mod_media WHERE mod=?').bind(modId).first()).n, 0);
      assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM release WHERE mod=?').bind(modId).first()).n, 0);
      assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM release_section WHERE mod=?').bind(modId).first()).n, 0);
      assert.equal((await get('/workshop/mods/' + modId + '/media')).status, 404);
      assert.equal((await get(up.url)).status, 404);

      for (const table of ['workshop_blob', 'report', 'subscription'])
        assert.equal(await db.prepare('SELECT 1 FROM ' + table + ' WHERE mod=?').bind(modId).first(), null);
      assert.equal(await db.prepare('SELECT * FROM mod WHERE id=?').bind(modId).first(), null);
      assert.equal((await signed(authorKey, 'GET', '/workshop/mods/' + modId + '/media')).status, 404);
      assert.equal((await signed(authorKey, 'GET', '/workshop/mods/' + modId)).status, 404);
      const html = await (await get('/account', { headers: { Cookie: authorCookie } })).text();
      assert.ok(html.includes('id="mods-empty"'));
      assert.ok(!html.includes('Pillar Pack'));
      const heads = await checked(
        await get('/workshop/heads', { method: 'POST', body: JSON.stringify({ mods: [modId] }) }),
        200
      );
      assert.deepEqual(heads[modId], { state: 'missing' });
    });

    await t.test('/link renders HTML error pages for browser and JSON for Accept: application/json; OAuth cancel redirects to /auth/signin', async () => {
      const badHtml = await get('/link?code=BAD', { headers: { Cookie: authorCookie, Accept: 'text/html' } });
      assert.equal(badHtml.status, 400);
      assert.match(badHtml.headers.get('content-type'), /text\/html/);
      assert.ok((await badHtml.text()).includes('Invalid code'));

      const badJson = await get('/link?code=BAD', { headers: { Cookie: authorCookie, Accept: 'application/json' } });
      assert.equal(badJson.status, 400);
      assert.deepEqual(await badJson.json(), { error: 'device_code' });

      const expHtml = await get('/link?code=AAAA-AAAA', { headers: { Cookie: authorCookie, Accept: 'text/html' } });
      assert.equal(expHtml.status, 410);
      assert.match(expHtml.headers.get('content-type'), /text\/html/);
      assert.ok((await expHtml.text()).includes('Code expired'));

      const postOut = await get('/link', {
        method: 'POST',
        headers: { Origin: url, Accept: 'text/html' },
        body: new URLSearchParams({ code: 'AAAA-AAAA' })
      });
      assert.equal(postOut.status, 401);
      assert.match(postOut.headers.get('content-type'), /text\/html/);
      assert.ok((await postOut.text()).includes('Sign in to confirm'));

      const postUnavail = await get('/link', {
        method: 'POST',
        headers: { Cookie: authorCookie, Origin: url, Accept: 'text/html' },
        body: new URLSearchParams({ code: 'AAAA-AAAA' })
      });
      assert.equal(postUnavail.status, 409);
      assert.match(postUnavail.headers.get('content-type'), /text\/html/);
      assert.ok((await postUnavail.text()).includes('Code unavailable'));

      // Ordinary OAuth cancel redirects to /auth/signin instead of 401 JSON
      const startLogin = await get('/auth/login/github?return=%2Faccount');
      const state = new URL(startLogin.headers.get('location')).searchParams.get('state');
      const binder = startLogin.headers.getSetCookie().find((s) => s.startsWith('sp_login=')).split(';')[0];
      const cancelled = await get('/auth/callback/github?state=' + state + '&error=access_denied', {
        headers: { Cookie: binder }
      });
      assert.equal(cancelled.status, 303);
      assert.equal(cancelled.headers.get('location'), url + '/auth/signin?return=%2Faccount');
    });

    await t.test('open-report deduplication and community media cleanup + orphan sweep', async () => {
      const modId = 'deriv001';
      const fresh = makeUnit({ 'entities/pillar.decl': 'new pillar' },
        { kind: 'release', name: modId, mod: { name: 'Pillar Pack' } });
      await uploadUnit(get, authorKey, fresh);
      const published = await checked(await signed(authorKey, 'POST', '/workshop/publish', { id: modId, unit: fresh.hash }), 201);
      assert.equal(published.seq, 1);
      await checked(await signed(authorKey, 'PATCH', '/workshop/mods/' + modId, { state: 'unlisted' }), 200);
      const rep1 = await cookieWrite('/workshop/mods/' + modId + '/report', visitorCookie, { reason: 'First report' });
      assert.equal(rep1.status, 201);
      const rep2 = await cookieWrite('/workshop/mods/' + modId + '/report', visitorCookie, { reason: 'Duplicate report' });
      assert.equal(rep2.status, 409);

      // Upload two community images: one exclusive to a post, one shared with another post, plus one orphan
      const up1 = await checked(
        await cookieWrite('/media/upload', authorCookie, PNG, 'POST', { 'Content-Type': 'image/png' }),
        200
      );
      const up2 = await checked(
        await cookieWrite('/media/upload', authorCookie, PNG, 'POST', { 'Content-Type': 'image/png' }),
        200
      );
      const upOrphan = await checked(
        await cookieWrite('/media/upload', authorCookie, PNG, 'POST', { 'Content-Type': 'image/png' }),
        200
      );
      const key1 = new URL(up1.url).pathname.slice(7);
      const key2 = new URL(up2.url).pathname.slice(7);
      const keyOrphan = new URL(upOrphan.url).pathname.slice(7);

      const tok1 = await (await get('/__local/challenge', { method: 'POST', body: 'community_post', headers: { Origin: url } })).text();
      const post1 = await checked(
        await cookieWrite('/community/discussions', authorCookie, {
          title: 'Media post 1',
          categoryId: 'general',
          body: 'Exclusive: ![](' + up1.url + ')\nShared: ![](' + up2.url + ')',
          turnstile: tok1
        }),
        200
      );
      const tok2 = await (await get('/__local/challenge', { method: 'POST', body: 'community_post', headers: { Origin: url } })).text();
      await checked(
        await cookieWrite('/community/discussions', authorCookie, {
          title: 'Media post 2',
          categoryId: 'general',
          body: 'Still uses shared: ![](' + up2.url + ')',
          turnstile: tok2
        }),
        200
      );

      // Delete post 1 -> key1 deleted from R2, key2 retained because post 2 references it!
      assert.equal((await cookieWrite('/community/discussions/' + post1.number, authorCookie, undefined, 'DELETE')).status, 200);
      assert.equal(await mediaBucket.head(key1), null, 'exclusive media removed on post delete');
      assert.notEqual(await mediaBucket.head(key2), null, 'shared media preserved');

      // Sweep with minAgeMs=24h keeps fresh orphan; sweep with future nowMs deletes orphan and keeps key2!
      const freshSweep = await sweepMediaOrphans({ DB: db, MEDIA: mediaBucket });
      assert.equal(freshSweep.deleted, 0);
      assert.notEqual(await mediaBucket.head(keyOrphan), null);

      const oldSweep = await sweepMediaOrphans({ DB: db, MEDIA: mediaBucket }, { nowMs: Date.now() + 90_000_000 });
      assert.equal(oldSweep.deleted, 1);
      assert.equal(await mediaBucket.head(keyOrphan), null, 'orphan >24h swept');
      assert.notEqual(await mediaBucket.head(key2), null, 'referenced media survives sweep');
    });

    await t.test('/account lists Your Mods with status badges', async () => {
      const html = await (await get('/account', { headers: { Cookie: authorCookie } })).text();
      assert.ok(html.includes('id="mods"'), 'Your Mods section present');
      assert.ok(html.includes('Pillar Pack'), 'owned mod listed');
      assert.ok(html.includes('Unlisted'), 'non-listed status badge shown');
      assert.ok(html.includes('href="/workshop/deriv001"'), 'Manage link points to mod page');
    });

    await t.test('linking provider reclaims empty single-identity orphan account, refuses non-empty, preserves slot_taken', async () => {
      async function linkProvider(provider, subject, cookie) {
        const first = await get('/auth/link/' + provider, {
          headers: { Cookie: cookie, 'Sec-Fetch-Site': 'same-origin' }
        });
        assert.equal(first.status, 303);
        const binder = first.headers.getSetCookie().find((s) => s.startsWith('sp_login=')).split(';')[0];
        const consent = await fetch(first.headers.get('location'), {
          method: 'POST',
          redirect: 'manual',
          body: new URLSearchParams({ subject })
        });
        assert.equal(consent.status, 303);
        return fetch(consent.headers.get('location'), {
          redirect: 'manual',
          headers: { Cookie: binder + '; ' + cookie }
        });
      }

      // (1) Accidental sign-in creates empty orphan Google account; linking it from main Discord account reclaims it.
      const mainCookie = await signIn('discord', '99101');
      const mainAcct = await db.prepare("SELECT account FROM identity WHERE provider='discord' AND subject='99101'").first();
      const orphanCookie = await signIn('google', '99102');
      const orphanAcct = await db.prepare("SELECT account FROM identity WHERE provider='google' AND subject='99102'").first();
      assert.notEqual(orphanAcct.account, mainAcct.account);

      const claimed = await linkProvider('google', '99102', mainCookie);
      assert.equal(claimed.status, 303);
      assert.equal(claimed.headers.get('location'), url + '/account?notice=provider_linked#sign-in');
      const movedIdent = await db.prepare("SELECT account FROM identity WHERE provider='google' AND subject='99102'").first();
      assert.equal(movedIdent.account, mainAcct.account, 'identity reassigned to main account');
      assert.equal(await db.prepare('SELECT 1 FROM account WHERE id=?').bind(orphanAcct.account).first(), null, 'empty orphan account removed');
      assert.equal((await get('/auth/me', { headers: { Cookie: orphanCookie } })).status, 401, 'orphan sessions cleared');

      // (2) Account with any data (subscription, post, device, mod, second identity, or suspended state) still refuses with provider_in_use.
      const busyCookie = await signIn('steam', '76561198000099103');
      const busyAcct = await db.prepare("SELECT account FROM identity WHERE provider='steam' AND subject='76561198000099103'").first();
      await db.prepare("INSERT INTO subscription VALUES(?,'deriv001','subscribed',1)").bind(busyAcct.account).run();
      const refusedSub = await linkProvider('steam', '76561198000099103', mainCookie);
      assert.equal(refusedSub.headers.get('location'), url + '/account?error=provider_in_use#sign-in');
      assert.notEqual(await db.prepare('SELECT 1 FROM account WHERE id=?').bind(busyAcct.account).first(), null);
      assert.equal((await get('/auth/me', { headers: { Cookie: busyCookie } })).status, 200);
      await db.prepare('DELETE FROM subscription WHERE account=?').bind(busyAcct.account).run();
      await db.prepare("INSERT INTO workshop_generation(id,gen,dirty,owner) VALUES('owned001',3,0,?)").bind(busyAcct.account).run();
      const reserved = await linkProvider('steam', '76561198000099103', mainCookie);
      assert.equal(reserved.headers.get('location'), url + '/account?error=provider_in_use#sign-in');

      // Suspended account with zero rows still refuses with provider_in_use.
      await signIn('github', '99104');
      const suspAcct = await db.prepare("SELECT account FROM identity WHERE provider='github' AND subject='99104'").first();
      await db.prepare("UPDATE account SET state='suspended' WHERE id=?").bind(suspAcct.account).run();
      const refusedSusp = await linkProvider('github', '99104', mainCookie);
      assert.equal(refusedSusp.headers.get('location'), url + '/account?error=provider_in_use#sign-in');
      assert.notEqual(await db.prepare('SELECT 1 FROM account WHERE id=?').bind(suspAcct.account).first(), null);

      // (3) provider_slot_taken still takes precedence when current account already has that provider.
      // Bypass linkStart's already-linked redirect by inserting a login_attempt directly (simulating race).
      await signIn('google', '99105');
      const slotOrphan = await db.prepare("SELECT account FROM identity WHERE provider='google' AND subject='99105'").first();
      // mainAccount already has google:99102; if another google:99105 callback completes, provider_slot_taken must win and NOT delete slotOrphan!
      const altStart = await get('/auth/login/google?return=%2Faccount');
      const altState = new URL(altStart.headers.get('location')).searchParams.get('state');
      const altBinder = altStart.headers.getSetCookie().find((s) => s.startsWith('sp_login=')).split(';')[0];
      await db.prepare('UPDATE login_attempt SET link_account=? WHERE state=?').bind(mainAcct.account, altState).run();
      const altConsent = await fetch(altStart.headers.get('location'), {
        method: 'POST',
        redirect: 'manual',
        body: new URLSearchParams({ subject: '99105' })
      });
      const slotTaken = await fetch(altConsent.headers.get('location'), {
        redirect: 'manual',
        headers: { Cookie: altBinder + '; ' + mainCookie }
      });
      assert.equal(slotTaken.headers.get('location'), url + '/account?error=provider_slot_taken#sign-in');
      assert.notEqual(await db.prepare('SELECT 1 FROM account WHERE id=?').bind(slotOrphan.account).first(), null, 'orphan untouched when slot already taken');
    });

    if (browserPath) {
      await t.test('Community localStorage draft restore preserves Markdown formatting via preview', async () => {
        browser = await chromium.launch({
          executablePath: browserPath,
          headless: true,
          args: ['--disable-background-networking']
        });
        const ctx = await browser.newContext();
        const page = await ctx.newPage();
        page.setDefaultTimeout(10000);
        await ctx.route('**/*', (route) => {
          const u = new URL(route.request().url());
          if (u.hostname === '127.0.0.1' || u.protocol === 'data:') return route.continue();
          return route.abort();
        });
        await page.goto(url + '/auth/login/github?return=%2Fdiscussions%2Fnew');
        await page.locator('input[name=subject]').fill('9101');
        await page.getByRole('button', { name: 'Sign in', exact: true }).click();
        await page.waitForURL(url + '/discussions/new');

        await page.evaluate(() => {
          localStorage.setItem(
            'discussions:draft:/discussions/posts:',
            JSON.stringify({ title: 'Draft Title', body: '**Bold** text\n\nSecond paragraph' })
          );
        });
        await page.reload();
        await page.waitForFunction(() => Boolean(document.querySelector('.rte-area strong')));
        const html = await page.locator('.rte-area').innerHTML();
        assert.ok(html.includes('<strong>Bold</strong>'), 'bold rendered as HTML in RTE: ' + html);
        assert.ok(html.includes('Second paragraph'), 'second paragraph preserved: ' + html);
        await ctx.close();
      });
    }
  } finally {
    await browser?.close();
    await stack?.close();
    if (path.dirname(stateDir) === parent) rmSync(stateDir, { recursive: true, force: true });
  }
});
