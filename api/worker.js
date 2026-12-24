import { RequestError } from './request_body.js';
import { RELEASE_KEY, receiveReleaseHook } from './product_releases.js';
import { handleMods, purgeMods } from './mods_store.js';
import { handleAccounts, cleanAccounts } from './accounts.js';
import { handleWorkshop, reconcileWorkshop } from './workshop.js';
import { handleCommunity, sweepMediaOrphans } from './community.js';
export { CommunityQuota } from './quota.js';
export { UnitRegistry, ModChecker } from './mods_registry.js';
export { ReleaseSync } from './release_sync.js';

const SITE = 'https://www.snapmapplus.com';
const API = 'https://api.snapmapplus.com';
const CSP =
  "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' https://challenges.cloudflare.com https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' https: data:; connect-src 'self' https://api.snapmapplus.com https://challenges.cloudflare.com https://cloudflareinsights.com; frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com https://streamable.com";

const STATIC_PAGES = {
  '/': '/index.html',
  '/changelog': '/changelog.html',
  '/privacy': '/privacy.html',
  '/guides/player': '/guides/player.html',
  '/guides/modding': '/guides/modding.html',
  '/guides/modding/weapons-and-skins': '/guides/modding/weapons-and-skins.html',
  '/guides/modding/demons': '/guides/modding/demons.html',
  '/guides/modding/modules-and-worlds': '/guides/modding/modules-and-worlds.html',
  '/guides/modding/converters-and-graphics': '/guides/modding/converters-and-graphics.html',
  '/guides/modding/api': '/guides/modding/api.html'
};

const LEGACY_STATIC_REDIRECTS = {
  '/index.html': '/',
  '/changelog.html': '/changelog',
  '/privacy.html': '/privacy',
  '/snapmap-plus-guide.html': '/guides/player',
  '/snapmap-plus-guide': '/guides/player',
  '/guides/player.html': '/guides/player',
  '/guides/modding.html': '/guides/modding',
  '/guides/modding/weapons-and-skins.html': '/guides/modding/weapons-and-skins',
  '/guides/modding/demons.html': '/guides/modding/demons',
  '/guides/modding/modules-and-worlds.html': '/guides/modding/modules-and-worlds',
  '/guides/modding/converters-and-graphics.html': '/guides/modding/converters-and-graphics',
  '/guides/modding/api.html': '/guides/modding/api'
};

function corsOrigin(req, env) {
  const origin = req.headers.get('Origin');
  if (origin === SITE || origin === API) return origin;
  if (
    env.LOCAL_DEVELOPMENT === '1' &&
    /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin) &&
    new URL(req.url).origin === origin
  )
    return origin;
  return null;
}
function headersFor(req, env, response) {
  const headers = new Headers(response.headers);
  if (!headers.has('Content-Security-Policy')) headers.set('Content-Security-Policy', CSP);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  if (req.url.startsWith('https:')) headers.set('Strict-Transport-Security', 'max-age=31536000');
  if (corsOrigin(req, env)) {
    headers.set('Access-Control-Allow-Origin', req.headers.get('Origin'));
    headers.set('Access-Control-Allow-Credentials', 'true');
  }
  headers.append('Vary', 'Origin');
  return new Response(req.method === 'HEAD' ? null : response.body, { status: response.status, headers });
}
async function route(req, env, ctx) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (req.method === 'OPTIONS') {
    if (!corsOrigin(req, env)) return new Response(null, { status: 403 });
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Methods': 'GET, HEAD, POST, PATCH, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers':
          'Content-Type,X-Publisher-Key,X-Publisher-Name,X-Publisher-Signature,X-SP-Timestamp,X-Claim-Secret,X-Blob-Size',
        'Access-Control-Max-Age': '86400'
      }
    });
  }
  if (/^\/mods(?:\/|$)/.test(path)) return handleMods(req, env, path, ctx);
  if (path === '/sign-in' && ['GET', 'HEAD'].includes(req.method))
    return new Response(null, { status: 302, headers: { Location: '/auth/signin' + url.search, 'Cache-Control': 'no-store' } });
  if (/^\/(?:auth|account)(?:\/|$)/.test(path) || path === '/link') return handleAccounts(req, env);
  if (/^\/workshop(?:\/|$)/.test(path)) return handleWorkshop(req, env, ctx);
  if (/^\/(?:discussions(?:\/|$)|community(?:\/|$|\.html$|-(?:post|compose)\.html$)|media\/)/.test(path))
    return handleCommunity(req, env, ctx);
  if (path === '/hooks/github/releases') return receiveReleaseHook(req, env);
  if (path === '/releases/latest' && ['GET', 'HEAD'].includes(req.method)) {
    const data = await env.SESSIONS.get(RELEASE_KEY);
    return new Response(data || '{"error":"release_cache_cold"}', {
      status: data ? 200 : 503,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': data ? 'public,max-age=120' : 'no-store',
        ...(data ? {} : { 'Retry-After': '600' })
      }
    });
  }
  if (path === '/health' || (path === '/' && url.origin === API)) return Response.json({ ok: true });
  if (env.ASSETS && ['GET', 'HEAD'].includes(req.method) && url.origin !== API) {
    const redirect = LEGACY_STATIC_REDIRECTS[path];
    if (redirect) return Response.redirect(url.origin + redirect + url.search, 301);
    const asset = STATIC_PAGES[path];
    if (asset) {
      if (url.pathname !== '/' && url.pathname.endsWith('/')) {
        return Response.redirect(url.origin + path + url.search, 301);
      }
      return env.ASSETS.fetch(new Request(new URL(asset, url), req));
    }
    if (path.endsWith('.html')) {
      return env.ASSETS.fetch(new Request(new URL('/__not_found__', url), req));
    }
    return env.ASSETS.fetch(req);
  }
  return Response.json({ error: 'not_found' }, { status: 404 });
}
export default {
  async fetch(req, env, ctx) {
    let res;
    try {
      res = await route(req, env, ctx);
    } catch (err) {
      if (err instanceof Response) res = err;
      else if (err instanceof RequestError) res = Response.json({ error: err.message }, { status: err.status });
      else {
        console.error('Request handler failed', err.name, err.message);
        res = Response.json({ error: 'service_unavailable' }, { status: 503 });
      }
    }
    return headersFor(req, env, res);
  },
  async scheduled(event, env, ctx) {
    const jobs =
      event.cron === '*/10 * * * *'
        ? [['reconcileWorkshop', reconcileWorkshop(env)]]
        : [
            ['reconcileWorkshop', reconcileWorkshop(env)],
            ['purgeMods', purgeMods(env)],
            ['cleanAccounts', cleanAccounts(env)],
            ['sweepMediaOrphans', sweepMediaOrphans(env)]
          ];
    ctx.waitUntil(
      Promise.allSettled(jobs.map(([, p]) => p)).then((results) => {
        results.forEach((r, i) => {
          if (r.status === 'rejected') console.error('Scheduled job failed:', jobs[i][0], r.reason);
        });
      })
    );
  }
};
