import { escapeHtml as e } from './markdown.js';
import { commentSection, reactPill, TURNSTILE } from './community_pages.js';
import { SITE, avatar, htmlResponse, icon, renderPage, returnOf } from './site_shell.js';

export const WORKSHOP_TAGS = ['demons', 'weapons', 'props', 'modules', 'gameplay', 'fx', 'audio', 'campaign', 'editor'];
const WORKSHOP_TAG_LABELS = [
  ['demons', 'Demons'],
  ['weapons', 'Weapons'],
  ['props', 'Props'],
  ['modules', 'Modules'],
  ['gameplay', 'Gameplay'],
  ['fx', 'FX'],
  ['audio', 'Audio'],
  ['campaign', 'Campaign'],
  ['editor', 'Editor']
];
const CANONICAL_TAG_SET = new Set(WORKSHOP_TAGS);

// Mod Workshop pages: the public catalog (/workshop) and a listing (/workshop/<slug>).
// extra carries the display-only data publicHtml loads on a cache miss (authors, media,
// popular tags); the JSON API shapes in workshop.js never include it.
const GUIDE = '/snapmap-plus-guide.html#using-the-workshop';
const DATE = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' });
const NUMBER = new Intl.NumberFormat('en');
const SORTS = [
  ['updated', 'Recently updated'],
  ['rated', 'Most rated'],
  ['subscribers', 'Most subscribed'],
  ['comments', 'Most discussed'],
  ['newest', 'Newest']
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

function catalogHref({ q, tags, sort }, page) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  for (const tag of tags) params.append('tag', tag);
  if (sort) params.set('sort', sort);
  if (page) params.set('page', page);
  return '/workshop' + (params.size ? '?' + e(params.toString()) : '');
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
function plural(n, word) {
  return NUMBER.format(n) + ' ' + word + (n === 1 ? '' : 's');
}
function tagPills(list, limit = Infinity, filters = {}) {
  if (!list.length) return '';
  const shown = list.slice(0, limit);
  return (
    '<ul class="st-pills wk-tags">' +
    shown
      .map(
        (t) =>
          '<li><a class="st-pill" href="' + catalogHref({ ...filters, tags: [t] }) + '">' + e(t) + '</a></li>'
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
function stat(label, symbol, value) {
  return '<span class="wk-stat" title="' + label + '">' + icon(symbol, 'ic-sm') +
    NUMBER.format(Number(value) || 0) + '<span class="sr-only"> ' + label + '</span></span>';
}
function cardAuthor(author) {
  if (!author || (!author.display && !author.handle)) return '';
  const name = author.display || author.handle;
  return (
    '<span class="wk-card-author" title="' + e(name) + '">' +
    avatar(author, 'sm') +
    '<span class="wk-card-author-name">' + e(name) + '</span></span>'
  );
}
function card(m, filters) {
  const src = coverSrc(m.cover);
  const media = src
    ? '<img src="' + e(src) + '" alt="" loading="lazy" decoding="async" width="640" height="360">'
    : placeholder();
  return (
    '<article class="wk-card"><div class="wk-media">' +
    media +
    '</div><div class="wk-card-body"><div class="wk-card-head"><h2 class="wk-card-title"><a class="wk-card-link" href="/workshop/' +
    e(m.slug) +
    '">' +
    e(m.name) +
    '</a></h2><span class="wk-card-date">' +
    when(m.updated) +
    '</span></div>' +
    (m.summary ? '<p class="wk-summary">' + e(m.summary) + '</p>' : '') +
    tagPills(m.tags, 3, filters) +
    '</div><footer class="wk-card-foot">' +
    stat('Ratings', 'thumbs-up', m.upvotes) +
    stat('Comments', 'message', m.comments) +
    stat('Subscribers', 'users', m.subscribers) +
    cardAuthor(m.author) +
    '</footer></article>'
  );
}
function emptyState(filtered) {
  if (filtered)
    return (
      '<div class="st-empty"><span class="st-empty-icon">' +
      icon('search') +
      '</span><h2>No mods match these filters</h2><p>Try another search or clear the filters.</p></div>'
    );
  return (
    '<div class="st-empty"><span class="st-empty-icon">' +
    icon('package') +
    '</span><h2>No mods published yet</h2><p>The Workshop fills up as authors publish from Snapmap+. Be the first.</p><ol class="st-steps"><li>Open the Mods tab in Snapmap+ and create or import a mod.</li><li>Sign in, then choose Publish to Workshop and add a name, summary and tags.</li><li>Your mod appears here once it finishes uploading.</li></ol><div class="st-actions"><a class="st-btn st-btn-secondary" href="' +
    GUIDE +
    '">Read the Workshop guide</a></div></div>'
  );
}
function filterDropdown(tags) {
  const activeCanonical = tags.filter((t) => CANONICAL_TAG_SET.has(t));
  const count = activeCanonical.length;
  const title = count ? 'Filter by tag (' + activeCanonical.join(', ') + ')' : 'Filter by tag';
  const items = WORKSHOP_TAG_LABELS.map(([tag, label]) => {
    const checked = tags.includes(tag);
    return (
      '<label class="wk-filter-item"><input class="wk-filter-cb" type="checkbox" name="tag" value="' +
      tag +
      '"' +
      (checked ? ' checked' : '') +
      '><span class="wk-filter-name">' +
      e(label) +
      '</span><span class="wk-filter-check" aria-hidden="true">' +
      icon('check', 'ic-sm') +
      '</span></label>'
    );
  }).join('');
  return (
    '<details class="wk-filter" id="ws-filter"><summary class="wk-filter-btn' +
    (count ? ' is-active' : '') +
    '" aria-label="' +
    e(title) +
    '" title="' +
    e(title) +
    '">' +
    icon('filter', 'ic-sm') +
    '<span class="wk-filter-label">Filter</span>' +
    '<span class="wk-filter-badge" id="ws-filter-count"' +
    (count ? '' : ' hidden') +
    '>' +
    count +
    '</span>' +
    icon('chevron-down', 'ic-sm wk-filter-caret') +
    '</summary><div class="wk-filter-menu" role="group" aria-label="Filter by tag">' +
    '<button type="button" class="wk-filter-item wk-filter-all" data-filter-all aria-pressed="' +
    (tags.length === 0 ? 'true' : 'false') +
    '"><span class="wk-filter-name">All tags</span><span class="wk-filter-check" aria-hidden="true">' +
    icon('check', 'ic-sm') +
    '</span></button><div class="wk-filter-sep" role="separator"></div>' +
    items +
    '</div></details>'
  );
}

function pagination(filters, page, pages) {
  if (pages <= 1) return '';
  const link = (n, label, content) => {
    const attrs = ' aria-label="' + label + '"';
    if (n < 1 || n > pages) return '<span' + attrs + ' aria-disabled="true">' + content + '</span>';
    if (n === page) return '<span' + attrs + ' aria-current="page">' + content + '</span>';
    return '<a href="' + catalogHref(filters, n) + '"' + attrs + '>' + content + '</a>';
  };
  // Keep both endpoints and fill a seven-slot window, including the ellipses.
  const first = pages <= 7 || page <= 4 ? 1 : Math.min(page - 1, pages - 4);
  const last = pages <= 7 || page >= pages - 3 ? pages : Math.max(page + 1, 5);
  const number = (n) => link(n, 'Page ' + n, n);
  const gap = '<span class="wk-gap" aria-hidden="true">&hellip;</span>';
  let buttons = link(page - 1, 'Previous page', icon('chevron-left'));
  if (first > 1) buttons += number(1) + gap;
  for (let n = first; n <= last; n++) buttons += number(n);
  if (last < pages) buttons += gap + number(pages);
  buttons += link(page + 1, 'Next page', icon('chevron-right'));
  return '<nav class="wk-pagination" aria-label="Pagination">' + buttons + '</nav>';
}

function catalog(data, url) {
  const q = (url.searchParams.get('q') || '').trim();
  const explicitSort = url.searchParams.has('sort') && url.searchParams.get('sort') !== '';
  const sort = explicitSort ? data.sort : '';
  const { tags, total, page, per_page: size, total_pages: pages } = data;
  const filters = { q, tags, sort };
  const filtered = Boolean(q || tags.length);
  const sortList = data.sort === 'relevance' || (q && (!sort || sort === 'relevance'))
    ? [['relevance', 'Best match'], ...SORTS]
    : [['', 'Recently updated'], ...SORTS.slice(1)];
  const selectedSort = data.sort === 'relevance' ? 'relevance' : sort === 'updated' && sortList[0][0] === '' ? '' : sort;
  const options = sortList
    .map(([v, t]) => '<option value="' + v + '"' + (selectedSort === v ? ' selected' : '') + '>' + t + '</option>')
    .join('');
  // Non-canonical tags from card pill links stay active without appearing in the Filter dropdown.
  const customHiddenTags = tags
    .filter((tag) => !CANONICAL_TAG_SET.has(tag))
    .map((tag) => '<input type="hidden" name="tag" data-custom-tag value="' + e(tag) + '">')
    .join('');
  const clearSort = sort === 'relevance' ? '' : sort;
  const start = (page - 1) * size + 1;
  const range = pages > 1 ? 'Showing ' + NUMBER.format(start) + '-' + NUMBER.format(Math.min(total, page * size)) + ' of ' : '';
  const summary = filtered || pages > 1
    ? '<div class="wk-results"><span>' + range + plural(total, 'mod') + '</span>' +
      (filtered ? '<a class="st-link-btn" href="' + catalogHref({ sort: clearSort, tags: [] }) + '">Clear filters</a>' : '') +
      '</div>'
    : '';
  return (
    '<div class="st-wrap"><div class="st-page-head"><div><h1 class="st-title">Mod Workshop</h1><p class="st-subtitle">Browse and subscribe to community mods for DOOM SnapMap.</p></div>' +
    '<div class="wk-head-side"><a class="st-btn st-btn-secondary st-btn-sm" href="' + GUIDE + '">How to publish</a></div></div>' +
    '<form class="st-toolbar wk-toolbar" id="ws-catalog-form" method="get" action="/workshop" role="search"><div class="wk-search-row"><div class="st-search wk-q">' +
    icon('search') +
    '<input class="st-input" type="search" name="q" value="' + e(q) + '" maxlength="200" placeholder="Search mods, tags, authors" aria-label="Search mods">' +
    '<button class="st-btn st-btn-ghost st-icon-btn st-btn-sm wk-clear" type="button" aria-label="Clear search" hidden>' + icon('x') + '</button></div>' +
    filterDropdown(tags) +
    '</div>' +
    customHiddenTags + '<select class="st-select wk-sort" name="sort" aria-label="Sort by">' + options +
    '</select><button class="st-btn st-btn-primary wk-submit" type="submit">Search</button></form>' +
    '<div id="ws-catalog-results">' + summary +
    (data.mods.length ? '<div class="wk-grid">' + data.mods.map((m) => card(m, filters)).join('') + '</div>' : emptyState(filtered)) +
    pagination(filters, page, pages) +
    '</div></div>'
  );
}

/* ---------- listing ---------- */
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
function listingEditor(data) {
  const picks = WORKSHOP_TAGS.map((tag) =>
    '<button type="button" class="st-chip" data-tag="' + tag + '" aria-pressed="' + data.tags.includes(tag) + '">' + tag + '</button>'
  ).join('');
  return (
    '<details class="wk-editor" id="ws-editor" hidden>' +
    '<summary class="wk-mgr-head">Edit listing details' + icon('chevron-down', 'wk-mgr-caret') + '</summary>' +
    '<form class="wk-mgr-body" id="ws-details-form" data-mod-id="' + e(data.id) + '">' +
    '<label class="st-field"><span class="st-label">Title</span>' +
    '<input class="st-input" name="name" required maxlength="100" value="' + e(data.name) + '"></label>' +
    '<label class="st-field"><span class="st-label">Summary</span>' +
    '<textarea class="st-textarea" name="summary" rows="2" maxlength="500">' + e(data.summary) + '</textarea></label>' +
    '<fieldset class="st-field wk-tag-editor"><legend class="st-label">Tags</legend>' +
    '<div class="st-chips" id="ws-picks">' + picks + '</div>' +
    '<div class="wk-add-tag"><input class="st-input" name="tag" aria-label="Custom tag" placeholder="Add a custom tag" autocomplete="off" aria-describedby="ws-tags-hint">' +
    '<button type="button" class="st-btn st-btn-secondary" data-add-tag>Add tag</button></div>' +
    '<span class="st-hint" id="ws-tags-hint">Choose up to 12 tags, 40 characters each.</span></fieldset>' +
    '<div class="st-actions"><button class="st-btn st-btn-primary" type="submit">Save changes</button>' +
    '<button class="st-btn st-btn-ghost" type="button" data-cancel>Cancel</button>' +
    '<span class="st-status" role="status"></span></div></form></details>'
  );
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
    '<details class="wk-media-mgr" id="ws-media-mgr" data-mod-id="' +
    e(data.id) +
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
    '<div class="wk-mgr-upload"><input form="ws-media-form" class="wk-mgr-file" type="file" id="ws-media-input" name="image" accept="image/png,image/jpeg,image/webp"' +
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
    '<span>Add</span></label></div>' +
    '<form class="wk-nojs" id="ws-media-form" method="post" action="/workshop/mods/' +
    e(data.id) +
    '/media" enctype="multipart/form-data"><button class="st-btn st-btn-secondary st-btn-sm" type="submit"' +
    (full ? ' disabled' : '') +
    '>Upload</button></form></div>' +
    '<p class="st-hint wk-mgr-hint">PNG, JPEG or WebP, up to 4 MB each. The first image is the cover.</p>' +
    '<p class="st-status wk-mgr-status" id="ws-media-status" role="status" aria-live="polite"></p></div></details>'
  );
}
function railActions(data, account, url, available, headRelease, isOwner, canManageListing) {
  const signin = signInHref(url);
  const subscribe = account
    ? '<button type="button" class="st-btn ' + (canManageListing ? 'st-btn-secondary' : 'st-btn-primary') + ' st-btn-block wk-sub" data-subscribe="' +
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
      (headRelease ? row('Size', e(size(headRelease.bytes))) : '') +
      row('Subscribers', NUMBER.format(Number(data.subscribers) || 0)) +
      (headRelease && headRelease.product_min ? row('Min Snapmap+', e(headRelease.product_min)) : '') +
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
    '<div class="st-field"><label class="st-label" for="ws-edit-homepage">Homepage</label>' +
    '<input class="st-input" id="ws-edit-homepage" name="homepage" type="url" maxlength="1000" placeholder="https://..." value="' +
    e(data.homepage || '') +
    '"><span class="st-hint">Optional link to source or docs.</span></div>' +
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
        '>Listed - shown in Workshop catalog</option>' +
        '<option value="unlisted"' +
        (data.state === 'unlisted' ? ' selected' : '') +
        '>Unlisted - accessible only by direct link</option>' +
        '</select></div>' +
        '<div class="wk-manage-danger"><div><span class="st-label">Unpublish mod</span>' +
        '<p class="st-hint">Deletes this listing, files, screenshots, subscriptions, ratings and comments. You keep the mod ID if you publish it again later.</p></div>' +
        '<button type="button" class="st-btn st-btn-danger st-btn-sm" data-unpublish>Unpublish mod</button></div>'
      : '<p class="st-hint">This mod is unpublished. Publish it again from Snapmap+ to relist it.</p>') +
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
function listing(data, account, url, extra, env) {
  const available = data.state === 'listed' || data.state === 'unlisted';
  const isMod = Boolean(account && ['mod', 'admin'].includes(account.role));
  const isOwner = Boolean(account && account.id === data.owner);
  const canManageListing = Boolean(available && isOwner && !data.moderated);
  const canManageMedia = Boolean(
    available && account && (isMod || (isOwner && !data.moderated))
  );
  const items = galleryItems(extra.media);
  const head = data.releases[0];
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
  if (available) {
    bylineParts.push('<span class="wk-byline-item">Updated ' + when(data.updated) + '</span>');
  }
  const meta = bylineParts.length ? '<div class="wk-byline">' + bylineParts.join('') + '</div>' : '';
  const base = '/workshop/mods/' + data.id;
  const post = available && {
    ...extra.discussion,
    owner: data.owner, url: '/workshop/' + data.slug, commentPath: '/workshop/comments/',
    threadPath: base + '/comments', reactionUrl: base + '/reactions'
  };
  const rating = !available ? '' : account
    ? reactPill(data, account, post.upvotes, post.viewerReacted, false, post.reactionUrl)
    : '<a class="react-pill" href="' + e(signInHref(url)) + '" data-signin-open aria-haspopup="dialog">' +
      icon('thumbs-up') + 'Sign in to upvote <span class="react-count">' + NUMBER.format(post.upvotes) + '</span></a>';
  const social = available
    ? '<div class="wk-social">' + rating + '<a href="#comments">' + icon('message') +
      plural(post.commentCount, 'comment') + '</a></div>'
    : '';
  const hero =
    '<header class="wk-hero"><h1 class="st-title wk-title">' +
    e(data.name) +
    '</h1>' +
    meta +
    (available && data.summary ? '<p class="wk-lead">' + e(data.summary) + '</p>' : '') +
    (available ? tagPills(data.tags) : '') +
    social +
    '</header>';
  const readme =
    available && data.body_html
      ? '<section class="wk-readme" aria-labelledby="ws-readme"><h2 class="st-h3" id="ws-readme">README</h2><div class="st-md">' +
        data.body_html +
        '</div></section>'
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
    (canManageMedia
      ? '<div class="st-panel wk-owner-tools">' + (canManageListing ? listingEditor(data) : '') + mediaManager(data, items, url) + '</div>'
      : '') +
    railActions(data, account, url, available, head, isOwner, canManageListing) +
    (available ? '<div class="wk-content">' + readme +
      commentSection({ post, actor: account, url, env }) + '</div>' : '') +
    '</div></div>' +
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
  const available = slug && (data.state === 'listed' || data.state === 'unlisted');
  const cover = available ? galleryItems(extra.media)[0] || null : null;
  const html = renderPage({
    title,
    description,
    canonical,
    ogType: slug ? 'article' : 'website',
    ...(cover ? { image: SITE + cover.url } : {}),
    styles: available ? ['/assets/community.css', '/assets/workshop.css'] : ['/assets/workshop.css'],
    scripts: available && account ? ['/assets/workshop.js', '/assets/community.js'] : ['/assets/workshop.js'],
    head: available && account && env.TURNSTILE_SITE_KEY ? TURNSTILE : '',
    bodyClass: 'page-workshop',
    current: 'workshop',
    account,
    url,
    env,
    main: slug ? listing(data, account, url, extra, env) : catalog(data, url, extra)
  });
  return htmlResponse(html, {
    status: slug && data.state === 'removed' ? 451 : 200,
    cache: account ? 'private, no-store' : 'public, max-age=0, s-maxage=60'
  });
}
