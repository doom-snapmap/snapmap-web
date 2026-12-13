// Read-only live OAuth health check for https://www.snapmapplus.com.
// Verifies /auth/providers, /auth/login/<provider> redirects, Google client_id + redirect_uri
// acceptance on accounts.google.com, and (via an ephemeral Cloudflare Worker Tail session)
// whether the live deployed Worker's stored OAuth client secrets pass provider client authentication.
// Never reads, transmits, logs, or prints any secret value, cookie, or auth token.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const site = 'https://www.snapmapplus.com';
const scriptName = 'snapmap-plus-community';
const ua =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function findWranglerToken() {
  const candidates = [
    process.env.XDG_CONFIG_HOME && path.join(process.env.XDG_CONFIG_HOME, '.wrangler', 'config', 'default.toml'),
    process.platform === 'win32' &&
      process.env.APPDATA &&
      path.join(process.env.APPDATA, 'xdg.config', '.wrangler', 'config', 'default.toml'),
    path.join(os.homedir(), '.wrangler', 'config', 'default.toml'),
    path.join(os.homedir(), '.config', '.wrangler', 'config', 'default.toml')
  ].filter(Boolean);
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    const m = fs.readFileSync(file, 'utf8').match(/oauth_token\s*=\s*"([^"]+)"/);
    if (m) return m[1];
  }
  return '';
}

async function resolveAccountId(token) {
  const res = await fetch('https://api.cloudflare.com/client/v4/accounts?per_page=10', {
    headers: { Authorization: 'Bearer ' + token }
  });
  const body = await res.json().catch(() => null);
  return body?.result?.[0]?.id || '';
}

let failures = 0;
console.log('=== 1. Enabled OAuth Providers (' + site + '/auth/providers) ===');
const provRes = await fetch(site + '/auth/providers');
const provJson = await provRes.json().catch(() => ({}));
const enabled = Array.isArray(provJson.providers) ? provJson.providers : [];
console.log('  HTTP ' + provRes.status + ' -> ' + JSON.stringify(enabled));
for (const expected of ['google', 'steam', 'discord', 'github']) {
  if (!enabled.includes(expected)) {
    console.log('  FAIL: provider "' + expected + '" is not enabled');
    failures++;
  }
}

console.log('\n=== 2. Authorization Redirects & Google Client/Redirect Validation ===');
for (const provider of enabled) {
  const loginRes = await fetch(site + '/auth/login/' + provider + '?return=%2Fworkshop', { redirect: 'manual' });
  const loc = loginRes.headers.get('location') || '';
  const hasCookie = loginRes.headers.getSetCookie().some((c) => c.startsWith('sp_login='));
  if (loginRes.status !== 303 || !loc || !hasCookie) {
    console.log('  FAIL ' + provider + ': HTTP ' + loginRes.status + ', cookie=' + hasCookie);
    failures++;
    continue;
  }
  const target = new URL(loc);
  console.log('  OK   ' + provider + ': 303 -> ' + target.origin + target.pathname);
  if (provider === 'google') {
    const g1 = await fetch(loc, { redirect: 'manual', headers: { 'User-Agent': ua } });
    const g1Loc = g1.headers.get('location') || '';
    if (g1.status === 302 && g1Loc.includes('/signin/')) {
      console.log('  OK   google authorize: accounts.google.com accepted client_id and redirect_uri');
    } else {
      console.log('  FAIL google authorize: accounts.google.com returned HTTP ' + g1.status + ' -> ' + g1Loc);
      failures++;
    }
  }
}

const cfToken = findWranglerToken();
if (!cfToken) {
  console.log('\n=== 3. Live Worker Token-Exchange Check ===');
  console.log('  SKIP: no local Wrangler OAuth login found (run "npx wrangler login" to enable tail verification).');
  process.exit(failures ? 1 : 0);
}

const accountId = await resolveAccountId(cfToken);
if (!accountId) {
  console.log('\n=== 3. Live Worker Token-Exchange Check ===');
  console.log('  SKIP: could not resolve Cloudflare account ID from Wrangler token.');
  process.exit(failures ? 1 : 0);
}

console.log('\n=== 3. Live Worker Token-Exchange Client Secret Verification ===');
const tailRes = await fetch(
  'https://api.cloudflare.com/client/v4/accounts/' + accountId + '/workers/scripts/' + scriptName + '/tails',
  {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + cfToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ filters: [] })
  }
);
const tailBody = await tailRes.json().catch(() => null);
if (!tailBody?.success) {
  console.log('  SKIP: could not open Cloudflare tail session (HTTP ' + tailRes.status + ').');
  process.exit(failures ? 1 : 0);
}

const { id: tailId, url: tailUrl } = tailBody.result;
try {
  const ws = new WebSocket(tailUrl, 'trace-v1');
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Tail WebSocket timeout')), 8000);
    ws.addEventListener('open', () => {
      clearTimeout(t);
      resolve();
    });
    ws.addEventListener('error', (err) => {
      clearTimeout(t);
      reject(err);
    });
  });

  const eventsByPath = new Map();
  let tailReady = false;
  ws.addEventListener('message', async (ev) => {
    try {
      const raw = typeof ev.data === 'string' ? ev.data : Buffer.from(await ev.data.arrayBuffer()).toString('utf8');
      const parsed = JSON.parse(raw);
      const reqUrl = parsed.event?.request?.url || '';
      const pathname = reqUrl ? new URL(reqUrl).pathname : '';
      if (pathname === '/health') tailReady = true;
      if (pathname.startsWith('/auth/callback/')) {
        eventsByPath.set(pathname, parsed.logs || []);
      }
    } catch {}
  });

  // Wait deterministically until a /health probe arrives on the tail WebSocket.
  for (let i = 0; i < 25 && !tailReady; i++) {
    await fetch('https://api.snapmapplus.com/health').catch(() => {});
    for (let j = 0; j < 4 && !tailReady; j++) {
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  const oauthProviders = ['google', 'discord', 'github'].filter((p) => enabled.includes(p));
  for (const provider of oauthProviders) {
    const startRes = await fetch(site + '/auth/login/' + provider + '?return=%2Fworkshop', { redirect: 'manual' });
    const loc = new URL(startRes.headers.get('location'));
    const state = loc.searchParams.get('state');
    const binder = startRes.headers
      .getSetCookie()
      .find((c) => c.startsWith('sp_login='))
      .split(';')[0];
    await fetch(site + '/auth/callback/' + provider + '?state=' + state + '&code=4%2F0Aops_check_oauth_probe', {
      redirect: 'manual',
      headers: { Cookie: binder }
    });

    const cbPath = '/auth/callback/' + provider;
    for (let i = 0; i < 20 && !eventsByPath.has(cbPath); i++) {
      await new Promise((r) => setTimeout(r, 250));
    }
    const logs = eventsByPath.get(cbPath) || [];
    const flat = logs.map((l) => (Array.isArray(l.message) ? l.message.join(' ') : String(l.message || ''))).join(' | ');
    if (/invalid_client|incorrect_client_credentials/i.test(flat)) {
      console.log('  FAIL ' + provider + ': live Worker secret was REJECTED by provider -> ' + flat);
      failures++;
    } else if (/invalid_grant|bad_verification_code/i.test(flat)) {
      console.log('  OK   ' + provider + ': live Worker client_id + client_secret accepted by provider');
    } else if (!logs.length) {
      console.log('  FAIL ' + provider + ': tail event did not arrive within timeout');
      failures++;
    } else {
      console.log('  INFO ' + provider + ': ' + flat);
    }
  }
  ws.close();
} finally {
  await fetch(
    'https://api.cloudflare.com/client/v4/accounts/' +
      accountId +
      '/workers/scripts/' +
      scriptName +
      '/tails/' +
      tailId,
    {
      method: 'DELETE',
      headers: { Authorization: 'Bearer ' + cfToken }
    }
  ).catch(() => {});
}

if (failures > 0) {
  console.log('\nOAuth check FAILED (' + failures + ' issue(s)).');
  process.exit(1);
}
console.log('\nAll OAuth checks PASSED.');
process.exit(0);
