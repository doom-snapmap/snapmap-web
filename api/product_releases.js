import { cleanCredential } from './site_shell.js';
import { readBody, RequestError } from './request_body.js';

export const RELEASE_KEY = 'product:releases:1';
const REPOSITORY = 'doom-snapmap/snapmap-plus';
const RELEASES_URL = 'https://api.github.com/repos/' + REPOSITORY + '/releases?per_page=100';
const MAX_RELEASE_PAGES = 10;

function appCredentials(env) {
  const id = cleanCredential(env.GITHUB_CLIENT_ID);
  const secret = cleanCredential(env.GITHUB_CLIENT_SECRET);
  if (!id || !secret) throw new RequestError('release_app_unconfigured', 503);
  return { id, secret };
}

// Only a verified notification may schedule a read. The public Releases API
// remains authoritative even for out-of-order edits, deletions and draft events.
export async function receiveReleaseHook(request, env) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const secret = cleanCredential(env.RELEASE_WEBHOOK_SECRET);
  if (!secret) throw new RequestError('release_hook_unconfigured', 503);
  const signature = request.headers.get('X-Hub-Signature-256') || '';
  if (!/^sha256=[0-9a-f]{64}$/.test(signature)) throw new RequestError('invalid_signature', 401);
  const bytes = await readBody(request, 1024 * 1024);
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']
  );
  const mac = Uint8Array.from(signature.slice(7).match(/../g), pair => parseInt(pair, 16));
  if (!(await crypto.subtle.verify('HMAC', key, mac, bytes))) throw new RequestError('invalid_signature', 401);

  let payload;
  try {
    payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new RequestError('invalid_payload', 400);
  }
  if (payload?.repository?.id !== 1284253406 || payload.repository.full_name !== REPOSITORY)
    throw new RequestError('wrong_repository', 403);
  const event = request.headers.get('X-GitHub-Event');
  const delivery = request.headers.get('X-GitHub-Delivery') || '';
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(delivery))
    throw new RequestError('invalid_delivery', 400);
  // GitHub sends ping when the hook is created. A maintainer can send
  // another from GitHub to rebuild a cold cache without changing a release.
  if (event === 'ping') {
    if (!Number.isSafeInteger(payload.hook_id)) throw new RequestError('invalid_ping', 400);
  } else if (event === 'release') {
    if (!Number.isSafeInteger(payload.release?.id) || !payload.action) throw new RequestError('invalid_release', 400);
    if (payload.release.draft === true && payload.action !== 'unpublished') return new Response(null, { status: 204 });
  } else return new Response(null, { status: 204 });

  appCredentials(env);
  await env.RELEASE_SYNC.getByName(REPOSITORY).enqueue(delivery.toLowerCase());
  return new Response(null, { status: 202 });
}

// Only include numeric quota information in refresh logs. Never log request
// headers, arbitrary response headers or GitHub's response body.
function releaseStatus(response) {
  const details = ['HTTP ' + response.status];
  for (const key of ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'retry-after']) {
    const value = response.headers.get(key);
    if (/^\d+$/.test(value)) details.push(key + '=' + value);
  }
  return details.join(' ');
}

function hasNextPage(linkHeader) {
  if (!linkHeader) return false;
  return linkHeader.split(',').some(part => /;\s*rel="next"(?:\s*;|\s*$)/.test(part));
}

export async function refreshReleases(env) {
  const { id, secret } = appCredentials(env);
  const cached = await env.SESSIONS.getWithMetadata(RELEASE_KEY);
  const baseHeaders = {
    'User-Agent': 'Snapmap-Website',
    Accept: 'application/vnd.github+json',
    Authorization: 'Basic ' + btoa(id + ':' + secret),
    'Cache-Control': 'no-cache'
  };
  const firstHeaders = { ...baseHeaders };
  if (cached.value && cached.metadata?.etag && cached.metadata?.paged === 2) {
    firstHeaders['If-None-Match'] = cached.metadata.etag;
  }

  // Keep app credentials on the fixed GitHub endpoint across every page, even on a redirect.
  const allRecords = [];
  let firstUpstream = null;
  for (let page = 1; page <= MAX_RELEASE_PAGES; page++) {
    const target = page === 1 ? RELEASES_URL : RELEASES_URL + '&page=' + page;
    const upstream = await fetch(target, {
      headers: page === 1 ? firstHeaders : baseHeaders,
      redirect: 'manual'
    });
    if (page === 1 && upstream.status === 304 && cached.value) {
      console.info('refreshReleases unchanged', releaseStatus(upstream));
      return;
    }
    if (!upstream.ok) {
      const error = new Error('Product releases returned ' + releaseStatus(upstream));
      const retry = Number(upstream.headers.get('retry-after'));
      const reset = upstream.headers.get('x-ratelimit-remaining') === '0'
        ? Number(upstream.headers.get('x-ratelimit-reset')) : 0;
      error.retryAt = Math.max(Date.now() + (retry || 0) * 1000, (reset || 0) * 1000);
      throw error;
    }
    const records = await upstream.json().catch(() => null);
    if (!Array.isArray(records)) throw new Error('Invalid product release response');
    if (page === 1) firstUpstream = upstream;
    allRecords.push(...records);
    if (!hasNextPage(upstream.headers.get('link'))) break;
  }
  const releases = allRecords
    .filter((r) => !r.draft)
    .map((r) => ({
      tag_name: r.tag_name,
      name: r.name,
      body: r.body,
      html_url: r.html_url,
      published_at: r.published_at,
      prerelease: r.prerelease,
      assets: (r.assets || []).map((a) => ({ name: a.name, browser_download_url: a.browser_download_url }))
    }));
  await env.SESSIONS.put(
    RELEASE_KEY,
    JSON.stringify({ latest: releases.find((r) => !r.prerelease) || releases[0] || null, releases }),
    { metadata: { etag: firstUpstream.headers.get('etag'), paged: 2 } }
  );
  console.info('refreshReleases updated', releaseStatus(firstUpstream));
}
