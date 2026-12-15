/* Index of the mod store (SPEC-distribution section 10). One Durable Object holds every row, so
 * claims, reference removal, purges and repairs are decided in single transactions. The clock
 * comes from the Durable Object, never from an HTTP client.
 *
 * The store is internal to map publishing: it holds the units published maps claim, and nothing
 * else. A unit is the closure of one placed object, named by the SHA-256 of its canonical manifest
 * (the product's modunit.c); it never changes. Its files are blobs, named by their SHA-256 and
 * stored once however many units carry them. A blob lives in a pack: an R2 object holding one or
 * more blobs, each after the ZIP local header it arrived with (hlen bytes, hdr in hex), or alone
 * with no header (an upload in parts). An uploaded unit archive (stored entries, the product's
 * modzip form) is checked and then kept as it is as a pack. A blob that arrives twice (two
 * publishers racing) is slack in the later pack, as are the bytes of a blob deleted from a pack that
 * other blobs keep: pack_slack counts them, and the release or purge compacts such a pack (a copy of its live
 * blobs, each with its header and in its order, under a new key; the old object is deleted a delay
 * later, in dead_later, so a download that read the old location still finds it).
 *
 * A unit is "pending" from its begin (its manifest is known, some blobs are not held yet) and
 * "held" once every blob it names is. unclaimed_at starts an upload's staging window. A claim
 * clears it. Losing the last claim drops the unit immediately, unless moderation or an upload
 * holds it. With zero claims, NULL means due on the next purge as soon as those holds clear.
 *
 * Every R2 object a row names has its own random key, written once. A row that stops naming an
 * object puts the key on the delete queue (dead) in the same transaction, so an object is never
 * deleted while a row names it and never left behind when the deleting request fails. Tables
 * grow; nothing here caps units, blobs, claims or units per claim. */

export const DAY_MS = 86400000;
const YEAR_MS = 365 * DAY_MS;
export const SHARED_PACK_DRAIN_MS = 15 * 60 * 1000;
/* The existing local test override now applies only to uploads awaiting a claim. */
export function stagingDelayMs(env) {
  const raw = env ? env.MODS_DELETE_DELAY_MS : undefined;
  const value = typeof raw === 'string' && /^\d{1,16}$/.test(raw.trim()) ? Number(raw.trim()) : raw;
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : DAY_MS;
}
export const UPLOAD_IDLE_MS = DAY_MS;        // an upload in parts untouched this long is abandoned
export const KEY_CLAIMED_BYTES_MAX = 20 * 1024 * 1024 * 1024;   // 20 GiB distinct claimed bytes per publishing key
export function keyClaimedBytesMax(env) {
  const raw = env ? env.MODS_KEY_CLAIMED_BYTES_MAX : undefined;
  const value = typeof raw === 'string' && /^\d{1,16}$/.test(raw.trim()) ? Number(raw.trim()) : raw;
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : KEY_CLAIMED_BYTES_MAX;
}
export const SCHEMA_VERSION = 8;

export function utcDayStart(now) {
  return Math.floor(now / DAY_MS) * DAY_MS;
}

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS store_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  /* A blob: one file's bytes, once. pack and at say where its header starts in the pack; the bytes
   * follow the hlen header bytes. crc is the CRC-32 the check computed (the archive route's). broken:
   * its pack is missing from R2; a later upload of the blob repairs it. One B-tree keyed by the
   * SHA-256 (no row id, no second index): a blob row is one row written, not three (R-DS6; the
   * account's rows written are billed). Finding a pack's blobs (a missing pack) scans, which is rare. */
  'CREATE TABLE IF NOT EXISTS blob (sha TEXT PRIMARY KEY, size INTEGER NOT NULL, ' +
    'crc INTEGER NOT NULL, pack INTEGER NOT NULL, at INTEGER NOT NULL, hlen INTEGER NOT NULL, hdr TEXT NOT NULL, ' +
    'broken INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID',
  // Additive schema 8 metadata. A transfer owns the lease until the commit, even
  // if a separate map drops the last existing claim between plan and commit.
  'CREATE TABLE IF NOT EXISTS transfer (id TEXT PRIMARY KEY, publisher TEXT NOT NULL, expires INTEGER NOT NULL, state TEXT NOT NULL) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS transfer_unit (id TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY(hash,id)) WITHOUT ROWID',
  'CREATE INDEX IF NOT EXISTS transfer_id ON transfer_unit(id)',
  'CREATE TABLE IF NOT EXISTS transfer_object (object TEXT PRIMARY KEY, id TEXT NOT NULL, upload TEXT) WITHOUT ROWID',
  'CREATE INDEX IF NOT EXISTS transfer_object_id ON transfer_object(id)',
  'CREATE TABLE IF NOT EXISTS transfer_spec (id TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(id,seq)) WITHOUT ROWID',
  /* A pack: an R2 object of blobs. live counts the blob rows pointing into it. */
  'CREATE TABLE IF NOT EXISTS pack (id INTEGER PRIMARY KEY, object TEXT NOT NULL UNIQUE, size INTEGER NOT NULL, ' +
    'live INTEGER NOT NULL, live_bytes INTEGER NOT NULL, created INTEGER NOT NULL)',
  /* A unit: its manifest (the canonical bytes, inline, or an R2 object when over MANIFEST_INLINE),
   * what it carries, its claim count, the start of staging while awaiting a claim, and day-granular
   * last_wanted telemetry (updated at most once per UTC day; no automatic expiry). */
  'CREATE TABLE IF NOT EXISTS unit (id INTEGER PRIMARY KEY, hash TEXT NOT NULL UNIQUE, manifest TEXT, manifest_object TEXT, ' +
    'mlen INTEGER NOT NULL, size INTEGER NOT NULL, files INTEGER NOT NULL, spelled TEXT, root_kind TEXT NOT NULL, ' +
    'root_name TEXT NOT NULL, created INTEGER NOT NULL, claims INTEGER NOT NULL DEFAULT 0, unclaimed_at INTEGER, ' +
    'state TEXT NOT NULL, uploaded_by TEXT, last_wanted INTEGER)',
  'CREATE INDEX IF NOT EXISTS unit_unclaimed ON unit (claims, unclaimed_at)',
  /* The blobs a unit names, by SHA-256 (a blob row exists once its bytes are held). A blob's
   * references are counted from here. */
  'CREATE TABLE IF NOT EXISTS unit_blob (unit INTEGER NOT NULL, sha TEXT NOT NULL, size INTEGER NOT NULL, script INTEGER, PRIMARY KEY (unit, sha)) WITHOUT ROWID',
  'CREATE INDEX IF NOT EXISTS unit_blob_by_sha ON unit_blob (sha)',
  /* An upload in parts of one large blob. */
  'CREATE TABLE IF NOT EXISTS upload (sha TEXT NOT NULL, size INTEGER NOT NULL, object TEXT NOT NULL, upload TEXT NOT NULL, ' +
    'part_size INTEGER NOT NULL, parts INTEGER NOT NULL, etags TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, ' +
    'PRIMARY KEY (sha, size))',
  'CREATE INDEX IF NOT EXISTS upload_idle ON upload (updated)',
  /* A published map's claim (one per item and secret): the SHA-256 of its secret, the publishing
   * key that last changed it, its rev (D33), and day-granular last_asserted telemetry. */
  'CREATE TABLE IF NOT EXISTS map_claim (id TEXT PRIMARY KEY, ref TEXT NOT NULL, secret TEXT NOT NULL, key TEXT, ' +
    "state TEXT NOT NULL DEFAULT 'active', " +
    'rev INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, last_asserted INTEGER)',
  'CREATE UNIQUE INDEX IF NOT EXISTS map_claim_by_secret ON map_claim (ref, secret)',
  'CREATE INDEX IF NOT EXISTS map_claim_by_key ON map_claim (key)',
  'CREATE TABLE IF NOT EXISTS map_claim_unit (claim TEXT NOT NULL, unit TEXT NOT NULL, PRIMARY KEY (claim, unit)) WITHOUT ROWID',
  'CREATE INDEX IF NOT EXISTS map_claim_unit_by_unit ON map_claim_unit (unit)',
  /* Publishing keys (base64url public halves) and the account names bound to them (D31). */
  'CREATE TABLE IF NOT EXISTS publisher (key TEXT PRIMARY KEY, first_seen INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS publisher_name (name TEXT PRIMARY KEY, display TEXT NOT NULL, key TEXT NOT NULL UNIQUE, bound INTEGER NOT NULL)',
  /* Units moderation removed: never served or uploaded again (5.19). */
  'CREATE TABLE IF NOT EXISTS blocked (hash TEXT PRIMARY KEY, reason TEXT NOT NULL, created INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS blocked_blob (sha TEXT PRIMARY KEY, reason TEXT NOT NULL, created INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS blob_sanction (sha TEXT NOT NULL, mod TEXT NOT NULL, reason TEXT NOT NULL, PRIMARY KEY(sha, mod)) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS moderation_fence (mod TEXT PRIMARY KEY, fence INTEGER NOT NULL, blocked INTEGER NOT NULL)',
  // A removed release may have no sanctionable blobs if every file has another owner.
  'CREATE TABLE IF NOT EXISTS moderation_hold (mod TEXT NOT NULL, unit TEXT NOT NULL, PRIMARY KEY(mod,unit)) WITHOUT ROWID',
  'CREATE INDEX IF NOT EXISTS moderation_hold_by_unit ON moderation_hold(unit)',
  /* R2 objects no row names any more, to delete. */
  'CREATE TABLE IF NOT EXISTS dead (object TEXT PRIMARY KEY, queued INTEGER NOT NULL)',
  /* Packs holding bytes no blob row uses any more (bytes: headers and data of the blobs that left or
   * arrived twice): the purge compacts them. Added with no schema bump: an existing store keeps its rows. */
  'CREATE TABLE IF NOT EXISTS pack_slack (pack INTEGER PRIMARY KEY, bytes INTEGER NOT NULL)',
  /* The objects of compacted packs, kept until `after` (the stream deadline) so a download that read the
   * old location finds it, then moved to the delete queue. */
  'CREATE TABLE IF NOT EXISTS dead_later (object TEXT PRIMARY KEY, after INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS dead_later_due ON dead_later(after)',
];

const HEX64 = /^[0-9a-f]{64}$/;
const HEX32 = /^[0-9a-f]{32}$/;
/* Every object this store writes: an uploaded unit archive (a pack), a blob uploaded in parts (a
 * pack of one), a large manifest. A compacted pack keeps its old key and adds .<32 hex>, so it sorts
 * where the old one did (a unit's archive orders its files by pack key). */
const OBJECT = /^((pack|blob)\/[0-9a-f]{64}\/[0-9a-f]{32}(\.[0-9a-f]{32})?|manifest\/[0-9a-f]{64}\/[0-9a-f]{32})$/;
const KEY_RE = /^[A-Za-z0-9_-]{87}$/;        // base64url of a 65-byte P-256 public point, unpadded
const SQL_VARS_MAX = 96;                     // workerd DO SQLite caps bound parameters at 100 per statement

function rows(storage, query, ...bindings) {
  return storage.sql.exec(query, ...bindings).toArray();
}

function one(storage, query, ...bindings) {
  return rows(storage, query, ...bindings)[0] || null;
}

function hashList(value) {
  if (!Array.isArray(value) || !value.every(hash => typeof hash === 'string' && HEX64.test(hash))) throw new Error('bad hash list');
  return [...new Set(value)];
}

export function checkObject(object) {
  if (typeof object !== 'string' || !OBJECT.test(object)) throw new Error('bad object');
}

function tableColumns(storage, table) {
  return new Set(rows(storage, 'PRAGMA table_info(' + table + ')').map(row => row.name));
}

function ensureRegistryTables(storage) {
  for (const statement of SCHEMA) storage.sql.exec(statement);
  const columns = tableColumns(storage, 'blob');
  // Older stores used raw bytes and inherit the canonical size and digest.
  for (const [name, type] of [['codec', 'TEXT'], ['stored_size', 'INTEGER'], ['stored_sha256', 'TEXT'], ['part_sha256', 'TEXT'], ['frames', 'TEXT']]) {
    if (!columns.has(name)) storage.sql.exec('ALTER TABLE blob ADD COLUMN ' + name + ' ' + type);
  }
  if (!tableColumns(storage, 'unit_blob').has('script')) storage.sql.exec('ALTER TABLE unit_blob ADD COLUMN script INTEGER');
}

export function initializeRegistry(storage) {
  return storage.transactionSync(() => {
    const tables = rows(storage, "SELECT name FROM sqlite_master WHERE type = 'table'")
      .map(row => row.name).filter(name => !name.startsWith('_cf_') && !name.startsWith('sqlite_'));
    const version = tables.includes('store_meta') ? one(storage, "SELECT value FROM store_meta WHERE key = 'schema'") : null;
    if (tables.length && ['5','6','7'].includes(version?.value) && tables.includes('unit') && tables.includes('map_claim')) {
      storage.sql.exec('DROP TABLE IF EXISTS asked');
      if (!tableColumns(storage, 'unit').has('last_wanted')) {
        storage.sql.exec('ALTER TABLE unit ADD COLUMN last_wanted INTEGER');
      }
      if (!tableColumns(storage, 'map_claim').has('last_asserted')) {
        storage.sql.exec('ALTER TABLE map_claim ADD COLUMN last_asserted INTEGER');
      }
      if (!tableColumns(storage, 'map_claim').has('state')) {
        storage.sql.exec("ALTER TABLE map_claim ADD COLUMN state TEXT NOT NULL DEFAULT 'active'");
      }
      ensureRegistryTables(storage);
      // Earlier registries reused unclaimed_at for begin, retry and release. A final release
      // stamped the claim and its units with the same clock reading in one transaction.
      // Preserve pending uploads, original begins and renewals without a matching release.
      storage.sql.exec("UPDATE unit SET unclaimed_at=NULL WHERE claims=0 AND state='held' AND unclaimed_at>created " +
        "AND unclaimed_at IN (SELECT updated FROM map_claim WHERE state='released' OR rev>1)");
      storage.sql.exec('UPDATE dead_later SET after=after-?+?', DAY_MS, SHARED_PACK_DRAIN_MS);
      storage.sql.exec("UPDATE store_meta SET value = ? WHERE key = 'schema'", String(SCHEMA_VERSION));
      return true;
    }
    if (tables.length && version?.value !== String(SCHEMA_VERSION)) throw new Error('Unexpected unit registry schema');
    ensureRegistryTables(storage);
    if (!version) storage.sql.exec("INSERT INTO store_meta (key, value) VALUES ('schema', ?)", String(SCHEMA_VERSION));
    return false;
  });
}

/* ---------------- the delete queue ---------------- */

function bury(storage, objects, now) {
  const queued = [];
  for (const object of objects) {
    if (!object || one(storage, 'SELECT 1 FROM pack WHERE object=? UNION ALL SELECT 1 FROM upload WHERE object=? ' +
      'UNION ALL SELECT 1 FROM dead_later WHERE object=? LIMIT 1', object, object, object)) continue;
    storage.sql.exec('INSERT INTO dead (object, queued) VALUES (?, ?) ON CONFLICT(object) DO NOTHING', object, now);
    queued.push(object);
  }
  return queued;
}

export function deadObjects(storage, limit) {
  return rows(storage, 'SELECT object FROM dead ORDER BY queued LIMIT ?', limit).map(row => row.object);
}

export function forgetDead(storage, objects) {
  for (const object of objects) storage.sql.exec('DELETE FROM dead WHERE object = ?', object);
  return true;
}

/* Which of these keys (an R2 listing's page) no row names: the sweep deletes them. */
export function unnamedObjects(storage, keys) {
  return keys.filter(key => !(
    one(storage, 'SELECT 1 AS hit FROM pack WHERE object = ?', key) ||
    one(storage, 'SELECT 1 AS hit FROM upload WHERE object = ?', key) ||
    one(storage, 'SELECT 1 AS hit FROM transfer_object WHERE object = ?', key) ||
    one(storage, 'SELECT 1 AS hit FROM unit WHERE manifest_object = ?', key) ||
    one(storage, 'SELECT 1 AS hit FROM dead WHERE object = ?', key) ||
    one(storage, 'SELECT 1 AS hit FROM dead_later WHERE object = ?', key)));
}

/* The compacted packs' old objects whose delay has passed go to the delete queue. Returns how many. */
export function dueDead(storage, now, limit) {
  return storage.transactionSync(() => {
    const due = rows(storage, 'SELECT object FROM dead_later WHERE after <= ? ORDER BY after LIMIT ?', now, limit).map(r => r.object);
    for (const object of due) storage.sql.exec('DELETE FROM dead_later WHERE object = ?', object);
    bury(storage, due, now);
    return due.length;
  });
}

/* ---------------- blobs and packs ---------------- */

/* A blob row that is held: present and not broken. */
function goodBlob(storage, sha) {
  return one(storage, 'SELECT sha, size FROM blob WHERE sha = ? AND broken = 0', sha);
}

/* Blob rows left packs ({ pack id -> [count, bytes] }): each pack's counts change once, and a pack goes when no blob
 * row points into it. Returns the objects queued; `tally.packs` (when given) counts the packs deleted. */
function unlinkFromPacks(storage, left, now, tally = null) {
  const queued = [];
  for (const [packId, [count, bytes, occupied]] of left) {
    storage.sql.exec('UPDATE pack SET live = live - ?, live_bytes = live_bytes - ? WHERE id = ?', count, bytes, packId);
    const pack = one(storage, 'SELECT object, live FROM pack WHERE id = ?', packId);
    if (pack && pack.live <= 0) {
      storage.sql.exec('DELETE FROM pack WHERE id = ?', packId);
      storage.sql.exec('DELETE FROM pack_slack WHERE pack = ?', packId);
      queued.push(...bury(storage, [pack.object], now));
      tally?.compact?.delete(packId);
      if (tally) tally.packs++;
    } else if (pack) {
      addSlack(storage, packId, occupied);
      tally?.compact?.add(packId);
    }
  }
  return queued;
}

/* `bytes` of pack `packId` no blob row uses any more: the purge compacts it. */
function addSlack(storage, packId, bytes) {
  if (bytes > 0) {
    storage.sql.exec('INSERT INTO pack_slack (pack, bytes) VALUES (?, ?) ON CONFLICT(pack) DO UPDATE SET bytes = bytes + excluded.bytes', packId, bytes);
  }
}

/* A blob row left pack `packId`: [count, data bytes, bytes it occupied there (header and data)]. */
function leaving(left, packId, size, hlen) {
  const was = left.get(packId) || [0, 0, 0];
  left.set(packId, [was[0] + 1, was[1] + size, was[2] + hlen + size]);
}

/* Deletes the blob rows of `shas` that no unit names any more. Returns the objects queued; `tally`
 * (when given) counts the blobs and packs deleted. */
function dropUnnamedBlobs(storage, shas, now, tally = null) {
  const left = new Map();
  for (const sha of new Set(shas)) {
    if (one(storage, 'SELECT 1 AS hit FROM unit_blob WHERE sha = ? LIMIT 1', sha)) continue;
    const blob = one(storage, 'SELECT pack, coalesce(stored_size,size) AS size, hlen FROM blob WHERE sha = ?', sha);
    if (!blob) continue;
    storage.sql.exec('DELETE FROM blob WHERE sha = ?', sha);
    leaving(left, blob.pack, blob.size, blob.hlen);
    if (tally) tally.blobs++;
  }
  return unlinkFromPacks(storage, left, now, tally);
}

/* The SHA-256s a unit names that the store does not hold whole. */
function missingOf(storage, unitId) {
  return rows(storage, 'SELECT x.sha AS sha FROM unit_blob x LEFT JOIN blob b ON b.sha = x.sha AND b.size = x.size AND b.broken = 0 ' +
    'WHERE x.unit = ? AND b.sha IS NULL ORDER BY x.sha', unitId).map(r => r.sha);
}

/* Pending units naming any of `shas` that now have every blob: held. */
function promote(storage, shas, now) {
  const held = [];
  const seen = new Set();
  const unique = [...new Set(shas)];
  for (let i = 0; i < unique.length; i += SQL_VARS_MAX) {
    const chunk = unique.slice(i, i + SQL_VARS_MAX);
    for (const r of rows(storage, "SELECT DISTINCT u.id AS id, u.hash AS hash FROM unit_blob x JOIN unit u ON u.id = x.unit " +
      "WHERE x.sha IN (" + placeholders(chunk.length) + ") AND u.state = 'pending'", ...chunk)) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      if (!isBlocked(storage, r.hash) && !missingOf(storage, r.id).length) {
        storage.sql.exec("UPDATE unit SET state = 'held' WHERE id = ?", r.id);
        held.push(r.hash);
      }
    }
  }
  void now;
  return held;
}

/* Records `object` (`size` bytes) as a pack holding `blobs` ([{ sha, size, crc, at, hlen, hdr }]: each
 * blob's header offset in the object). A blob the store holds whole already is dead space here; a
 * broken blob is repaired by this copy (its old pack loses it); a new blob is added. A pack that holds
 * no live blob goes to the delete queue. Inside a transaction. Returns { packId, discard, added }. */
function recordPack(storage, object, size, blobs, now) {
  storage.sql.exec('INSERT INTO pack (object, size, live, live_bytes, created) VALUES (?, ?, 0, 0, ?)', object, size, now);
  const packId = one(storage, 'SELECT id FROM pack WHERE object = ?', object).id;
  let live = 0, liveBytes = 0, slack = 0;
  const discard = [];
  const added = [];
  const left = new Map();
  for (const b of blobs) {
    if (!HEX64.test(b.sha) || !Number.isSafeInteger(b.size) || !Number.isSafeInteger(b.at) || !Number.isSafeInteger(b.hlen) ||
        !Number.isSafeInteger(b.crc) || typeof b.hdr !== 'string') throw new Error('bad blob');
    const blob = one(storage, 'SELECT broken, pack, coalesce(stored_size,size) AS size, hlen FROM blob WHERE sha = ?', b.sha);
    const stored = b.stored_size ?? b.size;
    if (blob && !blob.broken) { slack += b.hlen + stored; continue; }   // held already: its copy here is slack
    if (blob) {
      storage.sql.exec('UPDATE blob SET size = ?, crc = ?, pack = ?, at = ?, hlen = ?, hdr = ?, broken = 0, codec = ?, stored_size = ?, stored_sha256 = ?, part_sha256 = ?, frames = ? WHERE sha = ?',
        b.size, b.crc, packId, b.at, b.hlen, b.hdr, b.codec ?? null, stored, b.stored_sha256 ?? b.sha, b.part_sha256 ?? null, b.frames ?? null, b.sha);
      leaving(left, blob.pack, blob.size, blob.hlen);
    } else {
      storage.sql.exec('INSERT INTO blob (sha, size, crc, pack, at, hlen, hdr, codec, stored_size, stored_sha256, part_sha256, frames) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        b.sha, b.size, b.crc, packId, b.at, b.hlen, b.hdr, b.codec ?? null, stored, b.stored_sha256 ?? b.sha, b.part_sha256 ?? null, b.frames ?? null);
    }
    live++; liveBytes += stored;
    added.push(b.sha);
  }
  discard.push(...unlinkFromPacks(storage, left, now));
  if (live) { storage.sql.exec('UPDATE pack SET live = ?, live_bytes = ? WHERE id = ?', live, liveBytes, packId); addSlack(storage, packId, slack); }
  else { storage.sql.exec('DELETE FROM pack WHERE id = ?', packId); discard.push(...bury(storage, [object], now)); }
  return { packId, discard, added };
}

/* A request found a pack missing from R2: its blobs are broken (not served, and missing to every
 * unit that names them) until an upload of them repairs them. */
export function markBroken(storage, object, now) {
  checkObject(object);
  return storage.transactionSync(() => {
    const pack = one(storage, 'SELECT id FROM pack WHERE object = ?', object);
    if (!pack) return { blobs: 0 };
    storage.sql.exec('UPDATE blob SET broken = 1 WHERE pack = ?', pack.id);
    const n = one(storage, 'SELECT count(*) AS n FROM blob WHERE pack = ?', pack.id).n;
    console.log('mods: ' + object + ' is missing; ' + n + ' blob(s) wait for a repair');
    void now;
    return { blobs: n };
  });
}

/* ---------------- compaction ---------------- */

/* Up to `limit` packs that hold slack, with their blobs in the order they lie: [{ pack, object, size,
 * slack, blobs: [{ sha, at, hlen, size }] }]. A pack with a broken blob (its object is missing) waits
 * for its repair. Finding a pack's blobs scans the blob table (no index by pack): once per call. */
export function compactionPlan(storage, limit, only = null) {
  const filter = only ? 'WHERE s.pack IN (' + placeholders(only.length) + ') ' : '';
  const packs = rows(storage, 'SELECT s.pack AS id, s.bytes AS slack, p.object AS object, p.size AS size, p.live AS live ' +
    'FROM pack_slack s JOIN pack p ON p.id = s.pack JOIN blob b ON b.pack = p.id ' + filter + 'GROUP BY s.pack ' +
    'HAVING max(b.broken) = 0 AND count(*) = p.live ORDER BY s.pack LIMIT ?', ...(only || []), limit);
  if (!packs.length) return [];
  const blobs = new Map(packs.map(p => [p.id, []]));
  for (const b of rows(storage, 'SELECT sha, pack, at, hlen, coalesce(stored_size,size) AS size, broken FROM blob WHERE pack IN (' + packs.map(() => '?').join(', ') +
    ') ORDER BY pack, at', ...packs.map(p => p.id))) {
    blobs.get(b.pack).push({ sha: b.sha, at: b.at, hlen: b.hlen, size: b.size });
  }
  return packs.map(p => ({ pack: p.id, object: p.object, size: p.size, slack: p.slack, blobs: blobs.get(p.id) }));
}

/* A compacted copy of pack `pack` (its object `object`) is stored as `newObject` (`newSize` bytes),
 * each of `blobs` ([{ sha, at, newAt }]) at newAt. The switch happens only if the pack still holds
 * exactly those blobs at those places; otherwise nothing changes and the copy is queued for deletion.
 * The old object is kept until `now + delay`, so a download that read its location still finds it.
 * Returns { switched, freed, discard }. */
export function switchPack(storage, { pack, object, newObject, newSize, blobs }, now, delay = SHARED_PACK_DRAIN_MS) {
  checkObject(object);
  checkObject(newObject);
  if (!Number.isSafeInteger(pack) || !Number.isSafeInteger(newSize) || newSize < 0 || !Array.isArray(blobs)) throw new Error('bad switch');
  return storage.transactionSync(() => {
    const p = one(storage, 'SELECT object, size, live FROM pack WHERE id = ?', pack);
    // A lost switch reply must never place its successful destination on the delete queue.
    if (one(storage, 'SELECT 1 FROM pack WHERE object = ?', newObject)) return { switched: false, freed: 0, discard: [] };
    const same = p && p.object === object && p.live === blobs.length && new Set(blobs.map(b => b.sha)).size === blobs.length &&
      blobs.every(b => {
        const row = one(storage, 'SELECT pack, at, broken FROM blob WHERE sha = ?', b.sha);
        return row && row.pack === pack && row.at === b.at && !row.broken && Number.isSafeInteger(b.newAt);
      });
    if (!same) return { switched: false, freed: 0, discard: bury(storage, [newObject], now) };
    for (const b of blobs) storage.sql.exec('UPDATE blob SET at = ? WHERE sha = ?', b.newAt, b.sha);
    storage.sql.exec('UPDATE pack SET object = ?, size = ? WHERE id = ?', newObject, newSize, pack);
    storage.sql.exec('DELETE FROM pack_slack WHERE pack = ?', pack);
    storage.sql.exec('INSERT INTO dead_later (object, after) VALUES (?, ?) ON CONFLICT(object) DO NOTHING', object, now + delay);
    return { switched: true, freed: p.size - newSize, discard: [] };
  });
}

/* Where a blob's bytes are, for GET /mods/blob/<sha>: { object, at, size, crc }, or null when it is
 * not held or no held unit names it. */
function encoding(row) {
  return row.codec ? { codec: row.codec, stored_size: row.stored_size, stored_sha256: row.stored_sha256,
    ...(row.frames && { frames: JSON.parse(row.frames) }) } : {};
}

export function blobLocation(storage, sha) {
  if (!HEX64.test(sha)) return null;
  if (one(storage, 'SELECT 1 FROM blocked_blob WHERE sha = ?', sha)) return { blocked: true };
  const r = one(storage, "SELECT b.size AS size, b.crc AS crc, b.codec, b.stored_size, b.stored_sha256, b.frames, b.at AS at, b.hlen AS hlen, p.object AS object FROM blob b JOIN pack p ON p.id = b.pack " +
    "WHERE b.sha = ? AND b.broken = 0 AND EXISTS (SELECT 1 FROM unit_blob x JOIN unit u ON u.id = x.unit WHERE x.sha = b.sha AND u.state = 'held')", sha);
  return r ? { object: r.object, at: r.at + r.hlen, size: r.size, crc: r.crc, ...encoding(r) } : null;
}

/* ---------------- units ---------------- */

function isBlocked(storage, hash) {
  return !!one(storage, 'SELECT 1 FROM blocked WHERE hash = ? UNION ALL SELECT 1 FROM unit u ' +
    'JOIN unit_blob x ON x.unit = u.id JOIN blocked_blob b ON b.sha = x.sha WHERE u.hash = ? LIMIT 1', hash, hash);
}

function touchWanted(storage, unitId, lastWanted, now) {
  if (now === null || now === undefined) return false;
  const today = utcDayStart(now);
  if (lastWanted !== null && lastWanted >= today) return false;
  storage.sql.exec('UPDATE unit SET last_wanted = ? WHERE id = ?', today, unitId);
  return true;
}

function touchAssertedForUnit(storage, unitHash, key, now) {
  if (!key || now === null || now === undefined) return 0;
  const today = utcDayStart(now);
  const stale = rows(storage, 'SELECT c.id AS id FROM map_claim c JOIN map_claim_unit cu ON cu.claim = c.id ' +
    'WHERE cu.unit = ? AND c.key = ? AND (c.last_asserted IS NULL OR c.last_asserted < ?)', unitHash, key, today);
  for (const r of stale) storage.sql.exec('UPDATE map_claim SET last_asserted = ? WHERE id = ?', today, r.id);
  return stale.length;
}

/* The status of each unit (SPEC 10.2 POST /mods/units): held (served now: every blob held), removed
 * (moderation blocked it), else missing. Records day-granular last_wanted on held units, throttled
 * to at most one SQLite write per unit per UTC day. */
export function unitStatus(storage, hashes, now = null) {
  const list = hashList(hashes);
  return storage.transactionSync(() => {
    const out = {};
    for (const hash of list) {
      if (isBlocked(storage, hash)) { out[hash] = 'removed'; continue; }
      const u = one(storage, 'SELECT id, state, last_wanted FROM unit WHERE hash = ?', hash);
      if (u && u.state === 'held' && !missingOf(storage, u.id).length) {
        out[hash] = 'held';
        touchWanted(storage, u.id, u.last_wanted, now);
      } else {
        out[hash] = 'missing';
      }
    }
    return out;
  });
}

/* The status and manifest source of each unit (POST /mods/units/manifests, GET /mods/unit/<hash>/manifest):
 * held (with inline manifest text or external manifestObject key), removed (moderation blocked it),
 * else missing. Records day-granular last_wanted on held units, throttled to at most one SQLite
 * write per unit per UTC day. */
export function unitManifests(storage, hashes, now = null) {
  const list = hashList(hashes);
  return storage.transactionSync(() => {
    const out = {};
    for (const hash of list) {
      if (isBlocked(storage, hash)) { out[hash] = { state: 'removed' }; continue; }
      const u = one(storage, 'SELECT id, state, manifest, manifest_object, last_wanted FROM unit WHERE hash = ?', hash);
      if (u && u.state === 'held' && !missingOf(storage, u.id).length) {
        touchWanted(storage, u.id, u.last_wanted, now);
        out[hash] = u.manifest !== null && u.manifest !== undefined
          ? { state: 'held', manifest: u.manifest }
          : { state: 'held', manifestObject: u.manifest_object };
      } else {
        out[hash] = { state: 'missing' };
      }
    }
    return out;
  });
}

/* One unit's row, or null. */
export function unitRow(storage, hash) {
  if (!HEX64.test(hash)) throw new Error('bad unit');
  return one(storage, 'SELECT id, hash, manifest, manifest_object, mlen, size, files, spelled, root_kind, root_name, created, claims, ' +
    'unclaimed_at, state, uploaded_by, last_wanted FROM unit WHERE hash = ?', hash);
}

/* What serving a unit needs: { state: 'held', manifest | manifestObject, mlen, size, blobs? } when
 * held, { state: 'removed' } when moderation blocked the unit or any of its blobs, else
 * { state: 'missing' } (unknown, pending, or a blob not held). */
export function unitServed(storage, hash, withBlobs = false, now = null, checkSnapPack = false) {
  if (!HEX64.test(hash)) return { state: 'missing' };
  return storage.transactionSync(() => {
    if (isBlocked(storage, hash)) return { state: 'removed' };
    const u = one(storage, "SELECT id, manifest, manifest_object, mlen, size, last_wanted FROM unit WHERE hash = ? AND state = 'held'", hash);
    if (!u || missingOf(storage, u.id).length) return { state: 'missing' };
    touchWanted(storage, u.id, u.last_wanted, now);
    const out = { state: 'held', manifest: u.manifest, manifestObject: u.manifest_object, mlen: u.mlen, size: u.size };
    if (withBlobs) {
      out.blobs = {};
      for (const r of rows(storage, 'SELECT b.sha AS sha, b.size AS size, b.crc AS crc, b.codec, b.stored_size, b.stored_sha256, b.frames, b.at AS at, b.hlen AS hlen, b.hdr AS hdr, p.object AS object ' +
        'FROM unit_blob x JOIN blob b ON b.sha = x.sha JOIN pack p ON p.id = b.pack WHERE x.unit = ?', u.id)) {
        out.blobs[r.sha] = { object: r.object, at: r.at + r.hlen, size: r.size, crc: r.crc, ...encoding(r), hlen: r.hlen, hdr: r.hdr };
      }
    }
    if (checkSnapPack) {
      out.snapPack = !!one(storage, "SELECT 1 FROM unit_blob x JOIN blob b ON b.sha=x.sha WHERE x.unit=? AND b.codec='spk1' LIMIT 1", u.id);
    }
    return out;
  });
}

function validateBeginUnitInput(u) {
  if (!u || typeof u !== 'object') throw new Error('bad unit');
  const { hash, manifest = null, manifestObject = null, mlen, size, files, rootKind, rootName } = u;
  if (!HEX64.test(hash) || !Number.isSafeInteger(mlen) || mlen < 1 || !Number.isSafeInteger(size) || size < 0 ||
      !Array.isArray(files) || typeof rootKind !== 'string' || typeof rootName !== 'string' ||
      (manifest === null) === (manifestObject === null)) throw new Error('bad unit');
  if (manifestObject !== null) checkObject(manifestObject);
  for (const f of files) if (!Array.isArray(f) || !HEX64.test(f[0]) || !Number.isSafeInteger(f[1]) || f[1] < 0) throw new Error('bad unit');
}

function placeholders(count) {
  return Array(count).fill('?').join(', ');
}

function hasBlockedBlob(storage, shas) {
  for (let i = 0; i < shas.length; i += SQL_VARS_MAX) {
    const chunk = shas.slice(i, i + SQL_VARS_MAX);
    if (one(storage, 'SELECT 1 AS hit FROM blocked_blob WHERE sha IN (' + placeholders(chunk.length) + ') LIMIT 1', ...chunk)) return true;
  }
  return false;
}

function blockedBlobSet(storage, shas) {
  const out = new Set();
  for (let i = 0; i < shas.length; i += SQL_VARS_MAX) {
    const chunk = shas.slice(i, i + SQL_VARS_MAX);
    for (const r of rows(storage, 'SELECT sha FROM blocked_blob WHERE sha IN (' + placeholders(chunk.length) + ')', ...chunk)) out.add(r.sha);
  }
  return out;
}

function loadBlobsMap(storage, shas) {
  const out = new Map();
  for (let i = 0; i < shas.length; i += SQL_VARS_MAX) {
    const chunk = shas.slice(i, i + SQL_VARS_MAX);
    for (const r of rows(storage, 'SELECT sha, size, broken, codec FROM blob WHERE sha IN (' + placeholders(chunk.length) + ')', ...chunk)) {
      out.set(r.sha, r);
    }
  }
  return out;
}

function insertUnitBlobs(storage, unitId, files, scripts) {
  const scriptHashes = new Set(scripts);
  const rowsPerBatch = Math.floor(SQL_VARS_MAX / 4);
  for (let i = 0; i < files.length; i += rowsPerBatch) {
    const chunk = files.slice(i, i + rowsPerBatch);
    const values = chunk.map(() => '(?, ?, ?, ?)').join(', ');
    const bindings = [];
    for (const [sha, n] of chunk) bindings.push(unitId, sha, n, scripts ? Number(scriptHashes.has(sha)) : null);
    storage.sql.exec('INSERT INTO unit_blob (unit, sha, size, script) VALUES ' + values + ' ON CONFLICT DO NOTHING', ...bindings);
  }
}

function usesSnapPackScript(scripts, blobs) {
  return scripts.some(sha => {
    const blob = blobs.get(sha);
    return blob?.codec === 'spk1' && !blob.broken;
  });
}

function missingFromBlobs(files, blobs) {
  const missing = [];
  for (const [sha, n] of files) {
    const b = blobs.get(sha);
    if (!b || b.broken || b.size !== n) missing.push(sha);
  }
  missing.sort();
  return missing;
}

function touchAssertedForUnits(storage, unitHashes, key, now) {
  if (!key || !unitHashes.length || now === null || now === undefined) return 0;
  const today = utcDayStart(now);
  const unique = [...new Set(unitHashes)];
  const staleIds = new Set();
  const hashChunkMax = SQL_VARS_MAX - 2;
  for (let i = 0; i < unique.length; i += hashChunkMax) {
    const chunk = unique.slice(i, i + hashChunkMax);
    for (const r of rows(storage, 'SELECT DISTINCT c.id AS id FROM map_claim c JOIN map_claim_unit cu ON cu.claim = c.id ' +
      'WHERE c.key = ? AND (c.last_asserted IS NULL OR c.last_asserted < ?) AND cu.unit IN (' + placeholders(chunk.length) + ')',
      key, today, ...chunk)) {
      staleIds.add(r.id);
    }
  }
  const ids = [...staleIds];
  const idChunkMax = SQL_VARS_MAX - 1;
  for (let i = 0; i < ids.length; i += idChunkMax) {
    const chunk = ids.slice(i, i + idChunkMax);
    storage.sql.exec('UPDATE map_claim SET last_asserted = ? WHERE id IN (' + placeholders(chunk.length) + ')', today, ...chunk);
  }
  return ids.length;
}

/* The begin of a unit's upload (SPEC 10.2 POST /mods/unit/<hash>/begin): the Worker checked the
 * manifest (its hash, its shape) and gives what it says: { hash, manifest (text) or manifestObject,
 * mlen, size, files: [[sha, size], ...] (one per distinct blob), spelled, rootKind, rootName, key }.
 * A blocked hash: { blocked }. A held unit: { held: true } (its staging window restarts while nothing
 * claims it, so a publish in progress never meets a purge), or the blobs a repair needs. A new or
 * pending unit is recorded pending, its blobs linked, and { missing } answered; { held: true } when
 * the store already holds every blob. A blob the store holds at another size than the manifest
 * gives: { conflict: sha } (the manifest is wrong: a SHA-256 names one content). Returns, too, the
 * objects the caller deletes (a manifest object of a unit that already had one). */
export function beginUnit(storage, u, now) {
  validateBeginUnitInput(u);
  const { hash, manifest = null, manifestObject = null, mlen, size, files, scripts = [], spelled = null, rootKind, rootName, key = null } = u;
  const shas = files.map(([sha]) => sha);
  return storage.transactionSync(() => {
    const discard = manifestObject ? [manifestObject] : [];
    if (isBlocked(storage, hash) || hasBlockedBlob(storage, shas)) return { blocked: true, discard: bury(storage, discard, now) };
    const blobs = loadBlobsMap(storage, shas);
    if (usesSnapPackScript(scripts, blobs)) return { snapPackScript: true, discard: bury(storage, discard, now) };
    for (const [sha, n] of files) {
      const blob = blobs.get(sha);
      if (blob && blob.size !== n) return { conflict: sha, discard: bury(storage, discard, now) };
    }
    const today = utcDayStart(now);
    let row = one(storage, 'SELECT id, state, claims, last_wanted, manifest_object FROM unit WHERE hash = ?', hash);
    const missing = missingFromBlobs(files, blobs);
    if (row) {
      // A new verified copy can repair a missing external manifest. Each object key is write-once.
      if (manifestObject && u.repairObject && row.manifest_object === u.repairObject) {
        storage.sql.exec('UPDATE unit SET manifest_object = ? WHERE id = ?', manifestObject, row.id);
        discard.splice(0, 1, row.manifest_object);
      }
      if (row.claims <= 0) storage.sql.exec('UPDATE unit SET unclaimed_at = ? WHERE id = ?', now, row.id);
      touchWanted(storage, row.id, row.last_wanted, now);
      touchAssertedForUnit(storage, hash, key, now);
      if (!missing.length && row.state !== 'held') storage.sql.exec("UPDATE unit SET state = 'held' WHERE id = ?", row.id);
    } else {
      const nextState = missing.length ? 'pending' : 'held';
      storage.sql.exec('INSERT INTO unit (hash, manifest, manifest_object, mlen, size, files, spelled, root_kind, root_name, created, ' +
        'claims, unclaimed_at, state, uploaded_by, last_wanted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)',
        hash, manifest, manifestObject, mlen, size, files.length, spelled, rootKind, rootName, now, now, nextState, key, today);
      row = one(storage, 'SELECT id FROM unit WHERE hash = ?', hash);
      insertUnitBlobs(storage, row.id, files, u.scripts);
      discard.length = 0;
    }
    return missing.length ? { missing, discard: bury(storage, discard, now) } : { held: true, discard: bury(storage, discard, now) };
  });
}

/* Batched begin for POST /mods/units/begin in one SQLite transaction: checks blocked units,
 * blocked_blob and held blob sizes via chunked IN (...) lookups across the union of distinct
 * SHA-256s in the batch, inserts or refreshes every unit, and records publisherSeen inline. */
export function beginUnits(storage, request, now) {
  const spec = Array.isArray(request) ? { units: request, publisher: null } : request;
  if (!spec || typeof spec !== 'object' || !Array.isArray(spec.units)) throw new Error('bad unit batch');
  const { units, publisher = null } = spec;
  for (const u of units) validateBeginUnitInput(u);
  if (publisher !== null) {
    if (!publisher || typeof publisher.key !== 'string' || !KEY_RE.test(publisher.key)) throw new Error('bad key');
  }
  return storage.transactionSync(() => {
    const unitHashes = [...new Set(units.map(u => u.hash))];
    const blobShaSet = new Set();
    for (const u of units) for (const [sha] of u.files) blobShaSet.add(sha);
    const allBlobShas = [...blobShaSet];

    const blockedUnits = new Set();
    for (let i = 0; i < unitHashes.length; i += SQL_VARS_MAX) {
      const chunk = unitHashes.slice(i, i + SQL_VARS_MAX);
      const list = placeholders(chunk.length);
      for (const r of rows(storage, 'SELECT hash FROM blocked WHERE hash IN (' + list + ')', ...chunk)) blockedUnits.add(r.hash);
      for (const r of rows(storage, 'SELECT DISTINCT u.hash AS hash FROM unit u JOIN unit_blob x ON x.unit = u.id ' +
        'JOIN blocked_blob b ON b.sha = x.sha WHERE u.hash IN (' + list + ')', ...chunk)) {
        blockedUnits.add(r.hash);
      }
    }
    const blockedBlobs = blockedBlobSet(storage, allBlobShas);
    const blobs = loadBlobsMap(storage, allBlobShas);

    const existingUnits = new Map();
    for (let i = 0; i < unitHashes.length; i += SQL_VARS_MAX) {
      const chunk = unitHashes.slice(i, i + SQL_VARS_MAX);
      for (const r of rows(storage, 'SELECT id, hash, state, claims, last_wanted, manifest_object FROM unit WHERE hash IN (' +
        placeholders(chunk.length) + ')', ...chunk)) {
        existingUnits.set(r.hash, r);
      }
    }

    const today = utcDayStart(now);
    const allDiscard = [];
    const assertedByKey = new Map();
    const out = {};

    for (const u of units) {
      const { hash, manifest = null, manifestObject = null, mlen, size, files, scripts = [], spelled = null, rootKind, rootName } = u;
      const key = u.key ?? publisher?.key ?? null;
      const unitDiscard = manifestObject ? [manifestObject] : [];
      if (blockedUnits.has(hash) || files.some(([sha]) => blockedBlobs.has(sha))) {
        allDiscard.push(...unitDiscard);
        out[hash] = { blocked: true };
        continue;
      }
      if (usesSnapPackScript(scripts, blobs)) {
        allDiscard.push(...unitDiscard);
        out[hash] = { snapPackScript: true };
        continue;
      }
      let conflict = null;
      for (const [sha, n] of files) {
        const blob = blobs.get(sha);
        if (blob && blob.size !== n) { conflict = sha; break; }
      }
      if (conflict) {
        allDiscard.push(...unitDiscard);
        out[hash] = { conflict };
        continue;
      }
      const missing = missingFromBlobs(files, blobs);
      let row = existingUnits.get(hash);
      if (row) {
        if (manifestObject && u.repairObject && row.manifest_object === u.repairObject) {
          storage.sql.exec('UPDATE unit SET manifest_object = ? WHERE id = ?', manifestObject, row.id);
          unitDiscard.splice(0, 1, row.manifest_object);
          row.manifest_object = manifestObject;
        }
        if (row.claims <= 0) storage.sql.exec('UPDATE unit SET unclaimed_at = ? WHERE id = ?', now, row.id);
        if (touchWanted(storage, row.id, row.last_wanted, now)) row.last_wanted = today;
        if (key) {
          let list = assertedByKey.get(key);
          if (!list) { list = []; assertedByKey.set(key, list); }
          list.push(hash);
        }
        if (!missing.length && row.state !== 'held') {
          storage.sql.exec("UPDATE unit SET state = 'held' WHERE id = ?", row.id);
          row.state = 'held';
        }
        allDiscard.push(...unitDiscard);
      } else {
        const nextState = missing.length ? 'pending' : 'held';
        storage.sql.exec('INSERT INTO unit (hash, manifest, manifest_object, mlen, size, files, spelled, root_kind, root_name, created, ' +
          'claims, unclaimed_at, state, uploaded_by, last_wanted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)',
          hash, manifest, manifestObject, mlen, size, files.length, spelled, rootKind, rootName, now, now, nextState, key, today);
        const inserted = one(storage, 'SELECT id, hash, state, claims, last_wanted, manifest_object FROM unit WHERE hash = ?', hash);
        insertUnitBlobs(storage, inserted.id, files, u.scripts);
        existingUnits.set(hash, inserted);
      }
      out[hash] = missing.length ? { held: false, missing } : { held: true, missing: [] };
    }

    for (const [key, hashes] of assertedByKey) touchAssertedForUnits(storage, hashes, key, now);
    if (spec.transfer && !Object.values(out).some(r => r.blocked || r.conflict || r.snapPackScript)) {
      const { id, scripts } = spec.transfer;
      storage.sql.exec("INSERT INTO transfer VALUES (?,?,?,'planned')", id, publisher.key, now + DAY_MS);
      for (const hash of unitHashes) storage.sql.exec('INSERT INTO transfer_unit VALUES (?,?)', id, hash);
      if (unitHashes.every(hash => out[hash].held)) storage.sql.exec("UPDATE transfer SET state='ready' WHERE id=?", id);
      saveSpec(storage, id, { scripts });
    }
    const bound = publisher ? recordPublisherSeen(storage, publisher.key, publisher.name || '', publisher.folded || '', now) : null;
    return { units: out, discard: bury(storage, allDiscard, now), ...(bound ? { publisher: bound } : {}) };
  });
}

// Retain the frozen server-selected keys and part layout across isolate restarts.
// Keep each SQLite row well below the 2 MB per-row limit. Only ASCII identifiers,
// offsets, sizes and digests are in these records.
function saveSpec(storage, id, spec) {
  storage.sql.exec('DELETE FROM transfer_spec WHERE id=?', id);
  const data = JSON.stringify(spec);
  for (let start = 0; start < data.length; start += 512 * 1024) {
    storage.sql.exec('INSERT INTO transfer_spec VALUES (?,?,?)', id, start, data.slice(start, start + 512 * 1024));
  }
}

function batchState(storage, id, key, now) {
  const batch = one(storage, 'SELECT state FROM transfer WHERE id=? AND publisher=? AND expires>?', id, key, now);
  if (!batch) return { gone: true };
  if (batch.state === 'committed') return { committed: true };
  const units = rows(storage, 'SELECT l.hash,u.id FROM transfer_unit l LEFT JOIN unit u ON u.hash=l.hash WHERE l.id=?', id);
  const removed = units.filter(u => isBlocked(storage, u.hash)).map(u => u.hash);
  if (removed.length) return { removed };
  if (!units.length || units.some(u => !u.id)) return { gone: true };
  const missing = rows(storage, 'SELECT DISTINCT x.sha,x.size FROM transfer_unit l JOIN unit u ON u.hash=l.hash ' +
    'JOIN unit_blob x ON x.unit=u.id LEFT JOIN blob b ON b.sha=x.sha AND b.size=x.size AND b.broken=0 ' +
    'WHERE l.id=? AND b.sha IS NULL', id);
  return { state: batch.state, units, missing };
}

export function transferState(storage, id, key, now) {
  const state = batchState(storage, id, key, now);
  if (!state.units) return state;
  const spec = rows(storage, 'SELECT data FROM transfer_spec WHERE id=? ORDER BY seq', id);
  return { ...state, ...JSON.parse(spec.map(row => row.data).join('')) };
}

export function bindTransfer(storage, id, key, spec, now) {
  return storage.transactionSync(() => {
    const state = batchState(storage, id, key, now);
    if (state.state !== 'planned') return state.removed ? state : { gone: true };
    const needed = new Map(state.missing.map(row => [row.sha, row.size]));
    for (const { entries } of spec.objects) {
      for (const e of entries) {
        if (needed.get(e.raw_sha256) !== e.raw_size) return { changed: true };
        needed.delete(e.raw_sha256);
      }
    }
    if (needed.size) return { changed: true };
    for (const o of spec.objects) {
      storage.sql.exec('INSERT INTO transfer_object VALUES (?,?,?)', o.object, id, o.uploadId ?? null);
    }
    saveSpec(storage, id, spec);
    storage.sql.exec("UPDATE transfer SET state='bound' WHERE id=?", id);
    return { ok: true };
  });
}

function snapPackReferences(storage, packs) {
  const shas = packs.flatMap(p => p.blobs.filter(b => b.codec === 'spk1').map(b => b.sha));
  const references = [];
  for (let i = 0; i < shas.length; i += SQL_VARS_MAX) {
    const chunk = shas.slice(i, i + SQL_VARS_MAX);
    for (const ref of rows(storage, 'SELECT x.sha, x.script, u.hash FROM unit_blob x JOIN unit u ON u.id=x.unit ' +
      'WHERE x.sha IN (' + placeholders(chunk.length) + ') AND (x.script IS NULL OR x.script=1)', ...chunk)) {
      references.push(ref);
    }
  }
  return references;
}

export function legacySnapPackUnitHashes(storage, packs) {
  return [...new Set(snapPackReferences(storage, packs).filter(r => r.script === null).map(r => r.hash))];
}

// The Worker has checked the objects, and sends only its verified locations. A
// release, repair, or moderation change can still have raced those R2 operations.
export function commitTransfer(storage, id, key, packs, now, legacyScripts = new Map()) {
  return storage.transactionSync(() => {
    const state = batchState(storage, id, key, now);
    if (!state.units) return state;
    const provided = new Map(packs.flatMap(p => p.blobs.map(b => [b.sha, b.size])));
    if (state.missing.some(b => provided.get(b.sha) !== b.size)) return { changed: true };
    for (const { sha, script, hash } of snapPackReferences(storage, packs)) {
      if (script || legacyScripts.get(hash)?.has(sha)) return { snapPackScript: true };
      if (!legacyScripts.get(hash)) return { snapPackManifestMissing: true };
    }
    const discard = [], added = [];
    for (const { object, size, blobs } of packs) {
      checkObject(object);
      const result = recordPack(storage, object, size, blobs, now);
      for (const sha of result.added) added.push(sha);
      discard.push(...result.discard);
    }
    for (const unit of state.units) {
      if (missingOf(storage, unit.id).length) throw new Error('Incomplete batch');
      storage.sql.exec("UPDATE unit SET state='held', unclaimed_at=? WHERE id=?", now, unit.id);
    }
    promote(storage, added, now);
    storage.sql.exec('DELETE FROM transfer_unit WHERE id=?', id);
    storage.sql.exec('DELETE FROM transfer_object WHERE id=?', id);
    storage.sql.exec('DELETE FROM transfer_spec WHERE id=?', id);
    storage.sql.exec("UPDATE transfer SET state='committed' WHERE id=?", id);
    return { committed: true, discard };
  });
}

// One consistent snapshot for the entire join, including every shared blob just once.
export function transferDownload(storage, hashes, exclude, now) {
  const list = hashList(hashes);
  const skip = new Set(hashList(exclude));
  return storage.transactionSync(() => {
    const units = [], entries = [];
    for (const hash of list) {
      if (isBlocked(storage, hash)) { units.push({ hash, state: 'removed' }); continue; }
      const u = one(storage, "SELECT id,manifest,manifest_object,last_wanted FROM unit WHERE hash=? AND state='held'", hash);
      if (!u || missingOf(storage, u.id).length) { units.push({ hash, state: 'missing' }); continue; }
      touchWanted(storage, u.id, u.last_wanted, now);
      units.push({ hash, state: 'held', manifest: u.manifest, manifestObject: u.manifest_object });
      for (const r of rows(storage, 'SELECT b.sha,b.size,b.codec,b.stored_size,b.stored_sha256,b.part_sha256,b.frames,b.hlen,b.at+b.hlen AS start,' +
        'p.object,p.size AS total FROM unit_blob x JOIN blob b ON b.sha=x.sha JOIN pack p ON p.id=b.pack WHERE x.unit=?', u.id)) {
        if (skip.has(r.sha)) continue;
        skip.add(r.sha);
        entries.push({ object: r.object, total: r.total, header: r.hlen, parts: r.part_sha256 && JSON.parse(r.part_sha256),
          frames: r.frames && JSON.parse(r.frames), raw_sha256: r.sha, raw_size: r.size, codec: r.codec ?? 'raw',
          stored_sha256: r.stored_sha256 ?? r.sha, stored_size: r.stored_size ?? r.size, offset: r.start });
      }
    }
    return { units, entries };
  });
}

/* The blobs a begun unit names: { sha -> size }, or null when the store has no such unit. */
export function unitBlobs(storage, hash) {
  const u = one(storage, 'SELECT id FROM unit WHERE hash = ?', hash);
  if (!u) return null;
  return Object.fromEntries(rows(storage, 'SELECT sha, size FROM unit_blob WHERE unit = ?', u.id).map(r => [r.sha, r.size]));
}

/* A checked archive of a unit's files, stored as `object`: kept as a pack (recordPack). Every pending
 * unit that now has all its blobs is held. Returns { held, missing, discard } for `hash`, or
 * { gone } (with the object queued for deletion) when the unit was purged since its begin. */
export function commitUnitArchive(storage, hash, object, size, blobs, now) {
  checkObject(object);
  return storage.transactionSync(() => {
    const u = one(storage, 'SELECT id FROM unit WHERE hash = ?', hash);
    if (isBlocked(storage, hash)) return { blocked: true, discard: bury(storage, [object], now) };
    if (!u) return { gone: true, discard: bury(storage, [object], now) };
    if (one(storage, 'SELECT 1 FROM pack WHERE object = ?', object)) {
      const missing = missingOf(storage, u.id);
      return { held: !missing.length, missing, discard: [] };
    }
    const { discard, added } = recordPack(storage, object, size, blobs, now);
    promote(storage, added, now);
    const missing = missingOf(storage, u.id);
    if (!missing.length) storage.sql.exec("UPDATE unit SET state = 'held' WHERE id = ?", u.id);
    return { held: !missing.length, missing, discard };
  });
}

/* POST /mods/unit/<hash>/complete: { held: true }, { missing }, or { notFound }. */
export function completeUnit(storage, hash, now) {
  return storage.transactionSync(() => {
    const u = one(storage, 'SELECT id FROM unit WHERE hash = ?', hash);
    if (isBlocked(storage, hash)) return { blocked: true };
    if (!u) return { notFound: true };
    const missing = missingOf(storage, u.id);
    if (missing.length) return { missing };
    storage.sql.exec("UPDATE unit SET state = 'held' WHERE id = ?", u.id);
    void now;
    return { held: true };
  });
}

/* 1 when an upload in parts of this blob at this size is wanted: some begun unit names it at that
 * size and the store does not hold it whole. */
export function blobWanted(storage, sha, size) {
  if (!HEX64.test(sha) || !Number.isSafeInteger(size)) return false;
  return !one(storage, 'SELECT 1 FROM blocked_blob WHERE sha = ?', sha) && !goodBlob(storage, sha) && !!one(storage, 'SELECT 1 AS hit FROM unit_blob WHERE sha = ? AND size = ? LIMIT 1', sha, size);
}

/* A blob uploaded in parts and checked (its SHA-256, size and CRC-32), stored as `object` with no
 * header: a pack of one. Returns { held: [units now held], discard }. */
export function commitBlob(storage, sha, size, crc, object, now) {
  checkObject(object);
  return storage.transactionSync(() => {
    if (one(storage, 'SELECT 1 FROM pack WHERE object = ?', object)) {
      storage.sql.exec('DELETE FROM upload WHERE object = ?', object);
      return { held: [], discard: [] };
    }
    const upload = one(storage, 'SELECT upload FROM upload WHERE sha = ? AND size = ? AND object = ?', sha, size, object);
    if (!upload) return { gone: true, discard: [] };
    storage.sql.exec('DELETE FROM upload WHERE sha = ? AND size = ? AND object = ?', sha, size, object);
    if (one(storage, 'SELECT 1 FROM blocked_blob WHERE sha = ?', sha)) return { blocked: true, discard: bury(storage, [object], now) };
    if (!one(storage, 'SELECT 1 FROM unit_blob WHERE sha = ? AND size = ? LIMIT 1', sha, size)) return { gone: true, discard: bury(storage, [object], now) };
    const { discard, added } = recordPack(storage, object, size, [{ sha, size, crc, at: 0, hlen: 0, hdr: '' }], now);
    return { held: promote(storage, added, now), discard };
  });
}

/* Drops one unit's row and what only it named. Inside a transaction. Returns the objects queued;
 * `tally` (when given) counts the blobs and packs deleted. */
function dropUnit(storage, u, now, tally = null) {
  const shas = rows(storage, 'SELECT sha FROM unit_blob WHERE unit = ?', u.id).map(r => r.sha);
  storage.sql.exec('DELETE FROM unit_blob WHERE unit = ?', u.id);
  const packs = dropUnnamedBlobs(storage, shas, now, tally);
  storage.sql.exec('DELETE FROM unit WHERE id = ?', u.id);
  return [...packs, ...bury(storage, [u.manifest_object], now)];
}

// The same holds apply to the last-claim transaction and to its recovery path.
const REAPABLE = 'claims=0 AND NOT EXISTS (SELECT 1 FROM blocked WHERE hash=unit.hash) ' +
  'AND NOT EXISTS (SELECT 1 FROM transfer_unit l JOIN transfer t ON t.id=l.id WHERE l.hash=unit.hash AND t.expires>?) ' +
  'AND NOT EXISTS (SELECT 1 FROM moderation_hold h WHERE h.unit=unit.hash) ' +
  'AND NOT EXISTS (SELECT 1 FROM unit_blob x JOIN blocked_blob b ON b.sha=x.sha WHERE x.unit=unit.id) ' +
  'AND NOT EXISTS (SELECT 1 FROM unit_blob x JOIN upload a ON a.sha=x.sha AND a.size=x.size ' +
  'WHERE x.unit=unit.id AND a.updated>=?)';

/* Expired staging and released units whose holds have cleared. */
export function purgeUnits(storage, now, limit, delay = DAY_MS) {
  return storage.transactionSync(() => {
    storage.sql.exec('DELETE FROM transfer_unit WHERE id IN (SELECT id FROM transfer WHERE expires<=?)', now);
    storage.sql.exec('DELETE FROM transfer_spec WHERE id IN (SELECT id FROM transfer WHERE expires<=?)', now);
    storage.sql.exec('DELETE FROM transfer WHERE expires<=?', now);
    const doomed = rows(storage, 'SELECT id, manifest_object FROM unit WHERE ' + REAPABLE +
      ' AND (unclaimed_at IS NULL OR unclaimed_at<=?) ORDER BY unclaimed_at LIMIT ?', now, now - UPLOAD_IDLE_MS, now - delay, limit);
    const objects = [];
    const tally = { blobs: 0, packs: 0 };
    for (const u of doomed) objects.push(...dropUnit(storage, u, now, tally));
    return { units: doomed.length, blobs: tally.blobs, packs: tally.packs, objects, delayMs: delay };
  });
}

/* ---------------- claims ---------------- */

function claimedUnits(storage, id) {
  return rows(storage, 'SELECT unit FROM map_claim_unit WHERE claim = ?', id).map(r => r.unit);
}

function cleanupBatch() {
  return { blobs: 0, packs: 0, objects: [], compact: new Set() };
}

function reapReleased(storage, hash, now, cleanup) {
  const u = one(storage, 'SELECT id, manifest_object FROM unit WHERE hash=? AND unclaimed_at IS NULL AND ' +
    REAPABLE, hash, now, now - UPLOAD_IDLE_MS);
  if (u) cleanup.objects.push(...dropUnit(storage, u, now, cleanup));
}

function loseClaim(storage, hash, now, cleanup) {
  storage.sql.exec('UPDATE unit SET claims = claims - 1 WHERE hash = ?', hash);
  reapReleased(storage, hash, now, cleanup);
}

function withCleanup(result, { objects, compact }) {
  if (objects.length || compact.size) result.cleanup = { objects, compact: [...compact] };
  return result;
}

function gainClaim(storage, hash) {
  storage.sql.exec('UPDATE unit SET claims = claims + 1, unclaimed_at = NULL WHERE hash = ?', hash);
}

/* A published map's claim (SPEC 10.2 POST /mods/map/claim): { ref, units, secretHash, rev, key, id }.
 * The claim of (ref, secret) is replaced when rev is its stored rev + 1; a new one needs rev 1
 * (D33). Every unit must be held: { missing } otherwise, and nothing changes. A removed (blocked)
 * unit is left out and named in `removed`; the claim holds the rest. A stale rev: { stale: stored
 * rev, 0 for none }. A key whose distinct claimed bytes would exceed maxKeyClaimedBytes is refused
 * without changing any claim (shrinking or maintaining an already-over-cap claim is allowed). Units
 * only the old set named lose the claim and are reaped in the same transaction. */
export function claimUnits(storage, { ref, units, secretHash, rev, key = null, id, holds = null }, now, maxKeyClaimedBytes = KEY_CLAIMED_BYTES_MAX) {
  const list = hashList(units);
  if (typeof ref !== 'string' || !ref.length || !HEX64.test(secretHash) || !Number.isSafeInteger(rev) || !HEX32.test(id)) throw new Error('bad claim');
  return storage.transactionSync(() => {
    const found = one(storage, 'SELECT id, rev, key, state FROM map_claim WHERE ref = ? AND secret = ?', ref, secretHash);
    const before = new Set(found ? claimedUnits(storage, found.id) : []);
    const removed = list.filter(hash => isBlocked(storage, hash));
    const kept = list.filter(hash => !removed.includes(hash));
    const workshop = ref.startsWith('ws:');
    const state = workshop && list.length === 0 ? 'released' : 'active';
    const same = found?.state === state && before.size === list.length && list.every(hash => before.has(hash));
    if (workshop) {
      if (removed.length) return { removed };
      if (found && (rev < found.rev || (rev === found.rev && !same))) return { stale: found.rev };
    } else if (same && found.key !== key && rev !== found.rev + 1) {
      // An exact-set retry at an unrelated revision never transfers quota ownership.
      return { claim: found.id, rev: found.rev, created: false, removed };
    } else if (!(same && key === found.key) && rev !== (found ? found.rev + 1 : 1)) {
      return { stale: found ? found.rev : 0 };
    }
    const keptRows = new Map();
    const missing = [];
    for (const hash of kept) {
      const u = one(storage, "SELECT id, size, mlen, last_wanted FROM unit WHERE hash = ? AND state = 'held'", hash);
      if (!u || missingOf(storage, u.id).length > 0) missing.push(hash);
      else keptRows.set(hash, u);
    }
    if (missing.length) return { missing };
    if (key && maxKeyClaimedBytes > 0) {
      const otherRows = found
        ? rows(storage, 'SELECT DISTINCT u.hash AS hash, u.size AS size, u.mlen AS mlen FROM map_claim c JOIN map_claim_unit cu ON cu.claim = c.id ' +
            'JOIN unit u ON u.hash = cu.unit WHERE c.key = ? AND c.id != ?', key, found.id)
        : rows(storage, 'SELECT DISTINCT u.hash AS hash, u.size AS size, u.mlen AS mlen FROM map_claim c JOIN map_claim_unit cu ON cu.claim = c.id ' +
            'JOIN unit u ON u.hash = cu.unit WHERE c.key = ?', key);
      const otherMap = new Map(otherRows.map(r => [r.hash, r.size + r.mlen]));
      const afterMap = new Map(otherMap);
      for (const [hash, info] of keptRows) afterMap.set(hash, info.size + info.mlen);
      let totalAfter = 0;
      for (const bytes of afterMap.values()) totalAfter += bytes;
      if (totalAfter > maxKeyClaimedBytes) {
        const beforeMap = new Map(otherMap);
        if (found && found.key === key) {
          for (const r of rows(storage, 'SELECT u.hash AS hash, u.size AS size, u.mlen AS mlen FROM map_claim_unit cu JOIN unit u ON u.hash = cu.unit WHERE cu.claim = ?', found.id)) {
            beforeMap.set(r.hash, r.size + r.mlen);
          }
        }
        let totalBefore = 0;
        for (const bytes of beforeMap.values()) totalBefore += bytes;
        if (!found || totalAfter > totalBefore) {
          return { keyCapExceeded: true, claimedBytes: totalBefore, projectedBytes: totalAfter, limitBytes: maxKeyClaimedBytes };
        }
      }
    }
    const claim = found ? found.id : id;
    const after = new Set(kept);
    const today = utcDayStart(now);
    // Map planning can proceed directly to a claim if all units are held.
    // End only that publisher's ready leases. Uploading batches keep theirs.
    if (key) {
      for (const hash of after) storage.sql.exec("DELETE FROM transfer_unit WHERE hash=? AND EXISTS " +
        "(SELECT 1 FROM transfer WHERE id=transfer_unit.id AND publisher=? AND state='ready')", hash, key);
    }
    // A completed plan renews staging until the matching publication
    // (including an unchanged claim) confirms that the unit is protected.
    for (const hash of after) {
      if (before.has(hash)) storage.sql.exec('UPDATE unit SET unclaimed_at=NULL WHERE hash=? AND unclaimed_at IS NOT NULL', hash);
    }
    if (same && found.key === key && !workshop) {
      // An exact-set retry acknowledges the current revision, including after other PCs advanced it.
      storage.sql.exec('UPDATE map_claim SET last_asserted = ? WHERE id = ? AND (last_asserted IS NULL OR last_asserted < ?)', today, claim, today);
      return { claim, rev: found.rev, created: false, removed };
    }
    if (found) storage.sql.exec('UPDATE map_claim SET rev=?, key=?, updated=?, last_asserted=?, state=? WHERE id=?', rev, key, now, today, state, claim);
    else storage.sql.exec('INSERT INTO map_claim (id, ref, secret, key, rev, created, updated, last_asserted, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      claim, ref, secretHash, key, rev, now, now, today, state);
    const cleanup = cleanupBatch();
    // Only the fenced catalog reconciliation supplies moderation holds. Keep them through
    // unblock and restore, until the replacement claim protects the restored releases.
    if (workshop && holds !== null) {
      const mod = ref.slice(3);
      const held = new Set(hashList(holds));
      for (const { unit } of rows(storage, 'SELECT unit FROM moderation_hold WHERE mod=?', mod)) {
        if (held.delete(unit)) continue;
        storage.sql.exec('DELETE FROM moderation_hold WHERE mod=? AND unit=?', mod, unit);
        if (!after.has(unit)) reapReleased(storage, unit, now, cleanup);
      }
      for (const hash of held) storage.sql.exec('INSERT INTO moderation_hold(mod,unit) VALUES(?,?)', mod, hash);
    }
    for (const hash of before) {
      if (after.has(hash)) continue;
      storage.sql.exec('DELETE FROM map_claim_unit WHERE claim = ? AND unit = ?', claim, hash);
      loseClaim(storage, hash, now, cleanup);
    }
    for (const hash of after) {
      const info = keptRows.get(hash);
      if (info) touchWanted(storage, info.id, info.last_wanted, now);
      if (before.has(hash)) continue;
      storage.sql.exec('INSERT INTO map_claim_unit (claim, unit) VALUES (?, ?)', claim, hash);
      gainClaim(storage, hash);
    }
    return withCleanup({ claim, rev, created: !found, removed }, cleanup);
  });
}

/* Removes the claim of (ref, secret) when rev is its rev + 1: { ok }, { notFound }, { stale }. Its
 * unique content goes to the durable delete queue before the request touches R2. */
export function releaseClaim(storage, { ref, secretHash, rev }, now) {
  if (typeof ref !== 'string' || !ref.length || !HEX64.test(secretHash) || !Number.isSafeInteger(rev)) throw new Error('bad claim');
  return storage.transactionSync(() => {
    const found = one(storage, 'SELECT id, rev, state FROM map_claim WHERE ref = ? AND secret = ?', ref, secretHash);
    if (!found) return { notFound: true };
    if (found.state === 'released') return rev === found.rev ? { ok: true } : { stale: found.rev };
    if (rev !== found.rev + 1) return { stale: found.rev };
    const cleanup = cleanupBatch();
    dropClaim(storage, found.id, now, cleanup);
    return withCleanup({ ok: true }, cleanup);
  });
}

function dropClaim(storage, id, now, cleanup) {
  for (const hash of claimedUnits(storage, id)) loseClaim(storage, hash, now, cleanup);
  storage.sql.exec('DELETE FROM map_claim_unit WHERE claim = ?', id);
  storage.sql.exec("UPDATE map_claim SET state = 'released', rev = rev + 1, updated = ? WHERE id = ?", now, id);
}

/* Moderation (D42): releases every claim of one published item. Returns { claims }. */
export function releaseRef(storage, ref, now) {
  return storage.transactionSync(() => {
    const ids = rows(storage, "SELECT id FROM map_claim WHERE ref = ? AND state = 'active'", ref).map(r => r.id);
    const cleanup = cleanupBatch();
    for (const id of ids) dropClaim(storage, id, now, cleanup);
    return withCleanup({ claims: ids.length }, cleanup);
  });
}

/* Moderation: releases every claim created or last updated by one publishing key. Returns { claims }. */
export function releaseByKey(storage, key, now) {
  if (typeof key !== 'string' || !KEY_RE.test(key)) throw new Error('bad key');
  return storage.transactionSync(() => {
    const ids = rows(storage, "SELECT id FROM map_claim WHERE key = ? AND state = 'active'", key).map(r => r.id);
    const cleanup = cleanupBatch();
    for (const id of ids) dropClaim(storage, id, now, cleanup);
    return withCleanup({ claims: ids.length }, cleanup);
  });
}

export function inspectClaim(storage, ref, secretHash) {
  const found = one(storage, 'SELECT id, state, rev FROM map_claim WHERE ref = ? AND secret = ?', ref, secretHash);
  return found ? { rev: found.rev, state: found.state, units: claimedUnits(storage, found.id).sort() } : null;
}

// Each D1 operation supplies a durable, monotonically increasing fence, including reconciliation.
export function workshopClaim(storage, mod, units, fence, now, holds = null) {
  if (!/^[a-z][a-z0-9]{7}$/.test(mod) || !Number.isSafeInteger(fence) || fence < 1) throw new Error('bad workshop claim');
  const result = claimUnits(storage, { ref: 'ws:' + mod, units, rev: fence, id: crypto.randomUUID().replaceAll('-', ''),
    secretHash: '0'.repeat(64), holds }, now, 0);
  if (!result.claim) return result;
  return result.cleanup ? { ok: true, cleanup: result.cleanup } : { ok: true };
}

export function workshopBlocks(storage, mod, hashes, reason, blocked, fence, now) {
  if (!/^[a-z][a-z0-9]{7}$/.test(mod) || !Number.isSafeInteger(fence) || fence < 1) throw new Error('bad moderation fence');
  const list = hashList(hashes);
  return storage.transactionSync(() => {
    const current = one(storage, 'SELECT fence, blocked FROM moderation_fence WHERE mod = ?', mod);
    const flag = Number(blocked);
    if (current && (fence < current.fence || (fence === current.fence && flag !== current.blocked))) return { stale: true };
    storage.sql.exec('INSERT INTO moderation_fence VALUES (?,?,?) ON CONFLICT(mod) DO UPDATE SET fence=excluded.fence,blocked=excluded.blocked', mod, fence, flag);
    for (const sha of list) {
      if (blocked) {
        storage.sql.exec('INSERT INTO blob_sanction VALUES (?,?,?) ON CONFLICT(sha,mod) DO UPDATE SET reason=excluded.reason', sha, mod, reason);
        storage.sql.exec('INSERT INTO blocked_blob VALUES (?,?,?) ON CONFLICT(sha) DO UPDATE SET reason=excluded.reason', sha, reason, now);
      } else {
        storage.sql.exec('DELETE FROM blob_sanction WHERE sha=? AND mod=?', sha, mod);
        const other = one(storage, 'SELECT reason FROM blob_sanction WHERE sha=? LIMIT 1', sha);
        if (other) storage.sql.exec('UPDATE blocked_blob SET reason=? WHERE sha=?', other.reason, sha);
        else storage.sql.exec('DELETE FROM blocked_blob WHERE sha=?', sha);
      }
    }
    return { ok: true };
  });
}

/* ---------------- publishers ---------------- */

/* A signed request of `key` presenting the account name `name` ('' when signed out) (D31): the key
 * is recorded; a name no key holds binds to it (releasing the key's earlier name); a name another
 * key holds is not bound and the request goes on. `folded` is the name compared (NFC, case-folded,
 * by the caller). Returns { bound: 'new' | 'same' | 'taken' | 'none' }. */
function recordPublisherSeen(storage, key, name, folded, now) {
  storage.sql.exec('INSERT INTO publisher (key, first_seen) VALUES (?, ?) ON CONFLICT(key) DO NOTHING', key, now);
  if (!folded) return { bound: 'none' };
  const held = one(storage, 'SELECT key FROM publisher_name WHERE name = ?', folded);
  if (held) {
    if (held.key !== key) return { bound: 'taken' };
    storage.sql.exec('UPDATE publisher_name SET display = ? WHERE name = ?', name, folded);
    return { bound: 'same' };
  }
  storage.sql.exec('DELETE FROM publisher_name WHERE key = ?', key);
  storage.sql.exec('INSERT INTO publisher_name (name, display, key, bound) VALUES (?, ?, ?, ?)', folded, name, key, now);
  return { bound: 'new' };
}

export function publisherSeen(storage, key, name, folded, now) {
  if (typeof key !== 'string' || !KEY_RE.test(key)) throw new Error('bad key');
  return storage.transactionSync(() => recordPublisherSeen(storage, key, name, folded, now));
}

/* The admin forget-key action (4.4): the key's row and its name binding go; its claims stay, since
 * their secrets authorise them. Returns { forgotten, name } (the freed name's display, or null). */
export function forgetKey(storage, key) {
  if (typeof key !== 'string' || !KEY_RE.test(key)) throw new Error('bad key');
  return storage.transactionSync(() => {
    const had = one(storage, 'SELECT 1 AS hit FROM publisher WHERE key = ?', key);
    const name = one(storage, 'SELECT display FROM publisher_name WHERE key = ?', key);
    storage.sql.exec('DELETE FROM publisher_name WHERE key = ?', key);
    storage.sql.exec('DELETE FROM publisher WHERE key = ?', key);
    return { forgotten: !!had, name: name ? name.display : null };
  });
}

/* ---------------- moderation ---------------- */

/* Removes a unit (5.19): it is no longer served, its blobs no other unit names are deleted, claims
 * stop naming it, and its hash is blocked so no upload can put it back. Returns { removed, objects }. */
export function blockUnit(storage, hash, reason, now) {
  if (!HEX64.test(hash) || typeof reason !== 'string') throw new Error('bad block');
  return storage.transactionSync(() => {
    storage.sql.exec('INSERT INTO blocked (hash, reason, created) VALUES (?, ?, ?) ON CONFLICT(hash) DO UPDATE SET reason = excluded.reason', hash, reason, now);
    storage.sql.exec('DELETE FROM map_claim_unit WHERE unit = ?', hash);
    const u = one(storage, 'SELECT id, hash, manifest_object FROM unit WHERE hash = ?', hash);
    return { removed: !!u, objects: u ? dropUnit(storage, u, now) : [] };
  });
}

export function unblockUnit(storage, hash) {
  if (!HEX64.test(hash)) throw new Error('bad block');
  const had = !!one(storage, 'SELECT 1 AS hit FROM blocked WHERE hash = ?', hash);
  storage.sql.exec('DELETE FROM blocked WHERE hash = ?', hash);
  return { unblocked: had };
}

/* ---------------- uploads in parts ---------------- */

function uploadRow(row) {
  return row ? { object: row.object, upload: row.upload, partSize: row.part_size, parts: row.parts, etags: JSON.parse(row.etags) } : null;
}

export function uploadSession(storage, sha, size) {
  if (!HEX64.test(sha) || !Number.isSafeInteger(size)) throw new Error('bad upload');
  return uploadRow(one(storage, 'SELECT * FROM upload WHERE sha = ? AND size = ?', sha, size));
}

// Renew the lease before entering R2. A completion that loses its lease cannot adopt an orphan key.
export function touchUpload(storage, sha, size, now) {
  return storage.transactionSync(() => {
    const found = uploadSession(storage, sha, size);
    if (found) {
      storage.sql.exec('UPDATE upload SET updated = ? WHERE sha = ? AND size = ?', now, sha, size);
      storage.sql.exec('UPDATE unit SET unclaimed_at = ? WHERE claims = 0 AND id IN ' +
        '(SELECT unit FROM unit_blob WHERE sha = ? AND size = ?)', now, sha, size);
    }
    return found;
  });
}

export function openUpload(storage, { sha, size, object, upload, partSize, parts }, now) {
  checkObject(object);
  if (!HEX64.test(sha) || !Number.isSafeInteger(size) || size < 1 || typeof upload !== 'string' || !upload ||
      !Number.isSafeInteger(partSize) || partSize < 1 || !Number.isSafeInteger(parts) || parts < 1) {
    throw new Error('bad upload');
  }
  return storage.transactionSync(() => {
    const found = one(storage, 'SELECT * FROM upload WHERE sha = ? AND size = ?', sha, size);
    if (found) return { ...uploadRow(found), existing: true };
    storage.sql.exec('INSERT INTO upload (sha, size, object, upload, part_size, parts, etags, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      sha, size, object, upload, partSize, parts, JSON.stringify(Array(parts).fill(null)), now, now);
    return { object, upload, partSize, parts, etags: Array(parts).fill(null), existing: false };
  });
}

export function recordPart(storage, sha, size, upload, part, etag, now) {
  if (typeof etag !== 'string' || !etag) throw new Error('bad etag');
  return storage.transactionSync(() => {
    const found = one(storage, 'SELECT * FROM upload WHERE sha = ? AND size = ? AND upload = ?', sha, size, upload);
    if (!found || !Number.isSafeInteger(part) || part < 1 || part > found.parts) return null;
    const etags = JSON.parse(found.etags);
    etags[part - 1] = etag;
    storage.sql.exec('UPDATE upload SET etags = ?, updated = ? WHERE sha = ? AND size = ?', JSON.stringify(etags), now, sha, size);
    return uploadRow({ ...found, etags: JSON.stringify(etags) });
  });
}

export function failUpload(storage, sha, size, object, now) {
  return storage.transactionSync(() => {
    const found = one(storage, 'SELECT upload FROM upload WHERE sha=? AND size=? AND object=?', sha, size, object);
    if (!found) return [];
    storage.sql.exec('DELETE FROM upload WHERE sha=? AND size=? AND object=?', sha, size, object);
    if (one(storage, 'SELECT 1 FROM pack WHERE object=?', object)) return [];
    return bury(storage, [object], now);
  });
}

export function abandonUploads(storage, now, limit) {
  return storage.transactionSync(() => {
    const doomed = rows(storage, 'SELECT sha, size, object, upload FROM upload WHERE updated <= ? ORDER BY updated LIMIT ?',
      now - UPLOAD_IDLE_MS - 1, limit);
    for (const { sha, size } of doomed) storage.sql.exec('DELETE FROM upload WHERE sha = ? AND size = ?', sha, size);
    // Expiry drops the lease before a key can be reclaimed. The same purge
    // aborts open multipart sessions and clears uncommitted single PUTs.
    const expired = rows(storage, 'SELECT object,upload FROM transfer_object o WHERE NOT EXISTS ' +
      '(SELECT 1 FROM transfer t WHERE t.id=o.id AND t.expires>?) LIMIT ?', now, limit - doomed.length);
    for (const row of expired) {
      storage.sql.exec('DELETE FROM transfer_object WHERE object=?', row.object);
      doomed.push(row);
    }
    return doomed.filter(({ object }) => !one(storage, 'SELECT 1 FROM pack WHERE object = ?', object)).map(({ object, upload }) => ({ object, upload }));
  });
}

/* ---------------- accounting ---------------- */

/* What the store holds. `unclaimed` counts staged or protected units; `claimUnitRows` and
 * `unitBlobRows` count the rows linking claims to units and units to blobs, so a row left behind by
 * an unpublish or a purge shows. `slackBytes` (in `slackPacks` packs) are bytes no blob uses any more,
 * which the next purge compacts away; `deadLater` counts compacted packs' old objects in their delay.
 * `retention` reports day-granular last_wanted and last_asserted telemetry (no automatic expiry). */
export function storeStats(storage, now = Date.now()) {
  const u = one(storage, "SELECT count(*) AS units, coalesce(sum(state = 'held'), 0) AS held, coalesce(sum(state = 'pending'), 0) AS pending, " +
    'coalesce(sum(claims > 0), 0) AS claimed, coalesce(sum(claims <= 0), 0) AS unclaimed, coalesce(sum(size), 0) AS unitBytes FROM unit');
  const blobs = one(storage, 'SELECT count(*) AS blobs, coalesce(sum(size), 0) AS bytes, coalesce(sum(broken), 0) AS broken FROM blob');
  const packs = one(storage, 'SELECT count(*) AS packs, coalesce(sum(size), 0) AS bytes, coalesce(sum(live_bytes), 0) AS live FROM pack');
  const cutoff12m = now - YEAR_MS;
  const cutoff24m = now - 2 * YEAR_MS;
  const wanted = one(storage, 'SELECT min(last_wanted) AS oldest, max(last_wanted) AS newest, ' +
    'coalesce(sum(last_wanted IS NULL OR last_wanted <= ?), 0) AS stale12mUnits, ' +
    'coalesce(sum(CASE WHEN last_wanted IS NULL OR last_wanted <= ? THEN size ELSE 0 END), 0) AS stale12mBytes, ' +
    'coalesce(sum(last_wanted IS NULL OR last_wanted <= ?), 0) AS stale24mUnits, ' +
    'coalesce(sum(CASE WHEN last_wanted IS NULL OR last_wanted <= ? THEN size ELSE 0 END), 0) AS stale24mBytes ' +
    'FROM unit WHERE claims > 0', cutoff12m, cutoff12m, cutoff24m, cutoff24m);
  const asserted = one(storage, 'SELECT min(last_asserted) AS oldest, max(last_asserted) AS newest, ' +
    'coalesce(sum(last_asserted IS NULL OR last_asserted <= ?), 0) AS stale12mClaims, ' +
    'coalesce(sum(last_asserted IS NULL OR last_asserted <= ?), 0) AS stale24mClaims ' +
    "FROM map_claim WHERE state = 'active'", cutoff12m, cutoff24m);
  return { units: u.units, held: u.held, pending: u.pending, claimed: u.claimed, unclaimed: u.unclaimed, unitBytes: u.unitBytes,
    blobs: blobs.blobs, blobBytes: blobs.bytes, brokenBlobs: blobs.broken, packs: packs.packs, packBytes: packs.bytes, liveBytes: packs.live,
    claims: one(storage, "SELECT count(*) AS n FROM map_claim WHERE state = 'active'").n, claimUnitRows: one(storage, 'SELECT count(*) AS n FROM map_claim_unit').n,
    unitBlobRows: one(storage, 'SELECT count(*) AS n FROM unit_blob').n, publishers: one(storage, 'SELECT count(*) AS n FROM publisher').n,
    names: one(storage, 'SELECT count(*) AS n FROM publisher_name').n, blocked: one(storage, 'SELECT count(*) AS n FROM blocked').n,
    moderationHolds: one(storage, 'SELECT count(*) AS n FROM moderation_hold').n,
    uploads: one(storage, 'SELECT count(*) AS n FROM upload').n,
    dead: one(storage, 'SELECT count(*) AS n FROM dead').n, deadLater: one(storage, 'SELECT count(*) AS n FROM dead_later').n,
    slackPacks: one(storage, 'SELECT count(*) AS n FROM pack_slack').n,
    slackBytes: one(storage, 'SELECT coalesce(sum(bytes), 0) AS n FROM pack_slack').n,
    retention: {
      wanted: {
        oldest: wanted.oldest ?? null,
        newest: wanted.newest ?? null,
        stale12mUnits: wanted.stale12mUnits,
        stale12mBytes: wanted.stale12mBytes,
        stale24mUnits: wanted.stale24mUnits,
        stale24mBytes: wanted.stale24mBytes,
      },
      asserted: {
        oldest: asserted.oldest ?? null,
        newest: asserted.newest ?? null,
        stale12mClaims: asserted.stale12mClaims,
        stale24mClaims: asserted.stale24mClaims,
      },
    } };
}
