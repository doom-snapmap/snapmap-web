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
  ['changelog.html', 'changelog', '/changelog'],
  ['guides/player.html', 'player-guide', '/guides/player'],
  ['guides/modding.html', 'modding-guide', '/guides/modding'],
  ['guides/modding/weapons-and-skins.html', 'modding-guide', '/guides/modding/weapons-and-skins'],
  ['guides/modding/demons.html', 'modding-guide', '/guides/modding/demons'],
  ['guides/modding/modules-and-worlds.html', 'modding-guide', '/guides/modding/modules-and-worlds'],
  ['guides/modding/converters-and-graphics.html', 'modding-guide', '/guides/modding/converters-and-graphics'],
  ['guides/modding/api.html', 'modding-guide', '/guides/modding/api'],
  ['privacy.html', '', '/privacy'],
  ['404.html', '', '/404']
];

test('static pages render the shell header and footer byte for byte with clean URLs', async () => {
  const dest = await buildSite();
  const footer = compact(siteFooter());
  assert.doesNotMatch(footer, /\.html"/, 'footer uses clean extensionless URLs');
  for (const [file, current, url] of pages) {
    const html = compact(await readFile(path.join(dest, file), 'utf8'));
    const header = compact(
      siteHeader({ current, returnTo: url, providers: ['steam', 'discord', 'github'], hydrate: true })
    );
    assert.doesNotMatch(header, /\.html"/, file + ' header uses clean extensionless URLs');
    const start = html.indexOf('<header class="site-header">');
    assert.ok(start >= 0, file + ' has the site header');
    assert.equal(html.slice(start, start + header.length), header, file + ' header');
    assert.ok(html.includes(footer), file + ' footer');
    assert.equal(html.match(/<header class="site-header">/g).length, 1, file + ' has one header');
  }
});

test('Worker pages use the same header, dropdown states, and server-rendered signed-in state', () => {
  const url = new URL('https://www.snapmapplus.com/workshop?q=lift');
  const env = { GITHUB_CLIENT_ID: 'a', GITHUB_CLIENT_SECRET: 'b', GOOGLE_CLIENT_ID: '' };
  const out = renderPage({ title: 'Mod Workshop', current: 'workshop', url, env, main: '<p>x</p>' });
  assert.ok(out.includes(siteHeader({ current: 'workshop', returnTo: '/workshop?q=lift', providers: enabledProviders(env) })));
  assert.ok(out.includes('/auth/login/github?return=%2Fworkshop%3Fq%3Dlift'));
  assert.match(out, /provider-google" data-provider="google" href="[^"]+" hidden>/);
  assert.ok(out.includes('class="nav-drop is-active" data-nav-drop="community"'));
  assert.ok(out.includes('<span class="nav-drop-label">Workshop</span>'));

  const disc = siteHeader({ current: 'discussions', returnTo: '/discussions', providers: ['steam'] });
  assert.ok(disc.includes('class="nav-drop is-active" data-nav-drop="community"'));
  assert.ok(disc.includes('<span class="nav-drop-label">Discussions</span>'));

  const modding = siteHeader({ current: 'modding-guide', returnTo: '/guides/modding', providers: ['steam'] });
  assert.ok(modding.includes('class="nav-drop is-active" data-nav-drop="guides"'));
  assert.ok(modding.includes('<span class="nav-drop-label">Modding Guide</span>'));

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
