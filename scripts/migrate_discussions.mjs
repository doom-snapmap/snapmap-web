import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { renderMarkdown } from '../api/markdown.js';

const actorFields = 'login avatarUrl ... on Node {id} ... on User {databaseId}';
const commentFields = 'id body createdAt updatedAt isAnswer author {' + actorFields + '}';
const categoryFields = 'slug name isAnswerable';
const postFields =
  'id number title body locked createdAt updatedAt answerChosenAt category {' +
  categoryFields +
  '} author {' +
  actorFields +
  '}';
const reactionFields = 'id content createdAt user {id databaseId login avatarUrl}';
const pageInfo = 'pageInfo {hasNextPage endCursor}';
const graphUrl = 'https://api.github.com/graphql';

async function* pages(query) {
  let after = null;
  const seen = new Set();
  do {
    const page = await query(after);
    if (!page || !Array.isArray(page.nodes) || !page.pageInfo) throw Error('Incomplete GitHub connection.');
    for (const node of page.nodes) {
      if (!node) throw Error('Missing GitHub node.');
      yield node;
    }
    if (!page.pageInfo.hasNextPage) return;
    after = page.pageInfo.endCursor;
    if (!after || seen.has(after)) throw Error('GitHub cursor failed to advance.');
    seen.add(after);
  } while (true);
}
async function collect(iterable) {
  const out = [];
  for await (const row of iterable) out.push(row);
  return out;
}

export async function exportDiscussions(graph) {
  const who = await graph('query {viewer {id}}', {});
  const root = (field, fields) =>
    pages(async (after) => {
      const result = await graph(
        'query($after:String){repository(owner:"doom-snapmap",name:"snapmap-web"){' +
          field +
          '(first:50,after:$after){nodes {' +
          fields +
          '} ' +
          pageInfo +
          '}}}',
        { after }
      );
      return result.repository[field];
    });
  const children = (id, type, field, fields) =>
    collect(
      pages(async (after) => {
        const result = await graph(
          'query($id:ID!,$after:String){node(id:$id){... on ' +
            type +
            '{' +
            field +
            '(first:100,after:$after){nodes {' +
            fields +
            '} ' +
            pageInfo +
            '}}}}',
          { id, after }
        );
        return result.node[field];
      })
    );
  const comments = async (id, type, field) => {
    const items = await children(id, type, field, commentFields);
    for (const comment of items) {
      comment.reactions = await children(comment.id, 'DiscussionComment', 'reactions', reactionFields);
      comment.replies = field === 'comments' ? await comments(comment.id, 'DiscussionComment', 'replies') : [];
    }
    return items;
  };
  const categories = await collect(root('discussionCategories', categoryFields));
  const discussions = [];
  for await (const post of root('discussions', postFields)) {
    post.labels = await children(post.id, 'Discussion', 'labels', 'name color');
    post.reactions = await children(post.id, 'Discussion', 'reactions', reactionFields);
    post.comments = await comments(post.id, 'Discussion', 'comments');
    discussions.push(post);
  }
  return { version: 1, viewer: who.viewer.id, categories, discussions };
}

function timestamp(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw Error('Invalid export timestamp.');
  return date.toISOString();
}
function banner(number) {
  return (
    'This discussion has moved to https://www.snapmapplus.com/community/' +
    number +
    '. Continue the conversation there.'
  );
}
function isBanner(comment, post, viewer) {
  return viewer && comment.author?.id === viewer && comment.body === banner(post.number);
}

function buildImport(snapshot) {
  if (snapshot?.version !== 1 || !Array.isArray(snapshot.discussions))
    throw Error('Expected a version 1 Discussions export.');
  const batches = [],
    actors = new Map();
  const counts = { posts: 0, comments: 0, replies: 0, reactions: 0 };
  const q = (sql, ...params) => ({ sql, params });
  function ensureActor(author, when) {
    if (!author) return { sql: 'NULL', params: [] };
    const subject =
      author.databaseId === null || author.databaseId === undefined ? null : String(author.databaseId);
    if (subject !== null && !/^[1-9]\d*$/.test(subject)) throw Error('Invalid GitHub user id.');
    const key = subject ? 'github:' + subject : 'legacy:' + String(author.id || '');
    if (!subject && !author.id) throw Error('Missing GitHub actor id.');
    if (!actors.has(key)) {
      const at = Math.floor(Date.parse(timestamp(when)) / 1000);
      // A neutral random username, as for any new account: it never names the sign-in provider.
      const handle = 'user-' + randomBytes(5).toString('hex');
      const idArgs = subject ? ['github', subject] : [];
      const check = subject ? ' WHERE NOT EXISTS (SELECT 1 FROM identity WHERE provider=? AND subject=?)' : '';
      const batch = [
        q(
          'INSERT INTO account(id,handle,display,avatar,created) SELECT ?,?,?,?,?' +
            check +
            ' ON CONFLICT(id) DO NOTHING',
          key,
          handle,
          String(author.login || 'Deleted user'),
          String(author.avatarUrl || ''),
          at,
          ...idArgs
        )
      ];
      if (subject)
        batch.push(
          q(
            'INSERT INTO identity(provider,subject,account,created) VALUES (?,?,?,?) ON CONFLICT(provider,subject) DO NOTHING',
            'github',
            subject,
            key,
            at
          )
        );
      actors.set(key, batch);
    }
    return subject
      ? { sql: "(SELECT account FROM identity WHERE provider='github' AND subject=?)", params: [subject] }
      : { sql: '?', params: [key] };
  }
  const categories = new Map((snapshot.categories || []).map((c) => [c.slug, c]));
  for (const post of snapshot.discussions) categories.set(post.category.slug, post.category);
  for (const c of categories.values()) {
    batches.push([
      q(
        `INSERT INTO community_category(slug,name,answerable,hidden) VALUES (?,?,?,?)
      ON CONFLICT(slug) DO UPDATE SET name=excluded.name,answerable=excluded.answerable`,
        c.slug,
        c.name,
        Number(Boolean(c.isAnswerable)),
        Number(['ideas', 'show-and-tell', 'polls'].includes(c.slug))
      )
    ]);
  }
  function reactions(rows, post, comment) {
    for (const r of rows) {
      const owner = ensureActor(r.user, r.createdAt);
      batches.push([
        q(
          'INSERT INTO reaction(legacy_github_id,post,comment,author,content,created) SELECT ?,?,?,' +
            owner.sql +
            ',?,? WHERE EXISTS (SELECT 1 FROM post WHERE id=?) AND (? IS NULL OR EXISTS (SELECT 1 FROM comment WHERE id=?)) ON CONFLICT DO NOTHING',
          r.id,
          post,
          comment,
          ...owner.params,
          r.content,
          timestamp(r.createdAt),
          post,
          comment,
          comment
        )
      ]);
      counts.reactions++;
    }
  }
  function comments(rows, post, parent) {
    for (const c of rows) {
      if (isBanner(c, post, snapshot.viewer)) continue;
      const owner = ensureActor(c.author, c.createdAt),
        updated = timestamp(c.updatedAt || c.createdAt);
      batches.push([
        q(
          'INSERT INTO comment(id,legacy_github_id,post,parent,author,body_md,body_html,is_answer,created,updated,legacy_revision) SELECT ?,?,?,(SELECT id FROM comment WHERE id=?),' +
            owner.sql +
            ',?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM community_legacy_deletion WHERE legacy_github_id=?) AND EXISTS (SELECT 1 FROM post WHERE id=?) ON CONFLICT(legacy_github_id) DO UPDATE SET body_md=excluded.body_md,body_html=excluded.body_html,is_answer=excluded.is_answer,' +
            'updated=excluded.updated,legacy_revision=excluded.legacy_revision WHERE excluded.legacy_revision>comment.legacy_revision',
          c.id,
          c.id,
          post.number,
          parent,
          ...owner.params,
          c.body,
          renderMarkdown(c.body),
          Number(Boolean(c.isAnswer)),
          timestamp(c.createdAt),
          updated,
          updated,
          c.id,
          post.number
        )
      ]);
      counts[parent ? 'replies' : 'comments']++;
      reactions(c.reactions, post.number, c.id);
      comments(c.replies, post, c.id);
    }
  }
  for (const p of snapshot.discussions) {
    if (!Number.isSafeInteger(p.number) || p.number <= 0 || !p.id) throw Error('Invalid legacy discussion id.');
    const owner = ensureActor(p.author, p.createdAt),
      updated = timestamp(p.updatedAt || p.createdAt);
    batches.push([
      q(
        'INSERT INTO post(id,legacy_github_id,author,category,title,body_md,body_html,labels,answered,created,updated,legacy_revision) SELECT ?,?,' +
          owner.sql +
          ',?,?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM community_legacy_deletion WHERE legacy_github_id=?) ON CONFLICT(legacy_github_id) DO UPDATE SET title=excluded.title,body_md=excluded.body_md,body_html=excluded.body_html,' +
          'category=excluded.category,labels=excluded.labels,answered=excluded.answered,updated=max(post.updated,excluded.updated),legacy_revision=excluded.legacy_revision ' +
          'WHERE excluded.legacy_revision>post.legacy_revision',
        p.number,
        p.id,
        ...owner.params,
        p.category.slug,
        p.title,
        p.body,
        renderMarkdown(p.body),
        JSON.stringify(p.labels || []),
        Number(Boolean(p.answerChosenAt)),
        timestamp(p.createdAt),
        updated,
        updated,
        p.id
      )
    ]);
    counts.posts++;
    reactions(p.reactions, p.number, null);
    comments(p.comments, p, null);
  }
  return { batches: [...actors.values(), ...batches], counts };
}

export async function importDiscussions(db, snapshot) {
  const { batches, counts } = buildImport(snapshot);
  let chunk = [],
    bytes = 0;
  for (const group of batches) {
    const length = Buffer.byteLength(JSON.stringify(group));
    if (chunk.length && (bytes + length > 1024 * 1024 || chunk.length + group.length > 128)) {
      await db.batch(chunk.map(({ sql, params }) => db.prepare(sql).bind(...params)));
      chunk = [];
      bytes = 0;
    }
    chunk.push(...group);
    bytes += length;
  }
  if (chunk.length) await db.batch(chunk.map(({ sql, params }) => db.prepare(sql).bind(...params)));
  return counts;
}

export async function lockDiscussions(graph, snapshot) {
  for (const p of snapshot.discussions) {
    if (!p.comments.some((c) => isBanner(c, p, snapshot.viewer))) {
      await graph(
        'mutation($id:ID!,$body:String!){addDiscussionComment(input:{discussionId:$id,body:$body}){comment{id}}}',
        { id: p.id, body: banner(p.number) }
      );
    }
    if (!p.locked)
      await graph('mutation($id:ID!){lockLockable(input:{lockableId:$id}){lockedRecord{locked}}}', { id: p.id });
  }
}

function githubGraph(token) {
  if (!token) throw Error('Set GITHUB_TOKEN or pass --github-token.');
  return async (query, variables) => {
    const res = await fetch(graphUrl, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'User-Agent': 'snapmap-discussions-migration',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ query, variables })
    });
    if (!res.ok) throw Error('GitHub returned HTTP ' + res.status);
    const data = await res.json();
    if (data.errors || !data.data)
      throw Error(data.errors?.map((e) => e.message).join('; ') || 'GitHub returned no data.');
    return data.data;
  };
}
function remoteDB() {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_DATABASE_ID: db, CLOUDFLARE_API_TOKEN: token } = process.env;
  if (!/^[a-f0-9]{32}$/i.test(account || '') || !/^[a-f0-9-]{36}$/i.test(db || '') || !token)
    throw Error('Set CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_DATABASE_ID and CLOUDFLARE_API_TOKEN.');
  return {
    prepare(sql) {
      return { bind: (...params) => ({ sql, params }) };
    },
    async batch(batch) {
      const res = await fetch(
        'https://api.cloudflare.com/client/v4/accounts/' + account + '/d1/database/' + db + '/query',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          body: JSON.stringify({ batch })
        }
      );
      const data = await res.json();
      if (!res.ok || !data.success || data.result?.length !== batch.length || data.result.some((r) => !r.success))
        throw Error('D1 import failed: ' + JSON.stringify(data.errors));
    }
  };
}
export async function migrate(argv, options = {}) {
  const { values } = parseArgs({
    args: argv,
    options: {
      fixture: { type: 'string' },
      'github-token': { type: 'string' },
      'dry-run': { type: 'boolean' },
      'lock-discussions': { type: 'boolean' },
      remote: { type: 'boolean' },
      'state-dir': { type: 'string' }
    }
  });
  if (values.fixture && (values.remote || values['lock-discussions'])) throw Error('Fixture mode is local only.');
  if (values['lock-discussions'] && !values.remote) throw Error('--lock-discussions requires --remote.');
  const graph = values.fixture ? null : githubGraph(values['github-token'] || process.env.GITHUB_TOKEN);
  let snapshot = values.fixture
    ? JSON.parse(await readFile(resolve(values.fixture), 'utf8'))
    : await exportDiscussions(graph);
  if (values['dry-run']) return buildImport(snapshot).counts;
  let db = options.db,
    proxy;
  try {
    if (!db && values.remote) db = remoteDB();
    if (!db) {
      const { Miniflare } = await import('miniflare');
      const { migrate: applySchema } = await import('./local_stack.mjs');
      const root = fileURLToPath(new URL('../', import.meta.url));
      const state = resolve(values['state-dir'] || resolve(root, 'build/standby'));
      proxy = new Miniflare({
        name: 'snapmap-platform-local',
        host: '127.0.0.1',
        modules: true,
        script: 'export default { fetch() { return new Response(null,{status:404}); } }',
        compatibilityDate: '2026-07-01',
        d1Databases: { DB: 'snapmap-platform' },
        d1Persist: resolve(state, 'd1')
      });
      await proxy.ready;
      db = await proxy.getD1Database('DB');
      await applySchema(db);
    }
    let counts = await importDiscussions(db, snapshot);
    if (values['lock-discussions']) {
      // Refetch after locking to import activity arriving during the initial copy.
      do {
        await lockDiscussions(graph, snapshot);
        snapshot = await exportDiscussions(graph);
        counts = await importDiscussions(db, snapshot);
      } while (
        snapshot.discussions.some((p) => !p.locked || !p.comments.some((c) => isBanner(c, p, snapshot.viewer)))
      );
    }
    return counts;
  } finally {
    if (proxy) await proxy.dispose();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  migrate(process.argv.slice(2))
    .then((counts) => console.log(JSON.stringify(counts)))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
