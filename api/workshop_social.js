import { principal } from './accounts.js';
import {
  accountScope, author, bounded, deleteUnreferencedCommunityMedia, extractCommunityMediaKeys,
  mayEdit, nestComments, verifyChallenge
} from './community.js';
import { renderMarkdown } from './markdown.js';
import { checkRate } from './rate.js';
import { readBody, readJsonObject, RequestError } from './request_body.js';

const PAGE = 20;
const MAX_JSON = 384 * 1024;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const AVAILABLE = "state IN ('listed','unlisted')";
const commentUrl = (slug, id) => '/workshop/' + slug + '?comment=' + id + '#comment-' + id;
function commentId(value) {
  if (typeof value !== 'string' || !UUID.test(value)) throw new RequestError('Invalid comment id.', 400);
  return value;
}
function requireListing(row) {
  if (row?.state === 'removed') throw new RequestError('Removed.', 451);
  if (!row || row.state === 'unpublished') throw new RequestError('Mod not found.', 404);
}

// Only one focus can win. Never vary anonymous cache entries by private compose state.
export function threadParams(source, actor) {
  const params = new URLSearchParams();
  for (const key of actor ? ['editComment', 'reply', 'comment'] : ['comment']) {
    if (source.has(key)) {
      params.set(key, commentId(source.get(key)));
      return params;
    }
  }
  const after = source.get('after') ?? '0';
  if (!/^\d{1,8}$/.test(after)) throw new RequestError('Invalid page.', 400);
  if (Number(after)) params.set('after', String(Number(after)));
  return params;
}

export async function workshopThread(db, mod, params, actor = null) {
  const edit = params.get('editComment'), reply = params.get('reply');
  const focus = edit || reply || params.get('comment');
  let offset = Number(params.get('after') || 0);
  if (focus) {
    const target = await db.prepare(`SELECT
        (SELECT count(*) FROM mod_comment WHERE mod=t.mod AND (created,id)<(t.created,t.id)) AS preceding
      FROM mod_comment t WHERE t.mod=? AND t.id=?`).bind(mod, focus).first();
    if (target) offset = PAGE * Math.floor(target.preceding / PAGE);
  }
  // Read counts, viewer state and the visible page in one snapshot. A vote on
  // a comment belongs only to that comment, never to its listing.
  const viewer = actor?.id ?? null;
  const [head, page] = await db.batch([
    db.prepare(`SELECT slug,state,comments,upvotes,
      EXISTS(SELECT 1 FROM mod_reaction WHERE mod=m.id AND ifnull(comment,'')='' AND author=?) AS voted
      FROM mod m WHERE id=?`).bind(viewer, mod),
    db.prepare(`SELECT c.*,a.id AS owner,a.handle,a.display,a.avatar,a.role AS owner_role,
        (SELECT count(*) FROM mod_reaction WHERE comment=c.id) AS votes,
        EXISTS(SELECT 1 FROM mod_reaction WHERE mod=c.mod AND ifnull(comment,'')=c.id AND author=?) AS voted
      FROM mod_comment c LEFT JOIN account a ON a.id=c.author
      WHERE c.mod=? AND EXISTS(SELECT 1 FROM mod WHERE id=? AND ${AVAILABLE})
      ORDER BY c.created,c.id LIMIT ? OFFSET ?`).bind(viewer, mod, mod, PAGE, offset)
  ]);
  const listing = head.results[0];
  requireListing(listing);
  if (focus) {
    const target = page.results.find(c => c.id === focus);
    if (!target || (reply && target.parent)) throw new RequestError('Comment not found.', 404);
    if (edit) mayEdit(actor, target);
  }
  const thread = page.results.map(c => ({
    id: c.id, parent: c.parent, author: author(c),
    body: c.body_md, bodyHTML: c.body_html, createdAt: c.created, updatedAt: c.updated,
    reactions: c.votes ? [{ content: 'THUMBS_UP', count: c.votes }] : [],
    url: commentUrl(listing.slug, c.id),
    ...(actor ? { viewerReacted: Boolean(c.voted) } : {})
  }));
  const more = listing.comments > offset + PAGE;
  return {
    thread, comments: nestComments(thread), commentCount: listing.comments, upvotes: listing.upvotes,
    pageInfo: {
      hasNextPage: more, endCursor: more ? String(offset + PAGE) : null,
      previous: offset ? String(Math.max(0, offset - PAGE)) : null
    },
    ...(actor ? { viewerReacted: Boolean(listing.voted), draftScope: await accountScope(actor, 'draft') } : {})
  };
}

// HTML forms use POST and a named submit intent. JSON clients use the
// actual HTTP method. Both paths share the same session, quota and writes.
export async function socialWrite(req, env, id, kind) {
  const actor = await principal(req, env, { sessionOnly: true });
  await checkRate(env, actor, kind);
  const form = req.method === 'POST' && /^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers.get('Content-Type'));
  let body, method = req.method;
  if (form) {
    const fields = new URLSearchParams(new TextDecoder().decode(await readBody(req, 600 * 1024)));
    body = Object.fromEntries(fields);
    if (kind === 'edit') {
      if (!['save', 'delete'].includes(body.intent)) throw new RequestError('Invalid comment action.', 400);
      method = body.intent === 'delete' ? 'DELETE' : 'PATCH';
    } else if (kind === 'reaction' && body.intent === 'remove') method = 'DELETE';
    else if (kind === 'comment') body.turnstile = fields.get('cf-turnstile-response');
  } else if (kind === 'edit' && method === 'DELETE') {
    await readBody(req, MAX_JSON);
  } else {
    if (kind === 'edit' && method === 'POST') throw new RequestError('Unknown Workshop route.', 404);
    body = await readJsonObject(req, MAX_JSON);
  }
  let result;
  if (kind === 'comment') result = await addComment(req, env, id, actor, body);
  else if (kind === 'edit') result = await changeComment(env, id, actor, body, method === 'DELETE');
  else result = await react(env.DB, id, actor, body, method === 'POST');
  if (form) return new Response(null, {
    status: 303, headers: { Location: result.url, 'Cache-Control': 'no-store' }
  });
  if (kind === 'reaction') delete result.url;
  return Response.json(result, {
    status: kind === 'comment' ? 201 : 200, headers: { 'Cache-Control': 'no-store' }
  });
}

async function addComment(req, env, mod, actor, body) {
  const listing = await env.DB.prepare('SELECT slug,state FROM mod WHERE id=?').bind(mod).first();
  requireListing(listing);
  const md = bounded(body.body, 1, 60000, 'body');
  const parent = body.replyToId == null ? null : commentId(body.replyToId);
  await verifyChallenge(req, env, body.turnstile, 'workshop_comment');
  const id = crypto.randomUUID(), now = new Date().toISOString();
  const saved = await env.DB.prepare(`INSERT INTO mod_comment(id,mod,parent,author,body_md,body_html,created,updated)
    SELECT ?,m.id,?,?,?,?,?,? FROM mod m WHERE m.id=? AND m.${AVAILABLE}
      AND (? IS NULL OR EXISTS(SELECT 1 FROM mod_comment WHERE id=? AND mod=m.id AND parent IS NULL))
    RETURNING id`).bind(id, parent, actor.id, md, renderMarkdown(md), now, now, mod, parent, parent).first();
  if (!saved) throw new RequestError('Mod or parent comment not found.', 404);
  return { id, url: commentUrl(listing.slug, id) };
}

async function changeComment(env, id, actor, body, deleting) {
  commentId(id);
  const db = env.DB;
  const row = await db.prepare(`SELECT c.author,c.body_md,m.slug,m.state
    FROM mod_comment c JOIN mod m ON m.id=c.mod WHERE c.id=?`).bind(id).first();
  mayEdit(actor, row);
  const moderate = deleting && ['mod', 'admin'].includes(actor.role);
  if (!moderate || row.state !== 'removed') requireListing(row);
  // Repeat the state check in the writes in case of a concurrent takedown.
  const allowed = `id=? AND mod IN (SELECT id FROM mod WHERE ${AVAILABLE}${moderate ? " OR state='removed'" : ''})`;
  if (deleting) {
    const [, result] = await db.batch([
      db.prepare(`UPDATE mod_comment SET parent=NULL WHERE parent IN (SELECT id FROM mod_comment WHERE ${allowed})`).bind(id),
      db.prepare(`DELETE FROM mod_comment WHERE ${allowed} RETURNING id`).bind(id)
    ]);
    if (!result.results.length) throw new RequestError('Comment unavailable.', 404);
  } else {
    const md = bounded(body.body, 1, 60000, 'body');
    const saved = await db.prepare(`UPDATE mod_comment SET body_md=?,body_html=?,updated=?
      WHERE ${allowed} RETURNING id`).bind(md, renderMarkdown(md), new Date().toISOString(), id).first();
    if (!saved) throw new RequestError('Comment unavailable.', 404);
  }
  await deleteUnreferencedCommunityMedia(env, extractCommunityMediaKeys(row.body_md));
  return { ok: true, url: deleting ? '/workshop/' + row.slug + '#comments' : commentUrl(row.slug, id) };
}

async function react(db, mod, actor, body, adding) {
  // Never turn a misspelled comment target into a vote on the listing.
  if (body.content !== 'THUMBS_UP' || Object.keys(body).some(k => !['content', 'commentId', 'intent'].includes(k)))
    throw new RequestError('Invalid reaction.', 400);
  const comment = body.commentId == null ? null : commentId(body.commentId);
  const target = `SELECT id FROM mod WHERE id=? AND ${AVAILABLE} AND
    (? IS NULL OR EXISTS(SELECT 1 FROM mod_comment WHERE mod=? AND id=?))`;
  const args = [mod, comment, mod, comment];
  const mutation = adding
    ? db.prepare(`INSERT INTO mod_reaction(mod,comment,author,content,created)
        SELECT id,?,?,'THUMBS_UP',? FROM (${target}) WHERE true ON CONFLICT DO NOTHING`)
        .bind(comment, actor.id, new Date().toISOString(), ...args)
    : db.prepare(`DELETE FROM mod_reaction WHERE mod IN (${target}) AND ifnull(comment,'')=? AND author=?`)
        .bind(...args, comment ?? '', actor.id);
  const [, result] = await db.batch([
    mutation,
    db.prepare(`SELECT slug,state,EXISTS(${target}) AS valid,
      CASE WHEN ? IS NULL THEN upvotes
        ELSE (SELECT count(*) FROM mod_reaction WHERE mod=? AND comment=?) END AS n
      FROM mod WHERE id=?`).bind(...args, comment, mod, comment, mod)
  ]);
  const row = result.results[0];
  requireListing(row);
  if (!row.valid) throw new RequestError('Comment not found.', 404);
  return {
    ok: true, reacted: adding, count: row.n,
    url: comment ? commentUrl(row.slug, comment) : '/workshop/' + row.slug
  };
}
