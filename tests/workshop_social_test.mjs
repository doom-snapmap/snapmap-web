import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startLocalStack } from '../scripts/local_stack.mjs';
import { sweepMediaOrphans } from '../api/community.js';
import { key, sha, signedHeaders } from './workshop_client.mjs';

const browserPath = [
  process.env.SNAPMAP_BROWSER, chromium.executablePath(),
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
].find(p => p && existsSync(p));
const base = '/workshop/mods/liftpack', slug = '/workshop/foundry-lift';
const comments = base + '/comments', reactions = base + '/reactions';
const vote = { content: 'THUMBS_UP' };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a5kAAAAASUVORK5CYII=', 'base64');

test('Workshop social features on local workerd, D1, R2 and the edge cache', async t => {
  const dir = fileURLToPath(new URL('../build/social/', import.meta.url));
  await mkdir(dir, { recursive: true });
  const stateDir = await mkdtemp(path.join(dir, 'run-'));
  const stack = await startLocalStack({ port: 0, stateDir, mockIdentity: true });
  t.after(async () => {
    await stack.close();
    if (path.dirname(stateDir) === path.resolve(dir)) await rm(stateDir, { recursive: true, force: true });
  });
  const { url, db, mf } = stack;
  const bucket = await mf.getR2Bucket('MEDIA');
  const sql = (text, ...args) => db.prepare(text).bind(...args);
  const get = (p, cookie) => fetch(url + p, { headers: cookie ? { Cookie: cookie } : {} });
  const html = async (p, cookie) => {
    const r = await get(p, cookie);
    assert.equal(r.status, 200, p);
    const text = await r.text();
    assert.doesNotMatch(text, /github:\d+/);
    return text;
  };
  const json = async (res, status = 200) => {
    const r = await res, text = await r.text();
    assert.equal(r.status, status, r.url + ' ' + text.slice(0, 300));
    assert.doesNotMatch(text, /github:\d+/);
    return JSON.parse(text);
  };
  const account = async (id, name, role = 'user') => {
    const cookie = randomBytes(32).toString('hex');
    await sql('INSERT INTO account(id,handle,display,role,created) VALUES(?,?,?,?,1)', 'github:' + id, name, name, role).run();
    await sql('INSERT INTO session VALUES(?,?,1,?)', sha(cookie), 'github:' + id, Math.floor(Date.now()/1000) + 3600).run();
    return 'sp_session=' + cookie;
  };
  const owner = await account(101, 'Mapmaker'), reader = await account(102, 'Reader');
  const mod = await account(103, 'Keeper', 'mod'), admin = await account(104, 'Admin', 'admin');
  await db.prepare(`INSERT INTO mod(id,owner,slug,name,state,created,updated) VALUES
    ('liftpack','github:101','foundry-lift','Foundry Lift','listed',1,42),
    ('testpack','github:101','testpack','Test mod','unlisted',1,42)`).run();
  const write = (p, method, input, cookie = reader, origin = url) => fetch(url + p, {
    // Isolate rejected writes: workerd can refuse before consuming a request body.
    method, body: JSON.stringify(input),
    headers: { Connection: 'close', 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }), ...(origin && { Origin: origin }) }
  });
  const token = async (action = 'workshop_comment') => {
    const r = await fetch(url + '/__local/challenge', { method: 'POST', body: action, headers: { Origin: url } });
    assert.equal(r.status, 200);
    return r.text();
  };
  const add = async (body, cookie, replyToId, endpoint = comments, status = 201) =>
    json(write(endpoint, 'POST', { body, replyToId, turnstile: await token() }, cookie), status);
  const counters = () => db.prepare("SELECT upvotes,comments,updated FROM mod WHERE id='liftpack'").first();
  const revision = async () => (await db.prepare('SELECT revision FROM workshop_revision').first()).revision;
  const upload = async () => (await json(fetch(url + '/media/upload', {
    method: 'POST', body: png, headers: { Cookie: reader, Origin: url }
  }))).url;
  const exists = async image => Boolean(await bucket.head(new URL(image).pathname.slice(7)));

  await t.test('writes require a browser session and trusted Origin, even for linked publishers', async () => {
    const device = key();
    await sql("INSERT INTO device(key,account,name,linked,last_seen) VALUES(?,'github:101','PC',1,1)", device.pub).run();
    for (const [p, method] of [[comments, 'POST'], [reactions, 'POST'], [reactions, 'DELETE'],
      ['/workshop/comments/' + randomUUID(), 'PATCH'], ['/workshop/comments/' + randomUUID(), 'DELETE']]) {
      await json(write(p, method, vote, null), 401);
      await json(write(p, method, vote, reader, null), 403);
      await json(write(p, method, vote, reader, 'https://example.org'), 403);
      const body = JSON.stringify(vote);
      await json(fetch(url + p, { method, body, headers: signedHeaders(device, method, p, body, { Connection: 'close' }) }), 401);
    }
    await json(write(reactions, 'POST', { content: 'HEART' }), 400);
    await json(write(reactions, 'POST', { ...vote, commentId: '' }), 400);
    await json(write(reactions, 'POST', { ...vote, comment: randomUUID() }), 400);
    await json(write(comments, 'POST', { body: 'Missing verification' }), 403);
    await json(write(comments, 'POST', { body: 'Wrong action', turnstile: await token('community_comment') }), 403);
    for (const body of ['', ' ', 'x'.repeat(60001), 3]) await add(body, reader, null, comments, 400);
  });

  await t.test('idempotent listing ratings invalidate anonymous listings and cards without bumping updated', async () => {
    assert.match(await html(slug), /Sign in to upvote <span class="react-count">0/);
    assert.doesNotMatch(await html('/workshop'), /wk-rated|name="rated"/);
    const initial = await revision();
    for (const method of ['POST', 'POST', 'DELETE', 'DELETE']) {
      const count = Number(method === 'POST');
      assert.deepEqual(await json(write(reactions, method, vote)), { ok: true, reacted: Boolean(count), count });
      assert.deepEqual(await counters(), { upvotes: count, comments: 0, updated: 42 });
      assert.ok((await html(slug)).includes('Sign in to upvote <span class="react-count">' + count));
      assert.match(await html('/workshop?sort=rated'), new RegExp('title="Ratings">[\\s\\S]*?</svg>' + count + '<span'));
      assert.match(await html(slug, reader), new RegExp('data-react="liftpack"[^>]*aria-pressed="' + !!count + '"'));
    }
    assert.equal(await revision(), initial + 2);
    await json(write(reactions, 'POST', vote));
    assert.equal((await json(write(reactions, 'POST', vote, mod))).count, 2);
    const listing = await json(get(base));
    assert.deepEqual([listing.upvotes, listing.comments, listing.updated], [2, 0, 42]);
  });

  await t.test('verified single-level discussion, comment votes, permissions, edit and parent deletion', async () => {
    const turnstile = await token(), input = { body: '**Setup** <script>alert(1)</script>', turnstile };
    const parent = await json(write(comments, 'POST', input, owner), 201);
    assert.equal(parent.url, slug + '?comment=' + parent.id + '#comment-' + parent.id);
    await json(write(comments, 'POST', input, owner), 403);
    const reply = await add('One reply', mod, parent.id);
    const endpoint = '/workshop/comments/' + parent.id;
    const other = '/workshop/mods/testpack';
    await add('Too deep', owner, reply.id, comments, 404);
    await add('Wrong listing', owner, parent.id, other + '/comments', 404);
    await json(write(other + '/reactions', 'POST', { ...vote, commentId: parent.id }), 404);
    await json(write(other + '/reactions', 'POST', vote));
    await add('Unlisted', reader, null, other + '/comments');
    assert.equal((await json(get(other + '/comments'))).commentCount, 1);
    const long = await add('x'.repeat(60000), reader, null, other + '/comments');
    await json(write('/workshop/comments/' + long.id, 'DELETE'));
    const data = await json(get(comments));
    assert.equal(data.comments.length, 1);
    assert.equal(data.comments[0].replies[0].id, reply.id);
    assert.match(data.thread[0].bodyHTML, /<strong>Setup<\/strong> &lt;script&gt;/);
    assert.equal(data.thread[0].author.id, undefined);
    assert.equal(data.thread[1].author.role, 'mod');
    assert.deepEqual(await counters(), { upvotes: 2, comments: 2, updated: 42 });
    const anonymous = await html(slug + '?reply=' + parent.id);
    assert.match(anonymous, />Author<\/span>/);
    assert.match(anonymous, />Mod<\/span>/);
    assert.match(anonymous, /cm-replies/);
    await db.prepare("UPDATE account SET display='Maker 2' WHERE id='github:101'").run();
    assert.match(await html(slug), /Maker 2/);
    await db.prepare("UPDATE account SET display='Mapmaker' WHERE id='github:101'").run();
    assert.doesNotMatch(anonymous, /data-compose|data-delete|cf-turnstile/);
    const compose = await html(slug + '?reply=' + parent.id, reader);
    assert.match(compose, /Replying to <strong>Mapmaker/);
    assert.match(compose, /data-action="workshop_comment"/);
    assert.doesNotMatch(compose, /<script(?![^>]* src=)|\son(?:click|load|error|submit)=/i);
    assert.equal((await get(slug, owner)).headers.get('Cache-Control'), 'private, no-store');
    assert.equal((await get(slug + '?reply=' + reply.id, reader)).status, 404);
    assert.equal((await get(slug + '?editComment=' + parent.id, reader)).status, 403);
    assert.match(await html(slug + '?editComment=' + parent.id, owner), /data-method="PATCH"/);
    for (const method of ['PATCH', 'DELETE']) await json(write(endpoint, method, { body: 'No' }), 403);
    const r = await revision();
    for (const method of ['POST', 'POST', 'DELETE', 'DELETE', 'POST']) {
      const count = Number(method === 'POST');
      const result = await json(write(reactions, method, { ...vote, commentId: parent.id }));
      assert.equal(result.count, count);
      assert.equal((await json(get(comments))).thread[0].reactions[0]?.count ?? 0, count);
      assert.ok((await html(slug)).includes('class="react-count">' + count + '</span><span class="sr-only"> reactions'));
    }
    assert.equal(await revision(), r + 3);
    await json(write(endpoint, 'PATCH', { body: 'New version' }, owner));
    assert.match(await html(slug), /New version/);
    await json(write(endpoint, 'PATCH', { body: 'Moderator edit' }, admin));
    assert.match(await html(slug), /Moderator edit/);
    await json(write(endpoint, 'DELETE', undefined, mod));
    const kept = await json(get(comments));
    assert.deepEqual(kept.thread.map(c => [c.id, c.parent]), [[reply.id, null]]);
    assert.equal((await sql('SELECT count(*) n FROM mod_reaction WHERE comment=?', parent.id).first()).n, 0);
    assert.deepEqual(await counters(), { upvotes: 2, comments: 1, updated: 42 });
    await json(write('/workshop/comments/' + reply.id, 'DELETE', undefined, mod));
  });

  await t.test('offset, UUID focus, page links and compose focus use the same chronological order', async () => {
    const ids = Array.from({ length: 23 }, () => randomUUID()).sort();
    await db.batch(ids.map((id, i) => sql(`INSERT INTO mod_comment(id,mod,author,body_md,body_html,created,updated)
      VALUES(?,'liftpack','github:102',?,?,'2026-11-05T00:00:00Z','2026-11-05T00:00:00Z')`, id, 'Note ' + i, '<p>Note ' + i + '</p>')));
    await sql('UPDATE mod_comment SET parent=? WHERE id=?', ids[0], ids[21]).run();
    const page = await json(get(comments));
    assert.equal(page.pageInfo.endCursor, '20');
    assert.deepEqual(page.thread.map(c => c.id), ids.slice(0, 20));
    const focused = await json(get(comments + '?comment=' + ids[21]));
    assert.deepEqual(focused, await json(get(comments + '?after=20')));
    assert.deepEqual(focused.thread.map(c => c.id), ids.slice(20));
    assert.match(await html(slug), /after=20#comments/);
    assert.doesNotMatch(await html(slug), /Note 21/);
    assert.match(await html(slug + '?comment=' + ids[21]), /Note 21/);
    assert.ok((await html(slug + '?after=20')).includes('?comment=' + ids[0] + '#comment-' + ids[0] + '">View parent comment'));
    assert.match(await html(slug + '?editComment=' + ids[21], reader), />Note 21<\/textarea>/);
    for (const p of ['?comment=bad', '?after=-1', '?after=100000000']) {
      await json(get(comments + p), 400);
      await json(get(slug + p), 400);
    }
    await json(get(comments + '?comment=' + randomUUID()), 404);
    await db.prepare("DELETE FROM mod_comment WHERE mod='liftpack'").run();
  });

  await t.test('missing, removed and unpublished listings refuse reads and writes, with moderation cleanup', async () => {
    const entry = await add('Check state', reader);
    for (const [state, status] of [['unpublished', 404], ['removed', 451]]) {
      await sql("UPDATE mod SET state=? WHERE id='liftpack'", state).run();
      await json(get(comments), status);
      await add('Unavailable', reader, null, comments, status);
      for (const method of ['POST', 'DELETE']) {
        await json(write(reactions, method, vote), status);
        await json(write(reactions, method, { ...vote, commentId: entry.id }), status);
      }
      const target = '/workshop/comments/' + entry.id;
      await json(write(target, 'PATCH', { body: 'New' }, mod), status);
      await json(write(target, 'DELETE'), status);
      assert.doesNotMatch(await (await get(slug, reader)).text(), /wk-social|Check state|cf-turnstile/);
      if (state === 'removed') await json(write(target, 'DELETE', undefined, admin));
    }
    await db.prepare("UPDATE mod SET state='listed' WHERE id='liftpack'").run();
    await json(get('/workshop/mods/xxxxxxxx/comments'), 404);
  });

  if (browserPath) await t.test('Playwright: filters, votes, rich compose, preview, reply, edit and confirmed delete', async () => {
    const browser = await chromium.launch({ executablePath: browserPath, headless: true });
    try {
      const context = await browser.newContext();
      await context.addCookies([{ name: 'sp_session', value: reader.split('=')[1], url }]);
      await context.route('**/*', route => new URL(route.request().url()).origin === url ? route.continue() : route.abort());
      const page = await context.newPage(), errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', msg => { if (/violates .*Content Security Policy/i.test(msg.text())) errors.push(msg.text()); });
      page.setDefaultTimeout(8000);
      await page.goto(url + '/workshop');
      assert.equal(await page.locator('.wk-tagrow').count(), 0);
      await page.locator('#ws-filter > summary').click();
      assert.equal(await page.locator('#ws-filter[open]').count(), 1);
      await page.locator('#ws-filter .wk-filter-item', { hasText: 'Props' }).click();
      await page.waitForURL(/tag=props/);
      assert.equal(await page.locator('#ws-filter[open]').count(), 1, 'menu stays open while tapping multiple tags');
      assert.equal(await page.locator('#ws-filter-count').innerText(), '1');
      await page.locator('#ws-filter [data-filter-all]').click();
      await page.waitForFunction(() => !location.search.includes('tag='));
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#ws-filter[open]').count(), 0);
      await page.locator('.wk-sort').selectOption('rated');
      await page.waitForURL(/sort=rated/);
      assert.equal(await page.locator('.wk-sort').inputValue(), 'rated');
      await page.locator('.wk-sort').selectOption('comments');
      await page.waitForURL(/sort=comments/);
      await page.locator('.wk-card-link').click();
      await page.waitForURL(url + slug);
      const upvote = page.locator('.wk-social [data-react]');
      assert.equal(await upvote.getAttribute('aria-pressed'), 'true');
      await upvote.click();
      await page.waitForSelector('.wk-social [aria-pressed="false"]');
      assert.equal(await upvote.locator('.react-count').innerText(), '1');
      const edit = page.locator('.rte-area[contenteditable]');
      await edit.fill('Private draft');
      await context.addCookies([{ name: 'sp_session', value: mod.split('=')[1], url }]);
      await page.reload();
      assert.equal(await edit.innerText(), '');
      await context.addCookies([{ name: 'sp_session', value: reader.split('=')[1], url }]);
      await page.reload();
      await page.waitForFunction(() => document.querySelector('.rte-area')?.innerText.trim() === 'Private draft');
      await edit.fill('Test workshop');
      await page.getByRole('button', { name: 'Preview', exact: true }).click();
      assert.equal(await page.locator('.rte-preview:visible').innerText(), 'Test workshop');
      await page.getByRole('button', { name: 'Write', exact: true }).click();
      let finishUpload;
      const wait = new Promise(resolve => { finishUpload = resolve; });
      await page.route('**/media/upload', async route => { await wait; await route.continue(); });
      await edit.evaluate((area, bytes) => {
        const data = new DataTransfer();
        data.items.add(new File([new Uint8Array(bytes)], 'proof.png', { type: 'image/png' }));
        area.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      }, [...png]);
      await page.getByRole('button', { name: 'Post comment' }).click();
      assert.match(await page.locator('[data-status]').textContent(), /Wait for the image/);
      finishUpload();
      await page.waitForSelector('.rte-area img');
      await page.getByRole('button', { name: 'Post comment' }).click();
      await page.waitForURL(/#comment-/);
      assert.match(await page.locator('.comment-body img').getAttribute('src'), /\/media\/community\//);
      await page.locator('.cm-comment [data-react]').click();
      await page.waitForSelector('.cm-comment [aria-pressed="true"]');
      await page.getByRole('link', { name: 'Reply', exact: true }).click();
      await page.waitForURL(/\?reply=/);
      await edit.fill('Reply here');
      await page.getByRole('button', { name: 'Post reply' }).click();
      await page.waitForSelector('.cm-replies .comment-body');
      await page.locator('.cm-replies').getByText('Edit', { exact: true }).click();
      await page.waitForURL(/editComment=/);
      await edit.fill('Updated reply');
      await page.getByRole('button', { name: 'Save changes' }).click();
      await page.waitForURL(/#comment-/);
      assert.equal(await page.locator('.cm-replies .comment-body').innerText(), 'Updated reply');
      await page.goto(url + slug);
      await page.locator('.cm-comment [data-delete]').first().click();
      await page.locator('dialog[open] [data-m-ok]').click();
      await page.waitForURL(url + slug + '#comments');
      await page.waitForSelector('.cm-replies', { state: 'detached' });
      assert.equal(await page.locator('.comment-body').innerText(), 'Updated reply');
      assert.deepEqual(errors, []);

      const plain = await browser.newContext({ javaScriptEnabled: false });
      await plain.addCookies([{ name: 'sp_session', value: reader.split('=')[1], url }]);
      await plain.route('**/*', route => new URL(route.request().url()).origin === url ? route.continue() : route.abort());
      const fallback = await plain.newPage();
      fallback.setDefaultTimeout(8000);
      await fallback.goto(url + slug);
      await fallback.locator('.wk-social [data-react]').press('Enter');
      await fallback.waitForSelector('.wk-social [aria-pressed="true"]');
      await fallback.getByText('Edit', { exact: true }).press('Enter');
      await fallback.locator('#comment-body').fill('Edited with plain HTML');
      await fallback.getByRole('button', { name: 'Save changes' }).press('Enter');
      await fallback.waitForSelector('.comment-body:has-text("Edited with plain HTML")');
      await fallback.locator('.cm-comment-actions summary').press('Enter');
      await fallback.getByRole('button', { name: 'Confirm delete' }).press('Enter');
      await fallback.waitForSelector('#replies-heading:has-text("0 comments")');
      await plain.close();
    } finally { await browser.close(); }
  });

  await t.test('shared media survives sweeps and other removals until the last reference disappears', async () => {
    const readme = await upload(), shared = await upload(), extra = await upload(), unused = await upload();
    const body = image => '![Image](' + image + ')';
    await json(write(base, 'PATCH', { body_md: body(readme) }, owner));
    const entry = await add(body(shared) + ' ' + body(extra), owner);
    const reply = await add('Keep replies', reader, entry.id);
    await json(write(reactions, 'POST', { ...vote, commentId: reply.id }));
    const reused = await upload();
    const media = {
      delete: keys => bucket.delete(keys),
      async list(options) {
        const page = await bucket.list(options);
        if (options.prefix === 'community/') await add(body(reused), reader);
        return page;
      }
    };
    const sweep = await sweepMediaOrphans({ DB: db, MEDIA: media }, { nowMs: Date.now() + 90_000_000 });
    assert.equal(sweep.deleted, 1);
    assert.ok(await exists(reused));
    for (const image of [readme, shared, extra]) assert.equal(await exists(image), true);
    assert.equal(await exists(unused), false);
    const post = await json(write('/community/discussions', 'POST', {
      title: 'Screenshots', categoryId: 'general', body: body(shared), turnstile: await token('community_post')
    }));
    const disposable = await add(body(shared) + ' ' + body(readme), reader);
    await json(write('/workshop/comments/' + disposable.id, 'DELETE'));
    assert.ok(await exists(shared));
    assert.ok(await exists(readme));
    const edited = await upload();
    const note = await add(body(edited), reader);
    await json(write('/workshop/comments/' + note.id, 'PATCH', { body: 'No image' }));
    assert.equal(await exists(edited), false);
    await json(write(base, 'PATCH', { state: 'unpublished' }, owner));
    await json(get(comments), 404);
    for (const table of ['mod_comment', 'mod_reaction'])
      assert.equal((await db.prepare("SELECT count(*) n FROM " + table + " WHERE mod='liftpack'").first()).n, 0);
    for (const image of [readme, extra]) assert.equal(await exists(image), false);
    assert.ok(await exists(shared));
    await json(write('/community/discussions/' + post.number, 'DELETE'));
    assert.equal(await exists(shared), false);
  });
});
