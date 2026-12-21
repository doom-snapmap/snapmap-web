import { optionalSession, optionalPrincipal, principal } from './accounts.js';
import { readBody, readJsonObject, RequestError } from './request_body.js';
import { renderMarkdown } from './markdown.js';
import { renderCommunity } from './community_pages.js';
import { checkRate } from './rate.js';

const MAX_JSON = 384 * 1024;
const PAGE = 20;
const REACTIONS = new Set(['THUMBS_UP', 'THUMBS_DOWN', 'LAUGH', 'HOORAY', 'CONFUSED', 'HEART', 'ROCKET', 'EYES']);
const POST_FIELDS = `SELECT p.*, c.name AS category_name,c.answerable,
 a.id AS owner,a.handle,a.display,a.avatar,a.role AS owner_role FROM post p JOIN community_category c ON c.slug=p.category
 LEFT JOIN account a ON a.id=p.author`;
const COMMENT_FIELDS = `SELECT c.*,a.id AS owner,a.handle,a.display,a.avatar,a.role AS owner_role
 FROM comment c LEFT JOIN account a ON a.id=c.author`;
function fail(message, status) {
  throw new RequestError(message, status);
}

// The public face of an author: username, display name, picture and moderator badge. The
// account id names the sign-in provider, so it is kept off every JSON reply: it stays a
// non-enumerable property that the server's edit checks read and JSON.stringify skips.
export function author(row) {
  const shape = {
    login: row.handle || '',
    name: row.display || row.handle || 'Deleted user',
    avatarUrl: row.avatar || '',
    // Present only for moderators, so pages can badge them.
    ...(['mod', 'admin'].includes(row.owner_role) ? { role: row.owner_role } : {})
  };
  Object.defineProperty(shape, 'id', { value: row.owner, enumerable: false });
  return shape;
}
// A short plain-text preview of Markdown for list rows: syntax stripped, 160 characters.
// A plain-text preview for the feed. Headings, list items and paragraphs are separate
// thoughts, so each block ends as a sentence instead of running into the next one;
// hard-wrapped lines inside one paragraph join with a space.
function excerptOf(markdown) {
  const blocks = [];
  let current = '';
  const flush = () => {
    const line = current.trim();
    if (line) blocks.push(/[.!?:;,)]$/.test(line) ? line : line + '.');
    current = '';
  };
  const clean = String(markdown || '')
    .replace(/\r\n?/g, '\n')
    .replace(/```[\s\S]*?(?:```|$)/g, '\n\n')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>\n]*>/g, ' ')
    .replace(/[`*_~\\]/g, '');
  for (const raw of clean.split('\n')) {
    const marker = /^\s{0,3}(?:#{1,6}|>|[-*+]|\d+\.)\s+/.exec(raw);
    if (!raw.trim() || marker) flush();
    current += ' ' + raw.slice(marker ? marker[0].length : 0).trim();
    if (marker && /^\s{0,3}#/.test(raw)) flush();
  }
  flush();
  const text = blocks.join(' ').replace(/\s+/g, ' ').trim();
  return text.length > 160 ? text.slice(0, 159).trimEnd() + '...' : text;
}
function postShape(row) {
  return {
    id: 'post-' + row.id,
    number: row.id,
    title: row.title,
    body: row.body_md,
    bodyHTML: row.body_html,
    category: { slug: row.category, name: row.category_name },
    tags: JSON.parse(row.labels),
    answerable: Boolean(row.answerable),
    answered: Boolean(row.answered),
    author: author(row),
    createdAt: row.created,
    updatedAt: row.updated,
    url: '/discussions/' + row.id,
    commentCount: row.comments,
    reactionCount: row.reactions,
    ...(row.excerpt_src === undefined ? {} : { excerpt: excerptOf(row.excerpt_src) })
  };
}

async function browse(db, params) {
  const category = params.get('category'),
    query = (params.get('q') || '').trim().slice(0, 200);
  const after = params.get('after') || '0';
  if (!/^\d{1,8}$/.test(after)) fail('Invalid page.', 400);
  const conditions = ['c.hidden=0'],
    bindings = [];
  if (category) {
    conditions.push('p.category=?');
    bindings.push(category);
  }
  if (query) {
    const words = query.match(/[\p{L}\p{N}_]+/gu) || [];
    if (!words.length) return { discussions: [], pageInfo: { hasNextPage: false, endCursor: null } };
    const match = words
      .slice(0, 12)
      .map((word) => '"' + word + '"*')
      .join(' AND ');
    conditions.push(`p.id IN (SELECT rowid FROM post_fts WHERE post_fts MATCH ?
        UNION SELECT cmt.post FROM comment_fts f JOIN comment cmt ON cmt.rowid=f.rowid WHERE comment_fts MATCH ?)`);
    bindings.push(match, match);
  }
  const order =
    params.get('sort') === 'top' ? 'p.reactions' : params.get('sort') === 'active' ? 'p.updated' : 'p.created';
  // Omit the two potentially large bodies from list queries.
  const fields = POST_FIELDS.replace(
    'p.*',
    'p.id,p.category,p.title,p.labels,p.answered,p.created,p.updated,p.comments,p.reactions,substr(p.body_md,1,700) AS excerpt_src'
  );
  const { results } = await db
    .prepare(
      fields + ' WHERE ' + conditions.join(' AND ') + ' ORDER BY ' + order + ' DESC,p.id DESC LIMIT ? OFFSET ?'
    )
    .bind(...bindings, PAGE + 1, Number(after))
    .all();
  return {
    discussions: results.slice(0, PAGE).map(postShape),
    pageInfo: {
      hasNextPage: results.length > PAGE,
      endCursor: results.length > PAGE ? String(Number(after) + PAGE) : null
    }
  };
}

async function discussion(db, number, after, focus = null, viewer = null) {
  if (focus) {
    const target = await db
      .prepare('SELECT id,created FROM comment WHERE id=? AND post=?')
      .bind(focus, number)
      .first();
    if (!target) fail('Comment not found.', 404);
    const before = await db
      .prepare('SELECT count(*) AS n FROM comment WHERE post=? AND (created,id)<(?,?)')
      .bind(number, target.created, target.id)
      .first();
    after = String(PAGE * Math.floor(before.n / PAGE));
  }
  if (!/^\d{1,8}$/.test(after || '0')) fail('Invalid page.', 400);
  const [head, comments, groups, mine] = await db.batch([
    db.prepare(POST_FIELDS + ' WHERE p.id=?').bind(number),
    db
      .prepare(COMMENT_FIELDS + ' WHERE c.post=? ORDER BY c.created,c.id LIMIT ? OFFSET ?')
      .bind(number, PAGE + 1, Number(after || 0)),
    db
      .prepare(
        `SELECT comment,content,count(*) AS count FROM reaction WHERE post=? AND
      (comment IS NULL OR comment IN (SELECT id FROM comment WHERE post=? ORDER BY created,id LIMIT ? OFFSET ?))
      GROUP BY comment,content`
      )
      .bind(number, number, PAGE, Number(after || 0)),
    // Render-only: which entries this viewer has already upvoted.
    ...(viewer
      ? [
          db
            .prepare("SELECT comment FROM reaction WHERE post=? AND author=? AND content='THUMBS_UP'")
            .bind(number, viewer)
        ]
      : [])
  ]);
  if (!head.results.length) fail('Post not found.', 404);
  const post = postShape(head.results[0]);
  const reactions = new Map();
  for (const { comment, content, count } of groups.results) {
    if (!reactions.has(comment)) reactions.set(comment, []);
    reactions.get(comment).push({ content, count });
  }
  post.reactions = reactions.get(null) || [];
  post.comments = comments.results.slice(0, PAGE).map((c) => ({
    id: c.id,
    parent: c.parent,
    body: c.body_md,
    bodyHTML: c.body_html,
    createdAt: c.created,
    isAnswer: Boolean(c.is_answer),
    author: author(c),
    reactions: reactions.get(c.id) || [],
    url: post.url + '?comment=' + encodeURIComponent(c.id) + '#comment-' + encodeURIComponent(c.id)
  }));
  if (mine) {
    const upvoted = new Set(mine.results.map((r) => r.comment));
    post.viewerReacted = upvoted.has(null);
    for (const c of post.comments) c.viewerReacted = upvoted.has(c.id);
  }
  post.thread = post.comments;
  post.comments = nestComments(post.thread);
  post.pageInfo = {
    hasNextPage: comments.results.length > PAGE,
    endCursor: comments.results.length > PAGE ? String(Number(after || 0) + PAGE) : null
  };
  return post;
}

// Resolve replies within this chronological page. A reply whose parent is
// on an earlier page keeps its parent id and cannot itself receive replies.
export function nestComments(thread) {
  const entries = new Map(thread.map(c => [c.id, { ...c, replies: [] }]));
  const comments = [];
  for (const c of entries.values()) {
    if (c.parent && entries.has(c.parent)) entries.get(c.parent).replies.push(c);
    else comments.push(c);
  }
  return comments;
}

async function categories(db) {
  return (
    await db
      .prepare(
        'SELECT slug,slug AS id,name,answerable FROM community_category WHERE hidden=0 ORDER BY position,name'
      )
      .all()
  ).results;
}

export async function verifyChallenge(req, env, token, action) {
  if (!env.TURNSTILE_SECRET || !env.TURNSTILE_SITE_KEY) fail('Verification is unavailable.', 503);
  if (typeof token !== 'string' || !token || token.length > 2048) fail('Complete the verification.', 403);
  const form = new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token });
  const ip = req.headers.get('CF-Connecting-IP');
  if (ip) form.set('remoteip', ip);
  let result;
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(6000)
    });
    if (!response.ok) fail('Verification is unavailable.', 503);
    result = await response.json();
  } catch {
    fail('Verification is unavailable.', 503);
  }
  // principal has already checked Origin against the deployment allowlist.
  const origin = req.headers.get('Origin');
  if (
    !origin ||
    result.success !== true ||
    result.action !== action ||
    result.hostname !== new URL(origin).hostname
  )
    fail('Verification failed.', 403);
}

export function bounded(value, min, max, label) {
  if (typeof value !== 'string') fail('Invalid ' + label + '.', 400);
  const text = value.trim();
  if (text.length < min || text.length > max) fail('Invalid ' + label + '.', 400);
  return text;
}
const COMMUNITY_MEDIA_RE = /\/media\/(community\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/g;
// Every Markdown surface that can reference a shared upload participates in both cleanup paths.
const MEDIA_SOURCES = ['post', 'comment', 'mod', 'mod_comment'];
export function extractCommunityMediaKeys(markdown) {
  const keys = new Set();
  if (typeof markdown !== 'string' || !markdown) return keys;
  for (const match of markdown.matchAll(COMMUNITY_MEDIA_RE)) keys.add(match[1]);
  return keys;
}
export async function deleteUnreferencedCommunityMedia(env, keys) {
  if (!env.MEDIA || !keys.size) return 0;
  let deleted = 0;
  const candidates = [...keys];
  const references = MEDIA_SOURCES.map(table =>
    "SELECT 1 FROM " + table + " WHERE instr(body_md,'/media/' || candidate.value)>0"
  ).join(' UNION ALL ');
  for (let i = 0; i < candidates.length; i += 250) {
    const { results } = await env.DB.prepare(
      'SELECT value FROM json_each(?) AS candidate WHERE NOT EXISTS (' + references + ')'
    ).bind(JSON.stringify(candidates.slice(i, i + 250))).all();
    if (!results.length) continue;
    try {
      await env.MEDIA.delete(results.map(r => r.value));
      deleted += results.length;
    } catch {
      // An upload that could not be deleted remains eligible for the scheduled sweep.
    }
  }
  return deleted;
}
export async function sweepMediaOrphans(env, { minAgeMs = 86400000, nowMs = Date.now(), maxPages = 50 } = {}) {
  if (!env.MEDIA) return { deleted: 0 };
  const cutoff = nowMs - minAgeMs;
  const referenced = new Set();
  const [avatarRows, workshopRows, ...bodies] = await Promise.all([
    env.DB.prepare("SELECT avatar_key FROM account WHERE avatar_key<>''").all(),
    env.DB.prepare('SELECT key FROM mod_media').all(),
    ...MEDIA_SOURCES.map(table =>
      env.DB.prepare("SELECT body_md FROM " + table + " WHERE instr(body_md,'/media/community/')>0").all()
    )
  ]);
  for (const r of avatarRows.results || []) referenced.add('avatars/' + r.avatar_key);
  for (const r of workshopRows.results || []) referenced.add(r.key);
  for (const { results } of bodies)
    for (const r of results) for (const k of extractCommunityMediaKeys(r.body_md)) referenced.add(k);

  const orphans = [], uploads = new Set();
  let pages = 0;
  for (const prefix of ['community/', 'avatars/', 'workshop/']) {
    let cursor;
    while (pages < maxPages) {
      pages++;
      const listed = await env.MEDIA.list(cursor ? { prefix, cursor } : { prefix });
      for (const obj of listed.objects || []) {
        const uploadedMs = obj.uploaded ? new Date(obj.uploaded).getTime() : 0;
        if (!uploadedMs || uploadedMs > cutoff || referenced.has(obj.key)) continue;
        if (prefix === 'community/') uploads.add(obj.key);
        else orphans.push(obj.key);
      }
      if (!listed.truncated || !listed.cursor) break;
      cursor = listed.cursor;
    }
  }
  for (let i = 0; i < orphans.length; i += 1000) {
    await env.MEDIA.delete(orphans.slice(i, i + 1000));
  }
  // A previously unused upload may have been posted during the bucket walk.
  const deleted = await deleteUnreferencedCommunityMedia(env, uploads);
  return { deleted: orphans.length + deleted };
}

export function mayEdit(actor, row) {
  if (!row) fail('Not found.', 404);
  if (row.author !== actor.id && !['admin', 'mod'].includes(actor.role))
    fail('Only the author or a moderator can edit this.', 403);
}

// Separate namespaces for uploads and private browser drafts. A renamed
// account keeps its drafts and a new owner of the old handle cannot see them.
export async function accountScope(actor, purpose) {
  const bytes = new TextEncoder().encode(purpose + ':' + actor.id);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest.slice(0, 8)].map(n => n.toString(16).padStart(2, '0')).join('');
}

async function mutate(req, env, path, actor) {
  if (path === '/media/upload' && req.method === 'POST') {
    await checkRate(env, actor, 'upload');
    const buf = await readBody(req, 8 * 1024 * 1024);
    let type;
    if (buf.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => buf[i] === b))
      type = ['png', 'image/png'];
    else if (buf.length >= 3 && buf[0] === 255 && buf[1] === 216 && buf[2] === 255) type = ['jpg', 'image/jpeg'];
    else if (/^GIF8[79]a/.test(String.fromCharCode(...buf.slice(0, 6)))) type = ['gif', 'image/gif'];
    else if (
      String.fromCharCode(...buf.slice(0, 4)) === 'RIFF' &&
      String.fromCharCode(...buf.slice(8, 12)) === 'WEBP'
    )
      type = ['webp', 'image/webp'];
    if (!type) fail('Choose a PNG, JPEG, GIF or WebP image.', 415);
    // The folder is an opaque digest of the account id, so an image URL never names a sign-in provider.
    const folder = await accountScope(actor, 'media');
    const key = 'community/' + folder + '/' + crypto.randomUUID().replaceAll('-', '') + '.' + type[0];
    await env.MEDIA.put(key, buf, {
      httpMetadata: { contentType: type[1], cacheControl: 'public, max-age=31536000, immutable' }
    });
    return { url: new URL(req.url).origin + '/media/' + key };
  }
  const isReactions = path === '/discussions/reactions' || path === '/community/reactions';
  const body =
    req.method === 'DELETE' && !isReactions
      ? (await readBody(req, MAX_JSON), {})
      : await readJsonObject(req, MAX_JSON);
  const post = path.match(/^\/(?:discussions\/posts|community\/discussions)\/(\d+)$/);
  const thread = path.match(/^\/(?:discussions\/posts|community\/discussions)\/(\d+)\/comments$/);
  const comment = path.match(/^\/(?:discussions|community)\/comments\/([\w=-]+)$/);
  const db = env.DB,
    now = new Date().toISOString();
  if (req.method === 'POST') {
    if (path === '/discussions/preview' || path === '/community/preview') {
      await checkRate(env, actor, 'preview');
      return { html: renderMarkdown(bounded(body.text, 0, 60000, 'text')) };
    }
    if (path === '/discussions/posts' || path === '/community/discussions' || thread) {
      const kind = thread ? 'comment' : 'post';
      await checkRate(env, actor, kind);
      await verifyChallenge(req, env, body.turnstile, 'community_' + kind);
      const md = bounded(body.body, thread ? 1 : 10, 60000, 'body'),
        html = renderMarkdown(md);
      if (!thread) {
        const title = bounded(body.title, 3, 200, 'title'),
          category = bounded(body.categoryId, 1, 128, 'category');
        const saved = await db
          .prepare(
            `INSERT INTO post(author,category,title,body_md,body_html,created,updated)
          SELECT ?,slug,?,?,?,?,? FROM community_category WHERE slug=? AND hidden=0 AND (slug!='announcements' OR ?=1) RETURNING id`
          )
          .bind(actor.id, title, md, html, now, now, category, Number(['mod', 'admin'].includes(actor.role)))
          .first();
        if (!saved) fail('Category unavailable.', 400);
        return { number: saved.id, url: '/discussions/' + saved.id };
      }
      const parent = body.replyToId ?? null,
        id = crypto.randomUUID();
      if (parent !== null) bounded(parent, 1, 128, 'parent comment');
      const saved = await db
        .prepare(
          `INSERT INTO comment(id,post,parent,author,body_md,body_html,created,updated)
        SELECT ?,id,?,?,?,?,?,? FROM post WHERE id=? AND (? IS NULL OR EXISTS(SELECT 1 FROM comment WHERE post=? AND id=? AND parent IS NULL))
        RETURNING id`
        )
        .bind(id, parent, actor.id, md, html, now, now, thread[1], parent, thread[1], parent)
        .first();
      if (!saved) fail('Post or parent comment not found.', 404);
      return { id, url: '/discussions/' + thread[1] + '?comment=' + id + '#comment-' + id };
    }
  }
  if (isReactions && (req.method === 'POST' || req.method === 'DELETE')) {
    await checkRate(env, actor, 'reaction');
    if (!REACTIONS.has(body.content)) fail('Invalid reaction.', 400);
    const subject = bounded(body.subjectId, 1, 128, 'subject'),
      target = subject.match(/^post-(\d+)$/);
    const row = target
      ? await db.prepare('SELECT id AS post,NULL AS comment FROM post WHERE id=?').bind(target[1]).first()
      : await db.prepare('SELECT post,id AS comment FROM comment WHERE id=?').bind(subject).first();
    if (!row) fail('Reaction target not found.', 404);
    if (req.method === 'DELETE') {
      await db
        .prepare("DELETE FROM reaction WHERE post=? AND ifnull(comment,'')=? AND author=? AND content=?")
        .bind(row.post, row.comment ?? '', actor.id, body.content)
        .run();
    } else {
      await db
        .prepare(
          'INSERT INTO reaction(post,comment,author,content,created) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING'
        )
        .bind(row.post, row.comment, actor.id, body.content, now)
        .run();
    }
    const fresh = await db
      .prepare("SELECT count(*) AS n FROM reaction WHERE post=? AND ifnull(comment,'')=?")
      .bind(row.post, row.comment ?? '')
      .first();
    return { ok: true, reacted: req.method === 'POST', count: Number(fresh?.n || 0) };
  }
  if ((post || comment) && ['PATCH', 'DELETE'].includes(req.method)) {
    await checkRate(env, actor, 'edit');
    const table = post ? 'post' : 'comment',
      id = (post || comment)[1];
    const row = await db
      .prepare('SELECT author,body_md FROM ' + table + ' WHERE id=?')
      .bind(id)
      .first();
    mayEdit(actor, row);
    if (req.method === 'DELETE') {
      const mediaKeys = extractCommunityMediaKeys(row.body_md);
      if (comment) {
        // Keep other people's replies when their parent is deleted.
        await db.batch([
          db.prepare('UPDATE comment SET parent=NULL WHERE parent=?').bind(id),
          db.prepare('DELETE FROM comment WHERE id=?').bind(id)
        ]);
      } else {
        const commentBodies = (await db.prepare('SELECT body_md FROM comment WHERE post=?').bind(id).all()).results || [];
        for (const c of commentBodies) for (const k of extractCommunityMediaKeys(c.body_md)) mediaKeys.add(k);
        await db.prepare('DELETE FROM post WHERE id=?').bind(id).run();
      }
      await deleteUnreferencedCommunityMedia(env, mediaKeys);
    } else {
      const md = bounded(body.body, post ? 10 : 1, 60000, 'body'),
        html = renderMarkdown(md);
      if (post) {
        const title = bounded(body.title, 3, 200, 'title'),
          category = body.categoryId ?? null;
        if (category !== null) {
          bounded(category, 1, 128, 'category');
          if (
            !(await db
              .prepare(
                "SELECT 1 FROM community_category WHERE slug=? AND hidden=0 AND (slug!='announcements' OR ?=1)"
              )
              .bind(category, Number(['mod', 'admin'].includes(actor.role)))
              .first())
          )
            fail('Category unavailable.', 400);
        }
        await db
          .prepare(
            'UPDATE post SET legacy_revision=NULL,title=?,body_md=?,body_html=?,category=coalesce(?,category),updated=? WHERE id=?'
          )
          .bind(title, md, html, category, now, id)
          .run();
      } else
        await db
          .prepare('UPDATE comment SET legacy_revision=NULL,body_md=?,body_html=?,updated=? WHERE id=?')
          .bind(md, html, now, id)
          .run();
      await deleteUnreferencedCommunityMedia(env, extractCommunityMediaKeys(row.body_md));
    }
    return { ok: true, number: post ? Number(id) : undefined };
  }
  fail('Route not found.', 404);
}

export async function handleCommunity(req, env) {
  const url = new URL(req.url),
    path = url.pathname.replace(/\/+$/, '');
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (path.startsWith('/media/')) {
      const key = url.pathname.slice(7);
      if (!key || key.startsWith('avatars/')) fail('Image not found.', 404);
      let cacheControl = 'public, max-age=31536000, immutable';
      const ws = key.match(/^workshop\/([a-z][a-z0-9]{7})\//);
      if (ws) {
        const mod = await env.DB.prepare('SELECT state,owner FROM mod WHERE id=?').bind(ws[1]).first();
        if (!mod) fail('Image not found.', 404);
        if (mod.state === 'removed') {
          return new Response('Removed.', { status: 451, headers: { 'Cache-Control': 'no-store' } });
        }
        if (mod.state === 'unpublished') {
          const viewer = await optionalPrincipal(req, env);
          if (!viewer || (viewer.id !== mod.owner && !['mod', 'admin'].includes(viewer.role))) {
            fail('Image not found.', 404);
          }
          cacheControl = 'private, no-store';
        } else {
          cacheControl = 'public, max-age=3600';
        }
      }
      const obj = await (req.method === 'HEAD' ? env.MEDIA.head(key) : env.MEDIA.get(key));
      if (!obj) fail('Image not found.', 404);
      return new Response(req.method === 'HEAD' ? null : obj.body, {
        headers: {
          'Content-Type': obj.httpMetadata?.contentType || 'application/octet-stream',
          'Cache-Control': cacheControl,
          ETag: obj.httpEtag,
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'"
        }
      });
    }
    const oldNumber = url.searchParams.get('n') || url.searchParams.get('id');
    if (['/community.html', '/community-post.html', '/community-compose.html'].includes(path)) {
      const target =
        path === '/community-compose.html'
          ? '/discussions/new' + url.search
          : path === '/community-post.html' && /^\d+$/.test(oldNumber || '')
            ? '/discussions/' + oldNumber
            : '/discussions' + (path === '/community.html' ? url.search : '');
      return Response.redirect(url.origin + target, 301);
    }
    const legacyArticle = path.match(/^\/community\/(\d+)$/);
    if (path === '/community' || path === '/community/new' || legacyArticle) {
      const target =
        path === '/community/new'
          ? '/discussions/new'
          : legacyArticle
            ? '/discussions/' + legacyArticle[1]
            : '/discussions';
      return Response.redirect(url.origin + target + url.search, 301);
    }
    if (path === '/discussions/categories' || path === '/community/categories')
      return Response.json({ categories: await categories(env.DB) });
    if (['/discussions/posts', '/discussions/search', '/community/discussions', '/community/search'].includes(path))
      return Response.json(await browse(env.DB, url.searchParams));
    const detail = path.match(/^\/(?:discussions\/posts|community\/discussions)\/(\d+)$/);
    if (detail) return Response.json(await discussion(env.DB, detail[1], url.searchParams.get('after')));
    const article = path.match(/^\/discussions\/(\d+)$/);
    if (path === '/discussions' || path === '/discussions/new' || article) {
      if (url.pathname.endsWith('/')) {
        return Response.redirect(url.origin + path + url.search, 301);
      }
      const actor = await optionalSession(req, env);
      if (article) {
        const edit = url.searchParams.get('editComment');
        const post = await discussion(
          env.DB,
          article[1],
          url.searchParams.get('after'),
          edit || url.searchParams.get('reply') || url.searchParams.get('comment'),
          actor?.id
        );
        if (edit && actor) mayEdit(actor, { author: post.thread.find((c) => c.id === edit)?.author.id });
        return renderCommunity({ url, env, actor, post });
      }
      const cats = await categories(env.DB);
      if (path === '/discussions/new') {
        let editing = null;
        if (actor && url.searchParams.has('edit')) {
          editing = await discussion(env.DB, url.searchParams.get('edit'));
          mayEdit(actor, { author: editing.author.id });
        }
        return renderCommunity({ url, env, actor, cats, compose: true, editing });
      }
      return renderCommunity({ url, env, actor, cats, list: await browse(env.DB, url.searchParams) });
    }
    fail('Route not found.', 404);
  }
  const actor = await principal(req, env, { sessionOnly: true });
  return Response.json(await mutate(req, env, path, actor));
}
