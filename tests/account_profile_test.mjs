// Account profiles, profile pictures, linking more sign-in methods to one account, sessions and the
// privacy of who signs in with what. Runs against the local stack and its identity simulator.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Miniflare } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startLocalStack } from '../scripts/local_stack.mjs';
import { importDiscussions } from '../scripts/migrate_discussions.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const migration = (name) => readFileSync(path.join(root, 'api/migrations', name), 'utf8');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('IHDR fixture png')]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('JFIF fixture jpeg')]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([16, 0, 0, 0]), Buffer.from('WEBPVP8 fixture')]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const HTML = Buffer.from('<!doctype html><script>alert(1)</script>');
const GIF = Buffer.from('GIF89a fixture gif');

test('migration 0004 gives provider-derived usernames neutral ones and makes usernames unique by case', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(migration('0001_accounts.sql'));
    const add = db.prepare('INSERT INTO account(id,handle,display,created) VALUES(?,?,?,1)');
    const before = [
      ['github:1', 'gh-1'],
      ['google:22', 'google-22'],
      ['steam:76561198000000042', 'steam-76561198000000042'],
      ['discord:4', 'discord-4'],
      ['legacy:U_x', 'legacy-555f78'],
      ['github:5', 'Caliban']
    ];
    for (const [id, handle] of before) add.run(id, handle, 'Name ' + id);
    db.exec(migration('0004_account_profiles.sql'));
    const rows = db.prepare('SELECT id,handle,bio,avatar_key,profile_customized FROM account ORDER BY id').all();
    for (const row of rows) {
      assert.equal(row.bio, '');
      assert.equal(row.avatar_key, '');
      assert.equal(row.profile_customized, 0);
      if (row.id === 'github:5') assert.equal(row.handle, 'Caliban', 'a non-default username is kept');
      else assert.match(row.handle, /^user-[0-9a-f]{10}$/, row.id);
    }
    assert.equal(new Set(rows.map((r) => r.handle)).size, rows.length);
    assert.throws(() => add.run('github:6', 'CALIBAN', 'x'), /UNIQUE/);
    const cols = db.prepare('PRAGMA table_info(login_attempt)').all().map((c) => c.name);
    assert.ok(cols.includes('link_account'));
  } finally {
    db.close();
  }
});

test('migration 0005 preserves known publishers and invalidates FTS and page caches on delete', async () => {
  const mf = new Miniflare({ modules: true, script: 'export default {}', d1Databases: ['DB'] });
  try {
    const db = await mf.getD1Database('DB');
    const apply = name => db.batch(unstable_splitSqlQuery(migration(name)).map(sql => db.prepare(sql)));
    await apply('0001_accounts.sql');
    await apply('0002_workshop.sql');
    await db.exec("INSERT INTO account(id,handle,display,created) VALUES('owner','owner','Owner',1)");
    await db.exec("INSERT INTO mod(id,owner,slug,name,state,created,updated) VALUES('legacy01','owner','legacy','Oldtitle','unpublished',1,1)");
    await db.exec("INSERT INTO workshop_generation(id,gen,dirty) VALUES('legacy01',8,0),('pending1',1,1)");
    await apply('0005_workshop_unpublish_delete.sql');
    assert.equal((await db.prepare("SELECT owner FROM workshop_generation WHERE id='legacy01'").first()).owner, 'owner');
    assert.equal((await db.prepare("SELECT owner FROM workshop_generation WHERE id='pending1'").first()).owner, null);
    const hits = db.prepare("SELECT rowid FROM mod_fts WHERE mod_fts MATCH 'Oldtitle'");
    assert.ok(await hits.first());
    await db.exec("DELETE FROM mod WHERE id='legacy01'");
    assert.equal(await hits.first(), null);
    assert.equal((await db.prepare('SELECT revision FROM workshop_revision').first()).revision, 2);
    assert.equal((await db.prepare("SELECT gen FROM workshop_generation WHERE id='legacy01'").first()).gen, 8);
  } finally { await mf.dispose(); }
});

test('profiles, pictures, linked sign-in methods, sessions and privacy on the live stack', async (t) => {
  const parent = path.join(root, 'build', 'account-profile');
  mkdirSync(parent, { recursive: true });
  const stateDir = mkdtempSync(path.join(parent, 'run-'));
  let stack;
  try {
    stack = await startLocalStack({ port: 0, stateDir, mockIdentity: true });
    const { url, db } = stack;
    const media = await stack.mf.getR2Bucket('MEDIA');
    await importDiscussions(db, JSON.parse(readFileSync(path.join(root, 'tests/community_fixture.json'), 'utf8')));

    const get = (p, init = {}) => fetch(url + p, { redirect: 'manual', ...init });
    const binderOf = (res) => res.headers.getSetCookie().find((s) => s.startsWith('sp_login=')).split(';')[0];
    const sessionOf = (res) => res.headers.getSetCookie().find((s) => s.startsWith('sp_session=')).split(';')[0];
    // Walk one provider round trip: start (login or link), the simulator's consent, then the callback.
    async function roundTrip(start, subject, cookie = '') {
      const headers = {};
      if (cookie) headers.Cookie = cookie;
      if (start.startsWith('/auth/link/')) headers['Sec-Fetch-Site'] = 'same-origin';
      const first = await get(start, Object.keys(headers).length ? { headers } : {});
      assert.equal(first.status, 303, start);
      const consent = await fetch(first.headers.get('location'), {
        method: 'POST',
        redirect: 'manual',
        body: new URLSearchParams({ subject })
      });
      assert.equal(consent.status, 303);
      const jar = [binderOf(first), cookie].filter(Boolean).join('; ');
      return { first, done: await fetch(consent.headers.get('location'), { redirect: 'manual', headers: { Cookie: jar } }) };
    }
    async function signIn(provider, subject) {
      const { done } = await roundTrip('/auth/login/' + provider + '?return=%2Faccount', subject);
      assert.equal(done.status, 303, await done.text());
      return sessionOf(done);
    }
    const me = async (cookie) => (await get('/auth/me', { headers: { Cookie: cookie } })).json();
    const accountOf = (provider, subject) =>
      db
        .prepare('SELECT a.* FROM identity i JOIN account a ON a.id=i.account WHERE i.provider=? AND i.subject=?')
        .bind(provider, subject)
        .first();
    const send = (p, cookie, { method = 'POST', body, type = 'application/json', origin = url, accept } = {}) =>
      get(p, {
        method,
        body,
        headers: {
          Cookie: cookie,
          ...(origin ? { Origin: origin } : {}),
          ...(type ? { 'Content-Type': type } : {}),
          ...(accept ? { Accept: accept } : {})
        }
      });
    const patch = (cookie, data, opts = {}) => send('/account/profile', cookie, { method: 'PATCH', body: JSON.stringify(data), ...opts });
    const form = (p, cookie, fields) =>
      send(p, cookie, { body: new URLSearchParams(fields), type: 'application/x-www-form-urlencoded' });

    await t.test('new accounts get a neutral username and never publish a provider or real name', async () => {
      const google = await signIn('google', '555000111');
      const g = await accountOf('google', '555000111');
      assert.equal(g.id, 'google:555000111', 'the id format stays provider:subject');
      assert.match(g.handle, /^user-[0-9a-f]{10}$/);
      assert.equal(g.display, g.handle, 'a Google name is not kept');
      const steam = await signIn('steam', '76561198000000099');
      const s = await accountOf('steam', '76561198000000099');
      assert.match(s.handle, /^user-[0-9a-f]{10}$/);
      assert.equal(s.display, s.handle, 'no "Steam <id>" display name');
      await signIn('github', '5150');
      const gh = await accountOf('github', '5150');
      assert.match(gh.handle, /^user-[0-9a-f]{10}$/);
      assert.equal(gh.display, 'player-5150', 'GitHub starts from the public username');
      for (const cookie of [google]) {
        const profile = await me(cookie);
        assert.deepEqual(Object.keys(profile).sort(), ['avatar', 'bio', 'display', 'handle']);
        // A provider photo URL is the one place a host such as googleusercontent.com can appear;
        // the account id and provider name never do.
        assert.ok(!JSON.stringify(profile).includes('google:') && !('id' in profile) && !('provider' in profile));
      }
    });

    let alice, aliceHandle;
    await t.test('profile editing: username, display name and bio with validation and case-insensitive uniqueness', async () => {
      alice = await signIn('github', '6001');
      const bob = await signIn('discord', '6002');
      let res = await patch(alice, { handle: 'Caliban', display: '  Cal  of the Pit ', bio: 'Builds lifts.\r\n\r\n\r\n\r\nAnd <doors>.\u0007' });
      assert.equal(res.status, 200, await res.clone().text());
      const body = await res.json();
      assert.deepEqual(body.profile, { handle: 'Caliban', display: 'Cal of the Pit', bio: 'Builds lifts.\n\nAnd <doors>.', avatar: '' });
      aliceHandle = 'Caliban';
      const row = await accountOf('github', '6001');
      assert.equal(row.profile_customized, 1);
      assert.equal((await me(alice)).display, 'Cal of the Pit');

      res = await patch(bob, { handle: 'CALIBAN' });
      assert.equal(res.status, 409);
      assert.deepEqual(await res.json(), { error: 'handle_taken', message: 'That username is already taken.' });
      for (const [handle, code] of [
        ['ab', 'handle_invalid'],
        ['-dash', 'handle_invalid'],
        ['has space', 'handle_invalid'],
        ['x'.repeat(33), 'handle_invalid'],
        ['Admin', 'handle_reserved'],
        ['workshop', 'handle_reserved'],
        ['SUPPORT', 'handle_reserved']
      ]) {
        res = await patch(bob, { handle });
        assert.equal(res.status, 400, handle);
        assert.equal((await res.json()).error, code, handle);
      }
      res = await patch(bob, { display: 'x'.repeat(49) });
      assert.equal((await res.json()).error, 'display_invalid');
      res = await patch(bob, { bio: 'y'.repeat(301) });
      assert.equal((await res.json()).error, 'bio_invalid');
      res = await patch(bob, { display: 7 });
      assert.equal(res.status, 400);
      // A blank display name means the username, so a person can show only a username.
      res = await patch(bob, { handle: 'bob_builder', display: '   ' });
      assert.equal((await res.json()).profile.display, 'bob_builder');
      // Leaving the display name at the old username lets it follow a new username.
      res = await patch(bob, { handle: 'bob-two', display: 'bob_builder' });
      assert.equal((await res.json()).profile.display, 'bob-two');
      // Fields left out keep their values.
      res = await patch(bob, { bio: 'Only a bio' });
      assert.deepEqual((await res.json()).profile, { handle: 'bob-two', display: 'bob-two', bio: 'Only a bio', avatar: '' });
      // Writes need the site's Origin and a session.
      assert.equal((await patch(bob, { bio: 'x' }, { origin: 'https://evil.invalid' })).status, 403);
      assert.equal((await patch(bob, { bio: 'x' }, { origin: null })).status, 403);
      assert.equal((await get('/account/profile', { method: 'PATCH', headers: { Origin: url }, body: '{}' })).status, 401);
      // The no-script form posts and returns to the page with a notice or an error.
      res = await form('/account/profile', bob, { handle: 'caliban', display: 'Bob', bio: '' });
      assert.equal(res.status, 303);
      assert.equal(res.headers.get('location'), '/account?error=handle_taken#profile');
      res = await form('/account/profile', bob, { handle: 'bob-three', display: 'Bob', bio: 'Hi' });
      assert.equal(res.headers.get('location'), '/account?notice=profile_saved#profile');
      assert.equal((await me(bob)).handle, 'bob-three');
      // Escaped on the account page.
      const page = await (await get('/account', { headers: { Cookie: alice } })).text();
      assert.ok(page.includes('And &lt;doors&gt;.') && !page.includes('And <doors>.'));
    });

    await t.test('a sign-in never overwrites a chosen username, display name or picture', async () => {
      await db.prepare("UPDATE account SET avatar='https://avatars.example/custom.png' WHERE id='github:6001'").run();
      const again = await signIn('github', '6001');
      const row = await accountOf('github', '6001');
      assert.equal(row.handle, 'Caliban');
      assert.equal(row.display, 'Cal of the Pit');
      assert.equal(row.avatar, 'https://avatars.example/custom.png');
      assert.equal((await me(again)).handle, 'Caliban');
      // Even an account never edited keeps its display name across sign-ins.
      await db.prepare("UPDATE account SET display='Kept Name' WHERE id='github:5150'").run();
      await signIn('github', '5150');
      assert.equal((await accountOf('github', '5150')).display, 'Kept Name');
    });

    await t.test('profile pictures: magic-byte checks, size limit, safe serving, replacement and removal', async () => {
      const upload = (cookie, bytes, type = 'image/png') =>
        send('/account/avatar', cookie, { body: bytes, type });
      let res = await upload(alice, PNG);
      assert.equal(res.status, 200, await res.clone().text());
      const first = (await res.json()).avatar;
      assert.match(first, /^\/account\/avatar\/[0-9a-f]{32}\.png$/);
      const firstKey = first.split('/').pop();
      let row = await accountOf('github', '6001');
      assert.equal(row.avatar, first);
      assert.equal(row.avatar_key, firstKey);
      assert.equal(row.profile_customized, 1);
      const served = await get(first);
      assert.equal(served.status, 200);
      assert.equal(served.headers.get('content-type'), 'image/png');
      assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(served.headers.get('cache-control'), 'public, max-age=31536000, immutable');
      assert.match(served.headers.get('content-security-policy'), /default-src 'none'/);
      assert.deepEqual(Buffer.from(await served.arrayBuffer()), PNG);
      assert.equal((await get(first, { method: 'HEAD' })).status, 200);
      assert.equal((await get('/media/avatars/' + firstKey)).status, 404, 'avatars cannot bypass serveAvatar headers via /media/');
      // The page that shows it allows same-origin images.
      const page = await get('/account', { headers: { Cookie: alice } });
      assert.match(page.headers.get('content-security-policy'), /img-src 'self'/);
      assert.ok((await page.text()).includes('src="' + first + '"'));
      // The type comes from the bytes: a PNG labelled as JPEG is stored as PNG; a JPEG replaces it.
      res = await upload(alice, JPEG, 'image/png');
      const second = (await res.json()).avatar;
      assert.match(second, /\.jpg$/);
      assert.equal(await media.head('avatars/' + firstKey), null, 'the replaced picture is deleted from R2');
      assert.equal((await get(first)).status, 404);
      res = await upload(alice, WEBP, 'application/octet-stream');
      const third = (await res.json()).avatar;
      assert.match(third, /\.webp$/);
      assert.equal((await get(third)).headers.get('content-type'), 'image/webp');
      assert.equal(await media.head('avatars/' + second.split('/').pop()), null);
      for (const [bytes, label] of [
        [SVG, 'svg'],
        [HTML, 'html'],
        [GIF, 'gif'],
        [Buffer.from([0x89, 0x50]), 'truncated']
      ]) {
        res = await upload(alice, bytes, 'image/png');
        assert.equal(res.status, 415, label);
        assert.equal((await res.json()).error, 'avatar_type', label);
      }
      res = await upload(alice, Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]));
      assert.equal(res.status, 413);
      assert.equal((await res.json()).error, 'avatar_size');
      assert.equal((await accountOf('github', '6001')).avatar, third, 'refused uploads change nothing');
      // Without script: a multipart form upload redirects back with a notice.
      const fd = new FormData();
      fd.append('avatar', new Blob([PNG], { type: 'image/png' }), 'me.png');
      res = await get('/account/avatar', { method: 'POST', body: fd, headers: { Cookie: alice, Origin: url } });
      assert.equal(res.status, 303);
      assert.equal(res.headers.get('location'), '/account?notice=avatar_saved#profile');
      const fdBad = new FormData();
      fdBad.append('avatar', new Blob([SVG], { type: 'image/svg+xml' }), 'x.svg');
      res = await get('/account/avatar', { method: 'POST', body: fdBad, headers: { Cookie: alice, Origin: url } });
      assert.equal(res.headers.get('location'), '/account?error=avatar_type#profile');
      row = await accountOf('github', '6001');
      assert.match(row.avatar, /\.png$/);
      // A new sign-in leaves the uploaded picture alone.
      await signIn('github', '6001');
      assert.equal((await accountOf('github', '6001')).avatar, row.avatar);
      // Origin and session are required.
      assert.equal((await send('/account/avatar', alice, { body: PNG, type: 'image/png', origin: 'https://evil.invalid' })).status, 403);
      // Removing reverts to the monogram, never back to the provider photo, and deletes the object.
      res = await send('/account/avatar', alice, { method: 'DELETE', type: null });
      assert.equal(res.status, 200);
      row = await accountOf('github', '6001');
      assert.equal(row.avatar, '');
      assert.equal(row.avatar_key, '');
      const listed = await media.list({ prefix: 'avatars/' });
      assert.equal(listed.objects.length, 0, 'no orphaned pictures remain');
      await signIn('github', '6001');
      assert.equal((await accountOf('github', '6001')).avatar, '', 'a sign-in does not restore the provider photo');
      res = await form('/account/avatar/delete', alice, {});
      assert.equal(res.headers.get('location'), '/account?notice=avatar_removed#profile');
      for (const bad of ['../x.png', 'ABCDEF0123456789ABCDEF0123456789.png', '0123456789abcdef0123456789abcdef.svg', 'x'])
        assert.equal((await get('/account/avatar/' + encodeURIComponent(bad))).status, 404, bad);
    });

    await t.test('linking a second provider, signing in with it, and refusing identities that belong elsewhere', async () => {
      // Alice (GitHub 6001) connects Google.
      const { first, done } = await roundTrip('/auth/link/google', '777000111', alice);
      const target = new URL(first.headers.get('location'));
      assert.equal(target.searchParams.get('code_challenge_method'), 'S256');
      const attempt = await db.prepare('SELECT link_account,return_path FROM login_attempt WHERE state=?').bind(target.searchParams.get('state')).first();
      assert.equal(attempt, null, 'the attempt is used up');
      assert.equal(done.status, 303);
      assert.equal(done.headers.get('location'), url + '/account?notice=provider_linked#sign-in');
      assert.ok(!done.headers.getSetCookie().some((s) => s.startsWith('sp_session=') && !s.includes('Max-Age=0')), 'linking keeps the session');
      const linked = await db.prepare("SELECT account FROM identity WHERE provider='google' AND subject='777000111'").first();
      assert.equal(linked.account, 'github:6001');
      const row = await accountOf('github', '6001');
      assert.equal(row.handle, 'Caliban', 'linking does not touch the profile');
      // Signing in with the linked Google identity opens the same account.
      const viaGoogle = await signIn('google', '777000111');
      assert.equal((await me(viaGoogle)).handle, 'Caliban');
      // The account page lists both, privately, with the notice anchored inside #sign-in.
      const html = await (await get('/account?notice=provider_linked', { headers: { Cookie: viaGoogle } })).text();
      assert.ok(html.includes('data-provider-row="google"') && html.includes('data-provider-row="github"'));
      assert.ok(html.includes('data-notice="provider_linked"'));
      assert.ok(html.indexOf('id="sign-in"') < html.indexOf('data-notice="provider_linked"'));
      assert.ok(!(await (await get('/account?notice=%3Cscript%3E', { headers: { Cookie: viaGoogle } })).text()).includes('<script>alert'));
      // Connecting a provider the account already has is a no-op.
      const again = await get('/auth/link/google', { headers: { Cookie: alice, 'Sec-Fetch-Site': 'same-origin' } });
      assert.equal(again.headers.get('location'), '/account?notice=provider_already_linked#sign-in');
      // An identity that belongs to another account is refused, never moved or merged.
      const carol = await signIn('discord', '6003');
      const steal = await roundTrip('/auth/link/github', '6001', carol);
      assert.equal(steal.done.headers.get('location'), url + '/account?error=provider_in_use#sign-in');
      assert.equal((await accountOf('github', '6001')).id, 'github:6001');
      assert.equal((await db.prepare("SELECT count(*) n FROM identity WHERE account='discord:6003'").first()).n, 1);
      // The browser must still hold the session that started the link.
      const swap = await get('/auth/link/steam', { headers: { Cookie: carol, 'Sec-Fetch-Site': 'same-origin' } });
      const swapConsent = await fetch(swap.headers.get('location'), {
        method: 'POST',
        redirect: 'manual',
        body: new URLSearchParams({ subject: '76561198000000777' })
      });
      const swapped = await fetch(swapConsent.headers.get('location'), {
        redirect: 'manual',
        headers: { Cookie: binderOf(swap) + '; ' + alice }
      });
      assert.equal(swapped.headers.get('location'), url + '/account?error=link_session#sign-in');
      assert.equal(await db.prepare("SELECT 1 FROM identity WHERE provider='steam' AND subject='76561198000000777'").first(), null);
      // Signed out, linking goes to sign-in; cross-site, bare navigation, or missing Referer does not start.
      assert.equal((await get('/auth/link/steam')).headers.get('location'), '/auth/signin?return=%2Faccount%23sign-in');
      for (const hdrs of [
        { Cookie: carol, 'Sec-Fetch-Site': 'cross-site' },
        { Cookie: carol, 'Sec-Fetch-Site': 'none' },
        { Cookie: carol }
      ]) {
        const blocked = await get('/auth/link/steam', { headers: hdrs });
        assert.equal(blocked.headers.get('location'), '/account#sign-in');
        assert.ok(!blocked.headers.getSetCookie().some((s) => s.startsWith('sp_login=')));
      }
      // Older browsers without Sec-Fetch-Site may still link with a same-origin Referer.
      const viaRef = await get('/auth/link/discord', { headers: { Cookie: alice, Referer: url + '/account' } });
      assert.equal(viaRef.status, 303);
      assert.ok(viaRef.headers.getSetCookie().some((s) => s.startsWith('sp_login=')));
      // A cancelled consent returns to the account page.
      const cancel = await get('/auth/link/discord', { headers: { Cookie: alice, 'Sec-Fetch-Site': 'same-origin' } });
      const state = new URL(cancel.headers.get('location')).searchParams.get('state');
      const back = await get('/auth/callback/discord?state=' + state + '&error=access_denied', {
        headers: { Cookie: binderOf(cancel) + '; ' + alice }
      });
      assert.equal(back.headers.get('location'), url + '/account?error=link_failed#sign-in');
    });

    await t.test('unlinking keeps at least one sign-in method', async () => {
      let res = await send('/account/identities/google', alice, { method: 'DELETE', type: null });
      assert.equal(res.status, 200);
      assert.equal(await db.prepare("SELECT 1 FROM identity WHERE provider='google' AND subject='777000111'").first(), null);
      res = await send('/account/identities/github', alice, { method: 'DELETE', type: null });
      assert.equal(res.status, 409);
      assert.equal((await res.json()).error, 'cannot_unlink_last_provider');
      res = await send('/account/identities/steam', alice, { method: 'DELETE', type: null });
      assert.equal(res.status, 404);
      res = await form('/account/identities/github/unlink', alice, {});
      assert.equal(res.headers.get('location'), '/account?error=cannot_unlink_last_provider#sign-in');
      assert.equal((await send('/account/identities/github', alice, { method: 'DELETE', type: null, origin: 'https://evil.invalid' })).status, 403);
      // The unlinked Google identity now signs in to a new, separate account.
      const fresh = await signIn('google', '777000111');
      const profile = await me(fresh);
      assert.notEqual(profile.handle, 'Caliban');
      assert.match(profile.handle, /^user-[0-9a-f]{10}$/);
      // Relinking it with the no-script form, then unlinking via the form.
      const relink = await roundTrip('/auth/link/steam', '76561198000000888', alice);
      assert.equal(relink.done.headers.get('location'), url + '/account?notice=provider_linked#sign-in');
      res = await form('/account/identities/steam/unlink', alice, {});
      assert.equal(res.headers.get('location'), '/account?notice=provider_unlinked#sign-in');
    });

    await t.test('a migrated GitHub account is claimed by its GitHub id and can edit its posts', async () => {
      const migrated = await db.prepare("SELECT handle,display FROM account WHERE id='github:4242'").first();
      assert.match(migrated.handle, /^user-[0-9a-f]{10}$/, 'imported accounts get neutral usernames');
      assert.equal(migrated.display, 'liftmaker');
      const caliban = await signIn('github', '4242');
      assert.equal((await me(caliban)).handle, migrated.handle);
      const edit = await send('/community/discussions/42', caliban, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Building a lift', body: 'Edited by the original author after sign-in.' })
      });
      assert.equal(edit.status, 200, await edit.clone().text());
      // Customizing the migrated profile survives the next sign-in.
      await patch(caliban, { handle: 'Mefisme', display: 'Mefisme' });
      await signIn('github', '4242');
      assert.equal((await db.prepare("SELECT handle FROM account WHERE id='github:4242'").first()).handle, 'Mefisme');
    });

    await t.test('public surfaces never expose account ids, providers or emails', async () => {
      await db
        .prepare("INSERT INTO mod(id,owner,slug,name,summary,state,created,updated) VALUES('modbbbb1','github:4242','lift-x','Lift X','A lift','listed',1,1)")
        .run();
      const bodies = [
        await (await get('/community/discussions/42')).text(),
        await (await get('/community/discussions')).text(),
        await (await get('/community/search?q=lift')).text(),
        await (await get('/discussions/42')).text(),
        await (await get('/workshop/mods/modbbbb1')).text(),
        await (await get('/workshop/lift-x')).text()
      ];
      for (const text of bodies)
        for (const leak of ['github:', 'google:', 'discord:', 'steam:', '"owner"'])
          assert.ok(!text.includes(leak), leak + ' leaked');
      const mod = JSON.parse(bodies[4]);
      assert.deepEqual(Object.keys(mod.author).sort(), ['avatar', 'display', 'handle']);
      assert.equal(mod.author.handle, 'Mefisme');
      const post = JSON.parse(bodies[0]);
      assert.equal(post.author.login, 'Mefisme');
      assert.equal(post.author.id, undefined);
      // A screenshot upload URL is an opaque folder, not the account id.
      const shot = await send('/media/upload', alice, { body: PNG, type: 'image/png' });
      const shotUrl = (await shot.json()).url;
      assert.match(shotUrl, /\/media\/community\/[0-9a-f]{16}\/[0-9a-f]{32}\.png$/);
    });

    await t.test('sessions: sign out other browsers, and no-script unsubscribe and unlink', async () => {
      const here = await signIn('discord', '6010');
      const there = await signIn('discord', '6010');
      const res = await send('/account/sessions/revoke-others', here, { body: '', type: null, accept: 'application/json' });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { ok: true, revoked: 1 });
      assert.equal((await get('/auth/me', { headers: { Cookie: there } })).status, 401);
      assert.equal((await get('/auth/me', { headers: { Cookie: here } })).status, 200);
      const viaForm = await form('/account/sessions/revoke-others', here, {});
      assert.equal(viaForm.headers.get('location'), '/account?notice=signed_out_others#sessions');
      assert.equal((await send('/account/sessions/revoke-others', here, { body: '', origin: 'https://evil.invalid' })).status, 403);

      const id = (await accountOf('discord', '6010')).id;
      await db.batch([
        db.prepare("INSERT INTO mod(id,owner,slug,name,state,created,updated) VALUES('modcccc1',?,'cc-lift','CC Lift','listed',1,1)").bind(id),
        db.prepare("INSERT INTO subscription VALUES(?,'modcccc1','subscribed',1)").bind(id),
        db.prepare('INSERT INTO device(key,account,name,linked,last_seen) VALUES(?,?,?,?,?)').bind('P'.repeat(86) + 'A', id, 'Desk', 1700000000, 1)
      ]);
      let html = await (await get('/account', { headers: { Cookie: here } })).text();
      assert.ok(html.includes('Mod Subscriptions'));
      assert.ok(html.includes('action="/account/subscriptions/modcccc1/unsubscribe"'));
      let r = await form('/account/subscriptions/modcccc1/unsubscribe', here, {});
      assert.equal(r.headers.get('location'), '/account?notice=unsubscribed#subscriptions');
      assert.equal((await db.prepare("SELECT state FROM subscription WHERE account=? AND mod='modcccc1'").bind(id).first()).state, 'unsubscribed');
      assert.equal((await db.prepare("SELECT subscribers FROM mod WHERE id='modcccc1'").first()).subscribers, 0);
      await db.prepare("DELETE FROM mod WHERE id='modcccc1'").run();
      for (let i = 0; i < 2; i++) {
        assert.equal((await form('/account/subscriptions/modcccc1/unsubscribe', here, {})).status, 303);
        assert.equal(await db.prepare("SELECT * FROM subscription WHERE account=? AND mod='modcccc1'").bind(id).first(), null);
      }
      r = await form('/account/device/unlink', here, { key: 'P'.repeat(86) + 'A' });
      assert.equal(r.headers.get('location'), '/account?notice=device_unlinked#devices');
      assert.ok((await db.prepare('SELECT revoked FROM device WHERE key=?').bind('P'.repeat(86) + 'A').first()).revoked);
      html = await (await get('/account', { headers: { Cookie: here } })).text();
      for (const section of ['profile', 'subscriptions', 'devices', 'sign-in', 'settings', 'appearance', 'sessions'])
        assert.ok(html.includes('id="' + section + '"'), section);
      assert.ok(html.includes('action="/auth/logout"') && html.includes('action="/account/sessions/revoke-others"'));
      assert.ok(!html.includes(id), 'the account id never reaches the page');
      // The only sign-in method cannot be disconnected from the page either.
      assert.match(html, /data-provider-row="discord"[\s\S]*?disabled/);
    });
  } finally {
    await stack?.close();
    if (path.dirname(stateDir) === parent) rmSync(stateDir, { recursive: true, force: true });
  }
});
