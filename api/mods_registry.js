import { DurableObject } from 'cloudflare:workers';
import {
  transferState, bindTransfer, commitTransfer, transferDownload, legacySnapPackUnitHashes,
  initializeRegistry, unitStatus, unitManifests, unitRow, unitServed, beginUnit, beginUnits, unitBlobs, commitUnitArchive, completeUnit, blobWanted,
  commitBlob, blobLocation, markBroken, purgeUnits, claimUnits, releaseClaim, releaseRef, releaseByKey,
  publisherSeen, forgetKey, blockUnit, unblockUnit, uploadSession, openUpload, recordPart,
  touchUpload, failUpload, inspectClaim, workshopClaim, workshopBlocks,
  abandonUploads, deadObjects, forgetDead, unnamedObjects, storeStats, stagingDelayMs, keyClaimedBytesMax, compactionPlan, switchPack, dueDead,
} from './mods_registry_store.js';
import { beginIn, checkUnitArchiveIn, checkBlobIn, archivePlanIn, storedScriptHashes } from './mods_store.js';
import { meteredStorage } from './sql_meter.js';

/* The single mod store index (named "registry"); see mods_registry_store.js. Every method is one
 * transaction on the object's SQLite storage, with the object's clock. */
export class UnitRegistry extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.metered = meteredStorage(this.ctx.storage);
    const upgraded = initializeRegistry(this.metered.storage);
    if (upgraded) ctx.blockConcurrencyWhile(() => this.scheduleDrain());
  }

  /* Every call's storage, counted (sql_meter.js): what the calls before it spent is settled first. */
  get s() { this.metered.settle(); return this.metered.storage; }
  unitStatus(hashes) { return unitStatus(this.s, hashes, Date.now()); }
  unitManifests(hashes) { return unitManifests(this.s, hashes, Date.now()); }
  unitRow(hash) { return unitRow(this.s, hash); }
  unitServed(hash, withBlobs, checkSnapPack) { return unitServed(this.s, hash, withBlobs, Date.now(), checkSnapPack); }
  beginUnit(u) { return beginUnit(this.s, u, Date.now()); }
  beginUnits(request) { return beginUnits(this.s, request, Date.now()); }
  transferState(id, key) { return transferState(this.s, id, key, Date.now()); }
  bindTransfer(id, key, spec) { return bindTransfer(this.s, id, key, spec, Date.now()); }
  async commitTransfer(id, key, packs) {
    const legacyScripts = new Map();
    for (const hash of legacySnapPackUnitHashes(this.s, packs)) {
      const row = unitRow(this.s, hash);
      const scripts = row && await storedScriptHashes(this.env, row);
      if (scripts) legacyScripts.set(hash, new Set(scripts));
    }
    return commitTransfer(this.s, id, key, packs, Date.now(), legacyScripts);
  }
  transferDownload(hashes, exclude) { return transferDownload(this.s, hashes, exclude, Date.now()); }
  unitBlobs(hash) { return unitBlobs(this.s, hash); }
  commitUnitArchive(hash, object, size, blobs) { return commitUnitArchive(this.s, hash, object, size, blobs, Date.now()); }
  completeUnit(hash) { return completeUnit(this.s, hash, Date.now()); }
  blobWanted(sha, size) { return blobWanted(this.s, sha, size); }
  commitBlob(sha, size, crc, object) { return commitBlob(this.s, sha, size, crc, object, Date.now()); }
  blobLocation(sha) { return blobLocation(this.s, sha); }
  rememberCRC(sha, object, crc) {
    this.s.sql.exec('UPDATE blob SET crc=? WHERE sha=? AND crc=-1 AND pack=(SELECT id FROM pack WHERE object=?)', crc, sha, object);
  }
  markBroken(object) { return markBroken(this.s, object, Date.now()); }
  purgeUnits(limit) { return purgeUnits(this.s, Date.now(), limit, stagingDelayMs(this.env)); }
  compactionPlan(limit, only) { return compactionPlan(this.s, limit, only); }
  async switchPack(request) {
    const result = switchPack(this.s, request, Date.now());
    if (result.switched) await this.scheduleDrain();
    return result;
  }
  // The daily purge is a fallback. Wake at the earliest stream deadline even on an idle store.
  async scheduleDrain() {
    const next = this.s.sql.exec('SELECT min(after) AS at FROM dead_later').toArray()[0].at;
    if (next !== null) await this.ctx.storage.setAlarm(next);
  }
  async alarm() {
    const keys = this.s.sql.exec('SELECT object FROM dead_later WHERE after<=? LIMIT 1000', Date.now())
      .toArray().map(row => row.object);
    if (keys.length) {
      // Keys are immutable. Leave them scheduled across a crash or an R2 error.
      await this.env.MODS.delete(keys);
      const storage = this.s;
      storage.transactionSync(() => {
        for (const key of keys) storage.sql.exec('DELETE FROM dead_later WHERE object=?', key);
      });
    }
    await this.scheduleDrain();
  }
  dueDead(limit) { return dueDead(this.s, Date.now(), limit); }
  claim(request) { return claimUnits(this.s, request, Date.now(), keyClaimedBytesMax(this.env)); }
  inspectClaim(ref, secretHash) { return inspectClaim(this.s, ref, secretHash); }
  workshopClaim(id, units, fence, holds) { return workshopClaim(this.s, id, units, fence, Date.now(), holds); }
  workshopBlocks(id, hashes, reason, blocked, fence) { return workshopBlocks(this.s, id, hashes, reason, blocked, fence, Date.now()); }
  touchUpload(sha, size) { return touchUpload(this.s, sha, size, Date.now()); }
  failUpload(sha, size, object) { return failUpload(this.s, sha, size, object, Date.now()); }
  release(request) { return releaseClaim(this.s, request, Date.now()); }
  releaseRef(ref) { return releaseRef(this.s, ref, Date.now()); }
  releaseByKey(key) { return releaseByKey(this.s, key, Date.now()); }
  publisherSeen(key, name, folded) { return publisherSeen(this.s, key, name, folded, Date.now()); }
  forgetKey(key) { return forgetKey(this.s, key); }
  block(hash, reason) { return blockUnit(this.s, hash, reason, Date.now()); }
  unblock(hash) { return unblockUnit(this.s, hash); }
  uploadSession(sha, size) { return uploadSession(this.s, sha, size); }
  openUpload(request) { return openUpload(this.s, request, Date.now()); }
  recordPart(sha, size, upload, part, etag) { return recordPart(this.s, sha, size, upload, part, etag, Date.now()); }
  abandonUploads(limit) { return abandonUploads(this.s, Date.now(), limit); }
  deadObjects(limit) { return deadObjects(this.s, limit); }
  forgetDead(objects) { return forgetDead(this.s, objects); }
  unnamedObjects(keys) { return unnamedObjects(this.s, keys); }
  stats() { const stats = storeStats(this.s, Date.now()); return { ...stats, sql: { ...this.metered.settle() } }; }
  meta(key, value) {
    if (value !== undefined) {
      this.s.sql.exec('INSERT INTO store_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value));
      return true;
    }
    return this.s.sql.exec('SELECT value FROM store_meta WHERE key = ?', key).toArray()[0]?.value ?? null;
  }
}

/* The checks of one unit's (or one large blob's) uploads, named "unit:<hash>" or "blob:<sha>": they
 * read what a request stored back from R2 and hash every byte (mods_store.js), so the Worker that
 * took the request only moved its bytes. A Durable Object has the CPU time this needs on either
 * Workers plan. It keeps no state. */
export class ModChecker extends DurableObject {
  begin(hash, bytes, auth) { return beginIn(this.env, hash, bytes, auth); }
  archive(hash, object, size, auth) { return checkUnitArchiveIn(this.env, hash, object, size, auth); }
  blob(sha, object, size) { return checkBlobIn(this.env, sha, object, size); }
  plan(hash, want, release) { return archivePlanIn(this.env, hash, want, release); }
}
