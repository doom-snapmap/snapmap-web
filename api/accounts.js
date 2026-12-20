import { readBody, readJsonObject, RequestError } from './request_body.js';
import { authOf, verifyBody } from './mods_publisher.js';
import { escapeHtml as e } from './markdown.js';
import {
  renderPage,
  htmlResponse,
  providerButtons,
  enabledProviders,
  cleanCredential,
  avatar,
  icon,
  LOGO
} from './site_shell.js';
import { renderAccountPage } from './account_page.js';
import { checkRate, checkIpRate } from './rate.js';
import { mediaUrl } from './workshop_pages.js';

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
const hex = (bytes) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((n) => n.toString(16).padStart(2, '0')).join('');
const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (status, error, message) => {
  throw json(message ? { error, message } : { error }, status);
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
  if (
    !path ||
    !path.startsWith('/') ||
    path.startsWith('//') ||
    path.length > 1800 ||
    /[\\\s\x00-\x1f\x7f]/.test(path)
  )
    return '/workshop';
  try {
    const u = new URL(path, SITE);
    const resolved = u.pathname + u.search + u.hash;
    if (u.origin === SITE && resolved.startsWith('/') && !resolved.startsWith('//')) return resolved;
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
export async function optionalPrincipal(req, env) {
  if (req.headers.has('X-Publisher-Key')) {
    try {
      const key = await signedKey(req);
      return await env.DB.prepare(
        "SELECT a.* FROM device d JOIN account a ON a.id=d.account WHERE d.key=? AND d.revoked IS NULL AND a.state='active'"
      )
        .bind(key)
        .first();
    } catch {
      return null;
    }
  }
  return optionalSession(req, env);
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
      id: cleanCredential(env.GITHUB_CLIENT_ID),
      secret: cleanCredential(env.GITHUB_CLIENT_SECRET),
      authorize: 'https://github.com/login/oauth/authorize',
      token: 'https://github.com/login/oauth/access_token',
      profile: 'https://api.github.com/user',
      scope: 'read:user'
    };
  if (provider === 'google')
    return {
      id: cleanCredential(env.GOOGLE_CLIENT_ID),
      secret: cleanCredential(env.GOOGLE_CLIENT_SECRET),
      authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
      token: 'https://oauth2.googleapis.com/token',
      profile: 'https://openidconnect.googleapis.com/v1/userinfo',
      scope: 'openid profile'
    };
  if (provider === 'discord')
    return {
      id: cleanCredential(env.DISCORD_CLIENT_ID),
      secret: cleanCredential(env.DISCORD_CLIENT_SECRET),
      authorize: 'https://discord.com/oauth2/authorize',
      token: 'https://discord.com/api/oauth2/token',
      profile: 'https://discord.com/api/users/@me',
      scope: 'identify'
    };
  if (provider !== 'steam') fail(404, 'provider');
  return null;
}
async function login(req, env, provider, url, linkAccount = null) {
  const cfg = config(provider, env);
  // enabledProviders is the one truth for which sign-in buttons exist and which logins run.
  if (!enabledProviders(env).includes(provider)) fail(503, 'provider_unconfigured');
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
  // A link attempt returns to the account page; it never carries a caller-chosen return path.
  await env.DB.prepare(
    'INSERT INTO login_attempt(state,browser_hash,provider,return_path,verifier,expires,link_account) VALUES(?,?,?,?,?,?,?)'
  )
    .bind(
      state,
      await hashToken(browser),
      provider,
      linkAccount ? '/account#sign-in' : returnPath(url.searchParams.get('return')),
      verifier,
      now() + 600,
      linkAccount
    )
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
  ) {
    console.error('Steam OpenID assertion rejected', JSON.stringify({ stage: 'params' }));
    fail(401, 'invalid_steam_assertion');
  }
  const form = new URLSearchParams([...params].filter(([k]) => k.startsWith('openid.')));
  form.set('openid.mode', 'check_authentication');
  const verified = await fetch(STEAM, { method: 'POST', body: form, redirect: 'manual' });
  if (!verified.ok || !/^is_valid:true\r?$/m.test(await verified.text())) {
    console.error('Steam OpenID assertion rejected', JSON.stringify({ stage: 'check_authentication', status: verified.status }));
    fail(401, 'invalid_steam_assertion');
  }
  // Steam OpenID carries no public name; the account starts with its neutral username.
  return { id: claimed[1], display: '', avatar: '' };
}
function safeOAuthDiag(value, secrets = []) {
  if (typeof value !== 'string') return '';
  let out = value;
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 4) out = out.split(secret).join('[REDACTED]');
  }
  return out.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim().slice(0, 160);
}
// OIDC userinfo. The subject is an opaque string, so it has its own check; the picture is kept
// only as an https URL. The access token never leaves oauthProfile and is neither stored nor logged.
function googleProfile(user) {
  const id = typeof user?.sub === 'string' ? user.sub : '';
  if (!/^[0-9A-Za-z_-]{1,255}$/.test(id)) {
    console.error('OAuth profile payload invalid', JSON.stringify({ provider: 'google', reason: 'invalid_sub' }));
    fail(401, 'provider_identity');
  }
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  let pictureUrl = '';
  try {
    const picture = new URL(text(user.picture));
    if (picture.protocol === 'https:' && !picture.username && !picture.password && picture.href.length <= 2048)
      pictureUrl = picture.href;
  } catch {
    /* A missing or malformed picture leaves the initial-letter avatar. */
  }
  // A Google name is usually a legal name, so it is never published: the account starts with its
  // neutral username until the owner chooses a display name.
  return { id, display: '', avatar: pictureUrl };
}
async function oauthProfile(cfg, provider, code, redirect, attempt) {
  if (!code || code.length > 2048) fail(401, 'authorization_code');
  const response = await fetch(cfg.token, {
    method: 'POST',
    redirect: 'manual',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: cfg.id,
      client_secret: cfg.secret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirect,
      code_verifier: attempt.verifier
    })
  });
  const rawToken = await response.text().catch(() => '');
  let tokenBody = null;
  try {
    tokenBody = rawToken ? JSON.parse(rawToken) : null;
  } catch {
    tokenBody = null;
  }
  const redactList = [cfg.secret, code, attempt.verifier];
  const oauthErr = safeOAuthDiag(tokenBody?.error, redactList);
  const oauthDesc = safeOAuthDiag(tokenBody?.error_description, redactList);
  if (!response.ok) {
    console.error(
      'OAuth token exchange failed',
      JSON.stringify({ provider, status: response.status, error: oauthErr, description: oauthDesc })
    );
    fail(401, 'authorization_code');
  }
  const token = tokenBody?.access_token;
  if (typeof token !== 'string' || !token) {
    console.error(
      'OAuth token response missing access_token',
      JSON.stringify({ provider, status: response.status, error: oauthErr, description: oauthDesc })
    );
    fail(401, 'authorization_code');
  }
  const profile = await fetch(cfg.profile, {
    redirect: 'manual',
    headers: { Authorization: 'Bearer ' + token, 'User-Agent': 'Snapmap-Website', Accept: 'application/json' }
  });
  if (!profile.ok) {
    console.error('OAuth profile fetch failed', JSON.stringify({ provider, status: profile.status }));
    fail(401, 'provider_identity');
  }
  const user = await profile.json().catch(() => null);
  if (!user || typeof user !== 'object') {
    console.error('OAuth profile payload invalid', JSON.stringify({ provider, reason: 'non_object' }));
    fail(401, 'provider_identity');
  }
  if (provider === 'google') return googleProfile(user);
  const id = String(user.id);
  if (!/^[0-9]{1,22}$/.test(id)) {
    console.error('OAuth profile payload invalid', JSON.stringify({ provider, reason: 'invalid_id' }));
    fail(401, 'provider_identity');
  }
  return {
    id,
    // The public username the person chose on that service, never a profile's real-name field.
    display: String((provider === 'github' ? user.login : user.global_name || user.username) || ''),
    avatar:
      provider === 'github'
        ? String(user.avatar_url || '')
        : user.avatar
          ? 'https://cdn.discordapp.com/avatars/' + id + '/' + encodeURIComponent(user.avatar) + '.png'
          : ''
  };
}
// ---------- profile fields ----------
const HANDLE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,31}$/;
const RESERVED = new Set([
  'admin', 'mod', 'system', 'snapmap', 'support', 'staff', 'api', 'auth', 'account', 'workshop', 'community', 'link',
  'administrator', 'moderator', 'root', 'snapmapplus', 'snapmap-plus', 'settings', 'me', 'null', 'undefined'
]);
// C0 and C1 controls, and the zero-width and direction-override characters used to spoof names.
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
const CONTROLS = /[\u0000-\u001f\u007f-\u009f]/g;
const DISPLAY_MAX = 48;
const BIO_MAX = 300;
const PROFILE_MESSAGES = {
  handle_invalid: 'Usernames are 3 to 32 letters, numbers, hyphens or underscores, starting with a letter or number.',
  handle_reserved: 'That username is reserved. Choose another.',
  handle_taken: 'That username is already taken.',
  display_invalid: 'Display names are at most 48 characters.',
  bio_invalid: 'Bios are at most 300 characters.'
};
const refuse = (status, code) => fail(status, code, PROFILE_MESSAGES[code]);
function cleanDisplay(value) {
  return String(value ?? '')
    .replace(INVISIBLE, '')
    .replace(CONTROLS, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function cleanBio(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(INVISIBLE, '')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
function checkHandle(value) {
  if (typeof value !== 'string' || !HANDLE.test(value)) refuse(400, 'handle_invalid');
  if (RESERVED.has(value.toLowerCase())) refuse(400, 'handle_reserved');
  return value;
}
// A new account's username: neutral and random, so it never names how the person signs in.
const defaultHandle = () => 'user-' + hex(5);

// ---------- sign-in and linking callbacks ----------
function finish(req, env, location, session) {
  const res = go(location);
  res.headers.append('Set-Cookie', setCookie(req, env, 'sp_login', '', 0));
  if (session) res.headers.append('Set-Cookie', setCookie(req, env, 'sp_session', session, SESSION_AGE));
  return res;
}
// The first sign-in with an identity creates its account. The id stays provider:subject, the
// form the Discussions importer uses, unless an account that later dropped this identity holds it.
async function createAccount(env, provider, user) {
  const display = cleanDisplay(user.display).slice(0, DISPLAY_MAX);
  const avatarUrl = /^https:\/\//.test(user.avatar || '') ? user.avatar : '';
  for (let tries = 0; ; tries++) {
    const handle = defaultHandle();
    const held = await env.DB.prepare('SELECT 1 FROM account WHERE id=?').bind(provider + ':' + user.id).first();
    const id = held ? 'user:' + hex(12) : provider + ':' + user.id;
    try {
      // Both statements run in one transaction and are no-ops when a concurrent sign-in won.
      await env.DB.batch([
        env.DB.prepare(
          'INSERT INTO account(id,handle,display,avatar,created) SELECT ?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM identity WHERE provider=? AND subject=?) ON CONFLICT(id) DO NOTHING'
        ).bind(id, handle, display || handle, avatarUrl, now(), provider, user.id),
        env.DB.prepare(
          'INSERT INTO identity(provider,subject,account,created) SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM account WHERE id=?) ON CONFLICT(provider,subject) DO NOTHING'
        ).bind(provider, user.id, id, now(), id)
      ]);
      return;
    } catch (err) {
      // A username collision: draw another.
      if (tries >= 3 || !/UNIQUE/i.test(String(err?.message))) throw err;
    }
  }
}
async function linkCallback(req, env, provider, attempt, user, site) {
  const done = (query) => finish(req, env, site + '/account?' + query + '#sign-in');
  // The browser must still be signed in to the account that started the link.
  const current = await optionalSession(req, env);
  if (!current || current.id !== attempt.link_account) return done('error=link_session');
  const owner = await env.DB.prepare('SELECT account FROM identity WHERE provider=? AND subject=?')
    .bind(provider, user.id)
    .first();
  if (owner) {
    if (owner.account === current.id) return done('notice=provider_already_linked');
    const slot = await env.DB.prepare('SELECT 1 FROM identity WHERE account=? AND provider=?')
      .bind(current.id, provider)
      .first();
    if (slot) return done('error=provider_slot_taken');
    // Reclaim an empty single-identity orphan account created by an accidental "Sign in with <provider>" click.
    const orphan = owner.account;
    const moved = await env.DB.batch([
      env.DB.prepare(
        `UPDATE identity SET account=?
         WHERE provider=? AND subject=? AND account=?
           AND NOT EXISTS (SELECT 1 FROM identity WHERE account=? AND provider=?)
           AND EXISTS (
             SELECT 1 FROM account a
             WHERE a.id=? AND a.state='active' AND a.role='user'
               AND a.profile_customized=0 AND a.avatar_key='' AND a.bio=''
               AND NOT EXISTS (SELECT 1 FROM identity i WHERE i.account=a.id AND NOT (i.provider=? AND i.subject=?))
               AND NOT EXISTS (SELECT 1 FROM device WHERE account=a.id)
               AND NOT EXISTS (SELECT 1 FROM device_link WHERE account=a.id)
               AND NOT EXISTS (SELECT 1 FROM mod WHERE owner=a.id)
               AND NOT EXISTS (SELECT 1 FROM workshop_generation WHERE owner=a.id)
               AND NOT EXISTS (SELECT 1 FROM subscription WHERE account=a.id)
               AND NOT EXISTS (SELECT 1 FROM post WHERE author=a.id)
               AND NOT EXISTS (SELECT 1 FROM comment WHERE author=a.id)
               AND NOT EXISTS (SELECT 1 FROM reaction WHERE author=a.id)
               AND NOT EXISTS (SELECT 1 FROM mod_comment WHERE author=a.id)
               AND NOT EXISTS (SELECT 1 FROM mod_reaction WHERE author=a.id)
               AND NOT EXISTS (SELECT 1 FROM report WHERE reporter=a.id)
               AND NOT EXISTS (SELECT 1 FROM audit WHERE actor=a.id)
               AND NOT EXISTS (SELECT 1 FROM login_attempt WHERE link_account=a.id)
           )`
      ).bind(current.id, provider, user.id, orphan, current.id, provider, orphan, provider, user.id),
      env.DB.prepare(
        'DELETE FROM session WHERE account=? AND NOT EXISTS (SELECT 1 FROM identity WHERE account=?)'
      ).bind(orphan, orphan),
      env.DB.prepare(
        `DELETE FROM account
         WHERE id=? AND state='active' AND role='user' AND profile_customized=0 AND avatar_key='' AND bio=''
           AND NOT EXISTS (SELECT 1 FROM identity WHERE account=?)
           AND NOT EXISTS (SELECT 1 FROM device WHERE account=?)
           AND NOT EXISTS (SELECT 1 FROM device_link WHERE account=?)
           AND NOT EXISTS (SELECT 1 FROM mod WHERE owner=?)
           AND NOT EXISTS (SELECT 1 FROM workshop_generation WHERE owner=account.id)
           AND NOT EXISTS (SELECT 1 FROM subscription WHERE account=?)
           AND NOT EXISTS (SELECT 1 FROM post WHERE author=?)
           AND NOT EXISTS (SELECT 1 FROM comment WHERE author=?)
           AND NOT EXISTS (SELECT 1 FROM reaction WHERE author=?)
           AND NOT EXISTS (SELECT 1 FROM mod_comment WHERE author=account.id)
           AND NOT EXISTS (SELECT 1 FROM mod_reaction WHERE author=account.id)
           AND NOT EXISTS (SELECT 1 FROM report WHERE reporter=?)
           AND NOT EXISTS (SELECT 1 FROM audit WHERE actor=?)
           AND NOT EXISTS (SELECT 1 FROM login_attempt WHERE link_account=?)`
      ).bind(orphan, orphan, orphan, orphan, orphan, orphan, orphan, orphan, orphan, orphan, orphan, orphan)
    ]);
    if (moved[0].meta.changes) return done('notice=provider_linked');
    const slotAfter = await env.DB.prepare('SELECT 1 FROM identity WHERE account=? AND provider=?')
      .bind(current.id, provider)
      .first();
    return done(slotAfter ? 'error=provider_slot_taken' : 'error=provider_in_use');
  }
  // One identity per provider per account; never merge or move an identity between accounts with data.
  const added = await env.DB.prepare(
    'INSERT INTO identity(provider,subject,account,created) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM identity WHERE account=? AND provider=?) ON CONFLICT(provider,subject) DO NOTHING'
  )
    .bind(provider, user.id, current.id, now(), current.id, provider)
    .run();
  if (added.meta.changes) return done('notice=provider_linked');
  const raced = await env.DB.prepare('SELECT account FROM identity WHERE provider=? AND subject=?')
    .bind(provider, user.id)
    .first();
  if (raced) return done(raced.account === current.id ? 'notice=provider_already_linked' : 'error=provider_in_use');
  return done('error=provider_slot_taken');
}
async function callback(req, env, provider, url) {
  const cfg = config(provider, env);
  if (!enabledProviders(env).includes(provider)) fail(503, 'provider_unconfigured');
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
  const cancelled =
    url.searchParams.has('error') ||
    url.searchParams.get('openid.mode') === 'cancel' ||
    (Boolean(cfg) && !url.searchParams.get('code'));
  if (cancelled) {
    const rawErr = url.searchParams.get('error');
    if (rawErr && rawErr !== 'access_denied') {
      console.error(
        'OAuth authorization callback error',
        JSON.stringify({
          provider,
          error: safeOAuthDiag(rawErr),
          description: safeOAuthDiag(url.searchParams.get('error_description')),
          linking: Boolean(attempt.link_account)
        })
      );
    }
    if (attempt.link_account) return finish(req, env, site + '/account?error=link_failed#sign-in');
    const back =
      attempt.return_path && attempt.return_path !== '/workshop'
        ? '?return=' + encodeURIComponent(attempt.return_path)
        : '';
    return finish(req, env, site + '/auth/signin' + back);
  }
  let user;
  try {
    user = cfg
      ? await oauthProfile(cfg, provider, url.searchParams.get('code'), cb, attempt)
      : await steamProfile(url.searchParams, cb + '?state=' + state);
  } catch (err) {
    // A refused or cancelled link returns to the account page instead of an error document.
    if (attempt.link_account && err instanceof Response) return finish(req, env, site + '/account?error=link_failed#sign-in');
    // Browser sign-in navigations return to the Sign in card with a calm error banner instead of raw JSON.
    if (err instanceof Response && wantsHtml(req)) {
      const q = new URLSearchParams({ error: 'signin_failed' });
      if (attempt.return_path && attempt.return_path !== '/workshop') q.set('return', attempt.return_path);
      return finish(req, env, site + '/auth/signin?' + q);
    }
    throw err;
  }
  if (attempt.link_account) return linkCallback(req, env, provider, attempt, user, site);

  // An identity that is already linked signs in to its account, whichever provider created it.
  const known = await env.DB.prepare(
    'SELECT a.id,a.state,a.avatar_key,a.profile_customized FROM identity i JOIN account a ON a.id=i.account WHERE i.provider=? AND i.subject=?'
  )
    .bind(provider, user.id)
    .first();
  if (!known) await createAccount(env, provider, user);
  else if (
    // Until the owner edits the profile, the picture follows the provider that created the account.
    // The username and display name are never rewritten by a sign-in.
    !known.profile_customized &&
    !known.avatar_key &&
    known.id === provider + ':' + user.id &&
    /^https:\/\//.test(user.avatar || '')
  )
    await env.DB.prepare("UPDATE account SET avatar=? WHERE id=? AND profile_customized=0 AND avatar_key=''")
      .bind(user.avatar, known.id)
      .run();
  const session = random();
  const result = await env.DB.prepare(
    "INSERT INTO session SELECT ?,a.id,?,? FROM identity i JOIN account a ON a.id=i.account WHERE i.provider=? AND i.subject=? AND a.state='active'"
  )
    .bind(await hashToken(session), now(), now() + SESSION_AGE, provider, user.id)
    .run();
  if (!result.meta.changes) fail(403, 'account_inactive');
  return finish(req, env, site + attempt.return_path, session);
}
async function linkStart(req, env, provider, url) {
  const back = '/account#sign-in';
  const user = await optionalSession(req, env);
  if (!user) return go('/auth/signin?return=' + encodeURIComponent(back));
  // Connecting starts only from this site's own pages.
  const fetchSite = req.headers.get('Sec-Fetch-Site');
  if (fetchSite) {
    if (fetchSite !== 'same-origin') return go(back);
  } else {
    const ref = req.headers.get('Referer');
    let refOrigin = '';
    try {
      refOrigin = ref ? new URL(ref).origin : '';
    } catch {
      refOrigin = '';
    }
    if (refOrigin !== origin(req, env) && refOrigin !== url.origin) return go(back);
  }
  config(provider, env);
  if (!enabledProviders(env).includes(provider)) return go('/account?error=provider_unconfigured#sign-in');
  const linked = await env.DB.prepare('SELECT 1 FROM identity WHERE account=? AND provider=?').bind(user.id, provider).first();
  if (linked) return go('/account?notice=provider_already_linked#sign-in');
  return login(req, env, provider, url, user.id);
}

async function start(req, env) {
  await checkIpRate(req, env, 'device_start');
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
// ---------- Studio pages: Sign in, Link this PC and Your account ----------
const FINGERPRINT = 16;
function view(req, env, url, account, { status = 200, ...page }) {
  return htmlResponse(
    renderPage({
      styles: ['/assets/account.css'],
      robots: 'noindex',
      bodyClass: 'acct',
      current: '',
      account,
      url,
      env,
      ...page
    }),
    { status }
  );
}
function dialogCard({ id, heading, subtitle = '', body }) {
  return (
    '<div class="st-wrap acct-center"><div class="st-panel acct-card acct-card-link" role="group" aria-labelledby="' +
    id +
    '"><header class="acct-card-head acct-card-head-centered"><img class="acct-logo acct-logo-sm" src="' +
    LOGO +
    '" alt="" width="40" height="40"><h1 class="acct-heading acct-heading-center" id="' +
    id +
    '">' +
    heading +
    '</h1>' +
    (subtitle ? '<p class="acct-lede acct-lede-center">' + subtitle + '</p>' : '') +
    '</header><div class="acct-card-body">' +
    body +
    '</div></div></div>'
  );
}
function signinPage(req, env, url, back) {
  const to = new URL(back, SITE);
  const failed = url.searchParams.get('error') === 'signin_failed';
  const alert = failed
    ? '<div class="st-banner st-banner-danger acct-notice" data-error="signin_failed" role="alert">' +
      icon('alert') +
      '<span class="acct-notice-text">We could not complete sign-in with that provider. Please try again or choose another method.</span></div>'
    : '';
  const body =
    '<div class="st-wrap acct-center"><div class="st-panel acct-card acct-card-signin" role="group" aria-labelledby="signin-heading">' +
    '<div class="acct-card-body acct-signin"><img class="acct-logo" src="' +
    LOGO +
    '" alt="" width="44" height="44"><h1 class="acct-heading acct-heading-center" id="signin-heading">Sign in to Snapmap+</h1>' +
    '<p class="acct-lede">Subscribe to Workshop mods, post in Community, and link your PCs across web and app.</p>' +
    alert +
    providerButtons(enabledProviders(env), back) +
    '<p class="acct-fine">How you sign in is never shown publicly. <a href="/privacy.html">Privacy policy</a></p></div></div></div>';
  return view(req, env, to, null, {
    title: 'Sign in',
    description: 'Sign in to Snapmap+ with Google, Steam, Discord or GitHub.',
    current: 'signin',
    main: body
  });
}
function deviceCode(code) {
  return (
    '<div class="acct-code-band" role="group" aria-label="Verification code">' +
    '<span class="acct-code-eyebrow">Verification code</span>' +
    '<span class="acct-code-val mono">' +
    e(code) +
    '</span></div>'
  );
}
function codeEntryForm(prefill = '') {
  return (
    '<form class="acct-form" method="get" action="/link"><div class="st-field"><label class="st-label" for="link-code">Device code</label>' +
    '<input class="st-input acct-code-input" id="link-code" name="code" type="text" maxlength="9" required placeholder="XXXX-XXXX" value="' +
    e(prefill) +
    '" autocomplete="off" autocapitalize="characters" spellcheck="false">' +
    '<span class="st-hint">Eight letters and numbers, for example K7QM-4XHD.</span></div>' +
    '<button class="st-btn st-btn-primary st-btn-lg st-btn-block" type="submit">Continue</button></form>'
  );
}
function wantsJson(req) {
  return (req.headers.get('Accept') || '').includes('application/json');
}
function wantsHtml(req) {
  return (req.headers.get('Accept') || '').includes('text/html');
}
function normalizeCode(raw) {
  const s = String(raw || '').toUpperCase().trim();
  const compact = s.replace(/[\s-]+/g, '');
  if (/^[A-Z2-9]{8}$/.test(compact)) return compact.slice(0, 4) + '-' + compact.slice(4);
  return s;
}
async function linkPage(req, env, url) {
  let code = url.searchParams.get('code') || '';
  if (req.method === 'POST') {
    const user = await optionalSession(req, env);
    if (!user) {
      if (wantsJson(req)) fail(401, 'sign_in_required');
      const form = new URLSearchParams(new TextDecoder().decode(await readBody(req, 1024)));
      const entered = normalizeCode(form.get('code'));
      const ret = /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(entered) ? '/link?code=' + entered : '/link';
      return view(req, env, url, null, {
        status: 401,
        title: 'Sign in required',
        main: dialogCard({
          id: 'link-title',
          heading: 'Sign in to confirm',
          subtitle: 'Your session ended before this PC could be linked. Sign in to continue.',
          body: providerButtons(enabledProviders(env), ret)
        })
      });
    }
    checkOrigin(req, env);
    const form = new URLSearchParams(new TextDecoder().decode(await readBody(req, 1024)));
    code = normalizeCode(form.get('code'));
    const t = now();
    const result = await env.DB.batch([
      env.DB.prepare(
        'UPDATE device_link SET account=? WHERE user_code=? AND expires>? AND (account IS NULL OR account=?) AND NOT EXISTS (SELECT 1 FROM device WHERE device.key=device_link.key AND revoked IS NULL AND device.account<>?)'
      ).bind(user.id, code, t, user.id, user.id),
      env.DB.prepare(
        'INSERT INTO device(key,account,name,linked,last_seen) SELECT key,account,name,?,? FROM device_link WHERE user_code=? AND account=? AND expires>? ON CONFLICT(key) DO UPDATE SET account=excluded.account,name=excluded.name,linked=excluded.linked,revoked=NULL WHERE device.revoked IS NOT NULL OR device.account=excluded.account'
      ).bind(t, t, code, user.id, t)
    ]);
    if (!result[0].meta.changes || !result[1].meta.changes) {
      if (wantsJson(req)) fail(409, 'code_unavailable');
      return view(req, env, url, user, {
        status: 409,
        title: 'Code unavailable',
        main: dialogCard({
          id: 'link-title',
          heading: 'Code unavailable',
          subtitle: 'That code has expired, was already used, or belongs to another account. Request a fresh code in Snapmap+.',
          body: codeEntryForm()
        })
      });
    }
    return view(req, env, url, user, {
      title: 'PC linked',
      main: dialogCard({
        id: 'link-title',
        heading: 'PC linked',
        subtitle: 'Return to Snapmap+ on this PC. It finishes linking within a few seconds.',
        body:
          '<div class="acct-actions-stack">' +
          '<a class="st-btn st-btn-primary st-btn-lg st-btn-block" href="/workshop">Open Workshop</a>' +
          '<a class="acct-quiet-link" href="/account#devices">Manage linked PCs</a></div>'
      })
    });
  }
  const account = await optionalSession(req, env);
  if (!code)
    return view(req, env, url, account, {
      title: 'Link this PC',
      main: dialogCard({
        id: 'link-title',
        heading: 'Link this PC to Snapmap+',
        subtitle: 'Enter the code shown in Snapmap+ to sync subscriptions and publish mods.',
        body: codeEntryForm()
      })
    });
  code = normalizeCode(code);
  if (!/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code)) {
    if (wantsJson(req)) fail(400, 'device_code');
    return view(req, env, url, account, {
      status: 400,
      title: 'Invalid code',
      main: dialogCard({
        id: 'link-title',
        heading: 'Invalid code',
        subtitle: 'That code does not look right. Check Snapmap+ on your PC and enter the 8-character code below.',
        body: codeEntryForm()
      })
    });
  }
  const row = await env.DB.prepare('SELECT name,key FROM device_link WHERE user_code=? AND expires>?')
    .bind(code, now())
    .first();
  if (!row) {
    if (wantsJson(req)) fail(410, 'device_code_expired');
    return view(req, env, url, account, {
      status: 410,
      title: 'Code expired',
      main: dialogCard({
        id: 'link-title',
        heading: 'Code expired',
        subtitle: 'That code has expired or was already used. Request a new code in Snapmap+ and enter it below.',
        body: codeEntryForm()
      })
    });
  }
  if (!account)
    return view(req, env, url, null, {
      title: 'Link this PC',
      main: dialogCard({
        id: 'link-title',
        heading: 'Link this PC to Snapmap+',
        subtitle: 'Check that this code matches Snapmap+ on your screen.',
        body:
          deviceCode(code) +
          '<h2 class="acct-sub acct-sub-center">Sign in to confirm this PC</h2>' +
          providerButtons(enabledProviders(env), '/link?code=' + code)
      })
    });
  const key = String(row.key);
  return view(req, env, url, account, {
    title: 'Link this PC',
    main: dialogCard({
      id: 'link-title',
      heading: 'Link this PC to Snapmap+',
      subtitle: 'Confirm this code matches Snapmap+ on <strong class="link-device-name">' + e(row.name) + '</strong>.',
      body:
        deviceCode(code) +
        '<dl class="acct-kv-list">' +
        '<div class="acct-kv-row"><dt>Device</dt><dd>' +
        e(row.name) +
        '</dd></div>' +
        '<div class="acct-kv-row"><dt>Account</dt><dd class="acct-kv-account">' +
        avatar(account, 'sm') +
        '<span>' +
        e(account.display || account.handle) +
        '</span></dd></div>' +
        '<div class="acct-kv-row acct-kv-row-key"><dt>Public key</dt><dd>' +
        '<details class="acct-key-inline"><summary><code title="' +
        e(key) +
        '">' +
        e(key.slice(0, FINGERPRINT)) +
        '&hellip;</code></summary><code class="acct-key-full">' +
        e(key) +
        '</code></details></dd></div></dl>' +
        '<form class="acct-form" method="post" action="/link"><input name="code" type="hidden" value="' +
        e(code) +
        '"><div class="acct-actions-split">' +
        '<a class="st-btn st-btn-secondary st-btn-lg" href="/">Cancel</a>' +
        '<button class="st-btn st-btn-primary st-btn-lg" type="submit">Confirm PC</button></div></form>'
    })
  });
}
// ---------- Your account ----------
const CODE = /^[a-z_]{1,40}$/;
async function accountPage(req, env, url) {
  const account = await optionalSession(req, env);
  if (!account) return go('/auth/signin?return=/account');
  const [identities, ownedMods, subs, devices] = await Promise.all([
    env.DB.prepare('SELECT provider,created FROM identity WHERE account=? ORDER BY created,provider').bind(account.id).all(),
    env.DB.prepare(
      `SELECT m.id,m.slug,m.name,m.summary,m.state,m.head_seq,m.subscribers,m.updated,
       (SELECT key FROM mod_media mm WHERE mm.mod=m.id AND mm.kind='image' ORDER BY mm.position,mm.key LIMIT 1) AS cover_key
       FROM mod m WHERE m.owner=? ORDER BY m.updated DESC,m.name COLLATE NOCASE LIMIT 200`
    )
      .bind(account.id)
      .all(),
    env.DB.prepare(
      `SELECT m.id,m.slug,m.name,m.summary,m.state,
       (SELECT key FROM mod_media mm WHERE mm.mod=m.id AND mm.kind='image' ORDER BY mm.position,mm.key LIMIT 1) AS cover_key
       FROM subscription s JOIN mod m ON m.id=s.mod WHERE s.account=? AND s.state='subscribed' ORDER BY m.name COLLATE NOCASE LIMIT 200`
    )
      .bind(account.id)
      .all(),
    env.DB.prepare('SELECT key,name,linked,revoked FROM device WHERE account=? ORDER BY linked DESC LIMIT 100')
      .bind(account.id)
      .all()
  ]);
  const withCover = (list) => list.map((r) => ({ ...r, cover: r.cover_key ? mediaUrl(r.cover_key) || '' : '' }));
  const code = (name) => (CODE.test(url.searchParams.get(name) || '') ? url.searchParams.get(name) : null);
  // The page receives the public profile only; the account id never reaches the template.
  const profile = {
    handle: account.handle,
    display: account.display,
    avatar: account.avatar,
    avatar_key: account.avatar_key,
    bio: account.bio,
    role: account.role,
    created: account.created
  };
  return view(req, env, url, profile, {
    title: 'Your account',
    description: 'Your Snapmap+ profile, published mods, Mod Subscriptions, linked PCs, sign-in methods and settings.',
    current: 'account',
    scripts: ['/assets/account.js'],
    main: renderAccountPage({
      account: profile,
      identities: identities.results,
      providers: enabledProviders(env),
      mods: withCover(ownedMods.results),
      subs: withCover(subs.results),
      devices: devices.results,
      notice: code('notice'),
      error: code('error')
    })
  });
}
// What /auth/me and the profile editor return: the public profile, never the account id or providers.
function publicProfile(row) {
  return {
    handle: row.handle,
    display: row.display || row.handle,
    avatar: row.avatar || '',
    bio: row.bio || '',
    ...(['mod', 'admin'].includes(row.role) ? { role: row.role } : {})
  };
}
function formPost(req) {
  const type = (req.headers.get('Content-Type') || '').toLowerCase();
  return type.startsWith('application/x-www-form-urlencoded') || type.startsWith('multipart/form-data');
}
async function formFields(req, max = 8192) {
  return new URLSearchParams(new TextDecoder().decode(await readBody(req, max)));
}
// A no-script form post gets a redirect back to its section with a notice or an error code. Refusals
// that carry a page-facing code become ?error=; anything else (sign-in, origin) is answered as is.
async function formRoute(req, run, section, notice) {
  try {
    await run();
    return go('/account?notice=' + notice + '#' + section);
  } catch (err) {
    let code = null;
    if (err instanceof Response) code = err.status === 429 ? 'rate' : (await err.clone().json().catch(() => ({}))).error;
    else if (err instanceof RequestError && err.status === 413 && section === 'profile') code = 'avatar_size';
    if (code && !['sign_in_required', 'origin', 'link_required'].includes(code) && CODE.test(code))
      return go('/account?error=' + code + '#' + section);
    throw err;
  }
}
async function updateProfile(env, user, data) {
  await checkRate(env, user, 'profile');
  // A field left out of the request keeps its stored value.
  const handle = data.handle === undefined ? user.handle : checkHandle(data.handle);
  let display = user.display || user.handle;
  if (data.display !== undefined) {
    if (typeof data.display !== 'string') refuse(400, 'display_invalid');
    display = cleanDisplay(data.display);
    if (display.length > DISPLAY_MAX) refuse(400, 'display_invalid');
  }
  // Blank means the username, and a display name still equal to the old username follows a new one.
  if (!display || (display === user.handle && handle !== user.handle)) display = handle;
  let bio = user.bio || '';
  if (data.bio !== undefined) {
    if (typeof data.bio !== 'string') refuse(400, 'bio_invalid');
    bio = cleanBio(data.bio);
    if (bio.length > BIO_MAX) refuse(400, 'bio_invalid');
  }
  if (await env.DB.prepare('SELECT 1 FROM account WHERE lower(handle)=lower(?) AND id<>?').bind(handle, user.id).first())
    refuse(409, 'handle_taken');
  try {
    await env.DB.prepare('UPDATE account SET handle=?,display=?,bio=?,profile_customized=1 WHERE id=?')
      .bind(handle, display, bio, user.id)
      .run();
  } catch (err) {
    if (/UNIQUE/i.test(String(err?.message))) refuse(409, 'handle_taken');
    throw err;
  }
  if (handle !== user.handle || display !== (user.display || user.handle))
    await env.DB.prepare('UPDATE workshop_revision SET revision=revision+1').run().catch(() => {});
  return publicProfile({ ...user, handle, display, bio });
}

// ---------- profile pictures (R2 MEDIA, avatars/<32 hex>.<ext>) ----------
const AVATAR_MAX = 2 * 1024 * 1024;
const AVATAR_KEY = /^[0-9a-f]{32}\.(png|jpg|webp)$/;
const AVATAR_TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
// The type comes from the bytes, never from the upload's name or Content-Type. SVG, HTML and GIF are refused.
function imageType(bytes) {
  const ascii = (from, to) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b)) return 'png';
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.length >= 16 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  return null;
}
async function avatarBytes(req) {
  const type = (req.headers.get('Content-Type') || '').toLowerCase();
  try {
    if (!type.startsWith('multipart/form-data')) return await readBody(req, AVATAR_MAX);
    // The form wrapper adds a few hundred bytes around the file; the file itself is checked below.
    const raw = await readBody(req, AVATAR_MAX + 16384);
    const form = await new Request('https://form.invalid/', {
      method: 'POST',
      headers: { 'Content-Type': req.headers.get('Content-Type') },
      body: raw
    })
      .formData()
      .catch(() => null);
    const file = form?.get('avatar');
    if (!file || typeof file === 'string') fail(415, 'avatar_type');
    if (file.size > AVATAR_MAX) fail(413, 'avatar_size');
    return new Uint8Array(await file.arrayBuffer());
  } catch (err) {
    if (err instanceof RequestError && err.status === 413) fail(413, 'avatar_size');
    throw err;
  }
}
// Swap the account's picture with a compare-and-set on avatar_key, then drop the replaced object.
async function setAvatar(env, user, avatarUrl, key) {
  for (let tries = 0; tries < 4; tries++) {
    const current = await env.DB.prepare('SELECT avatar_key FROM account WHERE id=?').bind(user.id).first();
    const done = await env.DB.prepare(
      'UPDATE account SET avatar=?,avatar_key=?,profile_customized=1 WHERE id=? AND avatar_key=?'
    )
      .bind(avatarUrl, key, user.id, current.avatar_key)
      .run();
    if (done.meta.changes) {
      await env.DB.prepare('UPDATE workshop_revision SET revision=revision+1').run().catch(() => {});
      if (current.avatar_key && current.avatar_key !== key)
        await env.MEDIA.delete('avatars/' + current.avatar_key).catch(() => {});
      return;
    }
  }
  fail(409, 'avatar_conflict');
}
async function uploadAvatar(req, env, user) {
  await checkRate(env, user, 'avatar');
  const bytes = await avatarBytes(req);
  if (bytes.length > AVATAR_MAX) fail(413, 'avatar_size');
  const ext = imageType(bytes);
  if (!ext) fail(415, 'avatar_type');
  const key = hex(16) + '.' + ext;
  await env.MEDIA.put('avatars/' + key, bytes, {
    httpMetadata: { contentType: AVATAR_TYPES[ext], cacheControl: 'public, max-age=31536000, immutable' }
  });
  try {
    await setAvatar(env, user, '/account/avatar/' + key, key);
  } catch (err) {
    await env.MEDIA.delete('avatars/' + key).catch(() => {});
    throw err;
  }
  return '/account/avatar/' + key;
}
async function serveAvatar(req, env, key) {
  if (!AVATAR_KEY.test(key)) fail(404, 'not_found');
  const obj = await (req.method === 'HEAD' ? env.MEDIA.head('avatars/' + key) : env.MEDIA.get('avatars/' + key));
  if (!obj) fail(404, 'not_found');
  return new Response(req.method === 'HEAD' ? null : obj.body, {
    headers: {
      'Content-Type': AVATAR_TYPES[key.split('.')[1]],
      'Cache-Control': 'public, max-age=31536000, immutable',
      ETag: obj.httpEtag,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-site'
    }
  });
}

// ---------- sign-in methods ----------
// Refuses, in the same statement as the delete, to remove the account's last sign-in method.
async function unlinkIdentity(env, user, provider) {
  const removed = await env.DB.prepare(
    'DELETE FROM identity WHERE account=? AND provider=? AND EXISTS (SELECT 1 FROM identity WHERE account=? AND provider<>?) RETURNING provider'
  )
    .bind(user.id, provider, user.id, provider)
    .all();
  if (removed.results.length) return;
  const linked = await env.DB.prepare('SELECT 1 FROM identity WHERE account=? AND provider=?').bind(user.id, provider).first();
  if (linked) fail(409, 'cannot_unlink_last_provider');
  fail(404, 'not_linked');
}
const MAX_SUBSCRIPTIONS = 500;
async function unsubscribe(env, user, mod) {
  if (!/^[a-z][a-z0-9]{7}$/.test(mod)) fail(400, 'subscription');
  await checkRate(env, user, 'subscriptions');
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO subscription SELECT ?,id,'unsubscribed',? FROM mod WHERE id=? " +
      "ON CONFLICT(account,mod) DO UPDATE SET state='unsubscribed',changed_at=MAX(excluded.changed_at,subscription.changed_at+1)"
    ).bind(user.id, Date.now(), mod),
    env.DB.prepare('DELETE FROM subscription WHERE account=? AND mod=? AND NOT EXISTS(SELECT 1 FROM mod WHERE id=?)')
      .bind(user.id, mod, mod)
  ]);
}
async function unlinkDevice(env, user, key) {
  if (typeof key !== 'string') fail(400, 'key');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM device_link WHERE key=? AND account=?').bind(key, user.id),
    env.DB.prepare('UPDATE device SET revoked=? WHERE key=? AND account=? AND revoked IS NULL').bind(now(), key, user.id)
  ]);
}
async function subscriptions(req, env) {
  const user = await principal(req, env);
  if (req.method === 'POST') {
    await checkRate(env, user, 'subscriptions');
    const { subscriptions } = await readJsonObject(req, MAX_BODY);
    if (!Array.isArray(subscriptions) || subscriptions.length > 256) fail(400, 'subscriptions');
    const isBrowser = !req.headers.has('X-Publisher-Key');
    const nowMs = Date.now();
    for (const item of subscriptions) {
      if (
        !item ||
        !/^[a-z][a-z0-9]{7}$/.test(item.mod) ||
        !['subscribed', 'unsubscribed'].includes(item.state) ||
        !Number.isSafeInteger(item.changed_at) ||
        item.changed_at < 0 ||
        item.changed_at > nowMs + 300000
      )
        fail(400, 'subscription');
    }
    if (subscriptions.length) {
      const items = JSON.stringify(subscriptions.map(({ mod, state, changed_at }) =>
        [mod, state, isBrowser ? Math.max(nowMs, changed_at) : changed_at]));
      // Count only existing listings. Repeat the join inside the write so a concurrent
      // unpublish between the limit check and the merge cannot recreate an orphan.
      const { n } = await env.DB.prepare(
        `SELECT count(*) AS n FROM mod WHERE id IN (
          SELECT mod FROM subscription WHERE account=? UNION SELECT json_extract(value,'$[0]') FROM json_each(?))`
      ).bind(user.id, items).first();
      if (n > MAX_SUBSCRIPTIONS) fail(400, 'subscription_limit');
      // Equal timestamps converge to unsubscribed on every linked device.
      const merge = isBrowser
        ? 'changed_at=MAX(excluded.changed_at,subscription.changed_at+1)'
        : 'changed_at=excluded.changed_at WHERE excluded.changed_at>subscription.changed_at ' +
          'OR (excluded.changed_at=subscription.changed_at AND excluded.state>subscription.state)';
      await env.DB.prepare(
        `INSERT INTO subscription(account,mod,state,changed_at)
         SELECT ?,m.id,json_extract(j.value,'$[1]'),json_extract(j.value,'$[2]')
         FROM json_each(?) j JOIN mod m ON m.id=json_extract(j.value,'$[0]') WHERE true
         ON CONFLICT(account,mod) DO UPDATE SET state=excluded.state,` + merge
      ).bind(user.id, items).run();
    }
  }
  const rows = await env.DB.prepare('SELECT s.mod,s.state,s.changed_at FROM subscription s JOIN mod m ON m.id=s.mod WHERE s.account=? ORDER BY s.mod LIMIT 500')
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
    path = url.pathname.replace(/\/+$/, '') || '/';
  const route = /^\/auth\/(login|callback|link)\/(google|github|discord|steam)$/.exec(path);
  if (req.method === 'GET' && route) {
    if (route[1] === 'link') return linkStart(req, env, route[2], url);
    return route[1] === 'login' ? login(req, env, route[2], url) : callback(req, env, route[2], url);
  }
  if (req.method === 'GET' && path === '/auth/login') return go('/auth/login/github' + url.search);
  if (req.method === 'GET' && path === '/auth/me')
    return json(publicProfile(await principal(req, env, { sessionOnly: true })));
  if (req.method === 'GET' && path === '/auth/providers')
    return Response.json({ providers: enabledProviders(env) }, { headers: { 'Cache-Control': 'public, max-age=300' } });
  if (req.method === 'GET' && path === '/auth/signin') {
    const back = url.searchParams.get('return') ? returnPath(url.searchParams.get('return')) : '/';
    return (await optionalSession(req, env)) ? go(back) : signinPage(req, env, url, back);
  }
  if (req.method === 'POST' && path === '/auth/logout') {
    checkOrigin(req, env);
    // No-script sign-out forms post urlencoded fields; fetch callers keep the JSON reply.
    const form = formPost(req) ? await formFields(req, 4096) : null;
    await env.DB.prepare('DELETE FROM session WHERE id_hash=?')
      .bind(await hashToken(cookie(req, 'sp_session')))
      .run();
    const res = form ? go(form.get('return') ? returnPath(form.get('return')) : '/') : json({ ok: true });
    res.headers.append('Set-Cookie', setCookie(req, env, 'sp_session', '', 0));
    return res;
  }
  if (req.method === 'GET' && path === '/account') return accountPage(req, env, url);
  const picture = /^\/account\/avatar\/([^/]+)$/.exec(path);
  if (picture && ['GET', 'HEAD'].includes(req.method)) return serveAvatar(req, env, picture[1]);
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
    const user = await principal(req, env, { sessionOnly: true });
    if (formPost(req))
      return formRoute(req, async () => unlinkDevice(env, user, (await formFields(req, 4096)).get('key')), 'devices', 'device_unlinked');
    await unlinkDevice(env, user, (await readJsonObject(req, 4096)).key);
    return json({ ok: true });
  }
  if (path === '/account/subscriptions' && ['GET', 'POST'].includes(req.method)) return subscriptions(req, env);
  const unsub = /^\/account\/subscriptions\/([^/]+)\/unsubscribe$/.exec(path);
  if (unsub && req.method === 'POST') {
    const user = await principal(req, env, { sessionOnly: true });
    return formRoute(req, () => unsubscribe(env, user, unsub[1]), 'subscriptions', 'unsubscribed');
  }
  if (path === '/account/profile' && ['PATCH', 'POST'].includes(req.method)) {
    const user = await principal(req, env, { sessionOnly: true });
    if (req.method === 'POST' && formPost(req))
      return formRoute(
        req,
        async () => {
          const form = await formFields(req, 16384);
          await updateProfile(env, user, {
            handle: form.get('handle') ?? undefined,
            display: form.get('display') ?? undefined,
            bio: form.get('bio') ?? undefined
          });
        },
        'profile',
        'profile_saved'
      );
    return json({ ok: true, profile: await updateProfile(env, user, await readJsonObject(req, 16384)) });
  }
  if (path === '/account/avatar' && ['POST', 'DELETE'].includes(req.method)) {
    const user = await principal(req, env, { sessionOnly: true });
    if (req.method === 'DELETE') {
      await readBody(req, 1024);
      await setAvatar(env, user, '', '');
      return json({ ok: true, avatar: '' });
    }
    if ((req.headers.get('Content-Type') || '').toLowerCase().startsWith('multipart/form-data'))
      return formRoute(req, () => uploadAvatar(req, env, user), 'profile', 'avatar_saved');
    return json({ ok: true, avatar: await uploadAvatar(req, env, user) });
  }
  if (path === '/account/avatar/delete' && req.method === 'POST') {
    const user = await principal(req, env, { sessionOnly: true });
    return formRoute(req, () => setAvatar(env, user, '', ''), 'profile', 'avatar_removed');
  }
  const ident = /^\/account\/identities\/(google|github|discord|steam)(\/unlink)?$/.exec(path);
  if (ident && ((req.method === 'DELETE' && !ident[2]) || (req.method === 'POST' && ident[2]))) {
    const user = await principal(req, env, { sessionOnly: true });
    const run = async () => {
      await checkRate(env, user, 'profile');
      await unlinkIdentity(env, user, ident[1]);
    };
    if (req.method === 'POST') return formRoute(req, run, 'sign-in', 'provider_unlinked');
    await run();
    return json({ ok: true });
  }
  if ((path === '/account/sessions/revoke-others' || path === '/auth/logout-all') && req.method === 'POST') {
    const user = await principal(req, env, { sessionOnly: true });
    const revoked = await env.DB.prepare('DELETE FROM session WHERE account=? AND id_hash<>?')
      .bind(user.id, await hashToken(cookie(req, 'sp_session')))
      .run();
    if (formPost(req) || !(req.headers.get('Accept') || '').includes('application/json'))
      return go('/account?notice=signed_out_others#sessions');
    return json({ ok: true, revoked: revoked.meta.changes });
  }
  return json({ error: 'not_found' }, 404);
}
