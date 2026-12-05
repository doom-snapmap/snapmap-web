import { escapeHtml as e } from './markdown.js';

function signIn(url) {
  const back = encodeURIComponent(url.pathname + url.search);
  return ['steam', 'discord', 'github']
    .map((provider) => {
      const name = { steam: 'Steam', discord: 'Discord', github: 'GitHub' }[provider];
      return (
        '<a class="btn btn-ghost" href="/auth/login/' +
        provider +
        '?return=' +
        back +
        '">Sign in with ' +
        name +
        '</a>'
      );
    })
    .join(' ');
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
    ? '<a class="btn btn-ghost" href="' + pageLink(url, 'after', info.endCursor) + '">Next page</a>'
    : '';
}
function form({
  actor,
  url,
  sitekey,
  target,
  method = 'POST',
  post = false,
  cats = [],
  entry = null,
  parent = null
}) {
  if (actor && method === 'POST' && !sitekey)
    return '<p>Posting is unavailable while verification is being configured.</p>';
  if (!actor) return '<p>Sign in to ' + (post ? 'write a post' : 'join the discussion') + '.</p>' + signIn(url);
  const id = post ? 'post-body' : 'comment-body',
    options = cats
      .filter((c) => c.slug !== 'announcements' || ['mod', 'admin'].includes(actor.role))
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
  return (
    '<form class="compose-form" data-compose data-target="' +
    e(target) +
    '" data-method="' +
    method +
    '" data-parent="' +
    e(parent) +
    '">' +
    (post
      ? '<div class="field"><label for="c-title">Title</label><input id="c-title" type="text" name="title" required minlength="3" maxlength="200" value="' +
        e(entry?.title) +
        '"></div>' +
        '<div class="field"><label for="c-category">Category</label><select name="categoryId" id="c-category">' +
        options +
        '</select></div>'
      : '') +
    '<div class="field"><label for="' +
    id +
    '">' +
    (post ? 'Post' : parent ? 'Reply' : 'Comment') +
    '</label>' +
    '<textarea id="' +
    id +
    '" name="body" rows="7" maxlength="60000" required>' +
    e(entry?.body) +
    '</textarea></div>' +
    '<template data-initial>' +
    (entry?.bodyHTML || '') +
    '</template>' +
    (method === 'POST'
      ? '<div class="cf-turnstile" data-action="community_' +
        (post ? 'post' : 'comment') +
        '" data-sitekey="' +
        e(sitekey) +
        '"></div>'
      : '') +
    '<div class="compose-footer"><span role="status" data-status></span><button type="submit" class="btn btn-primary">' +
    (entry ? 'Save changes' : post ? 'Publish post' : parent ? 'Post reply' : 'Post comment') +
    '</button></div></form>'
  );
}
function entryControls(entry, post, actor) {
  if (!actor) return '';
  let html = '<button class="action-btn" type="button" data-react="' + e(entry.id) + '">Upvote</button>';
  if (entry !== post && !entry.parent)
    html +=
      ' <a class="action-btn" href="' +
      post.url +
      '?reply=' +
      encodeURIComponent(entry.id) +
      '#compose-comment">Reply</a>';
  if (entry.author.id === actor.id || ['admin', 'mod'].includes(actor.role)) {
    const edit =
      entry === post
        ? '/community/new?edit=' + post.number
        : post.url + '?editComment=' + encodeURIComponent(entry.id) + '#compose-comment';
    const endpoint =
      entry === post
        ? '/community/discussions/' + post.number
        : '/community/comments/' + encodeURIComponent(entry.id);
    html +=
      ' <a class="action-btn" href="' +
      e(edit) +
      '">Edit</a> <button class="action-btn action-danger" type="button" data-delete="' +
      endpoint +
      '">Delete</button>';
  }
  return html;
}
function showPost(data) {
  const { post, actor, url, env } = data;
  const parent = url.searchParams.get('reply'),
    edit = url.searchParams.get('editComment');
  const entry = edit ? post.thread.find((c) => c.id === edit) : null;
  const compose = form({
    url,
    actor,
    sitekey: env.TURNSTILE_SITE_KEY,
    entry,
    parent,
    method: entry ? 'PATCH' : 'POST',
    target: entry
      ? '/community/comments/' + encodeURIComponent(entry.id)
      : '/community/discussions/' + post.number + '/comments'
  });
  return (
    '<p class="crumb"><a href="/community">All posts</a></p><article><h1 class="section-title">' +
    e(post.title) +
    '</h1>' +
    '<p class="post-meta">' +
    e(post.author.name) +
    ' &middot; ' +
    e(post.category.name) +
    ' &middot; ' +
    e(post.createdAt.slice(0, 10)) +
    '</p>' +
    '<div class="post-body">' +
    post.bodyHTML +
    '</div><div class="post-actions">' +
    entryControls(post, post, actor) +
    ' <span>' +
    post.reactionCount +
    ' reactions</span></div></article><section class="community-thread"><h2>Discussion (' +
    post.commentCount +
    ')</h2>' +
    post.thread
      .map(
        (c) =>
          '<article class="comment' +
          (c.parent ? ' replies' : '') +
          '" id="comment-' +
          e(c.id) +
          '"><p class="comment-head">' +
          e(c.author.name) +
          (c.parent ? ' &middot; Reply' : '') +
          (c.isAnswer ? ' &middot; Accepted answer' : '') +
          ' &middot; ' +
          e(c.createdAt.slice(0, 10)) +
          '</p><div class="comment-body">' +
          c.bodyHTML +
          '</div><div class="comment-actions">' +
          entryControls(c, post, actor) +
          ' ' +
          c.reactions.reduce((n, r) => n + r.count, 0) +
          ' reactions</div></article>'
      )
      .join('') +
    pagination(url, post.pageInfo) +
    '<div id="compose-comment" class="composer-box">' +
    compose +
    '</div></section>'
  );
}
function showList({ url, list, cats }) {
  const links = cats
    .map((c) => '<a href="' + pageLink(url, 'category', c.slug) + '">' + e(c.name) + '</a>')
    .join('');
  const rows = list.discussions
    .map(
      (d) =>
        '<a class="forum-row" href="' +
        d.url +
        '"><div class="forum-main"><h2 class="forum-title">' +
        e(d.title) +
        '</h2><p class="forum-meta">' +
        e(d.author.name) +
        ' &middot; ' +
        e(d.category.name) +
        '</p></div><div class="forum-stats">' +
        d.commentCount +
        ' comments</div></a>'
    )
    .join('');
  const sort = url.searchParams.get('sort');
  return (
    '<h1 class="section-title">Community</h1><p>How-to guides, tips and questions from SnapMap mappers.</p>' +
    '<form class="community-toolbar" action="/community"><input type="search" name="q" aria-label="Search posts" placeholder="Search posts and comments" value="' +
    e(url.searchParams.get('q')) +
    '">' +
    '<select aria-label="Sort posts" name="sort">' +
    [
      ['created', 'Newest'],
      ['active', 'Recently active'],
      ['top', 'Most reactions']
    ]
      .map(([v, l]) => '<option value="' + v + '"' + (v === sort ? ' selected' : '') + '>' + l + '</option>')
      .join('') +
    '</select>' +
    (url.searchParams.has('category')
      ? '<input type="hidden" name="category" value="' + e(url.searchParams.get('category')) + '">'
      : '') +
    '<button class="btn btn-ghost">Search</button><a class="btn btn-primary" href="/community/new">Write a post</a></form>' +
    '<nav class="cat-nav" aria-label="Categories"><a href="' +
    pageLink(url, 'category', null) +
    '">All</a>' +
    links +
    '</nav>' +
    '<div class="forum-panel">' +
    (rows || '<p class="empty-state">No posts found.</p>') +
    '</div>' +
    pagination(url, list.pageInfo)
  );
}

export function renderCommunity(data) {
  const { post, actor, url, env, compose, editing, cats } = data;
  const title = post?.title || (compose ? (editing ? 'Edit post' : 'Write a post') : 'Community');
  const canonical = 'https://www.snapmapplus.com' + url.pathname;
  const description =
    post?.body.replace(/\s+/g, ' ').slice(0, 180) || 'Guides, tips and questions from SnapMap mappers.';
  const challenge = actor && (post || compose) && Boolean(env.TURNSTILE_SITE_KEY);
  const content = post
    ? showPost(data)
    : compose
      ? '<p class="crumb"><a href="/community">All posts</a></p><h1 class="section-title">' +
        title +
        '</h1>' +
        form({
          url,
          actor,
          sitekey: env.TURNSTILE_SITE_KEY,
          post: true,
          cats,
          entry: editing,
          target: editing ? '/community/discussions/' + editing.number : '/community/discussions',
          method: editing ? 'PATCH' : 'POST'
        })
      : showList(data);
  return new Response(
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>' +
      e(title) +
      ' | Snapmap+</title><meta name="description" content="' +
      e(description) +
      '"><link rel="canonical" href="' +
      e(canonical) +
      '">' +
      '<meta property="og:type" content="' +
      (post ? 'article' : 'website') +
      '"><meta property="og:site_name" content="Snapmap+"><meta property="og:title" content="' +
      e(title) +
      '">' +
      '<meta property="og:description" content="' +
      e(description) +
      '"><meta property="og:url" content="' +
      e(canonical) +
      '"><meta name="twitter:card" content="summary">' +
      '<link href="/assets/site.css" rel="stylesheet"><script defer src="/assets/community.js"></script>' +
      (challenge
        ? '<script async defer src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script>'
        : '') +
      '</head><body><header class="site-header"><div class="wrap"><a class="wordmark" href="/">Snapmap<span class="plus">+</span></a>' +
      '<nav class="navlinks" aria-label="Site"><a href="/snapmap-plus-guide.html">Guide</a> <a href="/workshop">Workshop</a> <a href="/community" aria-current="page">Community</a></nav></div></header>' +
      '<main class="page-doc community-page"><div class="wrap">' +
      (actor
        ? '<div class="community-auth"><span>' +
          e(actor.display) +
          '</span> <button class="btn btn-ghost" data-logout>Sign out</button></div>'
        : '') +
      content +
      '</div></main><footer class="site-footer"><div class="wrap footer-links"><a href="/">Home</a><a href="/snapmap-plus-guide.html">Guide</a><a href="/privacy.html">Privacy policy</a></div></footer></body></html>',
    {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' }
    }
  );
}
