import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { escapeHtml, renderMarkdown } from '../api/markdown.js';
import {
  exportDiscussions,
  importDiscussions,
  lockDiscussions,
  migrate as migrateDiscussions
} from '../scripts/migrate_discussions.mjs';
import { migrate } from '../scripts/local_stack.mjs';
import { Miniflare } from 'miniflare';

const fixture = JSON.parse(await readFile(new URL('./community_fixture.json', import.meta.url)));
test('Markdown emits only its known tags, canonical URLs and escaped text', () => {
  const html = renderMarkdown(
    '# Lift\n\n**Switch** the *relay*.\n\n- first\n- second\n\n> quoted\n\n```\n<tag>\n```\n\n![Lift](/media/community/a/lift.png)'
  );
  for (const part of [
    '<h1>Lift</h1>',
    '<strong>Switch</strong>',
    '<em>relay</em>',
    '<ul><li>first</li><li>second</li></ul>',
    '<blockquote>quoted</blockquote>',
    '<code>&lt;tag&gt;</code>',
    'src="/media/community/a/lift.png"'
  ])
    assert.ok(html.includes(part), part);
  assert.equal(escapeHtml('\'"<>&'), '&#39;&quot;&lt;&gt;&amp;');
  for (const md of [
    '<script>plain text</script>',
    '<svg><title>test</title></svg>',
    '[link](javascript:placeholder)',
    '![image](data:text/plain,placeholder)',
    '[link](//example.com)',
    '[link](https://a.example/"style=none)',
    '[link](https://user:password@example.org)',
    '[link](/media/community/../../auth/login/github)',
    '![image](/media/community//evil.png)',
    '[link](/media/community/%2e%2e/secret)',
    '<a href=x>text</a>',
    '`<img src=x>`'
  ]) {
    const rendered = renderMarkdown(md);
    assert.doesNotMatch(rendered, /<(?:script|svg|title|a |img |iframe|style)[ >]?/i, md);
  }
  assert.ok(
    renderMarkdown('[<marker>](https://example.com/?a=1&b=2)').includes(
      'href="https://example.com/?a=1&amp;b=2">&lt;marker&gt;'
    )
  );
});
test('GraphQL exporter paginates discussions, comments, replies, labels and individual reactions', async () => {
  const post = fixture.discussions[0],
    c = post.comments[0],
    reply = c.replies[0];
  const cursors = [];
  const graph = async (query, vars) => {
    if (query.includes('viewer {')) return { viewer: { id: 'owner' } };
    let field = ['discussionCategories', 'discussions', 'labels', 'comments', 'replies', 'reactions'].find((x) =>
      query.includes(x + '(first:')
    );
    if (field === 'reactions') {
      assert.match(query, /nodes \{id content createdAt user \{id databaseId login avatarUrl\}\}/);
    }
    let values =
      field === 'discussionCategories'
        ? [post.category]
        : field === 'discussions'
          ? [post]
          : field === 'labels'
            ? post.labels
            : field === 'comments'
              ? [c]
              : field === 'replies'
                ? [reply]
                : vars.id === post.id
                  ? post.reactions
                  : vars.id === reply.id
                    ? reply.reactions
                    : [];
    const connection = {
      nodes: vars.after ? structuredClone(values) : [],
      pageInfo: { hasNextPage: !vars.after, endCursor: vars.after ? null : 'next' }
    };
    if (vars.after) cursors.push(field);
    return vars.id ? { node: { [field]: connection } } : { repository: { [field]: connection } };
  };
  const result = await exportDiscussions(graph);
  assert.deepEqual(
    new Set(cursors),
    new Set(['discussionCategories', 'discussions', 'labels', 'comments', 'replies', 'reactions'])
  );
  assert.equal(result.discussions[0].comments[0].replies[0].reactions[0].id, 'R_2');
  const mutations = [];
  await lockDiscussions(async (query, vars) => mutations.push({ query, vars }), result);
  assert.equal(mutations.length, 2);
  assert.ok(mutations[0].vars.body.includes('/community/42'));
  result.discussions[0].locked = true;
  result.discussions[0].comments.push({ body: mutations[0].vars.body, author: { id: 'owner' } });
  await lockDiscussions(async () => assert.fail('lock retry performed a duplicate mutation'), result);
});
test('D1 import is idempotent, adopts existing GitHub identity, indexes bodies and retains local edits and screenshot URLs', async () => {
  const mf = new Miniflare({
    modules: true,
    host: '127.0.0.1',
    script: 'export default {fetch() {return new Response()}}',
    d1Databases: { DB: 'snapmap-platform' },
    compatibilityDate: '2026-07-01'
  });
  try {
    await mf.ready;
    const db = await mf.getD1Database('DB');
    await migrate(db);
    await db
      .prepare("INSERT INTO account(id,handle,display,created) VALUES ('prior','existing','Player',0)")
      .run();
    await db
      .prepare("INSERT INTO identity(provider,subject,account,created) VALUES ('github','4242','prior',0)")
      .run();
    for (let i = 0; i < 2; i++)
      assert.deepEqual(await importDiscussions(db, fixture), { posts: 1, comments: 1, replies: 1, reactions: 2 });
    assert.deepEqual(await db.prepare('SELECT author,comments,reactions FROM post WHERE id=42').first(), {
      author: 'prior',
      comments: 2,
      reactions: 1
    });
    assert.equal((await db.prepare('SELECT count(*) AS n FROM account').first()).n, 2);
    assert.equal((await db.prepare('SELECT count(*) AS n FROM reaction').first()).n, 2);
    assert.equal(
      (await db.prepare("SELECT legacy_github_id,parent FROM comment WHERE id='C_2'").first()).parent,
      'C_1'
    );
    assert.equal(
      (await db.prepare("SELECT rowid FROM post_fts WHERE post_fts MATCH 'elevator'").first()).rowid,
      42
    );
    assert.equal(
      (await db.prepare("SELECT count(*) AS n FROM comment_fts WHERE comment_fts MATCH 'counterweight'").first())
        .n,
      1
    );
    const post = await db.prepare('SELECT body_md,body_html FROM post WHERE id=42').first();
    assert.match(post.body_html, /src="https:\/\/api\.snapmapplus\.com\/media\/community\/liftmaker\/old\.png"/);
    assert.equal(post.body_md, fixture.discussions[0].body);
    await db.prepare("UPDATE post SET title='Local title',legacy_revision=NULL WHERE id=42").run();
    const changed = structuredClone(fixture);
    changed.discussions[0].title = 'Later source edit';
    changed.discussions[0].updatedAt = '2027-01-01T00:00:00Z';
    await importDiscussions(db, changed);
    assert.equal((await db.prepare('SELECT title FROM post WHERE id=42').first()).title, 'Local title');
    await db.prepare('DELETE FROM post WHERE id=42').run();
    assert.equal(
      (await db.prepare("SELECT count(*) AS n FROM comment_fts WHERE comment_fts MATCH 'counterweight'").first())
        .n,
      0
    );
    assert.equal((await db.prepare('SELECT count(*) n FROM reaction').first()).n, 0);
    await importDiscussions(db, changed);
    assert.equal((await db.prepare('SELECT count(*) n FROM post').first()).n, 0);
    assert.equal((await db.prepare('SELECT count(*) n FROM comment').first()).n, 0);
  } finally {
    await mf.dispose();
  }
});
test('fixture dry run makes no writes and refuses remote locking', async () => {
  const file = new URL('./community_fixture.json', import.meta.url);
  const { fileURLToPath } = await import('node:url');
  const args = ['--fixture', fileURLToPath(file)];
  assert.deepEqual(await migrateDiscussions([...args, '--dry-run'], { db: { batch: () => assert.fail() } }), {
    posts: 1,
    comments: 1,
    replies: 1,
    reactions: 2
  });
  await assert.rejects(migrateDiscussions([...args, '--lock-discussions']), /local only/);
});
