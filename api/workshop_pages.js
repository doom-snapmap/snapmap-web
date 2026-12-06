import { escapeHtml as e, renderMarkdown } from './markdown.js';
import { SITE, avatar, htmlResponse, icon, renderPage, returnOf, tone } from './site_shell.js';

// Mod Workshop pages: the public catalog (/workshop) and a listing (/workshop/<slug>).
// extra carries the display-only data publicHtml loads on a cache miss (authors, media,
// popular tags); the JSON API shapes in workshop.js never include it.
const GUIDE = '/snapmap-plus-guide.html#publishing-a-map-that-uses-mods';
const DATE = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' });
const NUMBER = new Intl.NumberFormat('en');
const SORTS = [
  ['updated', 'Recently updated'],
  ['newest', 'Newest'],
  ['subscribers', 'Most subscribed']
];

// Media keys live in the MEDIA bucket and are served by /media/*. Render only conservative
// keys: no empty, dot-leading or odd segments.
const MEDIA_KEY = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}(?:\/[A-Za-z0-9_][A-Za-z0-9._-]{0,127}){0,5}$/;
const MAX_MEDIA = 8;
const MEDIA_NOTICES = {
  media_added: 'Screenshot added.',
  media_removed: 'Screenshot removed.'
};
const MEDIA_ERRORS = {
  media_type: 'Screenshots must be PNG, JPEG or WebP images.',
  media_size: 'That image is too large. Screenshots can be up to 4 MB each.',
  media_limit: 'A mod can have at most 8 screenshots. Remove one before adding another.',
  rate: 'You are doing that too quickly. Wait a moment and try again.'
};
const has = (table, key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key);
export function mediaUrl(key) {
  return typeof key === 'string' && MEDIA_KEY.test(key) ? '/media/' + key.split('/').map(encodeURIComponent).join('/') : null;
}
function coverSrc(value) {
  if (typeof value !== 'string' || !value) return null;
  return value.startsWith('/media/') ? mediaUrl(value.slice(7)) : mediaUrl(value);
}
function galleryItems(media) {
  return (media || [])
    .filter((m) => (m.kind === undefined || m.kind === 'image') && mediaUrl(m.key))
    .map((m) => ({ key: m.key, url: mediaUrl(m.key) }));
}

function href(url, params) {
  const q = new URLSearchParams(url.search);
  for (const [key, value] of Object.entries(params)) {
    if (value) q.set(key, value);
    else q.delete(key);
  }
  return '/workshop' + (q.size ? '?' + e(q.toString()) : '');
}
function signInHref(url) {
  return '/auth/signin?return=' + encodeURIComponent(returnOf(url));
}
function size(bytes) {
  const units = ['B', 'KiB', 'MiB', 'GiB'];
  bytes = Number(bytes) || 0;
  let i = 0;
  while (bytes >= 1024 && i < 3) {
    bytes /= 1024;
    i++;
  }
  return new Intl.NumberFormat('en', { maximumFractionDigits: 1 }).format(bytes) + ' ' + units[i];
}
// An absolute short date keeps the SSR deterministic; workshop.js may add relative text.
function when(ms) {
  const d = new Date(Number(ms));
  if (!Number.isFinite(d.getTime())) return '';
  return '<time datetime="' + d.toISOString() + '" data-rel>' + DATE.format(d) + '</time>';
}
function initials(name) {
  const words = String(name || '').match(/[\p{L}\p{N}]+/gu) || [];
  const text = words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2);
  return e(text.toUpperCase());
}
const modTone = (m) => tone((m.tags && m.tags[0]) || m.slug || m.name);
function plural(n, word) {
  return NUMBER.format(n) + ' ' + word + (n === 1 ? '' : 's');
}
function tagPills(list, limit = Infinity) {
  if (!list.length) return '';
  const shown = list.slice(0, limit);
  return (
    '<ul class="st-pills wk-tags">' +
    shown
      .map(
        (t) =>
          '<li><a class="st-pill tone-' + tone(t) + '" href="/workshop?tag=' + encodeURIComponent(t) + '">' + e(t) + '</a></li>'
      )
      .join('') +
    (list.length > limit ? '<li><span class="st-pill">+' + (list.length - limit) + '</span></li>' : '') +
    '</ul>'
  );
}

/* ---------- catalog ---------- */
function placeholder() {
  return '<div class="wk-ph" aria-hidden="true">' + icon('package', 'wk-ph-icon') + '</div>';
}
function card(m, cover) {
  const src = coverSrc(cover || m.cover);
  const media = src
    ? '<img src="' + e(src) + '" alt="" loading="lazy" decoding="async" width="640" height="360">'
    : placeholder();
  return (
    '<article class="wk-card"><div class="wk-media">' +
    media +
    '</div><div class="wk-card-body"><h2 class="wk-card-title"><a class="wk-card-link" href="/workshop/' +
    e(m.slug) +
    '">' +
    e(m.name) +
    '</a></h2>' +
    (m.summary ? '<p class="wk-summary">' + e(m.summary) + '</p>' : '') +
    tagPills(m.tags, 3) +
    '</div><footer class="wk-card-foot">' +
    (m.head_seq ? '<span class="st-badge st-badge-mono" title="Latest release">v' + Number(m.head_seq) + '</span>' : '') +
    '<span class="wk-stat" title="Subscribers">' +
    icon('users', 'ic-sm') +
    NUMBER.format(Number(m.subscribers) || 0) +
    '</span><span class="wk-card-date">' +
    when(m.updated) +
    '</span></footer></article>'
  );
}
function emptyState(filtered) {
  if (filtered)
    return (
      '<div class="st-empty"><span class="st-empty-icon">' +
      icon('search') +
      '</span><h2>No mods match these filters</h2><p>Try a different search term or tag, or clear the filters to see every mod.</p><div class="st-actions"><a class="st-btn st-btn-secondary" href="/workshop">Clear filters</a></div></div>'
    );
  return (
    '<div class="st-empty"><span class="st-empty-icon">' +
    icon('package') +
    '</span><h2>No mods published yet</h2><p>The Workshop fills up as authors publish from Snapmap+. Be the first.</p><ol class="st-steps"><li>Open the Mods tab in Snapmap+ and create or import a mod.</li><li>Sign in, then choose Publish to Workshop and add a name, summary and tags.</li><li>Your mod appears here once its first release uploads.</li></ol><div class="st-actions"><a class="st-btn st-btn-secondary" href="' +
    GUIDE +
    '">Read the publishing guide</a></div></div>'
  );
}
function catalog(data, url, extra) {
  const q = url.searchParams.get('q') || '',
    tag = url.searchParams.get('tag') || '',
    sort = url.searchParams.get('sort') || 'updated',
    cursor = url.searchParams.get('cursor') || '';
  const filtered = Boolean(q || tag);
  const allTags = extra.topTags || [];
  const tags = allTags.slice(0, 10);
  const total = Number(extra.total) || 0;
  const options = SORTS.map(([v, t]) => '<option value="' + v + '"' + (sort === v ? ' selected' : '') + '>' + t + '</option>').join('');
  const datalist = allTags.map((t) => '<option value="' + e(t.tag) + '"></option>').join('');
  const chips = tags.length
    ? '<nav class="wk-tagrow" aria-label="Popular tags"><span class="wk-tagrow-label">Popular</span><ul class="st-chips"><li><a class="st-chip" href="' +
      href(url, { tag: '', cursor: '' }) +
      '"' +
      (tag ? '' : ' aria-current="true"') +
      '>All</a></li>' +
      tags
        .map((t) => {
          const active = t.tag === tag.toLowerCase();
          return (
            '<li><a class="st-chip" href="' +
            href(url, { tag: active ? '' : t.tag, cursor: '' }) +
            '"' +
            (active ? ' aria-current="true" title="Clear this tag"' : '') +
            '><span class="st-dot-tone tone-' +
            tone(t.tag) +
            '"></span>' +
            e(t.tag) +
            '<span class="wk-chip-n">' +
            Number(t.n) +
            '</span></a></li>'
          );
        })
        .join('') +
      '</ul></nav>'
    : '';
  const cards = data.mods.map((m) => card(m, extra.cover?.[m.id])).join('');
  const stats =
    '<span><strong class="st-strong">' +
    plural(total, 'mod') +
    '</strong></span>' +
    (extra.subscriptions
      ? '<span class="st-sep"></span><span>' + plural(extra.subscriptions, 'subscription') + '</span>'
      : '');
  return (
    '<div class="st-wrap"><div class="st-page-head"><div><h1 class="st-title">Mod Workshop</h1><p class="st-subtitle">Browse and subscribe to community mods for DOOM SnapMap.</p></div><div class="wk-head-side"><div class="st-meta">' +
    stats +
    '</div><a class="st-btn st-btn-secondary st-btn-sm" href="' +
    GUIDE +
    '">How to publish</a></div></div>' +
    '<form class="st-toolbar wk-toolbar" method="get" action="/workshop" role="search"><label class="st-search wk-q">' +
    icon('search') +
    '<input class="st-input" type="search" name="q" value="' +
    e(q) +
    '" maxlength="200" placeholder="Search mods" aria-label="Search mods"></label><label class="st-search wk-tagfield">' +
    icon('tag') +
    '<input class="st-input" name="tag" value="' +
    e(tag) +
    '" maxlength="40" placeholder="Tag" aria-label="Tag" list="ws-tag-list" autocomplete="off"></label><datalist id="ws-tag-list">' +
    datalist +
    '</datalist><select class="st-select wk-sort" name="sort" aria-label="Sort by">' +
    options +
    '</select><button class="st-btn st-btn-secondary wk-submit" type="submit">Search</button>' +
    (filtered ? '<a class="st-chip st-chip-clear" href="/workshop">Clear filters</a>' : '') +
    '</form>' +
    chips +
    (data.mods.length
      ? '<div class="wk-grid">' + cards + '</div>'
      : emptyState(filtered || Boolean(cursor))) +
    (data.cursor || cursor
      ? '<nav class="st-pagination" aria-label="Pagination">' +
        (cursor ? '<a class="st-btn st-btn-ghost" href="' + href(url, { cursor: '' }) + '">' + icon('arrow-left') + 'First page</a>' : '') +
        (data.cursor
          ? '<a class="st-btn st-btn-secondary" href="' + href(url, { cursor: data.cursor }) + '">Next page' + icon('chevron-right') + '</a>'
          : '') +
        '</nav>'
      : '') +
    '</div>'
  );
}

/* ---------- listing ---------- */
function roots(label, list, kind) {
  if (!list.length) return '';
  const pill = (x) => '<li><code class="wk-root">' + e(x) + '</code></li>';
  const shown = list.slice(0, 12),
    rest = list.slice(12);
  return (
    '<div class="wk-roots"><span class="wk-roots-label wk-roots-' +
    kind +
    '">' +
    label +
    '</span><div class="wk-roots-body"><ul class="wk-root-list">' +
    shown.map(pill).join('') +
    '</ul>' +
    (rest.length
      ? '<details class="wk-more"><summary>Show ' + rest.length + ' more</summary><ul class="wk-root-list">' + rest.map(pill).join('') + '</ul></details>'
      : '') +
    '</div></div>'
  );
}
function history(releases, head) {
  return releases
    .map((r) => {
      const breaking = r.removed_roots.length || r.changed_roots.length;
      const notes = String(r.notes_md || '').trim() ? '<div class="st-md wk-notes">' + renderMarkdown(r.notes_md) + '</div>' : '';
      const stateBadge =
        r.state === 'live'
          ? ''
          : '<span class="st-badge ' + (r.state === 'removed' ? 'st-badge-danger' : '') + '">' + e(r.state) + '</span>';
      return (
        '<li class="wk-release' +
        (r.seq === head ? ' is-head' : '') +
        '"><div class="st-panel wk-rel-card"><div class="wk-rel-head"><h3 class="wk-rel-title">' +
        e(r.label || 'Release ' + r.seq) +
        '</h3><span class="st-badge st-badge-mono">#' +
        Number(r.seq) +
        '</span>' +
        (r.seq === head ? '<span class="st-badge st-badge-accent">Latest</span>' : '') +
        stateBadge +
        (breaking ? '<span class="st-badge st-badge-warn">' + icon('alert') + 'Breaking changes</span>' : '') +
        '</div><div class="st-meta"><span>' +
        icon('calendar') +
        when(r.created) +
        '</span><span class="st-sep"></span><span>' +
        icon('hard-drive') +
        e(size(r.bytes)) +
        '</span></div>' +
        notes +
        roots('Removed', r.removed_roots, 'removed') +
        roots('Changed', r.changed_roots, 'changed') +
        '</div></li>'
      );
    })
    .join('');
}
function gallery(items, name, alwaysRender = false) {
  if (!items.length && !alwaysRender) return '';
  return (
    '<section class="wk-gallery" id="ws-gallery" aria-label="Screenshots" data-mod-name="' +
    e(name) +
    '"' +
    (items.length ? '' : ' hidden') +
    '>' +
    (items.length
      ? '<div class="wk-shot" tabindex="0"><img id="ws-shot" src="' +
        e(items[0].url) +
        '" alt="Screenshot 1 of ' +
        e(name) +
        '" width="1280" height="720">' +
        (items.length > 1
          ? '<button type="button" class="wk-shot-nav wk-shot-prev" data-shot-prev aria-label="Previous screenshot">' +
            icon('chevron-left') +
            '</button><button type="button" class="wk-shot-nav wk-shot-next" data-shot-next aria-label="Next screenshot">' +
            icon('chevron-right') +
            '</button><span class="wk-shot-count" id="ws-shot-count" aria-live="polite">1 / ' +
            items.length +
            '</span>'
          : '') +
        '</div>' +
        (items.length > 1
          ? '<ul class="wk-thumbs">' +
            items
              .map(
                (item, i) =>
                  '<li><a class="wk-thumb" data-shot data-shot-index="' +
                  i +
                  '" href="' +
                  e(item.url) +
                  '" target="_blank" rel="noopener"' +
                  (i ? '' : ' aria-current="true"') +
                  '><img src="' +
                  e(item.url) +
                  '" alt="Show screenshot ' +
                  (i + 1) +
                  '" loading="lazy" width="160" height="90"></a></li>'
              )
              .join('') +
            '</ul>'
          : '')
      : '') +
    '</section>'
  );
}
function mediaBanner(url) {
  const notice = url?.searchParams?.get('notice') || '';
  const error = url?.searchParams?.get('error') || '';
  if (has(MEDIA_ERRORS, error))
    return (
      '<div class="st-banner st-banner-danger wk-mgr-banner" data-error="' +
      e(error) +
      '" role="alert">' +
      icon('alert') +
      '<span>' +
      e(MEDIA_ERRORS[error]) +
      '</span></div>'
    );
  if (has(MEDIA_NOTICES, notice))
    return (
      '<div class="st-banner wk-mgr-banner wk-mgr-banner-ok" data-notice="' +
      e(notice) +
      '" role="status">' +
      icon('check-circle') +
      '<span>' +
      e(MEDIA_NOTICES[notice]) +
      '</span></div>'
    );
  return '';
}
function mediaManager(data, items, url) {
  const noticeHtml = mediaBanner(url);
  const full = items.length >= MAX_MEDIA;
  const rows = items
    .map((item, i) => {
      const filename = item.key.split('/').pop();
      const index = i + 1;
      return (
        '<li class="wk-mgr-item" data-media-key="' +
        e(item.key) +
        '" data-media-url="' +
        e(item.url) +
        '"><div class="wk-mgr-thumb"><img src="' +
        e(item.url) +
        '" alt="Screenshot ' +
        index +
        '" loading="lazy" width="160" height="90">' +
        '<form class="wk-mgr-remove-form" method="post" action="/workshop/mods/' +
        e(data.id) +
        '/media/' +
        e(filename) +
        '/delete"><button type="submit" class="wk-mgr-x" data-media-remove aria-label="Remove screenshot ' +
        index +
        '" title="Remove">' +
        icon('x', 'ic-sm') +
        '</button></form>' +
        '<div class="wk-mgr-move"><button type="button" class="wk-mgr-step" data-media-left aria-label="Move screenshot ' +
        index +
        ' left" title="Move left"' +
        (i === 0 ? ' disabled' : '') +
        '>' +
        icon('chevron-left', 'ic-sm') +
        '</button><button type="button" class="wk-mgr-step" data-media-right aria-label="Move screenshot ' +
        index +
        ' right" title="Move right"' +
        (i === items.length - 1 ? ' disabled' : '') +
        '>' +
        icon('chevron-right', 'ic-sm') +
        '</button></div></div><div class="wk-mgr-foot">' +
        (i === 0
          ? '<span class="wk-mgr-caption">Cover</span>'
          : '<button type="button" class="wk-mgr-promote" data-media-cover>Set as cover</button>') +
        '</div></li>'
      );
    })
    .join('');
  return (
    '<details class="st-panel wk-media-mgr" id="ws-media-mgr" data-mod-id="' +
    e(data.id) +
    '" data-mod-name="' +
    e(data.name) +
    '" data-max="' +
    MAX_MEDIA +
    '"' +
    (noticeHtml ? ' open' : '') +
    '><summary class="wk-mgr-head"><span class="wk-mgr-title">Manage screenshots</span><span class="wk-mgr-head-right"><span class="st-count" id="ws-media-count">' +
    items.length +
    ' / ' +
    MAX_MEDIA +
    '</span>' +
    icon('chevron-down', 'wk-mgr-caret') +
    '</span></summary><div class="wk-mgr-body">' +
    noticeHtml +
    '<form class="wk-mgr-upload" id="ws-media-form" method="post" action="/workshop/mods/' +
    e(data.id) +
    '/media" enctype="multipart/form-data"><input class="wk-mgr-file" type="file" id="ws-media-input" name="image" accept="image/png,image/jpeg,image/webp"' +
    (full ? ' disabled' : '') +
    '><div class="wk-mgr-strip"><ol class="wk-mgr-list" id="ws-media-list"' +
    (items.length ? '' : ' hidden') +
    '>' +
    rows +
    '</ol><label class="wk-mgr-add-tile' +
    (full ? ' is-disabled' : '') +
    '" for="ws-media-input" id="ws-media-add-label"' +
    (full ? ' aria-disabled="true" hidden' : '') +
    '>' +
    icon('plus', 'ic-sm') +
    '<span>Add</span></label></div><button class="st-btn st-btn-secondary st-btn-sm wk-nojs" type="submit"' +
    (full ? ' disabled' : '') +
    '>Upload</button></form>' +
    '<p class="st-hint wk-mgr-hint">PNG, JPEG or WebP, up to 4 MB each. First screenshot is the cover.</p>' +
    '<p class="st-status wk-mgr-status" id="ws-media-status" role="status" aria-live="polite"></p>' +
    '<p class="st-hint wk-mgr-empty" id="ws-media-empty"' +
    (items.length ? ' hidden' : '') +
    '>No screenshots yet. Add up to ' +
    MAX_MEDIA +
    ' images for the catalog card and mod page.</p></div></details>'
  );
}
function railActions(data, account, url, available, headRelease, isOwner, canManageListing) {
  const signin = signInHref(url);
  const subscribe = account
    ? '<button type="button" class="st-btn st-btn-primary st-btn-block wk-sub" data-subscribe="' +
      e(data.id) +
      '"><span data-sub-label>Subscribe</span></button>'
    : '<a class="st-btn st-btn-primary st-btn-block" href="snapmapplus://subscribe/' +
      e(data.id) +
      '">Subscribe in Snapmap+</a><p class="wk-note"><a href="' +
      e(signin) +
      '" data-signin-open aria-haspopup="dialog">Sign in to sync subscriptions</a></p>';
  const report = isOwner
    ? ''
    : '<div class="wk-report">' +
      (account
        ? '<button type="button" class="st-link-btn" data-report-open>Report</button>'
        : '<a class="st-link-btn" href="' + e(signin) + '" data-signin-open aria-haspopup="dialog">Sign in to report</a>') +
      '</div>';
  let homepage = '';
  let host = '';
  if (/^https?:\/\//i.test(data.homepage || '')) {
    try {
      const u = new URL(data.homepage);
      if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) {
        homepage = u.href;
        host = u.host;
      }
    } catch {
      /* Ignore malformed homepage URLs. */
    }
  }
  const row = (label, value) => '<dt>' + label + '</dt><dd>' + value + '</dd>';
  const meta = available
    ? '<dl class="st-kv wk-kv">' +
      row('Latest release', data.head_seq ? 'v' + Number(data.head_seq) : 'None') +
      (headRelease ? row('Size', e(size(headRelease.bytes))) : '') +
      row('Subscribers', NUMBER.format(Number(data.subscribers) || 0)) +
      row('Updated', when(data.updated)) +
      row('Min Snapmap+', headRelease && headRelease.product_min ? e(headRelease.product_min) : 'Any version') +
      (host
        ? row(
            'Homepage',
            '<a href="' + e(homepage) + '" rel="nofollow noopener" target="_blank" title="' + e(homepage) + '">' + e(host) + '</a>'
          )
        : '') +
      row('Mod ID', '<code>' + e(data.id) + '</code>') +
      '</dl>'
    : '<dl class="st-kv wk-kv">' + row('Mod ID', '<code>' + e(data.id) + '</code>') + '</dl>';
  const manageBtn = canManageListing
    ? '<button type="button" class="st-btn st-btn-secondary st-btn-block" data-manage-open>Manage listing</button>'
    : '';
  return (
    '<aside class="wk-rail" aria-label="Mod actions"><div class="st-panel wk-actions">' +
    (available || manageBtn
      ? '<div class="wk-cta">' +
        (available
          ? subscribe +
            '<a class="st-btn st-btn-secondary st-btn-block" href="/workshop/mods/' +
            e(data.id) +
            '/download">Download ZIP</a>'
          : '') +
        manageBtn +
        '</div>'
      : '') +
    '<p id="ws-status" class="st-status" role="status" aria-live="polite"></p>' +
    meta +
    report +
    '</div></aside>'
  );
}
function manageDialog(data) {
  const tagsText = Array.isArray(data.tags) ? data.tags.join(', ') : '';
  const live = data.state === 'listed' || data.state === 'unlisted';
  return (
    '<dialog id="ws-manage" class="st-dialog wk-manage-dialog" aria-labelledby="ws-manage-title">' +
    '<form id="ws-edit-form" data-manage-mod="' +
    e(data.id) +
    '" data-manage-state="' +
    e(data.state) +
    '">' +
    '<div class="st-dialog-head"><h2 id="ws-manage-title">Manage listing</h2>' +
    '<button type="button" class="st-btn st-btn-ghost st-btn-sm st-icon-btn" data-manage-close aria-label="Close">' +
    icon('x') +
    '</button></div>' +
    '<div class="st-dialog-body wk-manage-body">' +
    '<div class="st-field"><label class="st-label" for="ws-edit-name">Name</label>' +
    '<input class="st-input" id="ws-edit-name" name="name" type="text" required maxlength="100" value="' +
    e(data.name) +
    '"></div>' +
    '<div class="st-field"><label class="st-label" for="ws-edit-summary">Summary</label>' +
    '<input class="st-input" id="ws-edit-summary" name="summary" type="text" maxlength="500" placeholder="One-line summary shown in the Workshop catalog" value="' +
    e(data.summary || '') +
    '"></div>' +
    '<div class="wk-manage-row">' +
    '<div class="st-field"><label class="st-label" for="ws-edit-tags">Tags</label>' +
    '<input class="st-input" id="ws-edit-tags" name="tags" type="text" placeholder="enemies, weapons, logic" value="' +
    e(tagsText) +
    '"><span class="st-hint">Up to 12 comma-separated tags.</span></div>' +
    '<div class="st-field"><label class="st-label" for="ws-edit-homepage">Homepage</label>' +
    '<input class="st-input" id="ws-edit-homepage" name="homepage" type="url" maxlength="1000" placeholder="https://..." value="' +
    e(data.homepage || '') +
    '"><span class="st-hint">Optional link to source or docs.</span></div></div>' +
    '<div class="st-field"><label class="st-label" for="ws-edit-readme">README</label>' +
    '<textarea class="st-textarea wk-manage-readme" id="ws-edit-readme" name="body_md" rows="6" maxlength="32768" placeholder="Describe what your mod adds, how to use it, and any requirements.">' +
    e(data.body_md || '') +
    '</textarea><span class="st-hint">Supports Markdown.</span></div>' +
    '<div class="wk-manage-vis">' +
    (live
      ? '<div class="st-field wk-manage-vis-field"><label class="st-label" for="ws-edit-state">Visibility</label>' +
        '<select class="st-select" id="ws-edit-state" name="state">' +
        '<option value="listed"' +
        (data.state === 'listed' ? ' selected' : '') +
        '>Listed — shown in Workshop catalog</option>' +
        '<option value="unlisted"' +
        (data.state === 'unlisted' ? ' selected' : '') +
        '>Unlisted — accessible only by direct link</option>' +
        '</select></div>' +
        '<div class="wk-manage-danger"><div><span class="st-label">Unpublish mod</span>' +
        '<p class="st-hint">Retires live releases from the Workshop. You can re-list later by publishing a new release from Snapmap+.</p></div>' +
        '<button type="button" class="st-btn st-btn-danger st-btn-sm" data-unpublish>Unpublish mod</button></div>'
      : '<p class="st-hint">This mod is unpublished. Publish a new release from Snapmap+ to list it again.</p>') +
    '</div>' +
    '<p class="st-status wk-manage-status" id="ws-manage-status" role="status" aria-live="polite"></p>' +
    '</div>' +
    '<div class="st-dialog-foot"><button type="button" class="st-btn st-btn-secondary" data-manage-close>Cancel</button>' +
    '<button type="submit" class="st-btn st-btn-primary">Save changes</button></div>' +
    '</form></dialog>'
  );
}
function reportDialog(data) {
  return (
    '<dialog id="ws-report" class="st-dialog" aria-labelledby="ws-report-title"><form data-report="' +
    e(data.id) +
    '"><div class="st-dialog-head"><h2 id="ws-report-title">Report this mod</h2><button type="button" class="st-btn st-btn-ghost st-btn-sm st-icon-btn" data-report-close aria-label="Close">' +
    icon('x') +
    '</button></div><div class="st-dialog-body"><div class="st-field"><label class="st-label" for="ws-report-reason">Reason</label><textarea class="st-textarea" id="ws-report-reason" name="reason" maxlength="2000" required placeholder="What is wrong with this mod?"></textarea><span class="st-hint">Moderators review every report. Up to 2000 characters.</span></div><p class="st-status" role="status"></p></div><div class="st-dialog-foot"><button type="button" class="st-btn st-btn-secondary" data-report-close>Cancel</button><button type="submit" class="st-btn st-btn-primary">Send report</button></div></form></dialog>'
  );
}
function listing(data, account, url, extra) {
  const available = data.state === 'listed' || data.state === 'unlisted';
  const isMod = Boolean(account && ['mod', 'admin'].includes(account.role));
  const isOwner = Boolean(account && account.id === data.owner);
  const canManageListing = Boolean(isOwner && data.state !== 'removed' && !data.moderated);
  const canManageMedia = Boolean(
    account && data.state !== 'removed' && (isMod || (isOwner && !data.moderated))
  );
  const items = galleryItems(extra.media);
  const head = data.releases.find((r) => r.seq === data.head_seq) || data.releases[0] || null;
  const author = extra.author;
  const banner =
    data.state === 'removed'
      ? '<div class="st-banner st-banner-danger" role="alert">' +
        icon('alert') +
        '<div><strong>Removed</strong>' +
        (data.reason ? e(data.reason) : 'This listing was removed by a moderator.') +
        '</div></div>'
      : data.state === 'unpublished'
        ? '<div class="st-banner st-banner-warn">' +
          icon('alert') +
          '<div><strong>Unpublished</strong>The author has unpublished this mod. It is not available to download.</div></div>'
        : data.state === 'unlisted'
          ? '<div class="st-banner st-banner-info">' +
            icon('info') +
            '<div><strong>Unlisted</strong>This mod does not appear in the Workshop catalog. Anyone with the link can use it.</div></div>'
          : '';
  const bylineParts = [];
  if (author) {
    bylineParts.push(
      '<span class="wk-byline-item">' +
        avatar(author, 'sm') +
        '<span class="st-strong">' +
        e(author.display || author.handle) +
        '</span></span>'
    );
  }
  if (available && data.head_seq) {
    bylineParts.push('<span class="wk-byline-item mono">v' + Number(data.head_seq) + '</span>');
  }
  if (available) {
    bylineParts.push('<span class="wk-byline-item">Updated ' + when(data.updated) + '</span>');
  }
  const meta = bylineParts.length ? '<div class="wk-byline">' + bylineParts.join('') + '</div>' : '';
  const hero =
    '<header class="wk-hero"><h1 class="st-title wk-title">' +
    e(data.name) +
    '</h1>' +
    meta +
    (available && data.summary ? '<p class="wk-lead">' + e(data.summary) + '</p>' : '') +
    (available ? tagPills(data.tags) : '') +
    '</header>';
  const readme =
    available && data.body_html
      ? '<section class="st-panel wk-readme" aria-labelledby="ws-readme"><div class="st-panel-head"><h2 class="st-h3" id="ws-readme">README</h2></div><div class="st-panel-pad"><div class="st-md">' +
        data.body_html +
        '</div></div></section>'
      : '';
  const releases = available
    ? '<section class="wk-history" aria-labelledby="ws-history"><div class="st-section-head"><h2 class="st-h2" id="ws-history">Release history</h2><span class="st-count">' +
      plural(data.releases.length, 'release') +
      '</span></div>' +
      (data.releases.length
        ? '<ol class="wk-timeline">' + history(data.releases, data.head_seq) + '</ol>'
        : '<div class="st-empty wk-empty-small"><p>No releases yet.</p></div>') +
      '</section>'
    : '';
  const galleryHtml = available || canManageMedia ? gallery(items, data.name, canManageMedia) : '';
  return (
    '<div class="st-wrap"><nav aria-label="Breadcrumb"><ol class="st-crumbs"><li><a href="/workshop">Workshop</a></li><li aria-hidden="true">' +
    icon('chevron-right') +
    '</li><li aria-current="page">' +
    e(data.name) +
    '</li></ol></nav>' +
    banner +
    '<div class="wk-detail"><div class="wk-hero-area">' +
    hero +
    '</div>' +
    (galleryHtml ? '<div class="wk-gallery-area">' + galleryHtml + '</div>' : '') +
    railActions(data, account, url, available, head, isOwner, canManageListing) +
    '<div class="wk-content">' +
    (canManageMedia ? mediaManager(data, items, url) : '') +
    readme +
    releases +
    '</div></div></div>' +
    (canManageListing ? manageDialog(data) : '') +
    (account && !isOwner ? reportDialog(data) : '')
  );
}

export function workshopPage(url, slug, data, account, env = {}, extra = {}) {
  const title = slug ? data.name + ' | Mod Workshop' : 'Mod Workshop';
  const description = slug
    ? data.state === 'removed'
      ? 'This listing was removed.'
      : data.summary || data.name
    : 'Browse and download mods for DOOM (2016) SnapMap.';
  const canonical = SITE + '/workshop' + (slug ? '/' + data.slug : '');
  const cover = slug && (data.state === 'listed' || data.state === 'unlisted') ? galleryItems(extra.media)[0] || null : null;
  const html = renderPage({
    title,
    description,
    canonical,
    ogType: slug ? 'article' : 'website',
    ...(cover ? { image: SITE + cover.url } : {}),
    styles: ['/assets/workshop.css'],
    scripts: ['/assets/workshop.js'],
    bodyClass: 'page-workshop',
    current: 'workshop',
    account,
    url,
    env,
    main: slug ? listing(data, account, url, extra) : catalog(data, url, extra)
  });
  return htmlResponse(html, {
    status: slug && data.state === 'removed' ? 451 : 200,
    cache: account ? 'private, no-store' : 'public, max-age=0, s-maxage=60'
  });
}
