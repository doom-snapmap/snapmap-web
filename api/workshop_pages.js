import { escapeHtml as e, renderMarkdown } from './markdown.js';

function href(url, params) {
  const q = new URLSearchParams(url.search);
  for (const [key, value] of Object.entries(params)) {
    if (value) q.set(key, value);
    else q.delete(key);
  }
  return '/workshop' + (q.size ? '?' + e(q.toString()) : '');
}
function signIn(url, provider = 'github') {
  return '/auth/login/' + provider + '?return=' + encodeURIComponent(url.pathname + url.search);
}
function size(bytes) {
  const units = ['B', 'KiB', 'MiB', 'GiB'];
  let i = 0;
  while (bytes >= 1024 && i < 3) {
    bytes /= 1024;
    i++;
  }
  return new Intl.NumberFormat('en', { maximumFractionDigits: 1 }).format(bytes) + ' ' + units[i];
}
function tags(list) {
  return list.map((t) => `<a class="ws-tag" href="/workshop?tag=${encodeURIComponent(t)}">${e(t)}</a>`).join(' ');
}
function catalog(data, url) {
  const q = url.searchParams.get('q') || '',
    tag = url.searchParams.get('tag') || '',
    sort = url.searchParams.get('sort') || 'updated';
  const options = [
    ['updated', 'Recently updated'],
    ['newest', 'Newest'],
    ['subscribers', 'Most subscribed']
  ]
    .map(([v, t]) => `<option value="${v}"${sort === v ? ' selected' : ''}>${t}</option>`)
    .join('');
  return `<h1>Mod Workshop</h1>
    <form class="ws-search" method="get" action="/workshop"><label>Search mods<input type="search" name="q" value="${e(q)}" maxlength="200"></label>
    <label>Tag<input name="tag" value="${e(tag)}" maxlength="40"></label><label>Sort<select name="sort">${options}</select></label><button class="btn btn-ghost">Search</button></form>
    <div class="ws-grid">${data.mods
      .map(
        (m) => `<article class="ws-card"><h2><a href="/workshop/${e(m.slug)}">${e(m.name)}</a></h2>
      <p>${e(m.summary)}</p><div>${tags(m.tags)}</div><small>${Number(m.subscribers)} subscribers</small></article>`
      )
      .join('')}</div>
    ${data.mods.length ? '' : '<p>No mods match this search.</p>'}
    ${data.cursor ? `<a class="btn btn-ghost" href="${href(url, { cursor: data.cursor })}">Next page</a>` : ''}`;
}
function history(releases) {
  return releases
    .map((r) => {
      const breaking = r.removed_roots.length || r.changed_roots.length;
      const roots = (label, list) =>
        list.length
          ? `<p><strong>${label}</strong> ${list.map((x) => '<code>' + e(x) + '</code>').join(', ')}</p>`
          : '';
      return `<li><h3>${e(r.label || 'Release ' + r.seq)}</h3>
      <small>#${r.seq} &middot; ${new Date(r.created).toISOString().slice(0, 10)} &middot; ${size(r.bytes)} &middot; ${e(r.state)}</small>
      ${breaking ? '<span class="ws-breaking">Breaking changes</span>' : ''}
      ${renderMarkdown(r.notes_md)}${roots('Removed', r.removed_roots)}${roots('Changed', r.changed_roots)}</li>`;
    })
    .join('');
}
function listing(data, account, url) {
  const available = data.state === 'listed' || data.state === 'unlisted';
  const subscribe = account
    ? `<button type="button" class="btn btn-primary" data-subscribe="${data.id}">Subscribe</button>`
    : `<a class="btn btn-primary" href="snapmapplus://subscribe/${data.id}">Subscribe in Snapmap+</a>`;
  return `<a href="/workshop">All Workshop mods</a><h1>${e(data.name)}</h1><p class="ws-summary">${e(data.summary)}</p>
    <div>${tags(data.tags)}</div><div class="ws-actions">
    ${
      available
        ? subscribe + `<a class="btn btn-ghost" href="/workshop/mods/${data.id}/download">Download ZIP</a>`
        : `<strong>${data.state === 'removed' ? 'Removed' : 'Unpublished'}${data.reason ? ' &middot; ' + e(data.reason) : ''}</strong>`
    }
    ${account ? '<button class="ws-link" type="button" data-report-open>Report</button>' : `<a href="${signIn(url)}">Sign in to report</a>`}</div>
    <p id="ws-status" role="status" aria-live="polite"></p>
    ${available ? '<article class="ws-body">' + data.body_html + '</article>' : ''}
    ${available && data.homepage ? `<a href="${e(data.homepage)}" rel="nofollow noopener">Project homepage</a>` : ''}
    ${available ? `<h2>Release history</h2><ol class="ws-history">${history(data.releases)}</ol>` : ''}
    ${
      account
        ? `<dialog id="ws-report"><form data-report="${data.id}"><h2>Report this mod</h2><label>Reason<textarea name="reason" maxlength="2000" required></textarea></label>
    <div class="ws-actions"><button class="btn btn-primary">Send report</button><button type="button" class="btn btn-ghost" data-report-close>Cancel</button></div><p role="status"></p></form></dialog>`
        : ''
    }`;
}
export function workshopPage(url, slug, data, account) {
  const title = slug ? data.name + ' | Mod Workshop' : 'Mod Workshop';
  const description = slug
    ? data.state === 'removed'
      ? 'This listing was removed.'
      : data.summary || data.name
    : 'Browse and download mods for DOOM (2016) SnapMap.';
  const canonical = 'https://www.snapmapplus.com/workshop' + (slug ? '/' + data.slug : '');
  const image = 'https://www.snapmapplus.com/images/mods-tab-dark.png';
  const user = account
    ? e(account.display || account.handle)
    : `<details><summary>Sign in</summary>${['Steam', 'Discord', 'GitHub'].map((p) => `<a class="ws-login" href="${signIn(url, p.toLowerCase())}">${p}</a>`).join(' ')}</details>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${e(title)} | Snapmap+</title><meta name="description" content="${e(description)}"><link rel="canonical" href="${e(canonical)}">
    <meta property="og:type" content="${slug ? 'article' : 'website'}"><meta property="og:title" content="${e(title)}"><meta property="og:description" content="${e(description)}">
    <meta property="og:url" content="${e(canonical)}"><meta property="og:image" content="${image}"><meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${e(title)}"><meta name="twitter:description" content="${e(description)}"><meta name="twitter:image" content="${image}">
    <link rel="stylesheet" href="/assets/site.css"><link rel="stylesheet" href="/assets/workshop.css"><script defer src="/assets/workshop.js"></script></head>
    <body><header class="site-header"><div class="wrap"><a class="wordmark" href="/">Snapmap<span class="plus">+</span></a>
    <nav aria-label="Site"><a href="/snapmap-plus-guide.html">Guide</a><a aria-current="page" href="/workshop">Workshop</a><a href="/community">Community</a>${user}</nav></div></header>
    <main class="wrap ws-main">${slug ? listing(data, account, url) : catalog(data, url)}</main></body></html>`;
  return new Response(html, {
    status: slug && data.state === 'removed' ? 451 : 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': account ? 'private, no-store' : 'public, max-age=0, s-maxage=60',
      Vary: 'Cookie'
    }
  });
}
