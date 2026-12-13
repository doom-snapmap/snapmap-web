// One global header: the static pages and the Worker pages must render the same bar,
// the same account control and the same sign-in dialog, signed out and signed in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startLocalStack } from '../scripts/local_stack.mjs';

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

const PAGES = [
  ['/', 'Home'],
  ['/snapmap-plus-guide.html', 'Guide'],
  ['/changelog.html', 'Changelog'],
  ['/privacy.html', null],
  ['/workshop', 'Workshop'],
  ['/community', 'Community'],
  ['/link', null]
];
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 }
];
const NAV_TEXTS = ['Home', 'Guide', 'Changelog', 'Workshop', 'Community'];

// The header markup with everything that legitimately differs per page removed.
function normalize(html) {
  return html
    .replace(/>\s*\n\s*</g, '><')
    .replace(/ aria-current="page"/g, '')
    .replace(/ data-hydrate(="")?/g, '')
    .replace(/(name="return" value=")[^"]*"/g, '$1"')
    .replace(/(\?return=)[^"]*"/g, '$1"')
    .replace(/(<a class="btn-nav" data-dl(="")? href=")[^"]*"/g, '$1"')
    .replace(/(<span class="avatar[^>]*>[^<]*)<img[^>]*>/g, '$1');
}

async function settle(page) {
  await page.waitForFunction(() => !document.querySelector('[data-account-slot][data-hydrate]'));
}

async function measure(page) {
  return page.evaluate(() => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    };
    const header = document.querySelector('header.site-header');
    const links = [...header.querySelectorAll('.navlinks a')];
    return {
      count: document.querySelectorAll('header.site-header').length,
      header: box(header),
      wordmark: box(header.querySelector('.wordmark')),
      texts: links.map((a) => a.textContent.trim()),
      hrefs: links.map((a) => a.getAttribute('href')),
      boxes: links.map(box),
      current: links.filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.textContent.trim()),
      slot: box(header.querySelector('[data-account-slot]')),
      download: box(header.querySelector('.btn-nav[data-dl]')),
      toggle: box(header.querySelector('.nav-toggle')),
      overflow: header.scrollWidth - header.clientWidth,
      themeToggles: header.querySelectorAll('[data-theme-toggle], .theme-toggle').length,
      html: header.outerHTML
    };
  });
}

test('the global header is identical on every page, signed out and signed in', async (t) => {
  if (!browserPath) return t.skip('no Chromium, Chrome or Edge available');
  const parent = path.join(root, 'build', 'header-consistency');
  mkdirSync(parent, { recursive: true });
  const stateDir = mkdtempSync(path.join(parent, 'run-'));
  let stack, browser;
  try {
    stack = await startLocalStack({ port: 0, stateDir, mockIdentity: true });
    const { url } = stack;
    browser = await chromium.launch({ executablePath: browserPath, headless: true, args: ['--disable-background-networking'] });
    const providers = (await (await fetch(url + '/auth/providers')).json()).providers;
    for (const id of ['steam', 'discord', 'github']) assert.ok(providers.includes(id), id + ' is enabled in the local stack');
    const label = { google: 'Google', steam: 'Steam', discord: 'Discord', github: 'GitHub' };

    const newContext = async (viewport) => {
      const ctx = await browser.newContext({ viewport });
      ctx.setDefaultTimeout(8000);
      await ctx.route('**/*', (route) => {
        const u = new URL(route.request().url());
        if (u.hostname === '127.0.0.1' || u.protocol === 'data:') return route.continue();
        return route.abort();
      });
      return ctx;
    };

    for (const vp of VIEWPORTS) {
      const desktop = vp.name === 'desktop';

      await t.test(vp.name + ': signed-out header, account control and sign-in dialog', async () => {
        const ctx = await newContext(vp);
        const page = await ctx.newPage();
        let first = null;
        for (const [route, current] of PAGES) {
          await page.goto(url + route);
          await settle(page);
          const m = await measure(page);
          const where = vp.name + ' ' + route;
          assert.equal(m.count, 1, where + ': exactly one header');
          assert.deepEqual(m.texts, NAV_TEXTS, where + ': link texts and order');
          assert.deepEqual(m.current, current ? [current] : [], where + ': active link');
          assert.equal(m.header.height, 60, where + ': header height');
          assert.ok(m.overflow <= 0, where + ': header does not overflow horizontally');
          assert.ok(m.slot.x + m.slot.width <= vp.width, where + ': account slot inside the viewport');
          if (desktop) assert.ok(m.slot.x + m.slot.width <= m.download.x, where + ': account slot sits left of Download');
          else assert.ok(m.slot.x + m.slot.width <= m.toggle.x, where + ': account slot sits left of hamburger toggle');
          assert.equal(m.themeToggles, 0, where + ': no theme toggle in the top bar');
          if (first) {
            assert.deepEqual(m.hrefs, first.hrefs, where + ': link hrefs');
            assert.equal(m.header.height, first.header.height, where + ': header height equals the first page');
            if (desktop) {
              assert.deepEqual(m.wordmark, first.wordmark, where + ': wordmark box');
              assert.deepEqual(m.boxes, first.boxes, where + ': nav link boxes');
              assert.deepEqual(m.slot, first.slot, where + ': account slot box');
            }
            assert.equal(normalize(m.html), normalize(first.html), where + ': header markup');
          } else first = m;

          const signin = page.locator('header.site-header [data-account-slot] .account-signin');
          await signin.waitFor({ state: 'visible' });
          assert.equal((await signin.textContent()).trim(), 'Sign in', where);
          if (desktop) {
            assert.ok(await signin.locator('span').isVisible(), where + ': desktop sign-in label visible');
            assert.ok(!(await signin.locator('.ic-signin-mobile').isVisible()), where + ': mobile avatar icon hidden on desktop');
          } else {
            assert.ok(!(await signin.locator('span').isVisible()), where + ': mobile sign-in label hidden');
            assert.ok(await signin.locator('.ic-signin-mobile').isVisible(), where + ': mobile empty avatar icon visible');
            const outer = await signin.boundingBox();
            const inner = await signin.locator('.ic-signin-mobile').boundingBox();
            assert.ok(Math.abs(outer.x + outer.width / 2 - (inner.x + inner.width / 2)) <= 0.25, where + ': empty avatar centered horizontally');
            assert.ok(Math.abs(outer.y + outer.height / 2 - (inner.y + inner.height / 2)) <= 0.25, where + ': empty avatar centered vertically');
          }
          await signin.click();
          const dialog = page.locator('#signin-dialog');
          await dialog.waitFor({ state: 'visible' });
          const want = ['steam', 'discord', 'github', ...(providers.includes('google') ? ['google'] : [])];
          const back = new URL(page.url()).pathname + new URL(page.url()).search;
          for (const id of want) {
            const button = dialog.locator('.provider-btn[data-provider=' + id + ']');
            assert.ok(await button.isVisible(), where + ': ' + id + ' button visible');
            assert.match((await button.textContent()).trim(), new RegExp('Continue with ' + label[id]));
            const href = new URL(await button.getAttribute('href'), url);
            assert.equal(href.pathname, '/auth/login/' + id, where);
            assert.equal(href.searchParams.get('return'), back, where + ': ' + id + ' return');
          }
          for (const id of Object.keys(label).filter((k) => !providers.includes(k)))
            assert.ok(!(await dialog.locator('.provider-btn[data-provider=' + id + ']').isVisible()), where + ': ' + id + ' hidden');
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'hidden' });
        }
        await ctx.close();
      });

      await t.test(vp.name + ': signed-in header is the same on every page', async () => {
        const ctx = await newContext(vp);
        const page = await ctx.newPage();
        await page.goto(url + '/auth/login/github?return=%2F');
        await page.getByRole('button', { name: 'Sign in' }).click();
        await page.waitForURL(url + '/');
        const me = await page.evaluate(() => fetch('/auth/me', { credentials: 'same-origin' }).then((r) => r.json()));
        assert.ok(me.display, 'the mock identity has a display name: ' + JSON.stringify(me));
        let first = null;
        for (const [route, current] of PAGES) {
          await page.goto(url + route);
          await settle(page);
          const m = await measure(page);
          const where = vp.name + ' signed-in ' + route;
          assert.deepEqual(m.texts, NAV_TEXTS, where + ': link texts and order');
          assert.deepEqual(m.current, current ? [current] : [], where + ': active link');
          assert.equal(m.header.height, 60, where + ': header height');
          assert.ok(m.overflow <= 0, where + ': header does not overflow horizontally');
          assert.ok(m.slot.x + m.slot.width <= vp.width, where + ': account slot inside the viewport');
          if (desktop) assert.ok(m.slot.x + m.slot.width <= m.download.x, where + ': account slot sits left of Download');
          else assert.ok(m.slot.x + m.slot.width <= m.toggle.x, where + ': account slot sits left of hamburger toggle');
          assert.equal(m.themeToggles, 0, where + ': no theme toggle in the top bar');
          // Signed in, the account control is one direct circular avatar link to the account page: no visible text name or menu.
          const link = page.locator('header.site-header a.account-link');
          await link.waitFor({ state: 'visible' });
          assert.equal(await link.getAttribute('href'), '/account', where);
          assert.equal(await page.locator('header.site-header details, header.site-header .account-pop').count(), 0, where);
          assert.ok(await page.locator('header.site-header a.account-link .avatar').isVisible(), where + ': avatar icon visible');
          const linkBox = await link.boundingBox();
          const avatarBox = await page.locator('header.site-header a.account-link .avatar').boundingBox();
          assert.ok(Math.abs(linkBox.x + linkBox.width / 2 - (avatarBox.x + avatarBox.width / 2)) <= 0.25, where + ': avatar centered horizontally');
          assert.ok(Math.abs(linkBox.y + linkBox.height / 2 - (avatarBox.y + avatarBox.height / 2)) <= 0.25, where + ': avatar centered vertically');
          assert.equal(await page.locator('header.site-header .account-name').textContent(), me.display, where);
          assert.ok(!(await page.locator('header.site-header .account-name').isVisible()), where + ': name stays hidden in icon-only navbar');
          assert.equal(await page.locator('header.site-header .account-signin').count(), 0, where);
          assert.equal(await page.locator('#signin-dialog').count(), 0, where + ': no sign-in dialog when signed in');
          if (first) {
            assert.deepEqual(m.slot, first.slot, where + ': account slot box');
            if (desktop) assert.deepEqual(m.boxes, first.boxes, where + ': nav link boxes');
            assert.equal(normalize(m.html), normalize(first.html), where + ': header markup');
          } else first = m;
        }

        // one click on the header link opens the account page, which holds sign-out
        await page.goto(url + '/changelog.html');
        await settle(page);
        await Promise.all([page.waitForURL(url + '/account'), page.locator('header.site-header a.account-link').click()]);
        assert.equal(await page.locator('header.site-header a.account-link').getAttribute('aria-current'), 'page');
        const gaps = await page.evaluate(() =>
          [...document.querySelectorAll('.acct-section')].map((sec) => {
            const head = sec.querySelector('.acct-section-head').getBoundingClientRect();
            const firstBody = [...sec.children].find((el) => !el.classList.contains('acct-section-head') && !el.hidden && el.getBoundingClientRect().height > 0);
            return { id: sec.id, gap: Math.round(firstBody.getBoundingClientRect().top - head.bottom) };
          })
        );
        for (const { id, gap } of gaps) assert.equal(gap, 14, vp.name + ' /account #' + id + ' separator gap');
        await Promise.all([
          page.waitForURL(url + '/'),
          page.locator('#sessions form[action="/auth/logout"] button[type=submit]').click()
        ]);
        await settle(page);
        await page.locator('header.site-header .account-signin').waitFor({ state: 'visible' });
        await ctx.close();
      });
    }

    await t.test('theme follows the OS by default; the choice made on /account persists on every page', async () => {
      // OS prefers light: Studio light without any stored choice, and no toggle in the top bar.
      const lightCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
      const lightPage = await lightCtx.newPage();
      await lightPage.goto(url + '/');
      await settle(lightPage);
      const bg = (p) => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
      const theme = (p) => p.evaluate(() => document.documentElement.dataset.theme || '');
      assert.equal(await bg(lightPage), 'rgb(238, 240, 243)');
      assert.equal(await theme(lightPage), '');
      assert.equal(await lightPage.locator('[data-theme-toggle]').count(), 0);
      await lightCtx.close();

      // OS prefers dark. Choose Light on the account page; it applies at once and on every page after.
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
      const page = await ctx.newPage();
      await page.goto(url + '/auth/login/github?return=%2Faccount');
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.waitForURL(url + '/account');
      assert.equal(await bg(page), 'rgb(25, 26, 29)');
      assert.ok(await page.getByRole('radio', { name: 'System' }).isChecked(), 'System is the default choice');
      await page.getByRole('radio', { name: 'Light' }).check();
      assert.equal(await theme(page), 'light');
      assert.equal(await page.evaluate(() => localStorage.getItem('sp_theme')), 'light');
      assert.equal(await bg(page), 'rgb(238, 240, 243)');
      for (const route of ['/', '/snapmap-plus-guide.html', '/changelog.html', '/privacy.html', '/workshop', '/community', '/link']) {
        await page.goto(url + route);
        await settle(page);
        assert.equal(await theme(page), 'light', route);
        assert.equal(await bg(page), 'rgb(238, 240, 243)', route);
      }
      await page.goto(url + '/account');
      assert.ok(await page.getByRole('radio', { name: 'Light' }).isChecked(), 'the saved choice is shown');
      await page.getByRole('radio', { name: 'Dark' }).check();
      await page.goto(url + '/workshop');
      assert.equal(await theme(page), 'dark');
      // System clears the stored choice and follows the OS again.
      await page.goto(url + '/account');
      await page.getByRole('radio', { name: 'System' }).check();
      assert.equal(await page.evaluate(() => localStorage.getItem('sp_theme')), null);
      assert.equal(await theme(page), '');
      await page.goto(url + '/community');
      assert.equal(await bg(page), 'rgb(25, 26, 29)');
      await ctx.close();
    });
  } finally {
    await browser?.close();
    await stack?.close();
    if (path.dirname(stateDir) === parent) rmSync(stateDir, { recursive: true, force: true });
  }
});
