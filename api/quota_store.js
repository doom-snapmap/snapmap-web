export const LIMITS = Object.freeze({
  post: 10, comment: 60, reaction: 120, upload: 30, preview: 120, edit: 60,
  // Account page writes: profile saves, sign-in method changes, picture uploads, subscriptions and device linking.
  profile: 30, avatar: 20, subscriptions: 120, device_start: 30,
  // Workshop listing edits, screenshot uploads/management and abuse reports.
  workshop_edit: 60, workshop_media: 60, report: 20
});
/* Mod store limits, per hashed client address (and per publishing key for hourly writes). They
 * protect the bucket and its bill from abuse: hourly counts of begins, reads, claims and uploaded
 * bytes, plus a hard per-address UTC-day byte ceiling (mod_daily_bytes, 200 GiB/day) so minting
 * fresh keys from one address cannot sustain unbounded storage growth. The hourly byte limit is
 * soft (SOFT_MOD_LIMITS): an upload is admitted while the hour's bytes are below it, whatever its
 * own size, so a large single file can still be uploaded while staying under the daily ceiling.
 * Each multipart PUT spends its verified length, including retransmissions. */
export const MOD_LIMITS = Object.freeze({
  mod_build_put: 1024,
  mod_bytes: 64 * 1024 * 1024 * 1024,
  mod_daily_bytes: 200 * 1024 * 1024 * 1024,
  mod_get: 20000,
  mod_claim: 256,
});
export const SOFT_MOD_LIMITS = new Set(['mod_bytes']);
const HOUR_MS = 3600000;
const DAY_MS = 86400000;
export const MOD_WINDOWS = Object.freeze({
  mod_build_put: HOUR_MS,
  mod_bytes: HOUR_MS,
  mod_daily_bytes: DAY_MS,
  mod_get: HOUR_MS,
  mod_claim: HOUR_MS,
});

/* The daily per-address byte ceiling a deployment uses: MODS_DAILY_BYTES_LIMIT when it is a
 * positive whole number of bytes (local tests use a small ceiling), else 200 GiB. */
export function modDailyBytesLimit(env) {
  const raw = env ? env.MODS_DAILY_BYTES_LIMIT : undefined;
  const value = typeof raw === 'string' && /^\d{1,16}$/.test(raw.trim()) ? Number(raw.trim()) : raw;
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : MOD_LIMITS.mod_daily_bytes;
}

export function modQuotaOverrides(env) {
  const daily = modDailyBytesLimit(env);
  return daily === MOD_LIMITS.mod_daily_bytes ? null : { mod_daily_bytes: daily };
}

/* The mod store's counters are one B-tree keyed by kind (no row id beside the key): each count is one
 * row written, not two. The previous mod_quota table remains in place. */
export function initializeQuota(storage) {
  storage.sql.exec('CREATE TABLE IF NOT EXISTS quota (kind TEXT PRIMARY KEY, window INTEGER NOT NULL, used INTEGER NOT NULL)');
  storage.sql.exec('CREATE TABLE IF NOT EXISTS mod_hourly (kind TEXT PRIMARY KEY, window INTEGER NOT NULL, used INTEGER NOT NULL) WITHOUT ROWID');
}

// The clock is supplied by the Durable Object, never by an HTTP client.
export function consumeQuota(storage, kind, now) {
  if (!Object.hasOwn(LIMITS, kind)) throw new Error('unknown quota kind');
  const window = Math.floor(now / HOUR_MS);
  return storage.transactionSync(() => {
    const rows = storage.sql.exec('SELECT window, used FROM quota WHERE kind = ?', kind).toArray();
    const used = rows.length && rows[0].window === window ? rows[0].used : 0;
    if (used >= LIMITS[kind]) return { allowed: false };
    storage.sql.exec('INSERT INTO quota (kind, window, used) VALUES (?, ?, ?) ON CONFLICT(kind) DO UPDATE SET window = excluded.window, used = excluded.used', kind, window, used + 1);
    return { allowed: true };
  });
}

// Admits every [kind, amount] entry or none of them, so a refused upload never spends its count.
export function consumeModQuota(storage, entries, now, overrides = null) {
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > Object.keys(MOD_LIMITS).length) throw new Error('bad quota entries');
  const seen = new Set();
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 2) throw new Error('bad quota entries');
    const [kind, amount] = entry;
    if (!Object.hasOwn(MOD_LIMITS, kind) || seen.has(kind)) throw new Error('unknown quota kind');
    if (!Number.isSafeInteger(amount) || amount < 1) throw new Error('bad quota amount');
    seen.add(kind);
  }
  return storage.transactionSync(() => {
    const state = entries.map(([kind]) => {
      const window = Math.floor(now / MOD_WINDOWS[kind]);
      const rows = storage.sql.exec('SELECT window, used FROM mod_hourly WHERE kind = ?', kind).toArray();
      const used = rows.length && rows[0].window === window ? rows[0].used : 0;
      const limit = overrides && Object.hasOwn(overrides, kind) ? overrides[kind] : MOD_LIMITS[kind];
      return { window, used, limit };
    });
    for (let i = 0; i < entries.length; i++) {
      const [kind, amount] = entries[i];
      const { used, limit } = state[i];
      if (SOFT_MOD_LIMITS.has(kind) ? used >= limit : used + amount > limit) return { allowed: false, kind, used, amount, limit };
    }
    for (let i = 0; i < entries.length; i++) {
      storage.sql.exec('INSERT INTO mod_hourly (kind, window, used) VALUES (?, ?, ?) ON CONFLICT(kind) DO UPDATE SET window = excluded.window, used = excluded.used',
        entries[i][0], state[i].window, state[i].used + entries[i][1]);
    }
    return { allowed: true };
  });
}
