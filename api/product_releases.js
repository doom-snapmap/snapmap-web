import { cleanCredential } from './site_shell.js';

export const RELEASE_KEY = 'product:releases:1';
const RELEASES_URL = 'https://api.github.com/repos/doom-snapmap/snapmap-plus/releases?per_page=30';

// Only include numeric quota information in scheduled logs. Never log request
// headers, arbitrary response headers or GitHub's response body.
function releaseStatus(response) {
  const details = ['HTTP ' + response.status];
  for (const key of ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'retry-after']) {
    const value = response.headers.get(key);
    if (/^\d+$/.test(value)) details.push(key + '=' + value);
  }
  return details.join(' ');
}

export async function refreshReleases(env) {
  const cached = await env.SESSIONS.getWithMetadata(RELEASE_KEY);
  const headers = { 'User-Agent': 'Snapmap-Website', Accept: 'application/vnd.github+json' };
  // GitHub assigns anonymous reads to the shared outbound IP. The site's
  // OAuth app has its own quota for public data, independent of user tokens.
  const id = cleanCredential(env.GITHUB_CLIENT_ID);
  const secret = cleanCredential(env.GITHUB_CLIENT_SECRET);
  if (id && secret) headers.Authorization = 'Basic ' + btoa(id + ':' + secret);
  if (cached.value && cached.metadata?.etag) headers['If-None-Match'] = cached.metadata.etag;

  // Keep app credentials on the fixed GitHub endpoint, even on a redirect.
  const upstream = await fetch(RELEASES_URL, { headers, redirect: 'manual' });
  if (upstream.status === 304 && cached.value) return;
  if (!upstream.ok) throw new Error('Product releases returned ' + releaseStatus(upstream));
  const records = await upstream.json().catch(() => null);
  if (!Array.isArray(records)) throw new Error('Invalid product release response');
  const releases = records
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
    { metadata: { etag: upstream.headers.get('etag') } }
  );
  console.info('refreshReleases updated', releaseStatus(upstream));
}
