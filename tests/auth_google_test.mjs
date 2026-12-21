import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startLocalStack } from '../scripts/local_stack.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const SUB = '109876543210987654321';
const now = () => Math.floor(Date.now() / 1000);

// One stack with the loopback identity simulator, one standby stack with no provider credentials.
test('Google sign-in, provider list, Sign in page, form sign-out, account and link pages', async (t) => {
  const parent = path.join(root, 'build', 'auth-google');
  mkdirSync(parent, { recursive: true });
  const dirs = [mkdtempSync(path.join(parent, 'run-')), mkdtempSync(path.join(parent, 'run-'))];
  let stack, bare;
  try {
    stack = await startLocalStack({ port: 0, stateDir: dirs[0], mockIdentity: true });
    bare = await startLocalStack({ port: 0, stateDir: dirs[1] });
    const { url, db } = stack;
    const get = (p, init) => fetch(url + p, { redirect: 'manual', ...init });
    const attempt = async (provider = 'google', ret = '%2Fworkshop') => {
      const res = await get('/auth/login/' + provider + '?return=' + ret);
      assert.equal(res.status, 303);
      return {
        res,
        target: new URL(res.headers.get('location')),
        binder: res.headers.getSetCookie().find((s) => s.startsWith('sp_login=')).split(';')[0]
      };
    };
    // Walk the simulator's consent step and return the callback URL it redirects to.
    const consent = async (target, subject) => {
      const done = await fetch(target, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ subject }) });
      assert.equal(done.status, 303);
      return done.headers.get('location');
    };
    async function signIn(subject = SUB, ret) {
      const { target, binder } = await attempt('google', ret);
      const callback = await consent(target, subject);
      const done = await fetch(callback, { redirect: 'manual', headers: { Cookie: binder } });
      assert.equal(done.status, 303, await done.text());
      return done.headers.getSetCookie().find((s) => s.startsWith('sp_session=')).split(';')[0];
    }

    await t.test('login redirect carries code flow, openid profile scope and an S256 challenge', async () => {
      const { res, target } = await attempt();
      assert.equal(target.origin + target.pathname, new URL(res.headers.get('location')).origin + '/authorize/google');
      const q = target.searchParams;
      assert.equal(q.get('response_type'), 'code');
      assert.equal(q.get('scope'), 'openid profile');
      assert.equal(q.get('code_challenge_method'), 'S256');
      assert.match(q.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
      assert.match(q.get('state'), /^[0-9a-f]{64}$/);
      assert.equal(q.get('client_id'), 'local');
      assert.equal(q.get('redirect_uri'), url + '/auth/callback/google');
      const cookie = res.headers.getSetCookie().find((s) => s.startsWith('sp_login='));
      for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax']) assert.ok(cookie.includes(flag), flag);
      const row = await db.prepare('SELECT provider,return_path FROM login_attempt WHERE state=?').bind(q.get('state')).first();
      assert.deepEqual({ ...row }, { provider: 'google', return_path: '/workshop' });
    });

    await t.test('callback needs the browser cookie, the right state, and works once', async () => {
      const { target, binder } = await attempt();
      const callback = await consent(target, SUB);
      assert.equal((await fetch(callback, { redirect: 'manual' })).status, 401, 'no browser cookie');
      const wrong = new URL(callback);
      wrong.searchParams.set('state', '0'.repeat(64));
      assert.equal((await fetch(wrong, { redirect: 'manual', headers: { Cookie: binder } })).status, 401, 'wrong state');
      const missing = new URL(callback);
      missing.searchParams.delete('state');
      assert.equal((await fetch(missing, { redirect: 'manual', headers: { Cookie: binder } })).status, 401, 'no state');
      const other = await attempt();
      assert.equal((await fetch(callback, { redirect: 'manual', headers: { Cookie: other.binder } })).status, 401, 'other browser');
      assert.equal((await fetch(callback, { redirect: 'manual', headers: { Cookie: binder } })).status, 303);
      assert.equal((await fetch(callback, { redirect: 'manual', headers: { Cookie: binder } })).status, 401, 'replay');
    });

    await t.test('a token exchange with the wrong PKCE verifier is refused', async () => {
      const { target, binder } = await attempt();
      const callback = await consent(target, SUB);
      await db.prepare('UPDATE login_attempt SET verifier=? WHERE state=?').bind('f'.repeat(64), target.searchParams.get('state')).run();
      const res = await fetch(callback, { redirect: 'manual', headers: { Cookie: binder } });
      assert.equal(res.status, 401);
      assert.deepEqual(await res.json(), { error: 'authorization_code' });
      assert.ok(!res.headers.getSetCookie().some((s) => s.startsWith('sp_session=') && !s.includes('Max-Age=0')));
    });

    let session, handle;
    await t.test('a successful flow creates the account, identity and a locked-down session', async () => {
      const { target, binder } = await attempt('google', '%2Fdiscussions');
      const callback = await consent(target, SUB);
      const done = await fetch(callback, { redirect: 'manual', headers: { Cookie: binder } });
      assert.equal(done.status, 303);
      assert.equal(done.headers.get('location'), url + '/discussions');
      const set = done.headers.getSetCookie().find((s) => s.startsWith('sp_session='));
      for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax']) assert.ok(set.includes(flag), flag);
      session = set.split(';')[0];
      const account = await db.prepare('SELECT id,handle,display,avatar,role FROM account WHERE id=?').bind('google:' + SUB).first();
      // A new account gets a neutral random username, and a Google name (usually a legal name) is not kept.
      assert.match(account.handle, /^user-[0-9a-f]{10}$/);
      handle = account.handle;
      assert.deepEqual({ ...account }, {
        id: 'google:' + SUB,
        handle,
        display: handle,
        avatar: 'https://lh3.googleusercontent.com/a/local-' + SUB,
        role: 'user'
      });
      const identity = await db.prepare("SELECT account FROM identity WHERE provider='google' AND subject=?").bind(SUB).first();
      assert.equal(identity.account, 'google:' + SUB);
      const me = await (await get('/auth/me', { headers: { Cookie: session } })).json();
      // /auth/me is the public profile: never the account id, the provider or an email.
      assert.deepEqual(Object.keys(me).sort(), ['avatar', 'bio', 'display', 'handle']);
      assert.equal(me.handle, handle);
      assert.equal(me.display, handle);
      assert.equal(me.avatar, 'https://lh3.googleusercontent.com/a/local-' + SUB);
      // Provider tokens are never stored: no column of any account table holds the simulator's access tokens.
      const dump = JSON.stringify((await db.prepare('SELECT * FROM session').all()).results);
      assert.ok(!/access_token|client_secret/.test(dump));
    });

    await t.test('a bare profile falls back to given_name and drops a non-https picture', async () => {
      const bareSession = await signIn('0012345');
      const me = await (await get('/auth/me', { headers: { Cookie: bareSession } })).json();
      assert.equal(me.display, me.handle);
      assert.equal(me.avatar, '');
    });

    await t.test('provider list: all four when configured, Steam alone with no credentials', async () => {
      const on = await get('/auth/providers');
      assert.equal(on.headers.get('cache-control'), 'public, max-age=300');
      assert.deepEqual((await on.json()).providers, ['google', 'steam', 'discord', 'github']);
      const off = await fetch(bare.url + '/auth/providers');
      assert.equal(off.headers.get('cache-control'), 'public, max-age=300');
      assert.deepEqual((await off.json()).providers, ['steam']);
      const res = await fetch(bare.url + '/auth/login/google?return=%2Fworkshop', { redirect: 'manual' });
      assert.equal(res.status, 503);
      assert.deepEqual(await res.json(), { error: 'provider_unconfigured' });
      const cbOff = await fetch(bare.url + '/auth/callback/google?state=' + 'a'.repeat(64) + '&code=x', {
        redirect: 'manual',
        headers: { Cookie: 'sp_login=' + 'b'.repeat(64) }
      });
      assert.equal(cbOff.status, 503);
      assert.deepEqual(await cbOff.json(), { error: 'provider_unconfigured' });
      assert.equal((await fetch(bare.url + '/auth/login/github', { redirect: 'manual' })).status, 503);
      assert.equal((await fetch(bare.url + '/auth/login/steam', { redirect: 'manual' })).status, 303);
    });

    await t.test('Sign in page shows buttons only for enabled providers and bounces signed-in visitors', async () => {
      const buttons = (html) =>
        [...html.matchAll(/<a class="provider-btn provider-(\w+)"[^>]*?( hidden)?>/g)].map((m) => [m[1], !m[2]]);
      const page = await get('/auth/signin?return=%2Fdiscussions%2F42');
      assert.equal(page.status, 200);
      assert.match(page.headers.get('cache-control'), /no-store/);
      const html = await page.text();
      assert.match(html, /<h1[^>]*>Sign in to Snapmap\+<\/h1>/);
      assert.ok(html.includes('/auth/login/google?return=%2Fdiscussions%2F42'));
      const shown = buttons(html);
      assert.ok(shown.length >= 4);
      for (const [, visible] of shown) assert.ok(visible);
      assert.deepEqual([...new Set(shown.map(([id]) => id))], ['google', 'steam', 'discord', 'github']);
      const limited = buttons(await (await fetch(bare.url + '/auth/signin')).text());
      assert.deepEqual(
        [...new Set(limited.filter(([, visible]) => visible).map(([id]) => id))],
        ['steam'],
        'only Steam is visible without credentials'
      );
      const back = await get('/auth/signin?return=%2Fdiscussions%2F42', { headers: { Cookie: session } });
      assert.equal(back.status, 303);
      assert.equal(back.headers.get('location'), '/discussions/42');
      assert.equal((await get('/auth/signin', { headers: { Cookie: session } })).headers.get('location'), '/');
      for (const hostile of [
        'https://evil.invalid',
        '//evil.invalid',
        '///evil.invalid',
        '/.//evil.invalid',
        '/a/..//evil.invalid',
        '/\\evil.invalid',
        '/foo\x7fbar'
      ]) {
        const red = await get('/auth/signin?return=' + encodeURIComponent(hostile), { headers: { Cookie: session } });
        assert.equal(red.status, 303, hostile);
        assert.equal(red.headers.get('location'), '/workshop', hostile);
      }
    });

    await t.test('/account is private; signed in it lists subscriptions, devices and sign-in identities', async () => {
      const out = await get('/account');
      assert.equal(out.status, 303);
      assert.equal(out.headers.get('location'), '/auth/signin?return=/account');
      const id = 'google:' + SUB;
      const key = 'K'.repeat(86) + 'A';
      await db.batch([
        db.prepare("INSERT INTO mod(id,owner,slug,name,summary,state,created,updated) VALUES('modaaaa1',?,'sky-lift','Sky <Lift>','Rides up',  'listed',1,1)").bind(id),
        db.prepare("INSERT INTO mod(id,owner,slug,name,summary,state,created,updated) VALUES('modaaaa2',?,'gone-mod','Gone Mod','',  'removed',1,1)").bind(id),
        db.prepare("INSERT INTO subscription VALUES(?,'modaaaa1','subscribed',1)").bind(id),
        db.prepare("INSERT INTO subscription VALUES(?,'modaaaa2','subscribed',1)").bind(id),
        db.prepare('INSERT INTO device(key,account,name,linked,last_seen) VALUES(?,?,?,?,?)').bind(key, id, 'Rig <b>One</b>', 1700000000, 1),
        db.prepare('INSERT INTO device(key,account,name,linked,last_seen,revoked) VALUES(?,?,?,?,?,?)').bind('Z'.repeat(86) + 'A', id, 'Old laptop', 1600000000, 1, 1650000000)
      ]);
      const res = await get('/account', { headers: { Cookie: session } });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('cache-control'), /no-store/);
      const html = await res.text();
      assert.ok(html.includes(handle));
      assert.ok(!html.includes('google:' + SUB), 'the account id stays off the page');
      assert.match(html, /id="subscriptions"/);
      assert.match(html, /id="devices"/);
      assert.ok(html.includes('href="/workshop/sky-lift"'));
      assert.ok(html.includes('Sky &lt;Lift&gt;') && !html.includes('Sky <Lift>'));
      assert.ok(html.includes('Unavailable'));
      assert.ok(!html.includes('href="/workshop/gone-mod"'));
      assert.ok(html.includes('Rig &lt;b&gt;One&lt;/b&gt;') && !html.includes('<b>One</b>'));
      assert.ok(html.includes('2023-11-14'));
      assert.ok(html.includes('>' + key.slice(0, 12) + '<'));
      assert.ok(html.includes('data-unlink="' + key + '"'));
      assert.ok(!html.includes('data-unlink="' + 'Z'.repeat(86)));
      assert.ok(html.includes('Revoked'));
      assert.ok(html.includes('/assets/account.js'));
      assert.ok(html.includes('Google'), 'linked sign-in identity');
      assert.ok(!html.includes('>MOD<'));
      await db.prepare("UPDATE account SET role='mod' WHERE id=?").bind(id).run();
      assert.ok((await (await get('/account', { headers: { Cookie: session } })).text()).includes('MOD'));
      // Another signed-in account cannot see or unlink the first user's subscriptions or devices.
      const otherSession = await signIn('999888777');
      const otherPage = await get('/account', { headers: { Cookie: otherSession } });
      assert.equal(otherPage.status, 200);
      assert.match(otherPage.headers.get('cache-control'), /no-store/);
      const otherHtml = await otherPage.text();
      assert.ok(!otherHtml.includes('Sky &lt;Lift&gt;') && !otherHtml.includes('Rig &lt;b&gt;One&lt;/b&gt;'));
      assert.ok(!otherHtml.includes(key.slice(0, 12)));
      await get('/account/device/unlink', {
        method: 'POST',
        headers: { Cookie: otherSession, Origin: url, 'Content-Type': 'application/json' },
        body: JSON.stringify({ key })
      });
      assert.ok((await (await get('/account', { headers: { Cookie: session } })).text()).includes('data-unlink="' + key + '"'));
      // The script posts to this route, so the page works with the unchanged JSON contract.
      const unlink = await get('/account/device/unlink', {
        method: 'POST',
        headers: { Cookie: session, Origin: url, 'Content-Type': 'application/json' },
        body: JSON.stringify({ key })
      });
      assert.equal(unlink.status, 200);
      assert.ok((await (await get('/account', { headers: { Cookie: session } })).text()).includes('data-unlink') === false);
    });

    await t.test('/link renders its three states and confirms with the existing form', async () => {
      const empty = await (await get('/link')).text();
      assert.match(empty, /<h1[^>]*>Link this PC to Snapmap\+<\/h1>/);
      assert.match(empty, /name="code"[^>]*maxlength="9"|maxlength="9"[^>]*name="code"/);
      assert.ok(empty.includes('placeholder="XXXX-XXXX"') && empty.includes('autocomplete="off"'));
      const code = 'ABCD-EFGH';
      const key = 'Q'.repeat(86) + 'A';
      await db.prepare('INSERT INTO device_link(user_code,device_code_hash,key,name,expires) VALUES(?,?,?,?,?)').bind(code, 'h'.repeat(64), key, 'Desk <PC>', now() + 600).run();
      const out = await (await get('/link?code=' + code)).text();
      assert.ok(out.includes('Sign in to confirm this PC'));
      assert.ok(out.includes('/auth/login/google?return=%2Flink%3Fcode%3D' + code));
      assert.ok(out.includes(code));
      assert.ok(!out.includes('Confirm PC'));
      const mine = await (await get('/link?code=' + code, { headers: { Cookie: session } })).text();
      assert.equal((mine.match(/<strong/g) || []).length, 1);
      assert.ok(mine.includes('<strong class="link-device-name">Desk &lt;PC&gt;</strong>'));
      assert.ok(mine.includes('QQQQQQQQQQQQQQQQ&hellip;'));
      assert.ok(mine.includes('Confirm PC') && mine.includes('href="/"'));
      assert.ok(mine.includes(handle));
      const done = await get('/link', {
        method: 'POST',
        headers: { Cookie: session, Origin: url },
        body: new URLSearchParams({ code })
      });
      assert.equal(done.status, 200);
      const html = await done.text();
      assert.match(html, /<h1[^>]*>PC linked<\/h1>/);
      assert.ok(html.includes('Return to Snapmap+ on this PC.') && html.includes('href="/workshop"'));
      assert.equal((await get('/link?code=ZZZZ', { headers: { Cookie: session } })).status, 400);
      assert.equal((await get('/link?code=AAAA-AAAA', { headers: { Cookie: session } })).status, 410);
    });

    await t.test('sign-out keeps its JSON reply and redirects the header form', async () => {
      const guest = await signIn('424242');
      const noOrigin = await get('/auth/logout', { method: 'POST', headers: { Cookie: guest } });
      assert.equal(noOrigin.status, 403);
      const form = await get('/auth/logout', {
        method: 'POST',
        headers: { Cookie: guest, Origin: url, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ return: '/discussions/42' })
      });
      assert.equal(form.status, 303);
      assert.equal(form.headers.get('location'), '/discussions/42');
      assert.ok(form.headers.getSetCookie().some((s) => s.startsWith('sp_session=;') && s.includes('Max-Age=0')));
      assert.equal((await get('/auth/me', { headers: { Cookie: guest } })).status, 401);
      const hostile = await signIn('424243');
      const away = await get('/auth/logout', {
        method: 'POST',
        headers: { Cookie: hostile, Origin: url, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ return: '/.//evil.invalid' })
      });
      assert.equal(away.headers.get('location'), '/workshop');
      const json = await signIn('424244');
      const res = await get('/auth/logout', { method: 'POST', headers: { Cookie: json, Origin: url } });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { ok: true });
      assert.equal((await get('/auth/me', { headers: { Cookie: json } })).status, 401);
    });

    await t.test('SSR pages never cache signed-in HTML and vary on Cookie', async () => {
      for (const route of ['/account', '/link', '/discussions', '/workshop', '/workshop/sky-lift']) {
        const res = await get(route, { headers: { Cookie: session } });
        assert.equal(res.status, 200, route);
        assert.match(res.headers.get('cache-control') || '', /private.*no-store|no-store/i, route + ' cache-control');
        assert.match(res.headers.get('vary') || '', /\bCookie\b/i, route + ' vary');
      }
      const viewer = await signIn('777666555');
      const viewerMe = await (await get('/auth/me', { headers: { Cookie: viewer } })).json();
      assert.equal((await get('/workshop', { headers: { Cookie: viewer } })).status, 200);
      const anonWorkshop = await get('/workshop');
      assert.equal(anonWorkshop.status, 200);
      assert.match(anonWorkshop.headers.get('vary') || '', /\bCookie\b/i);
      const anonHtml = await anonWorkshop.text();
      const anonHeader = anonHtml.match(/<header[\s\S]*?<\/header>/)?.[0] || '';
      assert.ok(!anonHeader.includes(handle), 'signed-out workshop header never leaks signed-in identity');
      assert.ok(!anonHtml.includes('class="account-link"') && !anonHtml.includes('role-badge'), 'signed-out workshop never caches signed-in chrome');
      assert.ok(!anonHtml.includes(viewerMe.handle), 'signed-out workshop never leaks non-author signed-in visitor');
      assert.ok(anonHtml.includes('<span class="wk-card-author-name">' + handle + '</span>'), 'public catalog card shows mod author');
      assert.ok(anonHtml.includes('data-signin-open'), 'signed-out workshop renders Sign in control');
    });
  } finally {
    await stack?.close();
    await bare?.close();
    for (const dir of dirs) if (path.dirname(dir) === parent) rmSync(dir, { recursive: true, force: true });
  }
});

test('Google sign-up and account linking tolerate BOM/whitespace secrets and fail cleanly on invalid client secrets', async (t) => {
  const parent = path.join(root, 'build', 'auth-google-bom');
  mkdirSync(parent, { recursive: true });
  const dirs = [
    mkdtempSync(path.join(parent, 'bom-')),
    mkdtempSync(path.join(parent, 'bad-')),
    mkdtempSync(path.join(parent, 'empty-'))
  ];
  let bomStack, badStack, emptyStack;
  try {
    bomStack = await startLocalStack({
      port: 0,
      stateDir: dirs[0],
      mockIdentity: true,
      bindings: {
        GOOGLE_CLIENT_ID: ' "local" ',
        GOOGLE_CLIENT_SECRET: '\uFEFF"local"\r\n'
      }
    });
    badStack = await startLocalStack({
      port: 0,
      stateDir: dirs[1],
      mockIdentity: true,
      bindings: {
        GOOGLE_CLIENT_SECRET: 'wrong-secret'
      }
    });
    emptyStack = await startLocalStack({
      port: 0,
      stateDir: dirs[2],
      mockIdentity: true,
      bindings: {
        GOOGLE_CLIENT_SECRET: '\uFEFF\r\n'
      }
    });

    const addGoogleCallbackParams = (href) => {
      const cb = new URL(href);
      cb.searchParams.set('scope', 'profile https://www.googleapis.com/auth/userinfo.profile openid');
      cb.searchParams.set('authuser', '0');
      cb.searchParams.set('prompt', 'consent');
      cb.searchParams.set('iss', 'https://accounts.google.com');
      return cb.href;
    };

    const runOAuth = async (stack, startPath, subject, sessionCookie = '', extraGoogleParams = false, cbHeaders = {}) => {
      const headers = {};
      if (sessionCookie) headers.Cookie = sessionCookie;
      if (startPath.startsWith('/auth/link/')) headers['Sec-Fetch-Site'] = 'same-origin';
      const start = await fetch(stack.url + startPath, { redirect: 'manual', headers });
      assert.equal(start.status, 303, startPath);
      const target = new URL(start.headers.get('location'));
      const binder = start.headers.getSetCookie().find((s) => s.startsWith('sp_login=')).split(';')[0];
      const consent = await fetch(target, {
        method: 'POST',
        redirect: 'manual',
        body: new URLSearchParams({ subject })
      });
      assert.equal(consent.status, 303);
      let callback = consent.headers.get('location');
      if (extraGoogleParams) callback = addGoogleCallbackParams(callback);
      const jar = [binder, sessionCookie].filter(Boolean).join('; ');
      return {
        target,
        done: await fetch(callback, { redirect: 'manual', headers: { Cookie: jar, ...cbHeaders } })
      };
    };

    await t.test('BOM-prefixed GOOGLE_CLIENT_SECRET succeeds for both new Google sign-up and account linking', async () => {
      // New Google sign-up with realistic Google OIDC callback params.
      const { target, done: signedUp } = await runOAuth(bomStack, '/auth/login/google?return=%2Fworkshop', '108880001112223334445', '', true);
      assert.equal(target.searchParams.get('client_id'), 'local');
      assert.equal(signedUp.status, 303, await signedUp.clone().text());
      assert.equal(signedUp.headers.get('location'), bomStack.url + '/workshop');
      const gSession = signedUp.headers.getSetCookie().find((s) => s.startsWith('sp_session=')).split(';')[0];
      assert.equal((await fetch(bomStack.url + '/auth/me', { headers: { Cookie: gSession } })).status, 200);
      const gIdent = await bomStack.db
        .prepare("SELECT account FROM identity WHERE provider='google' AND subject='108880001112223334445'")
        .first();
      assert.equal(gIdent.account, 'google:108880001112223334445');

      // Existing GitHub account linking Google with BOM-prefixed GOOGLE_CLIENT_SECRET.
      const { done: ghDone } = await runOAuth(bomStack, '/auth/login/github?return=%2Faccount', '7701');
      assert.equal(ghDone.status, 303);
      const ghSession = ghDone.headers.getSetCookie().find((s) => s.startsWith('sp_session=')).split(';')[0];
      const { done: linked } = await runOAuth(bomStack, '/auth/link/google', '108880001112223334446', ghSession, true);
      assert.equal(linked.status, 303);
      assert.equal(linked.headers.get('location'), bomStack.url + '/account?notice=provider_linked#sign-in');
      const linkedIdent = await bomStack.db
        .prepare("SELECT account FROM identity WHERE provider='google' AND subject='108880001112223334446'")
        .first();
      assert.equal(linkedIdent.account, 'github:7701');
    });

    await t.test('invalid GOOGLE_CLIENT_SECRET fails cleanly for both sign-up and account linking', async () => {
      // Sign-up returns 401 authorization_code for programmatic callers without creating an account or session.
      const { done: badSignUp } = await runOAuth(badStack, '/auth/login/google?return=%2Fworkshop', '108880001112223334447', '', true);
      assert.equal(badSignUp.status, 401);
      assert.deepEqual(await badSignUp.json(), { error: 'authorization_code' });
      assert.ok(!badSignUp.headers.getSetCookie().some((s) => s.startsWith('sp_session=') && !s.includes('Max-Age=0')));
      assert.equal(
        await badStack.db.prepare("SELECT 1 FROM identity WHERE provider='google' AND subject='108880001112223334447'").first(),
        null
      );

      // Browser HTML sign-in redirects to /auth/signin?error=signin_failed with a calm alert banner and clears sp_login.
      const { done: badBrowserSignIn } = await runOAuth(
        badStack,
        '/auth/login/google?return=%2Fcommunity',
        '108880001112223334449',
        '',
        true,
        { Accept: 'text/html,application/xhtml+xml' }
      );
      assert.equal(badBrowserSignIn.status, 303);
      assert.equal(badBrowserSignIn.headers.get('location'), badStack.url + '/auth/signin?error=signin_failed&return=%2Fcommunity');
      assert.ok(badBrowserSignIn.headers.getSetCookie().some((s) => s.startsWith('sp_login=;') && s.includes('Max-Age=0')));
      assert.ok(!badBrowserSignIn.headers.getSetCookie().some((s) => s.startsWith('sp_session=') && !s.includes('Max-Age=0')));
      const signinErrPage = await fetch(badBrowserSignIn.headers.get('location'));
      assert.equal(signinErrPage.status, 200);
      const signinErrHtml = await signinErrPage.text();
      assert.ok(signinErrHtml.includes('data-error="signin_failed"'));
      assert.ok(signinErrHtml.includes('We could not complete sign-in with that provider.'));
      assert.ok(signinErrHtml.includes('/auth/login/steam?return=%2Fcommunity'));

      // Account linking returns to /account?error=link_failed#sign-in without modifying identities.
      const { done: ghDone } = await runOAuth(badStack, '/auth/login/github?return=%2Faccount', '7702');
      assert.equal(ghDone.status, 303);
      const ghSession = ghDone.headers.getSetCookie().find((s) => s.startsWith('sp_session=')).split(';')[0];
      const { done: badLink } = await runOAuth(badStack, '/auth/link/google', '108880001112223334448', ghSession, true);
      assert.equal(badLink.status, 303);
      assert.equal(badLink.headers.get('location'), badStack.url + '/account?error=link_failed#sign-in');
      assert.equal(
        await badStack.db.prepare("SELECT 1 FROM identity WHERE provider='google' AND subject='108880001112223334448'").first(),
        null
      );
    });

    await t.test('BOM-only GOOGLE_CLIENT_SECRET disables Google instead of failing mid-flow', async () => {
      const providers = await (await fetch(emptyStack.url + '/auth/providers')).json();
      assert.deepEqual(providers.providers, ['steam', 'discord', 'github']);
      const loginRes = await fetch(emptyStack.url + '/auth/login/google?return=%2Fworkshop', { redirect: 'manual' });
      assert.equal(loginRes.status, 503);
      assert.deepEqual(await loginRes.json(), { error: 'provider_unconfigured' });
    });
  } finally {
    await bomStack?.close();
    await badStack?.close();
    await emptyStack?.close();
    for (const dir of dirs) if (path.dirname(dir) === parent) rmSync(dir, { recursive: true, force: true });
  }
});
