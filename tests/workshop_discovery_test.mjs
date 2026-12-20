import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { workshopPage } from '../api/workshop_pages.js';
import { startLocalStack } from '../scripts/local_stack.mjs';
import { key, makeUnit, signedHeaders, uploadUnit } from './workshop_client.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const pager = (html) => html.match(/<nav class="wk-pagination".*?<\/nav>/)?.[0] || '';
const cards = (html) => (html.match(/class="wk-card"/g) || []).length;

test('numbered picker stays bounded and accessible across fifty pages', async () => {
  const url = new URL('https://example.com/workshop');
  for (let page = 1; page <= 50; page++) {
    const data = { mods: [], tags: [], page, total_pages: 50, total: 600, per_page: 12 };
    const nav = pager(await workshopPage(url, null, data, null).text());
    assert.match(nav, /aria-label="Pagination"/);
    assert.ok((nav.match(/aria-label="Page |&hellip;/g) || []).length <= 7);
    assert.ok(nav.includes('aria-current="page">' + page + '</span>'));
    for (const n of new Set([1, 50, Math.max(1, page - 1), Math.min(page + 1, 50)]))
      assert.ok(nav.includes('aria-label="Page ' + n + '"'));
  }
});

test('Workshop release metadata, search, category filters and page links', async (t) => {
  const parent = path.join(root, 'build', 'discovery');
  await mkdir(parent, { recursive: true });
  const stateDir = await mkdtemp(path.join(parent, 'run-'));
  const stack = await startLocalStack({ port: 0, stateDir });
  t.after(async () => {
    await stack.close();
    if (path.dirname(stateDir) === parent) await rm(stateDir, { recursive: true, force: true });
  });
  const { db, url } = stack;
  const author = key();
  await db.prepare("INSERT INTO account(id,handle,display,created) VALUES('author','author','Author',1)").run();
  await db.prepare("INSERT INTO device(key,account,name,linked,last_seen) VALUES(?,'author','PC',1,1)").bind(author.pub).run();
  const get = (p, init) => fetch(url + p, init);
  const read = async (p) => {
    const res = await get(p);
    assert.equal(res.status, 200, p);
    return p.startsWith('/workshop/mods') ? res.json() : res.text();
  };
  const send = async (method, path, input, status) => {
    const body = JSON.stringify(input);
    const res = await get(path, { method, body, headers: signedHeaders(author, method, path, body) });
    const text = await res.text();
    assert.equal(res.status, status, text);
    return JSON.parse(text);
  };
  const id = 'starpack';
  const base = '/workshop/mods/' + id;
  const upload = async (mod) => {
    const unit = makeUnit({ 'entities/star.decl': 'Star' }, { kind: 'release', name: id, mod });
    await uploadUnit(get, author, unit);
    return unit.hash;
  };
  const check = async (name, summary, tags, seq) => {
    const m = await read(base);
    assert.deepEqual([m.name, m.summary, m.tags, m.head_seq], [name, summary, tags, seq]);
  };

  await t.test('filter dropdown exposes only canonical tags with checkmarks and no pager when empty', async () => {
    const html = await read('/workshop');
    const menu = html.match(/<details class="wk-filter"[\s\S]*?<\/details>/)?.[0] || '';
    assert.ok(menu.includes('All tags'), 'All tags option present');
    for (const [val, label] of [
      ['demons', 'Demons'], ['weapons', 'Weapons'], ['props', 'Props'], ['modules', 'Modules'],
      ['gameplay', 'Gameplay'], ['fx', 'FX'], ['audio', 'Audio'], ['campaign', 'Campaign'], ['editor', 'Editor']
    ]) {
      assert.ok(menu.includes('name="tag" value="' + val + '"'), val);
      assert.ok(menu.includes('>' + label + '</span>'), label);
    }
    assert.ok(menu.includes('class="wk-filter-check"'), 'checkmark icon present');
    assert.doesNotMatch(html, /wk-pagination|wk-tagrow|wk-chip-n|datalist|wk-tagfield/);
    assert.match(html, /class="st-btn st-btn-primary wk-submit" type="submit">Search<\/button>/);
    assert.doesNotMatch(html.match(/class="st-page-head".*?<form/)[0], /st-meta|subscriptions|\d+ mods/);
  });

  await t.test('explicit metadata wins on initial publish, new head and same head, including FTS', async () => {
    const publish = (body, status = 201) => send('POST', base + '/releases', body, status);
    const first = await upload({ name: 'Old', description: 'Old summary', tags: ['old'] });
    const initial = { unit: first, name: '  Stars ', summary: ' Night sky ', tags: [' Props ', 'STARS', 'props'] };
    assert.equal((await publish(initial)).seq, 1);
    await check('Stars', 'Night sky', ['props', 'stars'], 1);
    const unit = await upload({ name: 'Default', description: 'Fallback', tags: ['fallback'] });
    await publish({ unit, name: 'Moon', summary: 'Night', tags: [' Lunar ', 'fx'] });
    await check('Moon', 'Night', ['fx', 'lunar'], 2);
    assert.equal((await read('/workshop/mods?q=lunar')).mods.length, 1);
    const edit = { unit, name: 'Sun', summary: 'Day', tags: ['sunrise', ' FX ', 'fx'] };
    const saved = await publish(edit, 200);
    assert.equal(saved.listing_updated, true);
    assert.equal(saved.seq, 2);
    assert.equal(saved.unit, unit);
    await check('Sun', 'Day', ['fx', 'sunrise'], 2);
    assert.equal((await read('/workshop/mods?q=lunar')).mods.length, 0);
    assert.equal((await read('/workshop/mods?q=sunrise')).mods[0].id, id);
    assert.equal((await publish(edit, 200)).listing_updated, undefined);
    await publish({ unit, summary: '', tags: [] }, 200);
    await publish({ unit }, 200);
    await check('Sun', '', [], 2);
    for (const tags of [null, 'fx', [''], ['   '], ['x'.repeat(41)], [2], Array(13).fill('a')]) {
      await publish({ unit, tags }, 400);
      await send('PATCH', base, { tags }, 400);
    }
    for (const bad of [{ name: ' ' }, { name: 'x'.repeat(101) }, { summary: null }, { summary: 's'.repeat(501) }])
      await publish({ unit, ...bad }, 400);
    await check('Sun', '', [], 2);
  });

  await t.test('body-ID routes use safe manifest defaults and keep absent fields', async () => {
    const unit = await upload({ name: 'Nova', description: 'Bright', tags: [' Flares ', 1, ' ', 'flares', 'x'.repeat(41), 'FX'] });
    await send('POST', '/workshop/releases', { id, unit }, 201);
    await check('Nova', 'Bright', ['flares', 'fx'], 3);
    await send('POST', '/workshop/publish', { id, unit: await upload({}), name: 'Aurora' }, 201);
    await check('Aurora', 'Bright', ['flares', 'fx'], 4);
    await send('PATCH', base, { tags: ['  flares', 'Flares', 'FX'] }, 200);
    const single = await read('/workshop?tag=flares');
    assert.equal(cards(single), 1);
    assert.equal(pager(single), '');
    assert.match(single, /<span>1 mod<\/span>/);
  });

  await t.test('initial manifest fallback clips text, skips invalid tags and caps the valid set', async () => {
    const name = 'z'.repeat(101);
    const description = 's'.repeat(501);
    const valid = Array.from({ length: 13 }, (_, i) => 'tag-' + i);
    const mod = { name, description, tags: [false, ' ', ' TAG-0 ', ...valid] };
    const unit = makeUnit({ 'entities/lamp.decl': 'Lamp' }, { kind: 'release', name: 'lamppack', mod });
    await uploadUnit(get, author, unit);
    await send('POST', '/workshop/mods/lamppack/releases', { unit: unit.hash }, 201);
    const listing = await read('/workshop/mods/lamppack');
    assert.equal(listing.name, name.slice(0, 100));
    assert.equal(listing.summary, description.slice(0, 500));
    assert.deepEqual(listing.tags, valid.slice(0, 12).sort());
    await send('PATCH', '/workshop/mods/lamppack', { state: 'unlisted' }, 200);
  });

  await db.prepare(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<140)
    INSERT INTO mod(id,owner,slug,name,summary,tags,state,created,updated,subscribers)
    SELECT printf('m%07d',n),'author','pack-'||n,
      CASE WHEN n>130 AND n<140 THEN 'Other' ELSE 'Cosmic' END || ' ' || n, '',
      CASE WHEN n BETWEEN 111 AND 120 THEN '["props"]' WHEN n BETWEEN 121 AND 130 THEN '["fx"]' ELSE '["fx","props"]' END,
      CASE WHEN n=140 THEN 'unlisted' ELSE 'listed' END,n,n,n FROM seq`).run();
  const filter = 'q=cosmic&tag=props&tag=fx&sort=subscribers';
  await t.test('API combines repeated and comma tags, keeps cursor size, and clamps numbered pages', async () => {
    const list = (query) => read('/workshop/mods?' + query);
    const first = await list(filter);
    assert.deepEqual(Object.keys(first).sort(), ['cursor', 'mods']);
    assert.equal(first.mods.length, 24);
    assert.equal(first.mods[0].slug, 'pack-110');
    const second = await list(filter + '&cursor=' + encodeURIComponent(first.cursor));
    assert.equal(second.mods.length, 24);
    assert.equal(second.mods[0].slug, 'pack-86');
    assert.deepEqual((await list(filter + '&page=2')).mods, second.mods);
    const last = await list('q=cosmic&tag=Props,,%20FX&tag=&tag=props&per_page=12&page=999');
    assert.deepEqual([last.page, last.total, last.total_pages, last.mods.length], [10, 110, 10, 2]);
    assert.equal(last.cursor, null);
    assert.equal((await list('q=cosmic&tag=props&page=0')).total, 120);
    assert.equal((await list('q=!!!&page=2')).total, 0);
    assert.equal((await get('/workshop/mods?cursor=bad')).status, 400);
  });

  await t.test('SSR uses exact totals, hides custom tags from Filter menu, and shows title date and footer author', async () => {
    const single = await read('/workshop?q=cosmic&tag=props');
    assert.match(single, /Showing 1-12 of 120 mods/);
    assert.match(single, /value="relevance" selected>Best match/);
    assert.match(single, /class="wk-filter-btn is-active"/);
    assert.match(single, /id="ws-filter-count">1<\/span>/);
    assert.match(single, /class="wk-card-head"><h2 class="wk-card-title">[\s\S]*?<\/h2><span class="wk-card-date">/);
    assert.match(single, /class="wk-card-author" title="Author">/);
    const first = await read('/workshop?' + filter + '&page=1');
    assert.equal(cards(first), 12);
    assert.match(first, /Showing 1-12 of 110 mods/);
    assert.match(first, /href="\/workshop\/pack-110"/);
    assert.match(first, /id="ws-filter-count">2<\/span>/);
    assert.match(first, /value="props" checked[\s\S]*?value="fx" checked|value="fx" checked[\s\S]*?value="props" checked/);
    assert.match(first, /href="\/workshop\?sort=subscribers">Clear filters/);
    assert.match(pager(first), /aria-label="Previous page" aria-disabled="true"/);
    assert.match(pager(first), /aria-current="page">1<.*&hellip;.*>10</);
    const prefix = 'href="/workshop?' + filter.replaceAll('&', '&amp;') + '&amp;page=';
    assert.ok(pager(first).includes(prefix + '2" aria-label="Next page"'));
    const second = await read('/workshop?' + filter + '&page=2');
    assert.match(second, /Showing 13-24 of 110 mods/);
    assert.match(second, /href="\/workshop\/pack-98"/);
    assert.ok(pager(second).includes(prefix + '1" aria-label="Previous page"'));
    assert.ok(pager(second).includes(prefix + '3" aria-label="Next page"'));
    const middle = await read('/workshop?q=cosmic&tag=props,fx&sort=subscribers&page=5');
    assert.match(pager(middle), /&hellip;.*>4<.*aria-current="page">5<.*>6<.*&hellip;/);
    const last = await read('/workshop?' + filter + '&page=999');
    assert.match(last, /Showing 109-110 of 110 mods/);
    assert.equal(cards(last), 2);
    assert.match(pager(last), /aria-label="Next page" aria-disabled="true"/);
    const custom = await read('/workshop?tag=Rare%26New&sort=newest&page=-1');
    const customMenu = custom.match(/<details class="wk-filter"[\s\S]*?<\/details>/)?.[0] || '';
    assert.ok(!customMenu.toLowerCase().includes('rare'), 'custom tag excluded from Filter dropdown');
    assert.match(custom, /data-custom-tag value="rare&amp;new"/);
    assert.match(custom, /No mods match/);
    assert.equal(pager(custom), '');
  });

  await t.test('search bar matches author names, handles, custom tags, descriptions, mod names, and ranks relevance', async () => {
    await db.prepare("INSERT INTO account(id,handle,display,created) VALUES('m2','stonyfever','StonyFever57649',2)").run();
    await db.prepare(`INSERT INTO mod(id,owner,slug,name,summary,body_md,tags,state,head_seq,created,updated,subscribers,upvotes)
      VALUES
      ('bosspack','m2','campaign-boss-demons','Campaign Boss Demons','Build arenas for the Cyberdemon and Hell Guards.','Full boss guide.','["demons","hellguard-custom"]','listed',1,200,200,5,3),
      ('readmepk','author','arena-notes','Arena Notes','General layout tips.','Mentions Cyberdemon once deep in the README body.','["editor"]','listed',1,250,250,50,20)`).run();

    // Search by author display name and handle
    const byDisplay = await read('/workshop/mods?q=StonyFever57649');
    assert.equal(byDisplay.mods.length, 1);
    assert.equal(byDisplay.mods[0].id, 'bosspack');
    assert.equal(byDisplay.mods[0].author.display, 'StonyFever57649');
    assert.equal(Object.prototype.hasOwnProperty.call(byDisplay.mods[0].author, 'id'), false);

    const byHandleAndWord = await read('/workshop/mods?q=@stonyfever+hell+guards');
    assert.equal(byHandleAndWord.mods.length, 1);
    assert.equal(byHandleAndWord.mods[0].id, 'bosspack');

    // Search by custom tag not shown in the Filter dropdown
    const byCustomTag = await read('/workshop/mods?q=hellguard-custom');
    assert.equal(byCustomTag.mods.length, 1);
    assert.equal(byCustomTag.mods[0].id, 'bosspack');

    // Relevance ranking: summary/title match on "Cyberdemon" outranks newer, higher-vote README-only mention
    const webRelHtml = await read('/workshop?q=Cyberdemon');
    const orderInHtml = [...webRelHtml.matchAll(/class="wk-card-link" href="\/workshop\/([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(orderInHtml.slice(0, 2), ['campaign-boss-demons', 'arena-notes']);
    const menuInRel = webRelHtml.match(/<details class="wk-filter"[\s\S]*?<\/details>/)?.[0] || '';
    assert.ok(!menuInRel.includes('hellguard-custom'), 'published custom tag still excluded from Filter dropdown');

    await db.prepare("DELETE FROM mod WHERE id IN ('bosspack','readmepk')").run();
  });

  await t.test('rating and comment sorts combine with FTS, tags and every numbered and cursor page, including ties', async () => {
    await db.prepare(`UPDATE mod SET upvotes=created%5, comments=created%3,
      subscribers=created%4, updated=created%2 WHERE id GLOB 'm[0-9]*'`).run();
    const query = 'q=cosmic&tag=props&tag=fx';
    const list = (sort, extra = '') => read('/workshop/mods?' + query + '&sort=' + sort + extra);
    const matches = Array.from({ length: 110 }, (_, i) => i + 1);
    for (const [sort, score] of Object.entries({
      rated: n => n % 5, top: n => n % 5, comments: n => n % 3,
      subscribers: n => n % 4, updated: n => n % 2, newest: n => n
    })) {
      const expected = [...matches].sort((a, b) => score(b) - score(a) || a - b);
      let cursor, page = 1;
      const seen = [];
      do {
        const nextSort = sort === 'top' && cursor ? 'rated' : sort;
        const data = await list(nextSort, cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
        const numbered = await list(sort, '&page=' + page++);
        assert.equal(numbered.total, matches.length);
        assert.deepEqual(data.mods, numbered.mods);
        for (const m of data.mods) {
          assert.equal(m.upvotes, m.created % 5);
          assert.equal(m.comments, m.created % 3);
          seen.push(m.created);
        }
        cursor = data.cursor;
        assert.ok(page <= 12);
      } while (cursor);
      assert.deepEqual(seen, expected, sort);
    }
    const cursor = encodeURIComponent((await list('rated')).cursor);
    assert.deepEqual((await list('top', '&cursor=' + cursor)).mods, (await list('rated', '&page=2')).mods);
    assert.equal((await get('/workshop/mods?sort=comments&cursor=' + cursor)).status, 400);
    const html = await read('/workshop?' + query + '&sort=top');
    assert.match(html, /value="rated" selected>Most rated/);
    assert.match(html, /value="comments">Most discussed/);
    assert.doesNotMatch(html, /wk-rated|name="rated"/);
    assert.match(html, /href="\/workshop\?sort=rated">Clear filters/);
    assert.match(html, /id="ws-filter-count">2<\/span>/);
    assert.match(html, /class="wk-filter-cb" type="checkbox" name="tag" value="props" checked/);
    assert.match(html, /class="wk-filter-cb" type="checkbox" name="tag" value="fx" checked/);
    assert.match(pager(html), /sort=rated&amp;page=2/);
    assert.match(html, /title="Ratings".*title="Comments".*title="Subscribers".*wk-card-author/);
  });
});
