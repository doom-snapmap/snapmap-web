import { escapeHtml as e } from './markdown.js';
import {
  avatar,
  enabledProviders,
  htmlResponse,
  icon,
  providerButtons,
  renderPage,
  returnOf,
  tone
} from './site_shell.js';

const SITE_ORIGIN = 'https://www.snapmapplus.com';
export const TURNSTILE = '<script async defer src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script>';
// Category presentation: tone (the Studio asset tints) and icon.
const CATEGORY_STYLE = {
  announcements: { tone: 'gold', icon: 'megaphone' },
  'how-to-guides': { tone: 'blue', icon: 'book' },
  'tips-tricks': { tone: 'teal', icon: 'lightbulb' },
  'help-questions': { tone: 'violet', icon: 'help' },
  general: { tone: 'green', icon: 'message' }
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function styleOf(category) {
  const slug = category?.slug || '';
  return CATEGORY_STYLE[slug] || { tone: tone(slug), icon: 'message' };
}
function isMod(person) {
  return ['mod', 'admin'].includes(person?.role);
}
function plural(n, one, many) {
  return n + ' ' + (n === 1 ? one : many);
}
function when(iso) {
  const stamp = new Date(iso);
  const text = Number.isNaN(stamp.getTime())
    ? String(iso || '').slice(0, 10)
    : MONTHS[stamp.getUTCMonth()] + ' ' + stamp.getUTCDate() + ', ' + stamp.getUTCFullYear();
  return (
    '<time datetime="' + e(iso) + '" title="' + e(String(iso || '').replace('T', ' ').slice(0, 16)) + ' UTC">' + e(text) + '</time>'
  );
}
function modBadge(person) {
  return isMod(person) ? '<span class="st-badge st-badge-accent">Mod</span>' : '';
}
function categoryPill(category, link = false) {
  const style = styleOf(category);
  const inner = icon(style.icon, 'ic-sm') + e(category?.name);
  return link
    ? '<a class="st-pill tone-' + style.tone + '" href="/discussions?category=' + encodeURIComponent(category.slug) + '">' + inner + '</a>'
    : '<span class="st-pill tone-' + style.tone + '">' + inner + '</span>';
}

function pageLink(url, field, value) {
  const query = new URLSearchParams(url.searchParams);
  if (value === null) query.delete(field);
  else query.set(field, value);
  if (field !== 'after') query.delete('after');
  for (const name of ['comment', 'editComment', 'reply']) query.delete(name);
  return e(url.pathname + (query.size ? '?' + query : ''));
}
function pagination(url, info) {
  return info.hasNextPage
    ? '<nav class="st-pagination" aria-label="Pagination"><a class="st-btn st-btn-secondary" rel="next" href="' +
        pageLink(url, 'after', info.endCursor) +
        '">Next page' +
        icon('chevron-right') +
        '</a></nav>'
    : '';
}

// Signed-out call to action with the provider buttons from the shell.
function signinPanel({ url, env, heading, line }) {
  return (
    '<div class="st-panel st-panel-pad cm-cta"><span class="cm-cta-icon">' +
    icon('users', 'ic-lg') +
    '</span><div class="cm-cta-body"><h2 class="st-h3">' +
    e(heading) +
    '</h2><p class="cm-cta-line">' +
    e(line) +
    '</p>' +
    providerButtons(enabledProviders(env), returnOf(url)) +
    '</div></div>'
  );
}

function form({
  actor, url, env, target, method = 'POST', post = false, cats = [],
  entry = null, parent = null, workshop = false, draftScope = ''
}) {
  const sitekey = env.TURNSTILE_SITE_KEY;
  if (!actor)
    return signinPanel({
      url,
      env,
      heading: post ? 'Sign in to write a post' : 'Sign in to join the discussion',
      line: post
        ? 'Posting needs a Snapmap+ account. Pick a provider to continue.'
        : 'Replying needs a Snapmap+ account. Pick a provider to continue.'
    });
  if (method === 'POST' && !sitekey)
    return (
      '<div class="st-banner st-banner-warn">' +
      icon('alert') +
      '<div><strong>Posting is unavailable</strong>Posting is unavailable while verification is being configured.</div></div>'
    );
  const id = post ? 'post-body' : 'comment-body';
  const options = cats
    .filter((c) => c.slug !== 'announcements' || isMod(actor))
    .map(
      (c) =>
        '<option value="' +
        e(c.slug) +
        '"' +
        (entry?.category?.slug === c.slug ? ' selected' : '') +
        '>' +
        e(c.name) +
        '</option>'
    )
    .join('');
  const label = post ? 'Post' : parent ? 'Reply' : 'Comment';
  return (
    '<form class="compose-form"' + (workshop ? ' method="post" action="' + e(target) + '"' : '') +
    ' data-compose data-target="' +
    e(target) +
    '"' + (draftScope ? ' data-viewer="' + e(draftScope) + '"' : '') +
    ' data-method="' +
    method +
    '" data-parent="' +
    e(parent) +
    '">' +
    (workshop && parent ? '<input type="hidden" name="replyToId" value="' + e(parent) + '">' : '') +
    (workshop && entry ? '<input type="hidden" name="intent" value="save">' : '') +
    (workshop && !entry ? '<noscript><p class="st-hint">Enable JavaScript for verification to post a comment.</p></noscript>' : '') +
    (post
      ? '<div class="st-field"><label class="st-label" for="c-title">Title</label><input class="st-input cm-title-input" id="c-title" type="text" name="title" required minlength="3" maxlength="200" placeholder="What is this about?" value="' +
        e(entry?.title) +
        '"><span class="st-hint">A short, specific headline, 3 to 200 characters.</span></div>' +
        '<div class="st-field"><label class="st-label" for="c-category">Category</label><select class="st-select" name="categoryId" id="c-category">' +
        options +
        '</select></div>'
      : '') +
    '<div class="st-field"><label class="st-label" for="' +
    id +
    '">' +
    label +
    '</label>' +
    '<textarea class="st-textarea" id="' +
    id +
    '" name="body" rows="' +
    (post ? 12 : 6) +
    '" maxlength="60000" required>' +
    e(entry?.body) +
    '</textarea>' +
    (post ? '<span class="st-hint">Markdown works. Paste or drop an image to upload it.</span>' : '') +
    '</div>' +
    '<template data-initial>' +
    (entry?.bodyHTML || '') +
    '</template>' +
    (method === 'POST'
      ? '<div class="st-field cm-verify"><span class="st-label">Verification</span><div class="cm-turnstile"><div class="cf-turnstile" data-action="' +
        (post ? 'community_post' : workshop ? 'workshop_comment' : 'community_comment') +
        '" data-sitekey="' +
        e(sitekey) +
        '"></div></div></div>'
      : '') +
    '<div class="compose-footer"><p class="st-status" role="status" data-status></p><button type="submit" class="st-btn st-btn-primary">' +
    (entry ? 'Save changes' : post ? 'Publish post' : parent ? 'Post reply' : 'Post comment') +
    '</button></div></form>'
  );
}

// The Upvote pill: a real button when signed in, a quiet count when not.
export function reactPill(entry, actor, total, active, compact = false, reactionUrl = '') {
  const size = compact ? ' react-pill-sm' : '';
  if (!actor)
    return (
      '<span class="react-pill is-static' +
      size +
      '" title="' +
      plural(total, 'reaction', 'reactions') +
      '">' +
      icon('thumbs-up') +
      '<span class="react-count">' +
      total +
      '</span><span class="sr-only"> reactions</span></span>'
    );
  const open = reactionUrl
    ? '<form method="post" class="wk-vote" action="' + e(reactionUrl) + '">' +
      '<input type="hidden" name="content" value="THUMBS_UP">' +
      (compact ? '<input type="hidden" name="commentId" value="' + e(entry.id) + '">' : '') +
      '<button type="submit" name="intent" value="' + (active ? 'remove' : 'add') + '"'
    : '<button type="button"';
  return (
    open + ' class="react-pill' +
    size +
    '" data-react="' +
    e(entry.id) +
    '" aria-pressed="' +
    (active ? 'true' : 'false') +
    '" title="' +
    plural(total, 'reaction', 'reactions') +
    '">' +
    icon('thumbs-up') +
    '<span class="react-label' +
    (compact ? ' sr-only' : '') +
    '">Upvote</span>' +
    (reactionUrl
      ? '<span class="react-count" aria-live="polite">' + total + '</span>'
      : total ? '<span class="react-count" aria-hidden="true">' + total + '</span>' : '') +
    '</button>' + (reactionUrl ? '</form>' : '')
  );
}
function canManage(entry, actor) {
  return Boolean(actor) && (entry.author.id === actor.id || isMod(actor));
}
function manageLinks(entry, post, actor, small) {
  if (!canManage(entry, actor)) return '';
  const isPost = entry === post;
  const edit = isPost
    ? '/discussions/new?edit=' + post.number
    : post.url + '?editComment=' + encodeURIComponent(entry.id) + '#compose-comment';
  const endpoint = isPost
    ? '/discussions/posts/' + post.number
    : (post.commentPath || '/discussions/comments/') + encodeURIComponent(entry.id);
  const size = small ? ' st-btn-sm' : '';
  return (
    '<a class="st-btn ' +
    (small ? 'st-btn-ghost' : 'st-btn-secondary') +
    size +
    '" href="' +
    e(edit) +
    '">Edit</a><button class="st-btn st-btn-' +
    (small ? 'ghost cm-danger' : 'danger') +
    size +
    '" type="button"' + (post.reactionUrl ? ' hidden' : '') + ' data-delete="' +
    e(endpoint) +
    '">Delete</button>' +
    (post.reactionUrl
      ? '<noscript><details><summary>Delete</summary><form method="post" action="' + e(endpoint) +
        '"><button class="st-btn st-btn-danger st-btn-sm" name="intent" value="delete">Confirm delete</button></form></details></noscript>'
      : '')
  );
}

function commentHtml(c, post, actor, nested = false) {
  const total = c.reactions.reduce((n, r) => n + r.count, 0);
  const replyLink =
    actor && !c.parent
      ? '<a class="st-btn st-btn-ghost st-btn-sm" href="' +
        e(post.url + '?reply=' + encodeURIComponent(c.id)) +
        '#compose-comment">Reply</a>'
      : '';
  return (
    '<article class="cm-comment' +
    (c.isAnswer ? ' is-answer' : '') +
    (c.parent ? ' is-reply' : '') +
    '" id="comment-' +
    e(c.id) +
    '"><header class="cm-comment-head">' +
    avatar(c.author, 'sm') +
    '<span class="cm-name">' +
    e(c.author.name) +
    '</span>' +
    (post.owner && post.owner === c.author.id ? '<span class="st-badge st-badge-ok">Author</span>' : '') +
    modBadge(c.author) +
    (c.isAnswer ? '<span class="st-badge st-badge-ok">' + icon('check-circle') + 'Accepted answer</span>' : '') +
    '<span class="st-sep"></span>' +
    (post.reactionUrl ? '<a href="' + e(c.url) + '">' + when(c.createdAt) + '</a>' : when(c.createdAt)) +
    '</header><div class="st-md comment-body">' +
    c.bodyHTML +
    '</div><div class="cm-comment-actions">' +
    reactPill(c, actor, total, c.viewerReacted, true, post.reactionUrl) +
    (c.parent && !nested
      ? '<a class="st-btn st-btn-ghost st-btn-sm" href="' +
        e(post.url + '?comment=' + encodeURIComponent(c.parent) + '#comment-' + encodeURIComponent(c.parent)) +
        '">View parent comment</a>'
      : '') +
    replyLink +
    manageLinks(c, post, actor, true) +
    '</div>' +
    (c.replies?.length
      ? '<div class="cm-replies">' + c.replies.map((r) => commentHtml(r, post, actor, true)).join('') + '</div>'
      : '') +
    '</article>'
  );
}

export function commentSection({ post, actor, url, env }) {
  const workshop = Boolean(post.reactionUrl);
  const parent = url.searchParams.get('reply'),
    edit = url.searchParams.get('editComment');
  const entry = edit ? post.thread.find((c) => c.id === edit) : null;
  const target = entry ? entry : parent ? post.thread.find((c) => c.id === parent) : null;
  const compose = form({
    url,
    actor,
    env,
    entry,
    parent,
    method: entry ? 'PATCH' : 'POST',
    workshop,
    draftScope: post.draftScope,
    target: entry
      ? (post.commentPath || '/discussions/comments/') + encodeURIComponent(entry.id)
      : post.threadPath || '/discussions/posts/' + post.number + '/comments'
  });
  const heading = entry ? 'Edit comment' : parent ? 'Write a reply' : 'Leave a comment';
  const context = actor && target
    ? '<p class="cm-compose-context">' +
      icon(entry ? 'pencil' : 'reply', 'ic-sm') +
      (entry ? 'Editing a comment' : 'Replying to <strong>' + e(target.author.name) + '</strong>') +
      '<a href="' +
      e(post.url) +
      '#compose-comment">Cancel</a></p>'
    : '';
  const count = workshop ? plural(post.commentCount, 'comment', 'comments') : plural(post.commentCount, 'reply', 'replies');
  const { previous, endCursor } = post.pageInfo;
  const pageLink = (offset, rel, label) => offset == null ? '' :
    '<a class="st-btn st-btn-secondary" rel="' + rel + '" href="' + e(post.url) + '?after=' +
    e(offset) + '#comments">' + label + '</a>';
  const pages = previous != null || endCursor != null
    ? '<nav class="st-pagination" aria-label="Comment pages">' +
      pageLink(previous, 'prev', 'Previous page') + pageLink(endCursor, 'next', 'Next page') + '</nav>'
    : '';
  return (
    '<section id="comments" class="cm-comments" aria-labelledby="replies-heading">' +
    '<div class="st-section-head"><h2 class="st-h2" id="replies-heading">' + count + '</h2>' +
    (workshop && post.comments.length && actor ? '<a class="st-link-btn" href="#compose-comment">Add comment</a>' : '') +
    '</div>' +
    (post.comments.length
      ? '<div class="cm-comment-list">' + post.comments.map((c) => commentHtml(c, post, actor)).join('') + '</div>'
      : '<p class="cm-no-replies">' + (post.commentCount ? 'No comments on this page.' : 'Start the conversation below.') + '</p>') +
    pages +
    '<div id="compose-comment" class="' +
    (actor ? 'st-panel st-panel-pad cm-compose-card' : 'cm-compose-card') +
    '">' +
    (actor && (entry || env.TURNSTILE_SITE_KEY) ? '<h2 class="st-h3">' + heading + '</h2>' + context : '') +
    compose +
    '</div></section>'
  );
}

function showPost(data) {
  const { post, actor } = data;
  const total = post.reactionCount;
  const answered = post.answerable && post.answered;
  return (
    '<div class="st-wrap cm-w-thread"><nav aria-label="Breadcrumb"><ol class="st-crumbs"><li><a href="/discussions">Discussions</a></li><li aria-hidden="true">' +
    icon('chevron-right') +
    '</li><li><a href="/discussions?category=' +
    encodeURIComponent(post.category.slug) +
    '">' +
    e(post.category.name) +
    '</a></li></ol></nav>' +
    '<article class="st-panel cm-post"><div class="cm-post-tags">' +
    categoryPill(post.category, true) +
    (answered ? '<span class="st-badge st-badge-ok">' + icon('check-circle') + 'Answered</span>' : '') +
    '</div><h1 class="cm-post-title">' +
    e(post.title) +
    '</h1><div class="cm-author">' +
    avatar(post.author, 'md') +
    '<div class="cm-author-text"><span class="cm-author-line"><span class="cm-name">' +
    e(post.author.name) +
    '</span>' +
    modBadge(post.author) +
    '</span><span class="st-meta">' +
    when(post.createdAt) +
    '</span></div><div class="cm-author-actions">' +
    manageLinks(post, post, actor, false) +
    '</div></div><div class="st-md post-body">' +
    post.bodyHTML +
    '</div><div class="cm-post-foot">' +
    reactPill(post, actor, total, post.viewerReacted) +
    '<span class="st-meta">' +
    icon('message') +
    plural(post.commentCount, 'reply', 'replies') +
    '</span></div></article>' +
    commentSection(data) +
    '</div>'
  );
}

function row(d) {
  const style = styleOf(d.category);
  const announcement = d.category.slug === 'announcements';
  return (
    '<li class="cm-row' +
    (announcement ? ' is-announcement' : '') +
    '"><span class="cm-row-avatar">' +
    avatar(d.author, 'md') +
    '</span><div class="cm-row-main"><h2 class="cm-row-title">' +
    (announcement ? '<span class="cm-pin" title="Announcement">' + icon('pin') + '</span>' : '') +
    '<a class="cm-row-link" href="' +
    e(d.url) +
    '">' +
    e(d.title) +
    '</a>' +
    (d.answerable && d.answered
      ? '<span class="st-badge st-badge-ok">' + icon('check-circle') + 'Answered</span>'
      : '') +
    '</h2>' +
    (d.excerpt ? '<p class="cm-row-excerpt">' + e(d.excerpt) + '</p>' : '') +
    '<div class="st-meta"><span class="st-pill tone-' +
    style.tone +
    '">' +
    icon(style.icon, 'ic-sm') +
    e(d.category.name) +
    '</span><span class="cm-byline"><span class="st-strong cm-byline-name">' +
    e(d.author.name) +
    '</span><span class="st-sep"></span>' +
    when(d.createdAt) +
    '</span></div></div><div class="cm-row-stats"><span class="cm-stat" title="' +
    plural(d.commentCount, 'reply', 'replies') +
    '">' +
    icon('message') +
    d.commentCount +
    '<span class="sr-only"> replies</span></span><span class="cm-stat" title="' +
    plural(d.reactionCount, 'reaction', 'reactions') +
    '">' +
    icon('thumbs-up') +
    d.reactionCount +
    '<span class="sr-only"> reactions</span></span></div></li>'
  );
}

function showList({ url, list, cats, actor }) {
  const active = url.searchParams.get('category') || '';
  const q = (url.searchParams.get('q') || '').trim();
  const sort = url.searchParams.get('sort');
  const chips = cats
    .map((c) => {
      const style = styleOf(c);
      return (
        '<li><a class="st-chip tone-' +
        style.tone +
        '" href="' +
        pageLink(url, 'category', c.slug) +
        '"' +
        (active === c.slug ? ' aria-current="page"' : '') +
        '><span class="st-dot-tone"></span>' +
        e(c.name) +
        '</a></li>'
      );
    })
    .join('');
  const cta = actor
    ? '<a class="st-btn st-btn-primary" href="/discussions/new">New post</a>'
    : '<a class="st-btn st-btn-primary" href="/auth/signin?return=/discussions/new" data-signin-open aria-haspopup="dialog">Sign in to post</a>';
  const filtered = Boolean(q || active);
  const unfilteredEmpty = !filtered && !list.discussions.length;
  const empty = filtered
    ? '<div class="st-empty"><span class="st-empty-icon">' +
      icon('search') +
      '</span><h2>No posts match your search</h2><p>Try a different search or category, or clear your filters to see every post.</p><div class="st-actions"><a class="st-btn st-btn-secondary" href="/discussions">Clear filters</a></div></div>'
    : '<div class="st-empty"><span class="st-empty-icon">' +
      icon('message') +
      '</span><h2>No posts yet</h2><p>Be the first to share a guide, a tip or a question with other SnapMap mappers.</p><ol class="st-steps"><li>Share a how-to guide or tip for building maps and custom mods.</li><li>Ask a troubleshooting question with screenshots or a short repro.</li><li>Upvote helpful posts and mark accepted answers in Help and questions.</li></ol><div class="st-actions">' +
      cta +
      '</div></div>';
  return (
    '<div class="st-wrap cm-w-feed"><div class="st-page-head"><div><h1 class="st-title">Discussions</h1><p class="st-subtitle">How-to guides, tips and questions from SnapMap mappers.</p></div>' +
    (unfilteredEmpty ? '' : '<div class="st-actions">' + cta + '</div>') +
    '</div>' +
    '<form class="st-toolbar cm-toolbar" action="/discussions" method="get" role="search"><div class="st-search">' +
    icon('search') +
    '<input class="st-input" type="search" name="q" aria-label="Search posts" placeholder="Search posts and comments" maxlength="200" value="' +
    e(q) +
    '"></div><select class="st-select" aria-label="Sort posts" name="sort">' +
    [
      ['created', 'Newest'],
      ['active', 'Recently active'],
      ['top', 'Most reactions']
    ]
      .map(
        ([v, l]) =>
          '<option value="' + v + '"' + (v === (sort || 'created') ? ' selected' : '') + '>' + l + '</option>'
      )
      .join('') +
    '</select>' +
    (active ? '<input type="hidden" name="category" value="' + e(active) + '">' : '') +
    '<button class="st-btn st-btn-secondary" type="submit">Search</button></form>' +
    '<nav class="cm-filters" aria-label="Categories"><ul class="st-chips"><li><a class="st-chip" href="' +
    pageLink(url, 'category', null) +
    '"' +
    (active ? '' : ' aria-current="page"') +
    '>All</a></li>' +
    chips +
    '</ul></nav>' +
    (list.discussions.length
      ? '<ul class="st-panel cm-list">' + list.discussions.map(row).join('') + '</ul>'
      : empty) +
    pagination(url, list.pageInfo) +
    '</div>'
  );
}

function showCompose(data) {
  const { actor, url, env, cats, editing } = data;
  const title = editing ? 'Edit post' : 'Write a post';
  const body = actor
    ? '<div class="cm-compose"><div class="st-panel st-panel-pad cm-compose-main">' +
      form({
        url,
        actor,
        env,
        post: true,
        cats,
        entry: editing,
        target: editing ? '/discussions/posts/' + editing.number : '/discussions/posts',
        method: editing ? 'PATCH' : 'POST'
      }) +
      '</div><aside class="cm-tips" aria-label="Posting tips"><h2 class="st-h3">Posting tips</h2><ul class="cm-tip-list"><li>Lead with what you built or what went wrong. A specific title gets better answers.</li><li>Say what you tried and what happened. Screenshots help.</li><li>Search first. Your question may already have an answer.</li></ul>' +
      '<h3 class="cm-tips-sub">Markdown</h3><ul class="cm-md-list"><li><code>**bold**</code> and <code>*italic*</code></li><li><code>`code`</code> and fenced blocks</li><li><code>- item</code> for lists</li><li><code>&gt; quote</code> and <code>[text](https://...)</code></li></ul>' +
      '<h3 class="cm-tips-sub">Community guidelines</h3><p class="cm-tip-note">Be kind and stay on topic. No spam, no personal attacks, and no pirated content. Moderators may edit or remove posts that break these rules.</p></aside></div>'
    : '<div class="cm-compose-signed-out">' +
      form({
        url,
        actor,
        env,
        post: true,
        cats,
        entry: editing,
        target: '/discussions/posts',
        method: 'POST'
      }) +
      '</div>';
  return (
    '<div class="st-wrap cm-w-compose"><nav aria-label="Breadcrumb"><ol class="st-crumbs"><li><a href="/discussions">Discussions</a></li><li aria-hidden="true">' +
    icon('chevron-right') +
    '</li><li aria-current="page">' +
    e(editing ? 'Edit post' : 'New post') +
    '</li></ol></nav><div class="st-page-head"><div><h1 class="st-title">' +
    e(title) +
    '</h1><p class="st-subtitle">' +
    (editing
      ? 'Update your post. Replies and reactions stay attached.'
      : 'Share a guide, a tip or a question with other SnapMap mappers.') +
    '</p></div></div>' +
    body +
    '</div>'
  );
}

export function renderCommunity(data) {
  const { post, actor, url, env, compose, editing } = data;
  const title = post?.title || (compose ? (editing ? 'Edit post' : 'Write a post') : 'Discussions');
  const description =
    (post?.body || '').replace(/\s+/g, ' ').slice(0, 180) || 'Guides, tips and questions from SnapMap mappers.';
  const challenge = actor && (post || compose) && Boolean(env.TURNSTILE_SITE_KEY);
  const main = post ? showPost(data) : compose ? showCompose(data) : showList(data);
  return htmlResponse(
    renderPage({
      title,
      description,
      canonical: SITE_ORIGIN + url.pathname,
      ogType: post ? 'article' : 'website',
      twitterCard: 'summary',
      styles: ['/assets/community.css'],
      scripts: ['/assets/community.js'],
      head: challenge ? TURNSTILE : '',
      bodyClass: 'page-community',
      current: 'discussions',
      account: actor,
      url,
      env,
      main
    })
  );
}
