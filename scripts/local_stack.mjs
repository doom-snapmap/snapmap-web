import http from 'node:http';
import path from 'node:path';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID, createHash, createHmac } from 'node:crypto';
import { Miniflare, Response as RuntimeResponse } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import { buildSite } from './build_site.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const token = () => randomBytes(24).toString('hex');
export async function migrate(db) {
  await db
    .prepare(
      'CREATE TABLE IF NOT EXISTS d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT UNIQUE,applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)'
    )
    .run();
  for (const name of (await readdir(path.join(root, 'api/migrations'))).filter((s) => s.endsWith('.sql')).sort()) {
    if (await db.prepare('SELECT 1 FROM d1_migrations WHERE name=?').bind(name).first()) continue;
    const sql = await readFile(path.join(root, 'api/migrations', name), 'utf8');
    await db.batch([
      ...unstable_splitSqlQuery(sql).map((s) => db.prepare(s)),
      db.prepare('INSERT INTO d1_migrations(name) VALUES(?)').bind(name)
    ]);
  }
}

async function simulatedProviders() {
  const codes = new Map(),
    identities = new Map(),
    assertions = new Set();
  const stats = { releaseFetches: 0 };
  const challenges = new Map();
  const widget = async (req) => {
    if (new URL(req.url).pathname === '/__local/widget.js') {
      const script =
        "async function render(el){const r=await fetch('/__local/challenge',{method:'POST',body:el.dataset.action});" +
        "if(!r.ok)return;let i=el.querySelector('input')||document.createElement('input');i.type='hidden';" +
        "i.name='cf-turnstile-response';i.value=await r.text();el.append(i)}" +
        "function mount(){document.querySelectorAll('.cf-turnstile').forEach(render)}" +
        "if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount);else mount();" +
        'window.turnstile={reset:render};';
      return new RuntimeResponse(script, {
        headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' }
      });
    }
    if (req.method !== 'POST' || req.headers.get('origin') !== site) return new RuntimeResponse(null, { status: 403 });
    const action = await req.text();
    if (!['community_post', 'community_comment', 'workshop_comment'].includes(action)) return new RuntimeResponse(null, { status: 400 });
    const value = token(),
      now = Date.now();
    for (const [key, entry] of challenges) if (entry.expires <= now) challenges.delete(key);
    challenges.set(value, { action, expires: now + 300000 });
    return new RuntimeResponse(value, { headers: { 'Cache-Control': 'no-store' } });
  };
  let site;
  const consent = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://localhost');
    const provider = u.pathname.split('/')[2];
    if (!site || !['google', 'github', 'discord', 'steam'].includes(provider)) {
      res.writeHead(404).end();
      return;
    }
    const cb = u.searchParams.get('redirect_uri') || u.searchParams.get('openid.return_to');
    if (
      !cb ||
      !URL.canParse(cb) ||
      new URL(cb).origin !== site ||
      new URL(cb).pathname !== '/auth/callback/' + provider
    ) {
      res.writeHead(400).end();
      return;
    }
    if (req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; form-action 'self' " + site
      });
      res.end(
        '<!doctype html><title>Local sign-in</title><h1>Local ' +
          provider +
          ' sign-in</h1><form method="post"><label>Test account ID <input name="subject" value="' +
          (provider === 'steam' ? '76561198000000042' : provider === 'google' ? '109876543210987654321' : '4242') +
          '" required></label><button>Sign in</button></form>'
      );
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405).end();
      return;
    }
    let content = '';
    req
      .setEncoding('utf8')
      .on('data', (chunk) => {
        if (content.length < 512) content += chunk;
      })
      .on('end', () => {
        const subject = new URLSearchParams(content).get('subject');
        if (!/^[0-9]{1,24}$/.test(subject || '')) {
          res.writeHead(400).end();
          return;
        }
        const next = new URL(cb);
        if (provider === 'steam') {
          const sig = token();
          assertions.add(sig);
          const values = {
            ns: 'http://specs.openid.net/auth/2.0',
            mode: 'id_res',
            op_endpoint: 'https://steamcommunity.com/openid/login',
            return_to: cb,
            identity: 'http://steamcommunity.com/openid/id/' + subject,
            claimed_id: 'http://steamcommunity.com/openid/id/' + subject,
            response_nonce: new Date().toISOString().replace(/\.\d+Z$/, 'Z') + token(),
            assoc_handle: 'local',
            sig,
            signed: 'op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle'
          };
          for (const [k, v] of Object.entries(values)) next.searchParams.set('openid.' + k, v);
        } else {
          const code = token();
          codes.set(code, { subject, provider, challenge: u.searchParams.get('code_challenge'), cb });
          next.searchParams.set('state', u.searchParams.get('state'));
          next.searchParams.set('code', code);
        }
        res.writeHead(303, { Location: next.href }).end();
      });
  });
  await new Promise((resolve, reject) => {
    consent.once('error', reject);
    consent.listen(0, '127.0.0.1', resolve);
  });
  const outbound = async (req) => {
    const u = new URL(req.url);
    if (u.hostname === 'api.github.com' && u.pathname.endsWith('/releases')) {
      stats.releaseFetches++;
      if (req.headers.get('If-None-Match') === '"local-release"') return new RuntimeResponse(null, { status: 304 });
      return RuntimeResponse.json(
        [
          {
            tag_name: 'v1.0-local',
            name: 'Local release',
            body: 'Local release fixture',
            published_at: '2026-12-01T00:00:00Z',
            html_url: 'https://github.com/doom-snapmap/snapmap-plus/releases',
            assets: [
              {
                name: 'snapmap-plus.exe',
                browser_download_url:
                  'https://github.com/doom-snapmap/snapmap-plus/releases/download/local/snapmap-plus.exe'
              }
            ]
          }
        ],
        { headers: { etag: '"local-release"' } }
      );
    }
    const address = u.origin + u.pathname;
    const tokenHosts = {
      'https://github.com/login/oauth/access_token': 'github',
      'https://discord.com/api/oauth2/token': 'discord',
      'https://oauth2.googleapis.com/token': 'google'
    };
    if (tokenHosts[address]) {
      const params = new URLSearchParams(await req.text()),
        code = params.get('code'),
        auth = codes.get(code);
      codes.delete(code);
      const provider = tokenHosts[address];
      if (params.get('client_id') !== 'local' || params.get('client_secret') !== 'local')
        return RuntimeResponse.json(
          { error: 'invalid_client', error_description: 'The provided client secret is invalid.' },
          { status: 401 }
        );
      if (
        !auth ||
        provider !== auth.provider ||
        auth.cb !== params.get('redirect_uri') ||
        createHash('sha256')
          .update(params.get('code_verifier') || '')
          .digest('base64url') !== auth.challenge
      )
        return RuntimeResponse.json({ error: 'invalid_grant' }, { status: 400 });
      const id = token();
      identities.set(id, auth);
      return RuntimeResponse.json({ access_token: id });
    }
    if (['https://api.github.com/user', 'https://discord.com/api/users/@me'].includes(address)) {
      const id = (req.headers.get('Authorization') || '').slice(7),
        auth = identities.get(id);
      identities.delete(id);
      return auth
        ? RuntimeResponse.json({
            id: auth.subject,
            login: 'player-' + auth.subject,
            username: 'player-' + auth.subject
          })
        : new RuntimeResponse(null, { status: 401 });
    }
    if (address === 'https://openidconnect.googleapis.com/v1/userinfo') {
      const id = (req.headers.get('Authorization') || '').slice(7),
        auth = identities.get(id);
      identities.delete(id);
      if (!auth || auth.provider !== 'google') return new RuntimeResponse(null, { status: 401 });
      // A subject that starts with 00 models a bare profile: no name and an insecure picture URL.
      const bare = auth.subject.startsWith('00');
      return RuntimeResponse.json({
        sub: auth.subject,
        ...(bare ? {} : { name: 'Player ' + auth.subject.slice(-4) }),
        given_name: 'Player',
        picture: (bare ? 'http://' : 'https://') + 'lh3.googleusercontent.com/a/local-' + auth.subject
      });
    }
    if (address === 'https://steamcommunity.com/openid/login') {
      const params = new URLSearchParams(await req.text());
      return new RuntimeResponse(
        'is_valid:' +
          String(params.get('openid.mode') === 'check_authentication' && assertions.delete(params.get('openid.sig'))) +
          '\n'
      );
    }
    if (address === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
      const form = new URLSearchParams(await req.text()),
        answer = form.get('response') || '';
      const issued = challenges.get(answer);
      challenges.delete(answer);
      return RuntimeResponse.json({
        success: Boolean(issued && issued.expires > Date.now() && form.get('secret') === 'local-turnstile'),
        action: issued?.action,
        hostname: '127.0.0.1'
      });
    }
    return new RuntimeResponse('No upstream in local stack', { status: 502 });
  };
  return {
    origin: 'http://127.0.0.1:' + consent.address().port,
    outbound,
    widget,
    stats,
    setSite: (value) => {
      site = value;
    },
    close: () => new Promise((r) => consent.close(r))
  };
}
export async function startLocalStack({
  port = 8787,
  stateDir = path.join(root, 'build/standby'),
  mockIdentity = false,
  bindings = {}
} = {}) {
  const buildRoot = path.join(root, 'build') + path.sep;
  stateDir = path.resolve(stateDir);
  if (!stateDir.startsWith(buildRoot)) throw Error('Local state must be inside build/');
  await mkdir(stateDir, { recursive: true });
  const directory = await buildSite();
  const emulator = mockIdentity ? await simulatedProviders() : null;
  const hookSecret = bindings.RELEASE_WEBHOOK_SECRET || token();
  const name = 'snapmap-platform-local';
  let mf;
  try {
    mf = new Miniflare({
      name,
      host: '127.0.0.1',
      port,
      modules: true,
      modulesRoot: root,
      scriptPath: path.join(root, emulator ? 'scripts/standby_worker.js' : 'api/worker.js'),
      serviceBindings: emulator ? { LOCAL_WIDGET: emulator.widget } : {},
      modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
      compatibilityDate: '2026-07-01',
      unsafeTriggerHandlers: true,
      assets: {
        directory,
        binding: 'ASSETS',
        routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true },
        assetConfig: { html_handling: 'none', not_found_handling: '404-page' }
      },
      kvNamespaces: ['SESSIONS'],
      kvPersist: path.join(stateDir, 'kv'),
      d1Databases: { DB: 'snapmap-platform' },
      d1Persist: path.join(stateDir, 'd1'),
      r2Buckets: ['MEDIA', 'MODS'],
      r2Persist: path.join(stateDir, 'r2'),
      durableObjectsPersist: path.join(stateDir, 'do'),
      durableObjects: Object.fromEntries(
        [
          ['WRITE_QUOTAS', 'CommunityQuota'],
          ['UNIT_REGISTRY', 'UnitRegistry'],
          ['MOD_CHECKER', 'ModChecker'],
          ['RELEASE_SYNC', 'ReleaseSync']
        ].map(([k, className]) => [k, { className, useSQLite: true }])
      ),
      cachePersist: path.join(stateDir, 'cache'),
      bindings: {
        LOCAL_DEVELOPMENT: '1',
        ...(emulator
          ? {
              LOCAL_IDP_ORIGIN: emulator.origin,
              GOOGLE_CLIENT_ID: 'local',
              GOOGLE_CLIENT_SECRET: 'local',
              GITHUB_CLIENT_ID: 'local',
              GITHUB_CLIENT_SECRET: 'local',
              RELEASE_WEBHOOK_SECRET: hookSecret,
              DISCORD_CLIENT_ID: 'local',
              DISCORD_CLIENT_SECRET: 'local',
              TURNSTILE_SECRET: 'local-turnstile',
              TURNSTILE_SITE_KEY: '1x00000000000000000000AA'
            }
          : {}),
        ...bindings
      },
      outboundService: emulator?.outbound || (() => new RuntimeResponse('Outbound disabled', { status: 503 }))
    });
    const url = (await mf.ready).origin,
      db = await mf.getD1Database('DB');
    emulator?.setSite(url);
    await migrate(db);
    // Bootstrap with the same signed notification GitHub sends on registration.
    if (emulator) {
      const body = JSON.stringify({ hook_id: 1, repository: { id: 1284253406, full_name: 'doom-snapmap/snapmap-plus' } });
      const response = await fetch(url + '/hooks/github/releases', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GitHub-Event': 'ping',
          'X-GitHub-Delivery': randomUUID(),
          'X-Hub-Signature-256': 'sha256=' + createHmac('sha256', hookSecret).update(body).digest('hex')
        },
        body
      });
      if (response.status !== 202) throw Error('Local release hook returned ' + response.status);
      const deadline = Date.now() + 20_000;
      const cache = await mf.getKVNamespace('SESSIONS');
      while (!emulator.stats.releaseFetches || !(await cache.get('product:releases:1'))) {
        if (Date.now() >= deadline) throw Error('Local release refresh timed out');
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
    return {
      mf,
      db,
      url,
      stateDir,
      stats: emulator?.stats,
      async close() {
        try {
          await mf.dispose();
        } finally {
          await emulator?.close();
        }
      }
    };
  } catch (error) {
    try {
      await mf?.dispose();
    } finally {
      await emulator?.close();
    }
    throw error;
  }
}
if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const stack = await startLocalStack({
    port: Number(process.env.SNAPMAP_LOCAL_PORT || 8787),
    mockIdentity: process.argv.includes('--mock-idp')
  });
  console.log('Local connector ready at ' + stack.url);
  const scheduler = await stack.mf.getWorker('snapmap-platform-local');
  const timer = setInterval(() => {
    const clock = new Date();
    const minute = clock.getUTCMinutes();
    const cron = minute % 10 === 0 ? '*/10 * * * *' : clock.getUTCHours() === 4 && minute === 23 ? '23 4 * * *' : null;
    if (cron)
      scheduler.scheduled({ cron }).catch((error) => console.error('Local scheduled handler failed', error.message));
  }, 60000);
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, async () => {
      clearInterval(timer);
      await stack.close();
      process.exit(0);
    });
}
