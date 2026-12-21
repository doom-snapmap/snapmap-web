import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { migrate as importSnapshot, importDiscussions } from '../scripts/migrate_discussions.mjs';
import { startLocalStack } from '../scripts/local_stack.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const browserPath = [
  process.env.CHROME_BIN,
  chromium.executablePath(),
  process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] &&
    path.join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser'
].find((p) => p && existsSync(p));

test('Community migration, SSR, sign-in, authorship, Turnstile forms, comments and reactions over local HTTP', async () => {
  const build = path.join(root, 'build');
  await mkdir(build, { recursive: true });
  const state = await mkdtemp(path.join(build, 'community-live-'));
  let stack, browser;
  try {
    const count = await importSnapshot([
      '--state-dir',
      state,
      '--fixture',
      path.join(root, 'tests/community_fixture.json')
    ]);
    assert.deepEqual(count, { posts: 1, comments: 1, replies: 1, reactions: 2 });
    stack = await startLocalStack({ port: 0, stateDir: state, mockIdentity: true });
    const get = (p) => fetch(stack.url + p);
    const pageHTML = await (await get('/discussions/42')).text();
    assert.ok(pageHTML.includes('<meta property="og:title" content="Building a lift">'));
    assert.ok(pageHTML.includes('https://api.snapmapplus.com/media/community/liftmaker/old.png'));
    assert.ok(pageHTML.includes('Use a counterweight.'));
    const legacy = await fetch(stack.url + '/community-post.html?n=42', { redirect: 'manual' });
    assert.equal(legacy.status, 301);
    assert.equal(legacy.headers.get('location'), stack.url + '/discussions/42');
    const legacyCommunity = await fetch(stack.url + '/community/42', { redirect: 'manual' });
    assert.equal(legacyCommunity.status, 301);
    assert.equal(legacyCommunity.headers.get('location'), stack.url + '/discussions/42');
    const found = await (await get('/discussions/search?q=counterweight')).json();
    assert.equal(found.discussions[0].number, 42);
    if (!browserPath) {
      const compose = await (await get('/discussions/new')).text();
      assert.ok(compose.includes('/auth/login/github?return='));
      assert.ok((await (await get('/assets/community.js')).text()).includes('cf-turnstile-response'));
      return;
    }
    browser = await chromium.launch({ headless: true, executablePath: browserPath, args: ['--no-sandbox'] });
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://api.snapmapplus.com/media/**', (route) => route.abort());
    await page.goto(stack.url + '/discussions/42');
    await page.getByRole('link', { name: 'Continue with GitHub' }).click();
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(stack.url + '/discussions/42');
    assert.ok(
      (await context.cookies()).some(
        (c) => c.name === 'sp_session' && c.secure && c.httpOnly && c.sameSite === 'Lax'
      )
    );
    await page.getByRole('link', { name: 'Edit', exact: true }).first().click();
    await page.getByLabel('Title', { exact: true }).fill('Building a working lift');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.waitForURL(stack.url + '/discussions/42');
    assert.equal(await page.locator('h1').textContent(), 'Building a working lift');
    const late = JSON.parse(await readFile(path.join(root, 'tests/community_fixture.json'), 'utf8'));
    late.discussions[0].title = 'Upstream migration banner';
    late.discussions[0].updatedAt = '2027-01-01T00:00:00.000Z';
    await importDiscussions(stack.db, late);
    assert.deepEqual(await stack.db.prepare('SELECT title,comments,reactions FROM post WHERE id=42').first(), {
      title: 'Building a working lift',
      comments: 2,
      reactions: 1
    });
    await page.goto(stack.url + '/discussions/new');
    await page.getByLabel('Title', { exact: true }).fill('Timing a second lift');
    await page.getByRole('textbox', { name: 'Post', exact: true }).fill('Testing the relay timer.');
    await page.getByRole('button', { name: 'Publish post' }).click();
    await page.waitForURL(/\/discussions\/\d+$/);
    assert.equal(await page.locator('h1').textContent(), 'Timing a second lift');
    await page.getByRole('textbox', { name: 'Comment', exact: true }).fill('Set the timer to five.');
    await page.getByRole('button', { name: 'Post comment' }).click();
    await page.waitForURL(/#comment-/);
    assert.equal(await page.locator('.comment-body').innerText(), 'Set the timer to five.');
    const postVote = page.getByRole('button', { name: 'Upvote', exact: true }).first();
    const vote = page.waitForResponse((r) => r.url().endsWith('/discussions/reactions') && r.request().method() === 'POST');
    await postVote.click();
    assert.equal((await vote).status(), 200);
    assert.equal(await postVote.getAttribute('aria-pressed'), 'true');
    const row = await stack.db
      .prepare('SELECT p.author,p.comments,p.reactions FROM post p WHERE p.title=?')
      .bind('Timing a second lift')
      .first();
    assert.deepEqual(row, { author: 'github:4242', comments: 1, reactions: 1 });
    const unvote = page.waitForResponse((r) => r.url().endsWith('/discussions/reactions') && r.request().method() === 'DELETE');
    await postVote.click();
    assert.equal((await unvote).status(), 200);
    assert.equal(await postVote.getAttribute('aria-pressed'), 'false');
    const rowAfterUnvote = await stack.db
      .prepare('SELECT p.reactions FROM post p WHERE p.title=?')
      .bind('Timing a second lift')
      .first();
    assert.equal(rowAfterUnvote.reactions, 0);
    const commentVote = page.locator('.cm-comment-actions [data-react]').first();
    const cVote = page.waitForResponse((r) => r.url().endsWith('/discussions/reactions') && r.request().method() === 'POST');
    await commentVote.click();
    assert.equal((await cVote).status(), 200);
    assert.equal(await commentVote.getAttribute('aria-pressed'), 'true');
    const cUnvote = page.waitForResponse((r) => r.url().endsWith('/discussions/reactions') && r.request().method() === 'DELETE');
    await commentVote.click();
    assert.equal((await cUnvote).status(), 200);
    assert.equal(await commentVote.getAttribute('aria-pressed'), 'false');
    assert.equal((await stack.db.prepare('SELECT count(*) AS n FROM reaction WHERE comment IS NOT NULL AND author=?').bind('github:4242').first()).n, 0);
    const other = await browser.newContext();
    const unauthorized = await other.request.patch(stack.url + '/discussions/posts/42', {
      data: { title: 'Hidden', body: 'Cannot edit this post.' }
    });
    assert.equal(unauthorized.status(), 401);
    const otherPage = await other.newPage();
    await otherPage.goto(stack.url + '/auth/login/github?return=/discussions');
    await otherPage.locator('input[name=subject]').fill('9001');
    await otherPage.getByRole('button', { name: 'Sign in' }).click();
    await otherPage.waitForURL(stack.url + '/discussions');
    const forbidden = await otherPage.evaluate(
      async () =>
        (
          await fetch('/discussions/comments/C_2', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ body: 'Another account' })
          })
        ).status
    );
    assert.equal(forbidden, 403);
    assert.deepEqual(await stack.db.prepare("SELECT body_md FROM comment WHERE id='C_2'").first(), {
      body_md: 'That works for me.'
    });
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    if (stack) await stack.close();
    assert.equal(path.dirname(path.resolve(state)), path.resolve(build));
    await rm(state, { recursive: true, force: true });
  }
});
