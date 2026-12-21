import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { startLocalStack } from '../scripts/local_stack.mjs';
import { key, makeUnit, uploadUnit, signedHeaders, sha } from './workshop_client.mjs';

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
async function checked(res, status = 200) {
  const text = await res.text();
  assert.equal(res.status, status, text);
  return text ? JSON.parse(text) : null;
}
function unzip(buffer) {
  const program =
    'import hashlib,io,json,sys,zipfile\nwith zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:\n assert z.testzip() is None\n assert len(z.namelist())==len(set(z.namelist()))\n print(json.dumps({"mod":json.loads(z.read("mod.json")), "files":{f:hashlib.sha256(z.read(f)).hexdigest() for f in z.namelist() if f!="mod.json"}}))';
  const run = spawnSync(
    process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
    ['-I', '-B', '-c', program],
    { input: buffer, encoding: 'utf8' }
  );
  assert.equal(run.status, 0, String(run.error || run.stderr));
  return JSON.parse(run.stdout);
}
test('website and product connector on live loopback HTTP', async (t) => {
  const parent = path.join(root, 'build', 'e2e');
  mkdirSync(parent, { recursive: true });
  const stateDir = mkdtempSync(path.join(parent, 'run-'));
  let stack, browser, page, profile, session;
  const id = 'liftpack',
    author = key(),
    second = key(),
    base = '/workshop/mods/' + id;
  const v1 = makeUnit(
    { 'entities/riser.decl': 'old lift', 'entities/retired.decl': 'old pad', 'images/lift.dds': 'texture bytes' },
    { kind: 'release', name: id, mod: { name: 'Foundry Lift' } }
  );
  const v2 = makeUnit(
    { 'entities/elevator.decl': 'new lift', 'images/lift.dds': 'texture bytes' },
    { kind: 'release', name: id, mod: { name: 'Foundry Lift', renamed: { 'entities/riser': 'entities/elevator' } } }
  );
  const slice = makeUnit({ 'entities/riser.decl': 'old lift' }, { kind: 'entity', name: 'entities/riser' });
  const mapPath = '/mods/unit/' + slice.hash + '/archive';
  let mapBytes, reportId;
  try {
    for (let i = 0; i < 2; i++) {
      const run = spawnSync(
        process.execPath,
        ['scripts/migrate_discussions.mjs', '--fixture', 'tests/community_fixture.json', '--state-dir', stateDir],
        { cwd: root, encoding: 'utf8' }
      );
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(JSON.parse(run.stdout.trim().split('\n').at(-1)), {
        posts: 1,
        comments: 1,
        replies: 1,
        reactions: 2
      });
    }
    stack = await startLocalStack({ port: 0, stateDir, mockIdentity: true });
    const { url, db } = stack;
    const get = (path, opts) => fetch(url + path, opts);
    const signed = (k, method, path, value, extra = {}) => {
      const body = value === undefined ? '' : JSON.stringify(value);
      return get(path, {
        method,
        body: method === 'GET' ? undefined : body,
        headers: signedHeaders(k, method, path, body, { 'Content-Type': 'application/json', ...extra })
      });
    };
    const cookieWrite = (path, value, method = 'POST', cookie = session) =>
      get(path, {
        method,
        body: JSON.stringify(value),
        headers: { Cookie: cookie, Origin: url, 'Content-Type': 'application/json' }
      });
    async function challenge(action) {
      return (await get('/__local/challenge', { method: 'POST', body: action, headers: { Origin: url } })).text();
    }
    async function login(provider, subject) {
      const first = await get('/auth/login/' + provider + '?return=%2Fworkshop', { redirect: 'manual' });
      await first.text();
      assert.equal(first.status, 303);
      const binder = first.headers.getSetCookie()[0].split(';')[0];
      const consent = await fetch(first.headers.get('location'), {
        method: 'POST',
        redirect: 'manual',
        body: new URLSearchParams({ subject })
      });
      await consent.text();
      const callback = consent.headers.get('location');
      assert.ok(callback?.startsWith(url + '/auth/callback/'));
      const missingCookie = await fetch(callback, { redirect: 'manual' });
      await missingCookie.text();
      assert.equal(missingCookie.status, 401);
      const done = await fetch(callback, { redirect: 'manual', headers: { Cookie: binder } });
      assert.equal(done.status, 303, await done.text());
      const set = done.headers.getSetCookie().find((s) => s.startsWith('sp_session='));
      for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax']) assert.ok(set.includes(flag), flag);
      const replay = await fetch(callback, { redirect: 'manual', headers: { Cookie: binder } });
      await replay.text();
      assert.equal(replay.status, 401);
      return set.split(';')[0];
    }
    async function link(k, name, useBrowser) {
      const data = await checked(await signed(k, 'POST', '/account/device/start', { name }));
      assert.match(data.user_code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      const poll = () => signed(k, 'POST', '/account/device/poll', { device_code: data.device_code });
      assert.equal((await checked(await poll())).state, 'pending');
      if (useBrowser && page) {
        await page.goto(data.verification_uri);
        assert.equal(await page.locator('strong').textContent(), name);
        await page.getByRole('button', { name: 'Confirm PC' }).click();
        await page.getByRole('heading', { name: 'PC linked' }).waitFor();
      } else {
        const res = await get('/link', {
          method: 'POST',
          headers: { Cookie: session, Origin: url },
          body: new URLSearchParams({ code: data.user_code })
        });
        assert.equal(res.status, 200, await res.text());
      }
      assert.equal((await checked(await poll())).state, 'linked');
      return data;
    }
    await t.test('homepage, guide and webhook-populated releases without visitor or cron polling', async () => {
      const home = await get('/');
      assert.equal(home.status, 200);
      assert.ok(home.headers.get('Content-Security-Policy'));
      assert.match(await home.text(), /href="\/workshop"/);
      const guide = await get('/guides/player');
      assert.equal(guide.status, 200);
      const guidePage = await guide.text();
      for (const anchor of ['installing-snapmap', 'using-the-workshop', 'when-a-mod-changes'])
        assert.ok(guidePage.includes('id="' + anchor + '"'), anchor);
      const legacyGuide = await get('/snapmap-plus-guide.html', { redirect: 'manual' });
      assert.equal(legacyGuide.status, 301);
      assert.equal(legacyGuide.headers.get('location'), url + '/guides/player');
      const modding = await get('/guides/modding');
      assert.equal(modding.status, 200);
      const first = stack.stats.releaseFetches;
      assert.equal(first, 1);
      for (let i = 0; i < 4; i++)
        assert.equal((await checked(await get('/releases/latest'))).latest.tag_name, 'v1.0-local');
      assert.equal(stack.stats.releaseFetches, first);
      await (await stack.mf.getWorker('snapmap-platform-local')).scheduled({ cron: '*/10 * * * *' });
      assert.equal(stack.stats.releaseFetches, first);
    });
    await t.test('migration, post and reply identity, FTS search and SSR social preview', async () => {
      const result = await checked(await get('/community/search?q=elevator'));
      assert.equal(result.discussions[0].number, 42);
      const detail = await checked(await get('/community/discussions/42'));
      // Public JSON names the author by profile only: never the account id or the sign-in provider.
      assert.equal(detail.author.id, undefined);
      assert.match(detail.author.login, /^user-[0-9a-f]{10}$/);
      assert.ok(!JSON.stringify(detail).includes('github:'));
      assert.equal(detail.thread.length, 2);
      assert.equal(detail.comments[0].replies.length, 1);
      assert.match(detail.bodyHTML, /media\/community\/liftmaker\/old.png/);
      const html = await (await get('/discussions/42')).text();
      assert.match(html, /og:title" content="Building a lift"/);
      assert.match(html, /twitter:card/);
    });
    await t.test('all four identity exchanges, one-use browser state, session cookie and origin check', async () => {
      for (const [provider, subject] of [
        ['google', '109876543210987654321'],
        ['steam', '76561198000000042'],
        ['discord', '314159'],
        ['github', '4242']
      ]) {
        session = await login(provider, subject);
        const me = await checked(await get('/auth/me', { headers: { Cookie: session } }));
        const row = await db
          .prepare('SELECT a.handle FROM identity i JOIN account a ON a.id=i.account WHERE i.provider=? AND i.subject=?')
          .bind(provider, subject)
          .first();
        assert.equal(me.handle, row.handle);
        assert.equal(me.id, undefined);
      }
      const denied = await get('/account/subscriptions', {
        method: 'POST',
        headers: { Cookie: session, Origin: 'https://untrusted.invalid' },
        body: '{"subscriptions":[]}'
      });
      assert.equal(denied.status, 403);
    });
    if (browserPath) {
      browser = await chromium.launch({
        executablePath: browserPath,
        headless: true,
        args: ['--disable-background-networking']
      });
      profile = await browser.newContext();
      page = await profile.newPage();
      page.setDefaultTimeout(8000);
      await profile.route('**/*', async (route) => {
        const u = new URL(route.request().url());
        if (u.hostname === '127.0.0.1' || u.protocol === 'data:') return route.continue();
        return route.abort();
      });
      await t.test('browser signs in, follows callback and retains a script-inaccessible session', async () => {
        await page.goto(url + '/auth/login/github?return=%2Fdiscussions%2F42');
        await page.getByRole('button', { name: 'Sign in' }).click();
        await page.waitForURL(url + '/discussions/42');
        const cookie = (await profile.cookies()).find((c) => c.name === 'sp_session');
        assert.ok(cookie?.httpOnly && cookie.secure);
        assert.equal(cookie.sameSite, 'Lax');
        assert.ok(!(await page.evaluate(() => document.cookie)).includes('sp_session'));
        assert.equal(await page.getByRole('heading', { name: 'Building a lift' }).count(), 1);
      });
    }
    await t.test('signed device links for two PCs, key ownership and timestamp boundaries', async () => {
      const data = await link(author, 'First PC', true);
      await link(second, 'Second PC', false);
      assert.equal(
        (await signed(second, 'POST', '/account/device/poll', { device_code: data.device_code })).status,
        410
      );
      const now = Math.floor(Date.now() / 1000);
      for (const delta of [-305, 305])
        assert.equal(
          (await signed(author, 'GET', '/account/subscriptions', undefined, { 'X-SP-Timestamp': String(now + delta) }))
            .status,
          401
        );
      const headers = signedHeaders(author, 'GET', '/account/subscriptions', '');
      headers['X-SP-Timestamp'] = String(now - 2);
      assert.equal((await get('/account/subscriptions', { headers })).status, 401);
    });
    await t.test('Workshop overwrite drops private files and preserves independent Bethesda claims', async () => {
      await uploadUnit(get, author, v1);
      await uploadUnit(get, author, slice);
      const pending = 'pending:' + '5'.repeat(32);
      for (const ref of [pending, 'item-live-42'])
        await checked(
          await signed(author, 'POST', '/mods/map/claim', { ref, secret: sha(ref), rev: 1, units: [slice.hash] }),
          201
        );
      assert.equal(
        (await signed(author, 'POST', '/mods/map/release', { ref: pending, secret: sha(pending), rev: 2 })).status,
        204
      );
      mapBytes = Buffer.from(await (await get(mapPath)).arrayBuffer());
      assert.equal(
        (await checked(await signed(author, 'POST', base + '/releases', { unit: v1.hash, label: 'First lift' }), 201))
          .seq,
        1
      );
      await checked(
        await signed(author, 'PATCH', base, {
          slug: 'foundry-lift',
          summary: 'An elevator for the foundry',
          tags: ['mechanism']
        })
      );
      await uploadUnit(get, author, v2);
      const rel = await checked(
        await signed(author, 'POST', base + '/releases', {
          unit: v2.hash,
          label: 'Second lift',
          notes: 'Replaced the pad.',
          product_min: '1.0.0'
        }),
        201
      );
      assert.deepEqual(rel.changed_roots, ['entities/riser']);
      assert.deepEqual(rel.removed_roots, ['entities/retired']);
      const heads = await checked(
        await get('/workshop/heads', { method: 'POST', body: JSON.stringify({ mods: [id] }) })
      );
      assert.deepEqual(heads[id], {
        seq: 2, unit: v2.hash, bytes: rel.bytes, name: 'Foundry Lift', state: 'listed', product_min: '1.0.0'
      });
      const detail = await checked(await get(base));
      assert.deepEqual(detail.releases.map(r => r.unit), [v2.hash]);
      assert.equal((await get('/mods/unit/' + v1.hash + '/archive')).status, 404);
      assert.equal((await get('/mods/blob/' + sha('old pad'))).status, 404);
      assert.equal(await (await get('/mods/blob/' + sha('old lift'))).text(), 'old lift');
      assert.deepEqual(Buffer.from(await (await get(mapPath)).arrayBuffer()), mapBytes);
    });
    await t.test('Workshop browse, FTS, tag, OG and real ZIP extraction with exact SHA-256', async () => {
      const result = await checked(await get('/workshop/mods?q=elevator&tag=mechanism&sort=subscribers'));
      assert.equal(result.mods[0].id, id);
      assert.equal((await checked(await get('/workshop/mods?tag=absent'))).mods.length, 0);
      const html = await (await get('/workshop/foundry-lift')).text();
      for (const token of [
        'og:title',
        'twitter:card',
        '<dt>Size</dt>',
        'Updated <time',
        'snapmapplus://subscribe/liftpack',
        'Download ZIP'
      ])
        assert.ok(html.includes(token), token);
      assert.doesNotMatch(
        html,
        /Release notes|Release history|Breaking changes|Rollback|Roll back|First lift|Second lift|Replaced the pad\.|<dt>Release<\/dt>|>v[0-9]+</
      );
      const catalogHtml = await (await get('/workshop?q=elevator&tag=mechanism')).text();
      for (const token of ['Mod Workshop', 'href="/workshop/foundry-lift"', 'name="sort"', 'Clear filters', 'role="search"'])
        assert.ok(catalogHtml.includes(token), token);
      assert.doesNotMatch(catalogHtml, /Release notes|Release history|Rollback|Roll back|>v[0-9]+</);
      const accountHtml = await (await get('/account', { headers: { Cookie: session } })).text();
      assert.ok(accountHtml.includes('Foundry Lift'));
      assert.doesNotMatch(accountHtml, /Rollback|Roll back|>v[0-9]+</);
      assert.ok(html.includes('class="st-crumbs"') && html.includes('data-signin-open'));
      const red = await get(base + '/download', { redirect: 'manual' });
      assert.equal(red.status, 302);
      const archive = await fetch(new URL(red.headers.get('location'), url));
      assert.equal(archive.status, 200);
      const contents = unzip(Buffer.from(await archive.arrayBuffer()));
      assert.deepEqual(contents.mod['snapmap-plus'], { format: 2, salt: id });
      assert.equal(contents.mod.salt, undefined);
      assert.equal(contents.mod.format, undefined);
      assert.equal(contents.mod.name, 'Foundry Lift');
      assert.deepEqual(contents.files, Object.fromEntries(v2.list.map((f) => [f.path, f.sha256])));
    });
    await t.test('subscription on browser, sync and stale merge across two linked PCs, report form', async () => {
      if (page) {
        await page.goto(url + '/workshop/foundry-lift');
        await page.getByRole('button', { name: 'Subscribe', exact: true }).click();
        await page.getByRole('button', { name: 'Unsubscribe', exact: true }).waitFor();
        // Owner sees Manage listing and does not see Report on their own mod.
        assert.equal(await page.getByRole('button', { name: 'Manage listing', exact: true }).count(), 1);
        assert.equal(await page.getByRole('button', { name: 'Report', exact: true }).count(), 0);
        // A signed-in visitor can open and submit the Report dialog.
        const visitorCtx = await browser.newContext();
        const visitorPage = await visitorCtx.newPage();
        visitorPage.setDefaultTimeout(8000);
        await visitorCtx.route('**/*', async (route) => {
          const u = new URL(route.request().url());
          if (u.hostname === '127.0.0.1' || u.protocol === 'data:') return route.continue();
          return route.abort();
        });
        await visitorPage.goto(url + '/auth/login/github?return=%2Fworkshop%2Ffoundry-lift');
        await visitorPage.locator('input[name=subject]').fill('8888');
        await visitorPage.getByRole('button', { name: 'Sign in', exact: true }).click();
        await visitorPage.waitForURL(url + '/workshop/foundry-lift');
        await visitorPage.getByRole('button', { name: 'Report', exact: true }).click();
        await visitorPage.locator('dialog textarea').fill('Verify this listing');
        const reply = visitorPage.waitForResponse(
          (res) => res.url().endsWith(base + '/report') && res.request().method() === 'POST'
        );
        await visitorPage.getByRole('button', { name: 'Send report' }).click();
        assert.ok((await reply).ok());
        await visitorCtx.close();
      } else {
        await checked(
          await cookieWrite('/account/subscriptions', {
            subscriptions: [{ mod: id, state: 'subscribed', changed_at: Date.now() }]
          })
        );
        assert.ok((await cookieWrite(base + '/report', { reason: 'Verify this listing' })).ok);
      }
      reportId = (await db.prepare('SELECT id FROM report WHERE mod=?').bind(id).first()).id;
      const a = (await checked(await signed(author, 'GET', '/account/subscriptions'))).subscriptions[0];
      assert.equal(a.state, 'subscribed');
      const sync = await checked(
        await signed(second, 'POST', '/account/subscriptions', {
          subscriptions: [{ ...a, state: 'unsubscribed', changed_at: a.changed_at - 1 }]
        })
      );
      assert.deepEqual(sync.subscriptions[0], a);
    });
    await t.test('community compose, verified comment, reaction, adopted edit and persisted FTS', async () => {
      const input = { title: 'A new elevator', categoryId: 'general', body: 'Working pressure plate instructions.' };
      assert.equal((await cookieWrite('/community/discussions', input)).status, 403);
      let n;
      if (page) {
        await page.goto(url + '/discussions/new');
        await page.locator('input[name=title]').fill(input.title);
        await page.locator('[contenteditable=true]').fill(input.body);
        await page.getByRole('button', { name: 'Publish post' }).click();
        await page.waitForURL(/\/discussions\/\d+$/);
        n = Number(page.url().split('/').at(-1));
        await page.locator('[contenteditable=true]').fill('Tested the interlock.');
        const saved = page.waitForResponse(
          (res) => res.url().endsWith('/comments') && res.request().method() === 'POST'
        );
        await page.getByRole('button', { name: 'Post comment' }).click();
        assert.ok((await saved).ok());
        await page.waitForURL(/#comment-/);
        const reacted = page.waitForResponse((res) => res.url().endsWith('/discussions/reactions'));
        await page.getByRole('button', { name: 'Upvote' }).first().click();
        assert.ok((await reacted).ok());
      } else {
        n = (
          await checked(
            await cookieWrite('/community/discussions', { ...input, turnstile: await challenge('community_post') })
          )
        ).number;
        await checked(
          await cookieWrite('/community/discussions/' + n + '/comments', {
            body: 'Tested the interlock.',
            turnstile: await challenge('community_comment')
          })
        );
        await checked(await cookieWrite('/community/reactions', { subjectId: 'post-' + n, content: 'THUMBS_UP' }));
      }
      const written = await checked(await get('/community/discussions/' + n));
      assert.equal(written.commentCount, 1);
      assert.equal(written.reactionCount, 1);
      assert.ok((await checked(await get('/community/search?q=interlock'))).discussions.some((p) => p.number === n));
      await checked(
        await cookieWrite(
          '/community/discussions/42',
          { title: 'Building a lift', body: 'The original author updated this elevator guide.' },
          'PATCH'
        )
      );
    });
    await t.test(
      'open report protects the listing, takedown overrides cached bytes, restored map survives unpublish and device revocation',
      async () => {
        assert.equal((await signed(author, 'PATCH', base, { state: 'unpublished' })).status, 409);
        const modSession = await login('github', '777');
        await db.prepare("UPDATE account SET role='mod' WHERE id='github:777'").run();
        const action = { id, reason: 'Fixture takedown', report_id: reportId };
        assert.equal((await cookieWrite('/workshop/admin/takedown', action)).status, 403);
        await checked(await cookieWrite('/workshop/admin/takedown', action, 'POST', modSession));
        assert.equal((await get(mapPath)).status, 451);
        assert.equal((await get('/mods/blob/' + slice.list[0].sha256)).status, 451);
        assert.equal((await db.prepare("SELECT count(*) n FROM audit WHERE action='takedown'").first()).n, 1);
        assert.equal((await signed(author, 'PATCH', base, { state: 'unpublished' })).status, 403);
        await checked(await cookieWrite('/workshop/admin/restore', { id, reason: 'Reviewed' }, 'POST', modSession));
        assert.deepEqual(await checked(await signed(author, 'PATCH', base, { state: 'unpublished' })),
          { id, state: 'unpublished', deleted: true });
        const kept = await get(mapPath);
        assert.equal(kept.status, 200);
        assert.deepEqual(Buffer.from(await kept.arrayBuffer()), mapBytes);
        const stale = await checked(await signed(second, 'POST', '/account/subscriptions', {
          subscriptions: ['subscribed', 'unsubscribed'].map(state => ({ mod: id, state, changed_at: Date.now() }))
        }));
        assert.deepEqual(stale.subscriptions, []);
        assert.equal(await db.prepare('SELECT * FROM subscription WHERE mod=?').bind(id).first(), null);
        await checked(await cookieWrite('/account/device/unlink', { key: second.pub }));
        assert.equal((await signed(second, 'GET', '/account/subscriptions')).status, 403);
      }
    );
  } finally {
    await browser?.close();
    await stack?.close();
    if (path.dirname(stateDir) === parent) rmSync(stateDir, { recursive: true, force: true });
  }
});
