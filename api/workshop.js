import { principal, optionalSession, optionalPrincipal } from './accounts.js';
import { renderMarkdown } from './markdown.js';
import { readBody, readJsonObject, RequestError } from './request_body.js';
import { authOf, verifyBody } from './mods_publisher.js';
import { checkRate } from './rate.js';
import { deleteUnreferencedCommunityMedia, extractCommunityMediaKeys } from './community.js';
import { socialWrite, threadParams, workshopThread } from './workshop_social.js';
import { readWorkshopManifest, replaceWorkshopClaim, setWorkshopBlockedBlobs } from './mods_store.js';
import { workshopPage, mediaUrl, WORKSHOP_TAGS } from './workshop_pages.js';

const ID = /^[a-z][a-z0-9]{7}$/;
const SHA = /^[a-f0-9]{64}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const GIB = 1024 ** 3;
const CAPS = { release: 4 * GIB, mod: 10 * GIB, account: 50 * GIB };
const WEB_PAGE_SIZE = 12;
const API_PAGE_SIZE = 24;
const MAX_TAGS = 12;
const MAX_MEDIA = 8;
const MAX_MEDIA_BYTES = 4 * 1024 * 1024;
const MEDIA_FILE = /^[0-9a-f]{32}\.(png|jpg|webp)$/;
const MEDIA_TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
const RAW_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/octet-stream']);
const MEDIA_REDIRECT_ERRORS = new Set(['media_type', 'media_size', 'media_limit', 'rate']);
const NOTICE_CODE = /^[a-z_]{1,40}$/;
const hex = (bytes) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((n) => n.toString(16).padStart(2, '0')).join('');
const go = (location) => new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store' } });
const body = (req) => readJsonObject(req, 96 * 1024);
const stmt = (db, sql, ...args) => db.prepare(sql).bind(...args);
const first = (db, sql, ...args) => stmt(db, sql, ...args).first();
const rows = async (db, sql, ...args) => (await stmt(db, sql, ...args).all()).results;
const json = (obj, status = 200) => Response.json(obj, { status, headers: { 'Cache-Control': 'no-store' } });
function fail(error, status, detail = {}) {
  throw json({ error, ...detail }, status);
}
function quota(scope) {
  fail('quota', 403, { scope, limit: CAPS[scope], caps: CAPS });
}
function string(value, limit, allowEmpty = true) {
  if (typeof value !== 'string' || value.length > limit || (!allowEmpty && !value.trim()))
    fail('Invalid text field.', 400);
  return value.trim();
}
function normalizeTags(raw, fromManifest = false) {
  if (!Array.isArray(raw) || (!fromManifest && raw.length > MAX_TAGS)) fail('Provide up to twelve tags.', 400);
  const tags = new Set();
  for (const value of raw) {
    const tag = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (!tag || tag.length > 40) {
      if (fromManifest) continue;
      fail('Each tag must be between 1 and 40 characters.', 400);
    }
    tags.add(tag);
    if (tags.size === MAX_TAGS) break;
  }
  return JSON.stringify([...tags].sort());
}
function requiredId(id) {
  if (typeof id !== 'string' || !ID.test(id)) fail('Invalid mod id.', 400);
  return id;
}
function summarize(r) {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    summary: r.summary,
    tags: JSON.parse(r.tags),
    state: r.state,
    head_seq: r.head_seq,
    subscribers: r.subscribers,
    upvotes: r.upvotes ?? 0,
    comments: r.comments ?? 0,
    created: r.created,
    updated: r.updated,
    ...(r.removed_reason ? { reason: r.removed_reason } : {})
  };
}
async function releaseRow(db, r) {
  if (SECTIONS.some((field) => r[field] === '')) {
    const parts = await rows(db, 'SELECT field,value FROM release_section WHERE mod=? AND seq=? ORDER BY field,part', r.mod, r.seq);
    for (const { field, value } of parts) r[field] += value;
  }
  return {
    ...r,
    roots: JSON.parse(r.roots),
    removed_roots: JSON.parse(r.removed_roots),
    changed_roots: JSON.parse(r.changed_roots),
    requires: JSON.parse(r.requires)
  };
}
const SECTION_CHARS = 48 * 1024;
const SECTIONS = ['roots', 'changed_roots', 'removed_roots', 'requires'];
function releaseSections(db, id, seq, values) {
  const inline = {},
    overflow = [];
  for (const field of SECTIONS) {
    const encoded = JSON.stringify(values[field]);
    inline[field] = encoded.length <= SECTION_CHARS ? encoded : '';
    if (inline[field]) continue;
    let part = 0;
    for (let at = 0; at < encoded.length; ) {
      let end = Math.min(encoded.length, at + SECTION_CHARS);
      const last = encoded.charCodeAt(end - 1);
      if (end < encoded.length && last >= 0xd800 && last <= 0xdbff) end--;
      overflow.push(
        stmt(
          db,
          'INSERT INTO release_section(mod,seq,field,part,value) VALUES(?,?,?,?,?)',
          id,
          seq,
          field,
          part++,
          encoded.slice(at, end)
        )
      );
      at = end;
    }
  }
  return { inline, overflow };
}
function relevanceOrder(q, tokens) {
  const needle = q.trim().toLowerCase();
  const clauses = [
    '(CASE WHEN lower(m.name)=? OR lower(m.slug)=? OR m.id=? OR lower(COALESCE(a.handle,\'\'))=? OR lower(COALESCE(a.display,\'\'))=? THEN 400 ELSE 0 END)',
    '(CASE WHEN EXISTS (SELECT 1 FROM json_each(m.tags) WHERE value=?) THEN 320 ELSE 0 END)',
    '(CASE WHEN instr(lower(m.name),?)=1 THEN 240 WHEN instr(lower(m.name),?)>1 THEN 160 ELSE 0 END)',
    '(CASE WHEN instr(lower(COALESCE(a.display,\'\') || \' \' || COALESCE(a.handle,\'\')),?)>0 THEN 140 ELSE 0 END)',
    '(CASE WHEN instr(lower(m.tags),?)>0 THEN 110 ELSE 0 END)',
    '(CASE WHEN instr(lower(m.summary),?)>0 THEN 70 ELSE 0 END)'
  ];
  const args = [needle, needle, needle, needle, needle, needle, needle, needle, needle, needle, needle];
  for (const term of tokens) {
    clauses.push(
      '(CASE WHEN instr(lower(m.name),?)>0 THEN 45 ELSE 0 END)',
      '(CASE WHEN instr(lower(m.tags),?)>0 THEN 35 ELSE 0 END)',
      '(CASE WHEN instr(lower(COALESCE(a.display,\'\') || \' \' || COALESCE(a.handle,\'\')),?)>0 THEN 35 ELSE 0 END)',
      '(CASE WHEN instr(lower(m.summary),?)>0 THEN 20 ELSE 0 END)'
    );
    args.push(term, term, term, term);
  }
  return { sql: '(' + clauses.join(' + ') + ') DESC,m.upvotes DESC,m.subscribers DESC,m.updated DESC,m.id', args };
}

async function browse(db, url, forPage = false) {
  const q = string(url.searchParams.get('q') || '', 200);
  const requestedTags = url.searchParams.getAll('tag').flatMap((t) => t.split(','));
  const tags = [...new Set(requestedTags.map((t) => string(t.trim().toLowerCase(), 40)).filter(Boolean))];
  const rawSort = (url.searchParams.get('sort') || '').trim();
  const terms = q ? q.toLowerCase().match(/[\p{L}\p{N}_]+/gu) : null;
  const tokens = terms ? [...new Set(terms)].slice(0, 12) : [];
  const cursor = !forPage && url.searchParams.get('cursor');
  const sorts = { updated: 'updated', rated: 'upvotes', subscribers: 'subscribers', comments: 'comments', newest: 'created' };
  let sort;
  if (!rawSort) {
    sort = forPage && tokens.length ? 'relevance' : 'updated';
  } else if (rawSort === 'top') {
    sort = 'rated';
  } else if (rawSort === 'relevance') {
    if (cursor) fail('Invalid cursor.', 400);
    sort = tokens.length ? 'relevance' : 'updated';
  } else if (Object.hasOwn(sorts, rawSort)) {
    sort = rawSort;
  } else {
    fail('Unknown sort order.', 400);
  }
  const column = sort === 'relevance' ? null : 'm.' + sorts[sort];
  const select =
    'SELECT m.id,m.slug,m.name,m.summary,m.tags,m.state,m.head_seq,m.subscribers,m.upvotes,m.comments,m.created,m.updated,' +
    'a.handle AS author_handle,a.display AS author_display,a.avatar AS author_avatar';
  let query = " FROM mod m LEFT JOIN account a ON a.id=m.owner WHERE m.state='listed'";
  const args = [];
  if (q) {
    if (tokens.length) {
      for (const term of tokens) {
        query +=
          ' AND (m.rowid IN (SELECT rowid FROM mod_fts WHERE mod_fts MATCH ?)' +
          " OR instr(lower(m.id || ' ' || m.slug || ' ' || COALESCE(a.handle,'') || ' ' || COALESCE(a.display,'')),?)>0)";
        args.push('"' + term + '"*', term);
      }
    } else query += ' AND 0';
  }
  if (tags.length > MAX_TAGS) {
    // No listing can contain more than MAX_TAGS distinct tags.
    query += ' AND 0';
  } else {
    for (const tag of tags) {
      query += ' AND EXISTS (SELECT 1 FROM json_each(m.tags) WHERE value=?)';
      args.push(tag);
    }
  }
  // The first and subsequent cursor requests do not need a count.
  let limit = API_PAGE_SIZE, offset = 0;
  let pagination = {};
  if (cursor) {
    let c;
    try {
      c = JSON.parse(atob(cursor));
    } catch {
      fail('Invalid cursor.', 400);
    }
    if (!column || !Array.isArray(c) || c.length !== 3 || c[0] !== sort || !Number.isSafeInteger(c[1]) || !ID.test(c[2]))
      fail('Invalid cursor.', 400);
    query += ' AND (' + column + '<? OR (' + column + '=? AND m.id>?))';
    args.push(c[1], c[1], c[2]);
  } else if (forPage || sort === 'relevance' || url.searchParams.has('page') || url.searchParams.has('per_page')) {
    const { total } = await first(db, 'SELECT COUNT(*) AS total' + query, ...args);
    const size = Number(url.searchParams.get('per_page'));
    if (forPage) limit = WEB_PAGE_SIZE;
    else if (Number.isInteger(size) && size > 0) limit = Math.min(size, API_PAGE_SIZE);
    const pages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(pages, Math.max(1, Math.floor(Number(url.searchParams.get('page'))) || 1));
    offset = (page - 1) * limit;
    pagination = { total, page, per_page: limit, total_pages: pages };
  }
  const rel = sort === 'relevance' ? relevanceOrder(q, tokens) : null;
  const orderSql = rel ? rel.sql : column + ' DESC,m.id';
  const orderArgs = rel ? rel.args : [];
  const found = await rows(
    db,
    select + query + ' ORDER BY ' + orderSql + ' LIMIT ? OFFSET ?',
    ...args,
    ...orderArgs,
    forPage || sort === 'relevance' ? limit : limit + 1,
    offset
  );
  const page = found.slice(0, limit);
  const ids = page.map((m) => m.id);
  const mediaRows = ids.length
    ? await rows(
        db,
        "SELECT mod,key FROM mod_media WHERE kind='image' AND mod IN (SELECT value FROM json_each(?)) ORDER BY position,key",
        JSON.stringify(ids)
      )
    : [];
  const covers = new Map();
  const counts = new Map();
  for (const r of mediaRows) {
    counts.set(r.mod, (counts.get(r.mod) || 0) + 1);
    if (!covers.has(r.mod)) {
      const u = mediaUrl(r.key);
      if (u) covers.set(r.mod, u);
    }
  }
  const last = page.at(-1);
  return {
    mods: page.map((r) => ({
      ...summarize(r),
      ...(r.author_handle
        ? { author: { handle: r.author_handle, display: r.author_display || r.author_handle, avatar: r.author_avatar || '' } }
        : {}),
      cover: covers.get(r.id) || '',
      media_count: counts.get(r.id) || 0
    })),
    cursor: column && found.length > limit ? btoa(JSON.stringify([sort, last[sorts[sort]], last.id])) : null,
    ...pagination,
    ...(forPage ? { tags, sort } : {})
  };
}

async function detail(db, token, forPage = false) {
  const m = await first(db, 'SELECT * FROM mod WHERE id=? OR slug=? ORDER BY id=? DESC LIMIT 1', token, token, token);
  if (!m) fail('Mod not found.', 404);
  if (m.state === 'removed')
    return { ...summarize(m), summary: '', body_md: '', body_html: '', homepage: '', tags: [], media: [], releases: [] };
  // Keep the page independent of large manifest sections on the JSON endpoint.
  const fields = forPage ? 'seq,bytes,product_min,label,notes_md' : '*';
  const [head, media] = await Promise.all([
    first(db, `SELECT ${fields} FROM release WHERE mod=? AND seq=? AND state='live'`, m.id, m.head_seq),
    listMedia(db, m.id)
  ]);
  return {
    ...summarize(m),
    owner: m.owner,
    moderated: Boolean(m.moderated),
    body_md: m.body_md,
    body_html: m.body_html,
    homepage: m.homepage,
    media,
    releases: head ? [forPage ? head : await releaseRow(db, head)] : []
  };
}

async function heads(req, db) {
  const { mods } = await body(req);
  if (!Array.isArray(mods) || mods.length > 256 || mods.some((id) => typeof id !== 'string' || !ID.test(id)))
    fail('Expected up to 256 mod ids.', 400);
  const found = await rows(
    db,
    `SELECT m.id,m.head_seq,m.name,m.state,m.removed_reason,r.unit,r.bytes,r.product_min
    FROM mod m LEFT JOIN release r ON r.mod=m.id AND r.seq=m.head_seq AND r.state='live'
    WHERE m.id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(mods)
  );
  const result = Object.fromEntries(mods.map((id) => [id, { state: 'missing' }]));
  for (const r of found)
    result[r.id] = {
      seq: r.head_seq,
      unit: ['listed', 'unlisted'].includes(r.state) ? r.unit : null,
      bytes: r.bytes ?? 0,
      name: r.name,
      state: r.state,
      ...(r.removed_reason ? { reason: r.removed_reason } : {}),
      product_min: r.product_min ?? ''
    };
  return result;
}

// Root names use the author layout. The client records them without the decl extension.
function rootsOf(manifest) {
  const roots = new Map();
  for (const f of [...manifest.files, ...manifest.game]) {
    const path = f.at || f.path;
    if (/^(entities\/|decls\/snapeditorentitydef\/|map-modules\/(?!palettes\/)).+\.decl$/.test(path))
      roots.set(path.slice(0, -5), f.sha256);
    if (/^rules\/[^/]+\/rule\.json$/.test(path)) roots.set(path.slice(0, -10), f.sha256);
  }
  return roots;
}
export function compareWorkshopReleases(previous, current) {
  const before = previous ? rootsOf(previous) : new Map();
  const after = rootsOf(current);
  const renamed = current.mod.renamed && typeof current.mod.renamed === 'object' && !Array.isArray(current.mod.renamed) ? current.mod.renamed : {};
  const removed = [],
    changed = [];
  for (const [root, digest] of before) {
    if (after.has(root)) {
      if (after.get(root) !== digest) changed.push(root);
    } else if (Object.hasOwn(renamed, root) && after.has(renamed[root])) changed.push(root);
    else removed.push(root);
  }
  const oldBlobs = new Set((previous?.files || []).map((f) => f.sha256));
  const blobs = new Map(current.files.map((f) => [f.sha256, f.size]));
  let changedBytes = 0;
  for (const [sha, bytes] of blobs) if (!oldBlobs.has(sha)) changedBytes += bytes;
  return {
    roots: [...after.keys()].sort(),
    removed_roots: removed.sort(),
    changed_roots: changed.sort(),
    changed_bytes: changedBytes
  };
}
async function generation(db, id, owner = null, expected = null) {
  const row = await first(
    db,
    `INSERT INTO workshop_generation(id,gen,dirty,owner) VALUES(?,1,1,?)
    ON CONFLICT(id) DO UPDATE SET gen=gen+1,dirty=1,owner=COALESCE(owner,excluded.owner)
    WHERE (excluded.owner IS NULL OR owner IS NULL OR owner=excluded.owner)
      AND (? IS NULL OR gen=?) RETURNING gen`,
    id, owner, expected, expected
  );
  return row?.gen;
}
const guard = (db, id, gen) => stmt(db, 'INSERT INTO workshop_guard(id,gen) VALUES(?,?)', id, gen);
const live = (db, id) =>
  rows(db, "SELECT seq,unit,bytes FROM release WHERE mod=? AND state='live' ORDER BY seq DESC", id);
async function claim(env, id, units, fence, holds = null) {
  const result = await replaceWorkshopClaim(env, id, units, fence, holds);
  if (result?.ok) return;
  if (result?.removed?.length || result?.removed === true) fail('removed', 451);
  if (result?.missing?.length) fail('Release unit is no longer held.', 409, { missing: result.missing });
  fail('The mod changed during this operation. Refresh and retry.', 409);
}
async function cleanClaim(env, id, gen) {
  const releases = await rows(env.DB, "SELECT unit,state FROM release WHERE mod=? AND state IN ('live','removed')", id);
  const units = state => releases.filter(r => r.state === state).map(r => r.unit);
  await claim(env, id, units('live'), gen * 2 + 1, units('removed'));
  await stmt(
    env.DB,
    'UPDATE workshop_generation SET dirty=0,checked_at=? WHERE id=? AND gen=?',
    Date.now(),
    id,
    gen
  ).run();
}

async function publish(req, env, routeId = null) {
  const account = await principal(req, env, { signedOnly: true });
  const input = await body(req);
  const id = routeId ?? requiredId(input.id);
  if (typeof input.unit !== 'string' || !SHA.test(input.unit)) fail('Invalid release unit.', 400);
  const db = env.DB;
  function collision() {
    // The desktop releases route triggers a rebuild only on this specific conflict.
    if (routeId) fail('This salt belongs to another author.', 409);
    fail('That mod id belongs to another publisher.', 403);
  }
  async function checkOwner() {
    const m = await first(db, `SELECT m.id,m.owner,m.state,m.moderated,m.head_seq,g.owner AS reserved
      FROM (SELECT ? AS id) salt LEFT JOIN mod m ON m.id=salt.id
      LEFT JOIN workshop_generation g ON g.id=salt.id`, id);
    if ((m.id && m.owner !== account.id) || (m.reserved && m.reserved !== account.id)) collision();
    if (m.state === 'removed' || m.moderated) fail('This listing is under moderation.', 403);
    return m.id ? m : null;
  }
  const previous = await checkOwner();
  const hasName = Object.hasOwn(input, 'name');
  const hasSummary = Object.hasOwn(input, 'summary');
  const hasTags = Object.hasOwn(input, 'tags');
  const name = hasName ? string(input.name, 100, false) : null;
  const summary = hasSummary ? string(input.summary, 500, true) : null;
  const tags = hasTags ? normalizeTags(input.tags) : null;
  const label = string(input.label ?? '', 80),
    notes = string(input.notes ?? '', 32768),
    minimum = string(input.product_min ?? '', 40);
  if (minimum && !/^\d+(?:\.\d+){1,3}$/.test(minimum)) fail('Invalid minimum product version.', 400);
  const manifest = await readWorkshopManifest(env, input.unit);
  if (
    !manifest ||
    manifest.root.kind !== 'release' ||
    manifest.root.name !== id ||
    (manifest.mod.salt && manifest.mod.salt !== id)
  )
    fail('This salt needs its own held release unit.', 409);
  const bytes = manifest.files.reduce((n, f) => n + f.size, 0);
  if (!Number.isSafeInteger(bytes) || bytes > CAPS.release) quota('release');
  if (previous?.state === 'unpublished') await deleteListing(env, id, account.id, true);
  const gen = await generation(db, id, account.id);
  if (!gen) collision();
  const m = await checkOwner();
  if (m?.state === 'unpublished') fail('The mod changed during this operation. Refresh and retry.', 409);
  const existing = m
    ? await first(
        db,
        'SELECT * FROM release WHERE mod=? AND unit=? ORDER BY seq DESC LIMIT 1',
        id,
        input.unit
      )
    : null;
  if (existing && existing.seq === m.head_seq) {
    // This manifest is immutable. Replaying it must not undo a website edit or
    // change fields omitted from a partial metadata update.
    let listingUpdated = false;
    if (existing.state === 'live' && (hasName || hasSummary || hasTags)) {
      const [, result] = await db.batch([
        guard(db, id, gen),
        stmt(db, `UPDATE mod SET name=COALESCE(?,name),summary=COALESCE(?,summary),tags=COALESCE(?,tags),updated=?
          WHERE id=? AND (name<>COALESCE(?,name) OR summary<>COALESCE(?,summary) OR tags<>COALESCE(?,tags))`,
          name, summary, tags, Date.now(), id, name, summary, tags)
      ]);
      listingUpdated = result.meta.changes > 0;
    }
    await cleanClaim(env, id, gen);
    if (existing.state !== 'live') fail('This release was retired. Publish a new release unit.', 409);
    const release = await releaseRow(db, existing);
    if (listingUpdated) release.listing_updated = true;
    return json(release);
  }
  const mod = manifest.mod;
  const nextName = name ?? (String(mod.name || '').trim().slice(0, 100) || null);
  const nextSummary = summary ?? (typeof mod.description === 'string' ? mod.description.slice(0, 500) : null);
  const nextTags = tags ?? (Array.isArray(mod.tags) ? normalizeTags(mod.tags, true) : null);
  const prior = await live(db, id);
  const oldManifest = prior.length ? await readWorkshopManifest(env, prior[0].unit) : null;
  if (prior.length && !oldManifest) fail('The previous head is unavailable.', 503);
  const diff = compareWorkshopReleases(oldManifest, manifest);
  const seq = (m?.head_seq || 0) + 1;
  const now = Date.now();
  const protectedSet = [...new Set([input.unit, ...prior.map((r) => r.unit)])];
  await claim(env, id, protectedSet, gen * 2);
  const hashes = [...new Map(manifest.files.map((f) => [f.sha256, f.size]))];
  const changes = [guard(db, id, gen)];
  if (!m)
    changes.push(
      stmt(
        db,
        `INSERT INTO mod(id,owner,slug,name,summary,tags,state,created,updated,subscribers)
    VALUES(?,?,?,?,?,?,'listed',?,?,(SELECT COUNT(*) FROM subscription WHERE mod=? AND state='subscribed'))`,
        id,
        account.id,
        id,
        nextName ?? id,
        nextSummary ?? '',
        nextTags ?? '[]',
        now,
        now,
        id
      )
    );
  // JSON blocks keep the number of D1 parameters bounded even on large game mods.
  for (let i = 0; i < hashes.length; i += 512)
    changes.push(
      stmt(
        db,
        `INSERT INTO workshop_blob(mod,sha,bytes,last_seq)
    SELECT ?,unhex(json_extract(value,'$[0]')),json_extract(value,'$[1]'),? FROM json_each(?) WHERE true
    ON CONFLICT(mod,sha) DO UPDATE SET last_seq=excluded.last_seq`,
        id,
        seq,
        JSON.stringify(hashes.slice(i, i + 512))
      )
    );
  const { inline, overflow } = releaseSections(db, id, seq, { ...diff, requires: Array.isArray(manifest.mod.requires) ? manifest.mod.requires : [] });
  changes.push(
    stmt(
      db,
      `INSERT INTO release(mod,seq,unit,label,notes_md,bytes,changed_bytes,roots,removed_roots,changed_roots,
    requires,product_min,created,state) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'live')`,
      id,
      seq,
      input.unit,
      label,
      notes,
      bytes,
      diff.changed_bytes,
      inline.roots,
      inline.removed_roots,
      inline.changed_roots,
      inline.requires,
      minimum,
      now
    ),
    ...overflow
  );
  changes.push(
    stmt(db, "UPDATE release SET state='retired' WHERE mod=? AND state='live' AND seq<?", id, seq),
    stmt(
      db,
      `UPDATE mod SET head_seq=?,updated=?,
      name=COALESCE(?,name),summary=COALESCE(?,summary),tags=COALESCE(?,tags),
      retained_bytes=(SELECT COALESCE(SUM(bytes),0) FROM workshop_blob WHERE mod=? AND last_seq=?) WHERE id=?`,
      seq,
      now,
      nextName,
      nextSummary,
      nextTags,
      id,
      seq,
      id
    )
  );
  await db.batch(changes);
  await cleanClaim(env, id, gen);
  return json({ mod: id, seq, unit: input.unit, bytes, ...diff, product_min: minimum, state: 'live' }, 201);
}

const BLOCKED = `(m.moderated OR m.state='removed'
  OR EXISTS(SELECT 1 FROM workshop_block_job WHERE mod=m.id)
  OR EXISTS(SELECT 1 FROM workshop_block WHERE mod=m.id))`;
const OPEN_REPORT = "EXISTS(SELECT 1 FROM report WHERE mod=m.id AND state='open')";

// The same deletion path handles author requests and pre-migration stubs. A stale
// scan must never delete a listing that has since been republished.
async function deleteListing(env, id, owner, legacy = false) {
  const db = env.DB;
  const m = await first(db, `SELECT m.owner,m.state,COALESCE(g.gen,0) AS gen,
    ${BLOCKED} AS blocked,${OPEN_REPORT} AS reported
    FROM mod m LEFT JOIN workshop_generation g ON g.id=m.id WHERE m.id=?`, id);
  if (legacy && m?.state !== 'unpublished') return;
  if (!m) fail('Mod not found.', 404);
  if (m.owner !== owner) fail('This account cannot edit this listing.', 403);
  if (m.blocked) fail('This listing is under moderation.', 403);
  if (m.reported) fail('This listing has an open report pending review.', 409);
  const gen = await generation(db, id, owner, m.gen);
  if (!gen) fail('The mod changed during this operation. Refresh and retry.', 409);
  const [, , media, bodies] = await db.batch([
    guard(db, id, gen),
    stmt(db, 'UPDATE workshop_generation SET owner=? WHERE id=?', owner, id),
    stmt(db, 'DELETE FROM mod_media WHERE mod=? RETURNING key', id),
    stmt(db, `SELECT body_md FROM mod WHERE id=?
      UNION ALL SELECT body_md FROM mod_comment WHERE mod=? AND instr(body_md,'/media/community/')>0`, id, id),
    stmt(db, 'DELETE FROM mod_reaction WHERE mod=?', id),
    stmt(db, 'DELETE FROM mod_comment WHERE mod=?', id),
    stmt(db, 'DELETE FROM release_section WHERE mod=?', id),
    stmt(db, 'DELETE FROM release WHERE mod=?', id),
    stmt(db, 'DELETE FROM workshop_blob WHERE mod=?', id),
    stmt(db, "DELETE FROM report WHERE mod=? AND state<>'open'", id),
    stmt(db, 'DELETE FROM subscription WHERE mod=?', id),
    stmt(db, 'DELETE FROM mod WHERE id=?', id)
  ]);
  const uploads = new Set();
  for (const row of bodies.results) for (const key of extractCommunityMediaKeys(row.body_md)) uploads.add(key);
  await deleteUnreferencedCommunityMedia(env, uploads);
  const keys = media.results.map(r => r.key);
  if (keys.length && env.MEDIA) await env.MEDIA.delete(keys).catch(() => {});
  await cleanClaim(env, id, gen);
}

async function patchListing(req, env, id) {
  const account = await principal(req, env),
    db = env.DB;
  await checkRate(env, account, 'workshop_edit');
  const input = await body(req);
  if (input.state === 'unpublished') {
    await deleteListing(env, id, account.id);
    return json({ id, state: 'unpublished', deleted: true });
  }
  const changes = {};
  const limits = { name: 100, slug: 80, summary: 500, body_md: 32768, homepage: 1000 };
  if (Object.keys(input).some((k) => !Object.hasOwn(limits, k) && k !== 'tags' && k !== 'state'))
    fail('Unknown listing field.', 400);
  for (const [k, limit] of Object.entries(limits))
    if (Object.hasOwn(input, k)) changes[k] = string(input[k], limit, k !== 'name' && k !== 'slug');
  if (
    changes.slug &&
    (!SLUG.test(changes.slug) ||
      ['admin', 'mods', 'heads'].includes(changes.slug) ||
      (ID.test(changes.slug) && changes.slug !== id))
  )
    fail('Invalid or reserved slug.', 400);
  if (changes.homepage && !URL.canParse(changes.homepage)) fail('Invalid homepage.', 400);
  if (changes.homepage && !['http:', 'https:'].includes(new URL(changes.homepage).protocol))
    fail('Invalid homepage.', 400);
  if (changes.body_md !== undefined) changes.body_html = renderMarkdown(changes.body_md);
  if (Object.hasOwn(input, 'tags')) changes.tags = normalizeTags(input.tags);
  if (input.state !== undefined && !['listed', 'unlisted'].includes(input.state))
    fail('Unknown listing state.', 400);
  const m = await first(db, 'SELECT * FROM mod WHERE id=?', id);
  if (!m) fail('Mod not found.', 404);
  if (m.owner !== account.id || m.moderated || m.state === 'removed')
    fail('This account cannot edit this listing.', 403);
  if (m.state === 'unpublished')
    fail('Publish a new release before listing the mod.', 409);
  const gen = await generation(db, id, account.id);
  if (!gen) fail('This account cannot edit this listing.', 403);
  // Recheck after acquiring the generation in case a moderator took the listing down.
  const current = await first(db, 'SELECT state,moderated FROM mod WHERE id=?', id);
  if (!current) fail('Mod not found.', 404);
  if (current.moderated || current.state === 'removed') fail('This listing is under moderation.', 403);
  if (current.state === 'unpublished')
    fail('Publish a new release before listing the mod.', 409);
  if (input.state) changes.state = input.state;
  changes.updated = Date.now();
  await db.batch([
    guard(db, id, gen),
    stmt(
      db,
      'UPDATE mod SET ' +
        Object.keys(changes)
          .map((k) => k + '=?')
          .join(',') +
        ' WHERE id=?',
      ...Object.values(changes),
      id
    )
  ]);
  if (changes.body_md !== undefined)
    await deleteUnreferencedCommunityMedia(env, extractCommunityMediaKeys(m.body_md));
  await cleanClaim(env, id, gen);
  return json(summarize(await first(db, 'SELECT * FROM mod WHERE id=?', id)));
}

async function finishBlocks(env, id) {
  const db = env.DB;
  let job = await first(db, 'SELECT * FROM workshop_block_job WHERE mod=?', id);
  if (!job) return;
  for (;;) {
    const page = await rows(
      db,
      'SELECT lower(hex(sha)) AS sha FROM workshop_block WHERE mod=? AND sha>unhex(?) ORDER BY sha LIMIT 256',
      id,
      job.after_sha
    );
    // Even an empty batch advances the registry fence past a delayed older request.
    const result = await setWorkshopBlockedBlobs(
      env,
      id,
      page.map((r) => r.sha),
      job.reason,
      Boolean(job.blocked),
      job.fence
    );
    if (result?.stale) return;
    if (page.length) {
      job.after_sha = page.at(-1).sha;
      const changed = await stmt(
        db,
        'UPDATE workshop_block_job SET after_sha=? WHERE mod=? AND fence=? AND after_sha<?',
        job.after_sha,
        id,
        job.fence,
        job.after_sha
      ).run();
      if (!changed.meta.changes) return;
    }
    if (page.length < 256) break;
  }
  if (job.blocked) {
    await stmt(db, 'DELETE FROM workshop_block_job WHERE mod=? AND fence=?', id, job.fence).run();
    return;
  }
  const mod = await first(db, 'SELECT * FROM mod WHERE id=?', id);
  // A takedown from before single-release storage may have held several units.
  const head = await first(db, "SELECT unit FROM release WHERE mod=? AND state='removed' AND seq=?", id, mod.head_seq);
  let state = 'unpublished';
  if (head) {
    try {
      if (await readWorkshopManifest(env, head.unit)) state = mod.prior_state || 'unlisted';
    } catch (err) {
      if (!(err instanceof Response && err.status === 451)) throw err;
    }
  }
  // An older cron may resume after another moderator has already acted.
  const reservation = await first(
    db,
    `UPDATE workshop_generation SET gen=gen+1,dirty=1 WHERE id=?
    AND EXISTS(SELECT 1 FROM workshop_block_job WHERE mod=? AND fence=? AND blocked=0) RETURNING gen`,
    id,
    id,
    job.fence
  );
  if (!reservation) return;
  const gen = reservation.gen;
  await claim(env, id, state === 'unpublished' ? [] : [head.unit], gen * 2);
  async function restore(state) {
    const seq = state === 'unpublished' ? null : mod.head_seq;
    await db.batch([
      guard(db, id, gen),
      stmt(
        db,
        "UPDATE release SET state=CASE WHEN seq=? THEN 'live' ELSE 'retired' END WHERE mod=? AND state='removed'",
        seq,
        id
      ),
      stmt(
        db,
        `UPDATE mod SET state=?,prior_state=NULL,removed_reason=NULL,moderated=0,updated=?,retained_bytes=
      COALESCE((SELECT SUM(bytes) FROM workshop_blob WHERE mod=? AND last_seq=?),0) WHERE id=?`,
        state,
        Date.now(),
        id,
        seq,
        id
      ),
      stmt(db, 'DELETE FROM workshop_block WHERE mod=?', id),
      stmt(db, 'DELETE FROM workshop_block_job WHERE mod=? AND fence=?', id, job.fence)
    ]);
  }
  try {
    await restore(state);
  } catch (err) {
    // A second mod can consume the author's cap during a takedown. Restore the
    // author's control and map slices even when the Workshop copy cannot be retained.
    if (!/workshop (?:account|mod) quota/.test(String(err.message))) throw err;
    await restore('unpublished');
  }
  await cleanClaim(env, id, gen);
}
async function moderate(req, env, action) {
  const account = await principal(req, env);
  if (!['mod', 'admin'].includes(account.role)) fail('Moderator role required.', 403);
  const input = await body(req),
    id = requiredId(input.id);
  const reason = string(input.reason, 1000, false);
  const db = env.DB;
  await finishBlocks(env, id);
  const gen = await generation(db, id);
  const mod = await first(db, 'SELECT * FROM mod WHERE id=?', id);
  if (!mod) fail('Mod not found.', 404);
  if (await first(db, 'SELECT 1 FROM workshop_block_job WHERE mod=?', id))
    fail('Moderation is in progress. Retry shortly.', 409);
  const now = Date.now();
  const ops = [
    guard(db, id, gen),
    stmt(db, 'INSERT INTO audit(actor,action,target,detail,at) VALUES(?,?,?,?,?)', account.id, action, id, reason, now)
  ];
  if (input.report_id !== undefined) {
    if (!Number.isSafeInteger(input.report_id)) fail('Invalid report id.', 400);
    ops.push(stmt(db, "UPDATE report SET state='closed' WHERE id=? AND mod=?", input.report_id, id));
  }
  if (action === 'delist') {
    if (mod.state === 'removed' || mod.state === 'unpublished') fail('There is no live listing to delist.', 409);
    ops.push(
      stmt(
        db,
        "UPDATE mod SET prior_state=COALESCE(prior_state,state),state='unlisted',moderated=1,updated=? WHERE id=?",
        now,
        id
      )
    );
  } else if (action === 'takedown') {
    if (mod.state !== 'removed') {
      ops.push(
        stmt(
          db,
          `INSERT INTO workshop_block(mod,sha)
        SELECT b.mod,b.sha FROM workshop_blob b WHERE b.mod=? AND NOT EXISTS(
          SELECT 1 FROM workshop_blob other JOIN mod m ON m.id=other.mod
          WHERE other.sha=b.sha AND m.owner<>?)`,
          id,
          mod.owner
        ),
        stmt(db, "UPDATE release SET state='removed' WHERE mod=? AND state='live'", id),
        stmt(
          db,
          "UPDATE mod SET state='removed',prior_state=COALESCE(prior_state,state),moderated=1,removed_reason=?,retained_bytes=0,updated=? WHERE id=?",
          reason,
          now,
          id
        ),
        stmt(db, 'INSERT INTO workshop_block_job(mod,fence,blocked,reason) VALUES(?,?,1,?)', id, gen, reason)
      );
    }
  } else if (action === 'restore') {
    if (mod.state === 'removed')
      ops.push(stmt(db, 'INSERT INTO workshop_block_job(mod,fence,blocked,reason) VALUES(?,?,0,?)', id, gen, reason));
    else if (mod.moderated)
      ops.push(
        stmt(
          db,
          "UPDATE mod SET state=COALESCE(prior_state,'unlisted'),prior_state=NULL,moderated=0,updated=? WHERE id=?",
          now,
          id
        )
      );
    else fail('This mod has no moderation action to restore.', 409);
  } else fail('Unknown moderation action.', 404);
  await db.batch(ops);
  if (action === 'restore' && mod.state === 'removed') await finishBlocks(env, id);
  else {
    // Install moderation holds before releasing the final Workshop references.
    await finishBlocks(env, id);
    await cleanClaim(env, id, gen);
  }
  return json({ id, action, state: (await first(db, 'SELECT state FROM mod WHERE id=?', id)).state });
}

export async function reconcileWorkshop(env) {
  const db = env.DB;
  const jobs = await rows(db, 'SELECT mod FROM workshop_block_job ORDER BY mod LIMIT 8');
  for (const { mod } of jobs) await finishBlocks(env, mod);
  const legacy = await rows(db, `SELECT m.id,m.owner FROM mod m WHERE m.state='unpublished'
    AND NOT ${BLOCKED} AND NOT ${OPEN_REPORT} ORDER BY m.updated,m.id LIMIT 16`);
  for (const { id, owner } of legacy) {
    try {
      await deleteListing(env, id, owner, true);
    } catch (err) {
      if (!(err instanceof Response && [403, 409].includes(err.status)) &&
          !/stale workshop operation|workshop moderation hold|workshop open report/.test(err.message)) throw err;
    }
  }
  // Ten-minute ticks allow 18,432 checks per day. Split the scans so both use
  // the index. A lost first publication still has a generation without a mod.
  const budget = 128;
  const dirty = await rows(
    db,
    'SELECT id,gen FROM workshop_generation WHERE dirty=1 AND NOT EXISTS ' +
      '(SELECT 1 FROM workshop_block_job WHERE mod=workshop_generation.id) ORDER BY checked_at,id LIMIT ?',
    budget
  );
  const due =
    dirty.length === budget
      ? []
      : await rows(
          db,
          'SELECT id,gen FROM workshop_generation WHERE dirty=0 AND checked_at<? AND EXISTS ' +
            '(SELECT 1 FROM mod WHERE mod.id=workshop_generation.id) ORDER BY checked_at,id LIMIT ?',
          Date.now() - 86400000,
          budget - dirty.length
        );
  for (const { id, gen } of [...dirty, ...due]) {
    // Acquire only the observed generation, so a tick cannot cancel a newer publish.
    const acquired = await first(
      db,
      'UPDATE workshop_generation SET gen=gen+1,dirty=1 WHERE id=? AND gen=? RETURNING gen',
      id,
      gen
    );
    if (!acquired) continue;
    try {
      await cleanClaim(env, id, acquired.gen);
    } catch (err) {
      if (!(err instanceof Response && [409, 451].includes(err.status))) throw err;
      // A separate moderation decision can block content shared by two mods of
      // one owner. Keep that entry eligible for repair and continue the sweep.
      await stmt(db, 'UPDATE workshop_generation SET checked_at=? WHERE id=? AND gen=?', Date.now(), id, acquired.gen).run();
    }
  }
}
// ---------- Workshop mod screenshots (R2 MEDIA, workshop/<mod_id>/<32 hex>.<ext>) ----------
function sniffImage(bytes) {
  if (!(bytes instanceof Uint8Array)) return null;
  const ascii = (from, to) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b)) return 'png';
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.length >= 16 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  return null;
}
const bumpRevision = (db) => stmt(db, 'UPDATE workshop_revision SET revision=revision+1');
async function listMedia(db, id) {
  const items = await rows(
    db,
    "SELECT key,position FROM mod_media WHERE mod=? AND kind='image' ORDER BY position,key",
    id
  );
  return items.map((r) => ({ key: r.key, url: mediaUrl(r.key), position: r.position }));
}
async function modForMediaWrite(db, id, actor) {
  const m = await first(db, 'SELECT id,owner,slug,state,moderated FROM mod WHERE id=?', id);
  if (!m) fail('Mod not found.', 404);
  if (m.state === 'removed') fail('removed', 451);
  const isMod = ['mod', 'admin'].includes(actor.role);
  if (m.owner !== actor.id && !isMod)
    fail('This account cannot manage media for this listing.', 403);
  if (m.moderated && !isMod) fail('This listing is under moderation.', 403);
  if (m.state === 'unpublished') fail('Publish a new release before managing screenshots.', 409);
  return m;
}
async function readMediaWire(req, maxBytes) {
  try {
    return await readBody(req, maxBytes);
  } catch (err) {
    if (err instanceof RequestError && err.status === 413) fail('media_size', 413);
    throw err;
  }
}
// Signed linked-PC uploads can carry up to 4 MiB, larger than accounts.js's JSON body cap.
async function authenticateMediaUpload(req, env, wireLimit) {
  if (req.headers.has('X-Publisher-Key')) {
    const url = new URL(req.url);
    const auth = authOf(req, url.pathname + url.search);
    auth.timestamp = req.headers.get('X-SP-Timestamp') || '';
    if (!/^[A-Za-z0-9_-]{86}[AEIMQUYcgkosw048]$/.test(auth.key)) fail('key', 401);
    if (
      !/^[1-9][0-9]{0,11}$/.test(auth.timestamp) ||
      Math.abs(Math.floor(Date.now() / 1000) - Number(auth.timestamp)) > 300
    )
      fail('The signed request timestamp is outside the five-minute window.', 401);
    if (!auth.signature) fail('This request must be signed with a publishing key.', 401);
    const rawBody = await readMediaWire(req, wireLimit);
    const checked = await verifyBody(auth, rawBody);
    if (checked.refusal) fail(checked.refusal, 401);
    const actor = await first(
      env.DB,
      "SELECT a.* FROM device d JOIN account a ON a.id=d.account WHERE d.key=? AND d.revoked IS NULL AND a.state='active'",
      checked.key
    );
    if (!actor) fail('link_required', 403);
    return { actor, rawBody };
  }
  return { actor: await principal(req, env, { sessionOnly: true }), rawBody: null };
}
async function extractMediaBytes(req, rawBody, contentType, ct, isMultipart) {
  const wire = rawBody ?? (await readMediaWire(req, isMultipart ? MAX_MEDIA_BYTES + 16384 : MAX_MEDIA_BYTES));
  if (!isMultipart) {
    if (wire.byteLength > MAX_MEDIA_BYTES) fail('media_size', 413);
    if (ct && !RAW_MEDIA_TYPES.has(ct)) fail('media_type', 415);
    return wire;
  }
  const form = await new Request('https://form.invalid/', {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body: wire
  })
    .formData()
    .catch(() => null);
  const file = form?.get('image');
  if (!file || typeof file === 'string') fail('media_type', 415);
  if (file.size > MAX_MEDIA_BYTES) fail('media_size', 413);
  return new Uint8Array(await file.arrayBuffer());
}
async function getModMedia(req, env, id) {
  const m = await first(env.DB, 'SELECT state,owner FROM mod WHERE id=?', id);
  if (!m) fail('Mod not found.', 404);
  if (m.state === 'removed') fail('removed', 451);
  if (m.state === 'unpublished') {
    const viewer = await optionalPrincipal(req, env);
    if (!viewer || (viewer.id !== m.owner && !['mod', 'admin'].includes(viewer.role))) fail('Mod not found.', 404);
  }
  return json({ media: await listMedia(env.DB, id) });
}
async function uploadModMedia(req, env, id) {
  const contentType = req.headers.get('Content-Type') || '';
  const ct = contentType.split(';')[0].trim().toLowerCase();
  const isMultipart = ct === 'multipart/form-data';
  const wantsRedirect =
    isMultipart &&
    !req.headers.has('X-Publisher-Key') &&
    !(req.headers.get('Accept') || '').includes('application/json');
  const wireLimit = isMultipart ? MAX_MEDIA_BYTES + 16384 : MAX_MEDIA_BYTES;
  const { actor, rawBody } = await authenticateMediaUpload(req, env, wireLimit);
  const db = env.DB;
  const m = await modForMediaWrite(db, id, actor);
  const run = async () => {
    await checkRate(env, actor, 'workshop_media');
    const bytes = await extractMediaBytes(req, rawBody, contentType, ct, isMultipart);
    if (bytes.byteLength > MAX_MEDIA_BYTES) fail('media_size', 413);
    const ext = sniffImage(bytes);
    if (!ext) fail('media_type', 415);
    const current = await first(db, "SELECT COUNT(*) AS n FROM mod_media WHERE mod=? AND kind='image'", id);
    if ((current?.n || 0) >= MAX_MEDIA) fail('media_limit', 400, { limit: MAX_MEDIA });
    const key = 'workshop/' + id + '/' + hex(16) + '.' + ext;
    await env.MEDIA.put(key, bytes, {
      httpMetadata: { contentType: MEDIA_TYPES[ext], cacheControl: 'public, max-age=31536000, immutable' }
    });
    const isMod = ['mod', 'admin'].includes(actor.role) ? 1 : 0;
    let inserted = null;
    try {
      inserted = await first(
        db,
        `INSERT INTO mod_media(mod,key,kind,position)
         SELECT ?,?,'image',COALESCE((SELECT MAX(position)+1 FROM mod_media WHERE mod=? AND kind='image'),0)
         WHERE (SELECT COUNT(*) FROM mod_media WHERE mod=? AND kind='image')<?
           AND EXISTS(SELECT 1 FROM mod WHERE id=? AND state NOT IN ('removed','unpublished') AND (moderated=0 OR ?=1))
         RETURNING position`,
        id,
        key,
        id,
        id,
        MAX_MEDIA,
        id,
        isMod
      );
      if (!inserted) {
        const latest = await first(db, 'SELECT state,moderated FROM mod WHERE id=?', id);
        if (!latest) fail('Mod not found.', 404);
        if (latest.state === 'removed') fail('removed', 451);
        if (latest.moderated && !isMod) fail('This listing is under moderation.', 403);
        if (latest.state === 'unpublished') fail('Publish a new release before managing screenshots.', 409);
        fail('media_limit', 400, { limit: MAX_MEDIA });
      }
      await bumpRevision(db).run();
    } catch (err) {
      if (!inserted) await env.MEDIA.delete(key).catch(() => {});
      throw err;
    }
    return { key, url: mediaUrl(key), position: inserted.position, media: await listMedia(db, id) };
  };
  if (wantsRedirect) {
    try {
      await run();
      return go('/workshop/' + m.slug + '?notice=media_added');
    } catch (err) {
      let code = null;
      if (err instanceof Response) code = err.status === 429 ? 'rate' : (await err.clone().json().catch(() => ({}))).error;
      else if (err instanceof RequestError && err.status === 413) code = 'media_size';
      if (code && MEDIA_REDIRECT_ERRORS.has(code)) return go('/workshop/' + m.slug + '?error=' + code);
      throw err;
    }
  }
  const result = await run();
  return json({ ok: true, ...result }, 201);
}
async function deleteModMedia(req, env, id, filename, isFormFallback = false) {
  const actor = await principal(req, env);
  if (!MEDIA_FILE.test(filename || '')) fail('Invalid media filename.', 400);
  const db = env.DB;
  const m = await modForMediaWrite(db, id, actor);
  const wantsRedirect =
    isFormFallback &&
    !req.headers.has('X-Publisher-Key') &&
    !(req.headers.get('Accept') || '').includes('application/json');
  const run = async () => {
    await checkRate(env, actor, 'workshop_media');
    const key = 'workshop/' + id + '/' + filename;
    const deleted = await first(
      db,
      "DELETE FROM mod_media WHERE mod=? AND key=? AND kind='image' RETURNING key",
      id,
      key
    );
    if (!deleted) fail('Media not found.', 404);
    const remaining = await rows(
      db,
      "SELECT key FROM mod_media WHERE mod=? AND kind='image' ORDER BY position,key",
      id
    );
    const ops = remaining.map((r, idx) =>
      stmt(db, "UPDATE mod_media SET position=? WHERE mod=? AND key=? AND kind='image'", idx, id, r.key)
    );
    ops.push(bumpRevision(db));
    await db.batch(ops);
    await env.MEDIA.delete(key).catch(() => {});
  };
  if (wantsRedirect) {
    try {
      await run();
      return go('/workshop/' + m.slug + '?notice=media_removed');
    } catch (err) {
      if (err instanceof Response && err.status === 429) return go('/workshop/' + m.slug + '?error=rate');
      throw err;
    }
  }
  await run();
  return json({ ok: true, media: await listMedia(db, id) });
}
async function reorderModMedia(req, env, id) {
  const actor = await principal(req, env);
  const db = env.DB;
  await modForMediaWrite(db, id, actor);
  await checkRate(env, actor, 'workshop_media');
  const input = await body(req);
  if (!Array.isArray(input.keys) || input.keys.length > MAX_MEDIA || input.keys.some((k) => typeof k !== 'string'))
    fail('Expected an array of existing media keys.', 400);
  const current = await rows(
    db,
    "SELECT key FROM mod_media WHERE mod=? AND kind='image' ORDER BY position,key",
    id
  );
  const existingSet = new Set(current.map((r) => r.key));
  const uniqueInput = new Set(input.keys);
  if (
    uniqueInput.size !== input.keys.length ||
    uniqueInput.size !== existingSet.size ||
    input.keys.some((k) => !existingSet.has(k))
  )
    fail('Order must contain the exact set of existing media keys.', 400);
  const ops = input.keys.map((key, idx) =>
    stmt(db, "UPDATE mod_media SET position=? WHERE mod=? AND key=? AND kind='image'", idx, id, key)
  );
  ops.push(bumpRevision(db));
  await db.batch(ops);
  return json({ ok: true, media: await listMedia(db, id) });
}

// Display-only data for the HTML pages (author, media, popular tags). Loaded after a
// cache miss with separate queries so the JSON API shapes stay unchanged.
async function pageExtras(db, slug, data, url, account) {
  if (slug) {
    if (data.state === 'removed') return {};
    const [author, discussion] = await Promise.all([
      first(db, 'SELECT id,display,handle,avatar,role FROM account WHERE id=?', data.owner),
      data.state === 'unpublished' ? null : workshopThread(db, data.id, url.searchParams, account)
    ]);
    return { author, media: data.media || [], discussion };
  }
  return {};
}
async function publicHtml(req, env, ctx, slug) {
  const source = new URL(req.url);
  const url = new URL(source.pathname, source.origin);
  if (!slug) {
    for (const field of ['q', 'sort', 'page']) {
      const val = source.searchParams.get(field);
      if (val) url.searchParams.set(field, val);
    }
    for (const tag of source.searchParams.getAll('tag')) {
      if (tag) url.searchParams.append('tag', tag);
    }
    if (url.searchParams.get('sort') === 'top') url.searchParams.set('sort', 'rated');
  }
  const account = await optionalSession(req, env);
  if (slug) url.search = threadParams(source.searchParams, account).toString();
  if (slug && account) {
    for (const field of ['notice', 'error']) {
      const value = source.searchParams.get(field);
      if (value && NOTICE_CODE.test(value)) url.searchParams.set(field, value);
    }
  }
  let cache, key;
  if (!account && typeof caches !== 'undefined' && ctx?.waitUntil) {
    const { revision } = await first(env.DB, 'SELECT revision FROM workshop_revision');
    key = new URL(url);
    key.searchParams.set('_ws_revision', String(revision));
    cache = caches.default;
    const hit = await cache.match(key.toString());
    if (hit) return hit;
  }
  const data = slug ? await detail(env.DB, slug, true) : await browse(env.DB, url, true);
  const response = workshopPage(url, slug, data, account, env, await pageExtras(env.DB, slug, data, url, account));
  if (cache && response.status === 200) ctx.waitUntil(cache.put(key.toString(), response.clone()));
  return response;
}

export async function handleWorkshop(req, env, ctx) {
  try {
    const url = new URL(req.url),
      path = url.pathname.replace(/\/+$/, '') || '/';
    const route = path.split('/').slice(2),
      [area, id, action, target, subaction] = route;
    const read = req.method === 'GET' || req.method === 'HEAD';
    if (!area && read) return await publicHtml(req, env, ctx, null);
    if (area === 'heads' && !id && req.method === 'POST') return json(await heads(req, env.DB));
    if ((area === 'publish' || area === 'releases') && !id && req.method === 'POST') return await publish(req, env);
    if (area === 'admin' && id && !action && req.method === 'POST') return await moderate(req, env, id);
    if (area === 'comments' && route.length === 2 && ['PATCH', 'DELETE', 'POST'].includes(req.method))
      return await socialWrite(req, env, id, 'edit');
    if (area === 'mods') {
      if (!id && read) return json(await browse(env.DB, url));
      requiredId(id);
      if (route.length === 3 && action === 'comments') {
        if (read) return json(await workshopThread(env.DB, id, threadParams(url.searchParams)));
        if (req.method === 'POST') return await socialWrite(req, env, id, 'comment');
      }
      if (route.length === 3 && action === 'reactions' && ['POST', 'DELETE'].includes(req.method))
        return await socialWrite(req, env, id, 'reaction');
      if (action === 'media') {
        if (route.length === 3 && read) return await getModMedia(req, env, id);
        if (route.length === 3 && req.method === 'POST') return await uploadModMedia(req, env, id);
        if (route.length === 4 && target === 'order' && req.method === 'PUT') return await reorderModMedia(req, env, id);
        if (route.length === 4 && req.method === 'DELETE') return await deleteModMedia(req, env, id, target, false);
        if (route.length === 5 && subaction === 'delete' && req.method === 'POST')
          return await deleteModMedia(req, env, id, target, true);
        fail('Unknown Workshop route.', 404);
      }
      if (route.length > 3) fail('Unknown Workshop route.', 404);
      if (!action && read) {
        // The owner's account id names a sign-in provider; the public reply names the author by profile.
        const { owner, moderated: _moderated, ...mod } = await detail(env.DB, id);
        if (mod.state === 'unpublished') {
          const viewer = await optionalPrincipal(req, env);
          if (!viewer || (viewer.id !== owner && !['mod', 'admin'].includes(viewer.role))) mod.media = [];
        }
        const author = owner ? await first(env.DB, 'SELECT handle,display,avatar FROM account WHERE id=?', owner) : null;
        if (author) mod.author = { handle: author.handle, display: author.display || author.handle, avatar: author.avatar };
        return json(mod, mod.state === 'removed' ? 451 : 200);
      }
      if (!action && req.method === 'PATCH') return await patchListing(req, env, id);
      if (action === 'releases' && req.method === 'POST') return await publish(req, env, id);
      if (action === 'download' && read) {
        const head = await first(
          env.DB,
          "SELECT m.state,r.unit FROM mod m LEFT JOIN release r ON r.mod=m.id AND r.seq=m.head_seq AND r.state='live' WHERE m.id=?",
          id
        );
        if (head?.state === 'removed') fail('removed', 451);
        if (!head?.unit || head.state === 'unpublished') fail('No release to download.', 404);
        return new Response(null, {
          status: 302,
          headers: { Location: '/mods/unit/' + head.unit + '/archive?release=' + id, 'Cache-Control': 'no-store' }
        });
      }
      if (action === 'report' && req.method === 'POST') {
        const actor = await principal(req, env, { sessionOnly: true });
        await checkRate(env, actor, 'report');
        const input = await body(req);
        if (!(await first(env.DB, 'SELECT 1 FROM mod WHERE id=?', id))) fail('Mod not found.', 404);
        const dup = await first(
          env.DB,
          "SELECT id FROM report WHERE mod=? AND reporter=? AND state='open' LIMIT 1",
          id,
          actor.id
        );
        if (dup) fail('You already have an open report for this mod.', 409);
        const r = await first(
          env.DB,
          "INSERT INTO report(mod,reporter,reason,state,created) VALUES(?,?,?,'open',?) RETURNING id",
          id,
          actor.id,
          string(input.reason, 2000, false),
          Date.now()
        );
        return json(r, 201);
      }
    }
    if (area && !id && SLUG.test(area) && read) return await publicHtml(req, env, ctx, area);
    fail('Unknown Workshop route.', 404);
  } catch (err) {
    if (err instanceof Response) return err;
    if (err instanceof RequestError) return json({ error: err.message }, err.status);
    const message = String(err?.message);
    if (message.includes('workshop open report')) return json({ error: 'This listing has an open report pending review.' }, 409);
    if (message.includes('workshop moderation hold')) return json({ error: 'This listing is under moderation.' }, 403);
    if (message.includes('workshop mod quota'))
      return json({ error: 'quota', scope: 'mod', limit: CAPS.mod, caps: CAPS }, 403);
    if (message.includes('workshop account quota'))
      return json({ error: 'quota', scope: 'account', limit: CAPS.account, caps: CAPS }, 403);
    if (message.includes('workshop blocked blob')) return json({ error: 'removed' }, 451);
    if (message.includes('stale workshop operation') || message.includes('UNIQUE constraint failed'))
      return json({ error: 'Listing changed or slug already taken.' }, 409);
    throw err;
  }
}
