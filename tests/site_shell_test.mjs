// The static pages and the Worker pages share one header and footer: the static site's
// includes must render exactly what api/site_shell.js renders for the same page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { buildSite } from '../scripts/build_site.mjs';
import { siteHeader, siteFooter, enabledProviders, cleanCredential, renderPage } from '../api/site_shell.js';

const compact = (html) => html.replace(/>\s*\n\s*</g, '><').trim();
const pages = [
  ['index.html', 'home', '/'],
  ['snapmap-plus-guide.html', 'guide', '/snapmap-plus-guide.html'],
  ['changelog.html', 'changelog', '/changelog.html'],
  ['privacy.html', '', '/privacy.html'],
  ['404.html', '', '/404.html']
];

test('static pages render the shell header and footer byte for byte', async () => {
  const dest = await buildSite();
  for (const [file, current, url] of pages) {
    const html = compact(await readFile(path.join(dest, file), 'utf8'));
    const header = compact(
      siteHeader({ current, returnTo: url, providers: ['steam', 'discord', 'github'], hydrate: true })
    );
    const start = html.indexOf('<header class="site-header">');
    assert.ok(start >= 0, file + ' has the site header');
    assert.equal(html.slice(start, start + header.length), header, file + ' header');
    assert.ok(html.includes(compact(siteFooter())), file + ' footer');
    assert.equal(html.match(/<header class="site-header">/g).length, 1, file + ' has one header');
  }
});

test('Worker pages use the same header, with the signed-in state rendered on the server', () => {
  const url = new URL('https://www.snapmapplus.com/workshop?q=lift');
  const env = { GITHUB_CLIENT_ID: 'a', GITHUB_CLIENT_SECRET: 'b', GOOGLE_CLIENT_ID: '' };
  const out = renderPage({ title: 'Mod Workshop', current: 'workshop', url, env, main: '<p>x</p>' });
  assert.ok(out.includes(siteHeader({ current: 'workshop', returnTo: '/workshop?q=lift', providers: enabledProviders(env) })));
  assert.ok(out.includes('/auth/login/github?return=%2Fworkshop%3Fq%3Dlift'));
  assert.match(out, /provider-google" data-provider="google" href="[^"]+" hidden>/);
  const account = { id: 'google:1', handle: 'ada', display: 'Ada <x>', avatar: 'https://a.example/x.png', role: 'mod' };
  const signed = renderPage({ title: 'T', url, account, env, main: '' });
  assert.ok(signed.includes('<span class="account-name">Ada &lt;x&gt;</span><span class="role-badge">MOD</span>'));
  // Signed in, the header control is a direct link to /account, and the top bar has no theme toggle.
  assert.ok(signed.includes('<a class="account-link" href="/account" title="Your account">'));
  assert.ok(!signed.includes('account-menu') && !signed.includes('theme-toggle') && !signed.includes('data-theme-toggle'));
  assert.ok(!signed.includes('google:1'), 'the account id never reaches the page');
  const here = renderPage({ title: 'T', url: new URL('https://www.snapmapplus.com/account'), account, env, current: 'account', main: '' });
  assert.ok(here.includes('<a class="account-link" href="/account" aria-current="page"'));
  assert.ok(here.includes('<script src="/assets/theme.js"></script>'), 'the theme applies before first paint');
  assert.ok(!signed.includes('<dialog class="signin-dialog"'));
  assert.ok(!signed.includes('<x>'));
});

test('enabled providers follow configured client pairs', () => {
  assert.deepEqual(enabledProviders({}), ['steam']);
  assert.deepEqual(
    enabledProviders({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's', GITHUB_CLIENT_ID: 'id' }),
    ['google', 'steam']
  );
  assert.deepEqual(
    enabledProviders({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: '\uFEFF  \r\n' }),
    ['steam'],
    'BOM-only or whitespace-only secrets do not enable a provider'
  );
  assert.deepEqual(
    enabledProviders({ GOOGLE_CLIENT_ID: ' id ', GOOGLE_CLIENT_SECRET: '\uFEFFsecret\r\n' }),
    ['google', 'steam']
  );
  assert.equal(cleanCredential(' \uFEFF"GOCSPX-abc_123"\r\n'), 'GOCSPX-abc_123');
  assert.equal(cleanCredential(" 'GOCSPX-abc_123'\uFEFF "), 'GOCSPX-abc_123');
  assert.equal(cleanCredential('""'), '');
  assert.deepEqual(
    enabledProviders({ GOOGLE_CLIENT_ID: '"id"', GOOGLE_CLIENT_SECRET: '""' }),
    ['steam'],
    'empty quoted secret does not enable a provider'
  );
});
