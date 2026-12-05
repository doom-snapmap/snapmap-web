import { readBody, readJsonObject } from './request_body.js';
import { authOf, verifyBody } from './mods_publisher.js';
import { escapeHtml } from './markdown.js';

const SITE = 'https://www.snapmapplus.com';
const STEAM = 'https://steamcommunity.com/openid/login';
const OPENID = 'http://specs.openid.net/auth/2.0';
const MAX_BODY = 384 * 1024;
const SESSION_AGE = 30 * 86400;
const now = () => Math.floor(Date.now() / 1000);
const random = () =>
  [...crypto.getRandomValues(new Uint8Array(32))].map((n) => n.toString(16).padStart(2, '0')).join('');
const digest = async (text) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
const encoded = (bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
const hashToken = async (text) => [...(await digest(text))].map((n) => n.toString(16).padStart(2, '0')).join('');
const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (status, error) => {
  throw json({ error }, status);
};

function local(req, env) {
  const u = new URL(req.url);
  return env.LOCAL_DEVELOPMENT === '1' && u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname);
}
function origin(req, env) {
  return local(req, env) ? new URL(req.url).origin : SITE;
}

function checkOrigin(req, env) {
  const supplied = req.headers.get('Origin');
  if (supplied !== origin(req, env) && supplied !== 'https://api.snapmapplus.com') fail(403, 'origin');
}
function cookie(req, name) {
  const matches = (req.headers.get('Cookie') || '')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.startsWith(name + '='));
  return matches.length === 1 ? matches[0].slice(name.length + 1) : '';
}
function setCookie(req, env, name, value, age) {
  return (
    name +
    '=' +
    value +
    '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' +
    age +
    (local(req, env) ? '' : '; Domain=.snapmapplus.com')
  );
}
function returnPath(path) {
  if (!path || !path.startsWith('/') || path.length > 1800 || /[\\\s\x00-\x1f]/.test(path)) return '/workshop';
  try {
    const u = new URL(path, SITE);
    if (u.origin === SITE && !path.startsWith('//')) return u.pathname + u.search + u.hash;
  } catch {
    /* Use Workshop if the supplied URL cannot be parsed. */
  }
  return '/workshop';
}
function go(url) {
  return new Response(null, { status: 303, headers: { Location: url, 'Cache-Control': 'no-store' } });
}
export async function optionalSession(req, env) {
  const id = cookie(req, 'sp_session');
  if (!/^[a-f0-9]{64}$/.test(id)) return null;
  return env.DB.prepare(
    "SELECT a.* FROM session s JOIN account a ON a.id=s.account WHERE s.id_hash=? AND s.expires>? AND a.state='active'"
  )
    .bind(await hashToken(id), now())
    .first();
}
async function signedKey(req) {
  const url = new URL(req.url);
  const auth = authOf(req, url.pathname + url.search);
  auth.timestamp = req.headers.get('X-SP-Timestamp') || '';
  // A raw point has 65 bytes. Its final base64url character has two zero pad bits.
  if (!/^[A-Za-z0-9_-]{86}[AEIMQUYcgkosw048]$/.test(auth.key)) fail(401, 'key');
  const checked = await verifyBody(auth, await readBody(req.clone(), MAX_BODY));
  if (checked.refusal) fail(401, checked.refusal);
  return checked.key;
}
export async function principal(req, env, { signedOnly = false, sessionOnly = false } = {}) {
  if (!sessionOnly && (signedOnly || req.headers.has('X-Publisher-Key'))) {
    const key = await signedKey(req);
    const row = await env.DB.prepare(
      "SELECT a.* FROM device d JOIN account a ON a.id=d.account WHERE d.key=? AND d.revoked IS NULL AND a.state='active'"
    )
      .bind(key)
      .first();
    if (!row) fail(403, 'link_required');
    return row;
  }
  const row = await optionalSession(req, env);
  if (!row) fail(401, 'sign_in_required');
  if (!['GET', 'HEAD'].includes(req.method)) checkOrigin(req, env);
  return row;
}
function config(provider, env) {
  if (provider === 'github')
    return {
      id: env.GITHUB_CLIENT_ID,
      secret: env.GITHUB_CLIENT_SECRET,
      authorize: 'https://github.com/login/oauth/authorize',
      token: 'https://github.com/login/oauth/access_token',
      profile: 'https://api.github.com/user',
      scope: 'read:user'
    };
  if (provider === 'discord')
    return {
      id: env.DISCORD_CLIENT_ID,
      secret: env.DISCORD_CLIENT_SECRET,
      authorize: 'https://discord.com/oauth2/authorize',
      token: 'https://discord.com/api/oauth2/token',
      profile: 'https://discord.com/api/users/@me',
      scope: 'identify'
    };
  if (provider !== 'steam') fail(404, 'provider');
  return null;
}
async function login(req, env, provider, url) {
  const cfg = config(provider, env);
  if (cfg && (!cfg.id || !cfg.secret)) fail(503, 'provider_unconfigured');
  const site = origin(req, env);
  if (new URL(req.url).origin !== site) return go(site + url.pathname + url.search);
  const state = random(),
    browser = random(),
    verifier = random();
  const cb = site + '/auth/callback/' + provider;
  const params = cfg
    ? {
        client_id: cfg.id,
        redirect_uri: cb,
        response_type: 'code',
        scope: cfg.scope,
        state,
        code_challenge_method: 'S256',
        code_challenge: encoded(await digest(verifier))
      }
    : {
        'openid.ns': OPENID,
        'openid.mode': 'checkid_setup',
        'openid.identity': OPENID + '/identifier_select',
        'openid.claimed_id': OPENID + '/identifier_select',
        'openid.realm': site + '/',
        'openid.return_to': cb + '?state=' + state
      };
  await env.DB.prepare('INSERT INTO login_attempt VALUES(?,?,?,?,?,?)')
    .bind(state, await hashToken(browser), provider, returnPath(url.searchParams.get('return')), verifier, now() + 600)
    .run();
  const target =
    local(req, env) && env.LOCAL_IDP_ORIGIN ? env.LOCAL_IDP_ORIGIN + '/authorize/' + provider : cfg?.authorize || STEAM;
  const response = go(target + '?' + new URLSearchParams(params));
  response.headers.append('Set-Cookie', setCookie(req, env, 'sp_login', browser, 600));
  return response;
}
async function steamProfile(params, expected) {
  const get = (k) => params.get('openid.' + k);
  const required = ['op_endpoint', 'claimed_id', 'identity', 'return_to', 'response_nonce', 'assoc_handle'];
  const signed = new Set((get('signed') || '').split(','));
  const claimed = /^https?:\/\/steamcommunity\.com\/openid\/id\/([0-9]{17})$/.exec(get('claimed_id') || '');
  const nonce = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z).+/.exec(get('response_nonce') || '');
  if (
    !claimed ||
    !nonce ||
    !Number.isFinite(Date.parse(nonce[1])) ||
    Math.abs(Date.now() - Date.parse(nonce[1])) > 600000 ||
    get('ns') !== OPENID ||
    get('mode') !== 'id_res' ||
    get('op_endpoint') !== STEAM ||
    get('identity') !== claimed[0] ||
    get('return_to') !== expected ||
    !required.every((k) => signed.has(k) && get(k))
  )
    fail(401, 'invalid_steam_assertion');
  const form = new URLSearchParams([...params].filter(([k]) => k.startsWith('openid.')));
  form.set('openid.mode', 'check_authentication');
  const verified = await fetch(STEAM, { method: 'POST', body: form, redirect: 'manual' });
  if (!verified.ok || !/^is_valid:true\r?$/m.test(await verified.text())) fail(401, 'invalid_steam_assertion');
  return { id: claimed[1], display: 'Steam ' + claimed[1], avatar: '' };
}
async function oauthProfile(cfg, provider, code, redirect, attempt) {
  if (!code || code.length > 2048) fail(401, 'authorization_code');
  const response = await fetch(cfg.token, {
    method: 'POST',
    redirect: 'manual',
    headers: { Accept: 'application/json' },
    body: new URLSearchParams({
      client_id: cfg.id,
      client_secret: cfg.secret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirect,
      code_verifier: attempt.verifier
    })
  });
  if (!response.ok) fail(401, 'authorization_code');
  const token = (await response.json()).access_token;
  if (typeof token !== 'string' || !token) fail(401, 'authorization_code');
  const profile = await fetch(cfg.profile, {
    redirect: 'manual',
    headers: { Authorization: 'Bearer ' + token, 'User-Agent': 'Snapmap-Website', Accept: 'application/json' }
  });
  if (!profile.ok) fail(401, 'provider_identity');
  const user = await profile.json();
  const id = String(user.id);
  if (!/^[0-9]{1,22}$/.test(id)) fail(401, 'provider_identity');
  return {
    id,
    display: String(user.global_name || user.name || user.login || user.username || provider).slice(0, 128),
    avatar:
      provider === 'github'
        ? String(user.avatar_url || '')
        : user.avatar
          ? 'https://cdn.discordapp.com/avatars/' + id + '/' + encodeURIComponent(user.avatar) + '.png'
          : ''
  };
}
async function callback(req, env, provider, url) {
  const cfg = config(provider, env);
  const state = url.searchParams.get('state'),
    browser = cookie(req, 'sp_login');
  if (
    !/^[0-9a-f]{64}$/.test(state || '') ||
    !/^[0-9a-f]{64}$/.test(browser) ||
    new Set(url.searchParams.keys()).size !== [...url.searchParams].length
  )
    fail(401, 'login_state');
  const attempt = await env.DB.prepare(
    'DELETE FROM login_attempt WHERE state=? AND browser_hash=? AND provider=? AND expires>? RETURNING *'
  )
    .bind(state, await hashToken(browser), provider, now())
    .first();
  if (!attempt) fail(401, 'login_state');
  const site = origin(req, env),
    cb = site + '/auth/callback/' + provider;
  const user = cfg
    ? await oauthProfile(cfg, provider, url.searchParams.get('code'), cb, attempt)
    : await steamProfile(url.searchParams, cb + '?state=' + state);
  const id = provider + ':' + user.id;
  const handle = (provider === 'github' ? 'gh' : provider) + '-' + user.id;
  const session = random();
  // The importer uses the same immutable provider ID. Local display names never identify an account.
  const result = await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO account(id,handle,display,avatar,created) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET display=excluded.display,avatar=excluded.avatar'
    ).bind(id, handle, user.display, user.avatar, now()),
    env.DB.prepare('INSERT INTO identity VALUES(?,?,?,?) ON CONFLICT(provider,subject) DO NOTHING').bind(
      provider,
      user.id,
      id,
      now()
    ),
    env.DB.prepare(
      "INSERT INTO session SELECT ?,a.id,?,? FROM identity i JOIN account a ON a.id=i.account WHERE i.provider=? AND i.subject=? AND a.state='active'"
    ).bind(await hashToken(session), now(), now() + SESSION_AGE, provider, user.id)
  ]);
  if (!result[2].meta.changes) fail(403, 'account_inactive');
  const res = go(site + attempt.return_path);
  res.headers.append('Set-Cookie', setCookie(req, env, 'sp_login', '', 0));
  res.headers.append('Set-Cookie', setCookie(req, env, 'sp_session', session, SESSION_AGE));
  return res;
}

async function start(req, env) {
  const key = await signedKey(req),
    data = await readJsonObject(req, 4096);
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  if (!name || name.length > 100 || /[\x00-\x1f]/.test(name)) fail(400, 'device_name');
  const code = [...crypto.getRandomValues(new Uint8Array(8))]
    .map((b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32])
    .join('')
    .replace(/^(....)/, '$1-');
  const token = random(),
    expires = now() + 600;
  await env.DB.prepare(
    'INSERT INTO device_link(user_code,device_code_hash,key,name,expires) VALUES(?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET user_code=excluded.user_code,device_code_hash=excluded.device_code_hash,name=excluded.name,account=NULL,expires=excluded.expires'
  )
    .bind(code, await hashToken(token), key, name, expires)
    .run();
  return json({
    user_code: code,
    device_code: token,
    expires,
    verification_uri: origin(req, env) + '/link?code=' + code,
    interval: 5
  });
}
async function poll(req, env) {
  const key = await signedKey(req),
    data = await readJsonObject(req, 4096);
  if (!/^[a-f0-9]{64}$/.test(data.device_code || '')) fail(400, 'device_code');
  const link = await env.DB.prepare(
    'SELECT l.account,d.revoked,d.account AS owner FROM device_link l LEFT JOIN device d ON d.key=l.key WHERE l.key=? AND l.device_code_hash=? AND l.expires>?'
  )
    .bind(key, await hashToken(data.device_code), now())
    .first();
  if (!link) fail(410, 'device_code_expired');
  return json({ state: link.account && link.owner === link.account && link.revoked === null ? 'linked' : 'pending' });
}
function page(title, body) {
  return new Response(
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
      title +
      ' | Snapmap+</title><link rel="stylesheet" href="/assets/site.css"><link rel="stylesheet" href="/assets/workshop.css"></head>' +
      '<body><header class="site-header"><div class="wrap"><a class="wordmark" href="/">Snapmap<span class="plus">+</span></a>' +
      '<nav aria-label="Site"><a href="/workshop">Workshop</a><a href="/community">Community</a></nav></div></header>' +
      '<main class="wrap ws-main device-link"><h1>' +
      title +
      '</h1>' +
      body +
      '</main></body></html>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  );
}
async function linkPage(req, env, url) {
  let code = url.searchParams.get('code') || '';
  if (req.method === 'POST') {
    const user = await principal(req, env, { sessionOnly: true });
    const form = new URLSearchParams(new TextDecoder().decode(await readBody(req, 1024)));
    code = form.get('code') || '';
    const result = await env.DB.batch([
      env.DB.prepare(
        'UPDATE device_link SET account=? WHERE user_code=? AND expires>? AND (account IS NULL OR account=?) AND NOT EXISTS (SELECT 1 FROM device WHERE device.key=device_link.key AND revoked IS NULL AND device.account<>?)'
      ).bind(user.id, code, now(), user.id, user.id),
      env.DB.prepare(
        'INSERT INTO device(key,account,name,linked,last_seen) SELECT key,account,name,?,? FROM device_link WHERE user_code=? AND account=? AND expires>? ON CONFLICT(key) DO UPDATE SET account=excluded.account,name=excluded.name,linked=excluded.linked,revoked=NULL WHERE device.revoked IS NOT NULL OR device.account=excluded.account'
      ).bind(now(), now(), code, user.id, now())
    ]);
    if (!result[0].meta.changes || !result[1].meta.changes) fail(409, 'code_unavailable');
    return page('PC linked', '<p>Return to Snapmap+ on this PC.</p>');
  }
  if (!code)
    return page(
      'Link this PC',
      '<form class="ws-search"><label>Device code <input name="code" maxlength="9" required></label><button class="btn btn-primary">Continue</button></form>'
    );
  code = code.toUpperCase().trim();
  if (!/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code)) fail(400, 'device_code');
  const row = await env.DB.prepare('SELECT name,key FROM device_link WHERE user_code=? AND expires>?')
    .bind(code, now())
    .first();
  if (!row) fail(410, 'device_code_expired');
  const next = encodeURIComponent('/link?code=' + code);
  if (!(await optionalSession(req, env)))
    return page(
      'Link this PC',
      '<p>Sign in to confirm your device.</p>' +
        ['Steam', 'Discord', 'GitHub']
          .map(
            (s) => '<p><a class="btn btn-ghost" href="/auth/login/' + s.toLowerCase() + '?return=' + next + '">Sign in with ' + s + '</a></p>'
          )
          .join('')
    );
  return page(
    'Link this PC',
    '<p>Confirm that you requested this link for <strong>' +
      escapeHtml(row.name) +
      '</strong>.</p><p>Key <code>' +
      escapeHtml(row.key) +
      '</code></p><form method="post"><input name="code" type="hidden" value="' +
      code +
      '"><button class="btn btn-primary">Confirm PC</button></form>'
  );
}
async function subscriptions(req, env) {
  const user = await principal(req, env);
  if (req.method === 'POST') {
    const { subscriptions } = await readJsonObject(req, MAX_BODY);
    if (!Array.isArray(subscriptions) || subscriptions.length > 256) fail(400, 'subscriptions');
    const statements = subscriptions.map((item) => {
      if (
        !item ||
        !/^[a-z][a-z0-9]{7}$/.test(item.mod) ||
        !['subscribed', 'unsubscribed'].includes(item.state) ||
        !Number.isSafeInteger(item.changed_at) ||
        item.changed_at < 0 ||
        item.changed_at > Date.now() + 300000
      )
        fail(400, 'subscription');
      // Equal timestamps converge to unsubscribed on every device.
      return env.DB.prepare(
        'INSERT INTO subscription VALUES(?,?,?,?) ON CONFLICT(account,mod) DO UPDATE SET state=excluded.state,changed_at=excluded.changed_at WHERE excluded.changed_at>subscription.changed_at OR (excluded.changed_at=subscription.changed_at AND excluded.state>subscription.state)'
      ).bind(user.id, item.mod, item.state, item.changed_at);
    });
    if (statements.length) await env.DB.batch(statements);
  }
  const rows = await env.DB.prepare('SELECT mod,state,changed_at FROM subscription WHERE account=? ORDER BY mod')
    .bind(user.id)
    .all();
  return json({ subscriptions: rows.results });
}
export async function cleanAccounts(env) {
  await env.DB.batch(
    ['session', 'device_link', 'login_attempt'].map((table) =>
      env.DB.prepare('DELETE FROM ' + table + ' WHERE expires<=?').bind(now())
    )
  );
}
export async function handleAccounts(req, env) {
  const url = new URL(req.url),
    path = url.pathname;
  const route = /^\/auth\/(login|callback)\/(github|discord|steam)$/.exec(path);
  if (req.method === 'GET' && route)
    return route[1] === 'login' ? login(req, env, route[2], url) : callback(req, env, route[2], url);
  if (req.method === 'GET' && path === '/auth/login') return go('/auth/login/github' + url.search);
  if (req.method === 'GET' && path === '/auth/me') return json(await principal(req, env, { sessionOnly: true }));
  if (req.method === 'POST' && path === '/auth/logout') {
    checkOrigin(req, env);
    await env.DB.prepare('DELETE FROM session WHERE id_hash=?')
      .bind(await hashToken(cookie(req, 'sp_session')))
      .run();
    const res = json({ ok: true });
    res.headers.append('Set-Cookie', setCookie(req, env, 'sp_session', '', 0));
    return res;
  }
  if (path === '/link' && ['GET', 'POST'].includes(req.method)) return linkPage(req, env, url);
  if (path === '/account/device/start' && req.method === 'POST') return start(req, env);
  if (path === '/account/device/poll' && req.method === 'POST') return poll(req, env);
  if (path === '/account/devices' && req.method === 'GET') {
    const user = await principal(req, env, { sessionOnly: true });
    return json({
      devices: (
        await env.DB.prepare('SELECT key,name,linked,revoked FROM device WHERE account=? ORDER BY linked')
          .bind(user.id)
          .all()
      ).results
    });
  }
  if (path === '/account/device/unlink' && req.method === 'POST') {
    const user = await principal(req, env, { sessionOnly: true }),
      data = await readJsonObject(req, 4096);
    if (typeof data.key !== 'string') fail(400, 'key');
    await env.DB.batch([
      env.DB.prepare('DELETE FROM device_link WHERE key=? AND account=?').bind(data.key, user.id),
      env.DB.prepare('UPDATE device SET revoked=? WHERE key=? AND account=?').bind(now(), data.key, user.id)
    ]);
    return json({ ok: true });
  }
  if (path === '/account/subscriptions' && ['GET', 'POST'].includes(req.method)) return subscriptions(req, env);
  return json({ error: 'not_found' }, 404);
}
