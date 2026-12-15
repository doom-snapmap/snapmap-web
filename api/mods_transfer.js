import { RequestError } from './request_body.js';
import { frameBlocks } from './vendor/fzstd.js';
import { crc32, newObjectKey } from './mods_pack.js';
import { SLICE, transport, verifyReceipt } from './mods_transport.js';

const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const length = n => Number.isSafeInteger(n) && n >= 0;
const reject = error => { throw new RequestError(error, 422); };
const unquote = etag => etag?.replace(/^"|"$/g, '');
const SPK_HEADER = 32;
export const SNAPPACK_SCRIPT = 'Scripts cannot use SnapPack compression.';

function checkSnapPackScripts(objects, scripts) {
  const lua = new Set(scripts);
  for (const { entries } of objects) {
    if (entries.some(e => e.codec === 'spk1' && lua.has(e.raw_sha256))) reject(SNAPPACK_SCRIPT);
  }
}

// Each frame has its own digest. Clients can reconstruct dependent MEGA2
// mip spans as the required children arrive. PUT part
// boundaries are fixed by the object store and may cut through a frame.
function frameTable(e) {
  if (e.frames === undefined && (e.codec === 'raw' || e.raw_size <= SLICE)) return {};
  if (e.codec === 'raw' || !Array.isArray(e.frames) || !e.frames.length) {
    reject('Supply a complete index for the compressed file.');
  }
  let raw = 0, stored = 0;
  const frames = e.frames.map(f => {
    if (!f || !length(f.raw_size) || !f.raw_size || f.raw_size > SLICE ||
        !length(f.stored_size) || !f.stored_size || f.stored_size > SLICE || !digest(f.stored_sha256)) {
      reject('A compressed frame has invalid lengths or checksum.');
    }
    raw += f.raw_size;
    stored += f.stored_size;
    if (raw > e.raw_size || stored > e.stored_size) reject('The frames exceed the file lengths.');
    return { raw_size: f.raw_size, stored_size: f.stored_size, stored_sha256: f.stored_sha256 };
  });
  if (raw !== e.raw_size || stored !== e.stored_size) reject('The frames do not cover the file.');
  return { frames };
}

// Only keep whitelisted fields. Object keys and multipart IDs always come from
// the server. The plan must cover the entire missing set exactly once.
export function layout(objects, missing, scripts = []) {
  const needed = new Map(missing.map(b => [b.sha, b.size]));
  if (!Array.isArray(objects)) reject('List the objects to upload.');
  let bytes = 0;
  const clean = objects.map(candidate => {
    if (!candidate || !length(candidate.size) || !digest(candidate.sha256) ||
        !Array.isArray(candidate.entries) || !candidate.entries.length || !Array.isArray(candidate.parts)) {
      reject('An upload object is missing its layout.');
    }
    const { size, sha256 } = candidate;
    let at = 0;
    const entries = candidate.entries.map(e => {
      if (!e || needed.get(e.raw_sha256) !== e.raw_size || !needed.delete(e.raw_sha256) ||
          !length(e.stored_size) || !digest(e.stored_sha256) || e.offset !== at ||
          (e.codec === 'raw' ? e.raw_sha256 !== e.stored_sha256 || e.raw_size !== e.stored_size
            : (e.codec !== 'zstd' && e.codec !== 'spk1') || !e.stored_size || e.stored_size >= e.raw_size)) {
        reject('A file does not match the requested hashes, encoding, sizes or offsets.');
      }
      at += e.stored_size;
      return { raw_sha256: e.raw_sha256, raw_size: e.raw_size, stored_sha256: e.stored_sha256,
        stored_size: e.stored_size, codec: e.codec, offset: e.offset, ...frameTable(e) };
    });
    if (at !== size || (size > SLICE && entries.length !== 1) ||
        (entries.length === 1 && entries[0].stored_sha256 !== sha256) ||
        candidate.parts.length !== Math.max(1, Math.ceil(size / SLICE))) {
      reject('The file layout does not cover the object.');
    }
    const parts = candidate.parts.map((p, i) => {
      if (!p || p.size !== Math.min(SLICE, size - i * SLICE) || !digest(p.sha256) || (size <= SLICE && p.sha256 !== sha256)) {
        reject('The part sizes or checksums do not match the object.');
      }
      return { size: p.size, sha256: p.sha256 };
    });
    bytes += size;
    return { size, sha256, parts, entries, object: newObjectKey(size > SLICE ? 'blob' : 'pack', sha256) };
  });
  if (needed.size || !length(bytes)) reject('The plan must include every missing file.');
  checkSnapPackScripts(clean, scripts);
  return { objects: clean, bytes };
}

function partSpec(o, index) {
  return { ...o.parts[index], ...(o.uploadId && { uploadId: o.uploadId, partNumber: index + 1 }) };
}

export async function makeTargets(req, env, objects, scripts, bind) {
  const plane = await transport(req, env);
  const opened = [];
  let bound = false;
  try {
    const puts = [];
    for (const o of objects) {
      if (o.parts.length > 1) {
        const session = await env.MODS.createMultipartUpload(o.object);
        opened.push(session);
        o.uploadId = session.uploadId;
      }
      for (let i = 0; i < o.parts.length; i++) {
        puts.push({ ...o.parts[i], url: await plane.url('PUT', o.object, partSpec(o, i)) });
      }
    }
    const result = await bind({ objects, scripts, direct: plane.direct });
    bound = result.ok;
    return { ...result, puts };
  } finally {
    if (!bound) await Promise.allSettled(opened.map(s => s.abort()));
  }
}

async function finish(env, o, direct, receipts) {
  const parts = [];
  for (let i = 0; i < o.parts.length; i++) {
    const result = receipts[i];
    if (!result || typeof result.etag !== 'string' || !result.etag) reject('An uploaded part has no ETag.');
    const etag = unquote(result.etag);
    if (!direct && !await verifyReceipt(env, { object: o.object, ...partSpec(o, i) }, { ...result, etag })) {
      reject('The transfer receipt does not match this part.');
    }
    parts.push({ partNumber: i + 1, etag });
  }
  let stored;
  if (o.uploadId) {
    try { stored = await env.MODS.resumeMultipartUpload(o.object, o.uploadId).complete(parts); }
    catch (err) {
      // A lost reply may leave a completed immutable key but no open upload.
      stored = await env.MODS.head(o.object);
      if (!stored) throw err;
    }
  } else stored = await env.MODS.head(o.object);
  if (!stored || stored.size !== o.size || (!o.uploadId && stored.etag !== parts[0].etag)) {
    reject('The stored object does not match the plan.');
  }
}

function row(e, crc) {
  return { sha: e.raw_sha256, size: e.raw_size, codec: e.codec, at: e.offset, hlen: 0, hdr: '', crc,
    stored_size: e.stored_size, stored_sha256: e.stored_sha256, ...(e.frames && { frames: JSON.stringify(e.frames) }) };
}

function checkSnapPackHeader(header, { raw_size, stored_size }) {
  const payload = stored_size - SPK_HEADER;
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  if (header.byteLength !== SPK_HEADER || view.getUint32(0, true) !== 0x314b5053 ||
      view.getUint8(4) !== 1 || view.getUint8(5) < 1 || view.getUint8(5) > 5 || view.getUint16(6, true) !== 0 ||
      view.getBigUint64(8, true) !== BigInt(raw_size) || view.getBigUint64(16, true) !== BigInt(payload) ||
      !view.getUint16(24, true) || view.getUint16(26, true) < 8 || view.getUint16(26, true) >= payload ||
      view.getUint32(28, true) !== crc32(header.subarray(0, 28))) {
    reject('A SnapPack frame has an invalid header.');
  }
}

async function checkSnapPackRanges(env, object, e) {
  let offset = e.offset;
  // Keep metadata reads bounded even with hundreds of small entropy frames.
  // Capture each absolute offset before starting the next request.
  const frames = e.frames || [e];
  for (let i = 0; i < frames.length; i += 4) {
    await Promise.all(frames.slice(i, i + 4).map(async span => {
      if (span.stored_size < SPK_HEADER) reject('A SnapPack frame has a truncated header.');
      const range = { offset, length: SPK_HEADER };
      offset += span.stored_size;
      const header = await env.MODS.get(object, { range });
      if (!header) reject('The uploaded SnapPack object is missing.');
      checkSnapPackHeader(new Uint8Array(await header.arrayBuffer()), span);
    }));
  }
}

// Validate each packed entry independently. A signed checksum on the container
// alone cannot authenticate its declared member hashes or decompressed contents.
async function checkPack(env, o, scripts, { StreamHash, ScriptCheck }) {
  const first = o.entries[0];
  if (o.uploadId && ((first.codec === 'raw' && !scripts.has(first.raw_sha256)) || first.codec === 'spk1')) {
    // R2 authenticates each signed part independently. Keep those digests for
    // slice retries. Only a full decode can supply the legacy ZIP checksum.
    if (first.codec === 'spk1') await checkSnapPackRanges(env, o.object, first);
    return [{ ...row(first, -1), part_sha256: JSON.stringify(o.parts.map(p => p.sha256)) }];
  }
  const obj = await env.MODS.get(o.object);
  if (!obj) reject('The uploaded pack is missing.');
  const reader = obj.body.getReader();
  let pending = new Uint8Array(), complete = false;
  const blobs = [];
  try {
    for (const e of o.entries) {
      const stored = new StreamHash();
      const raw = e.codec === 'zstd' ? new StreamHash() : null;
      const snapPack = e.codec === 'spk1';
      const script = scripts.has(e.raw_sha256) ? new ScriptCheck() : null;
      let crc = 0;
      const consume = chunk => { crc = crc32(chunk, crc); script?.push(chunk); };
      for (const span of e.frames || [e]) {
        if (snapPack && span.stored_size < SPK_HEADER) reject('A SnapPack frame has a truncated header.');
        const frame = raw ? new Uint8Array(span.stored_size) : null;
        const header = snapPack ? new Uint8Array(SPK_HEADER) : null;
        const spanHash = snapPack && e.frames ? new StreamHash() : null;
        let pos = 0;
        while (pos < span.stored_size) {
          if (!pending.length) {
            const step = await reader.read();
            if (step.done) reject('The pack ended inside a file.');
            pending = step.value;
          }
          const bytes = pending.subarray(0, span.stored_size - pos);
          if (frame) frame.set(bytes, pos);
          else if (header) {
            if (pos < SPK_HEADER) {
              header.set(bytes.subarray(0, SPK_HEADER - pos), pos);
              if (pos + bytes.length >= SPK_HEADER) checkSnapPackHeader(header, span);
            }
          } else consume(bytes);
          pos += bytes.length;
          pending = pending.subarray(bytes.length);
          await stored.write(bytes);
          if (spanHash) await spanHash.write(bytes);
        }
        if (spanHash && await spanHash.end() !== span.stored_sha256) reject('A frame has the wrong SHA-256.');
        if (frame) {
          if (e.frames) {
            const digest = new StreamHash();
            await digest.write(frame);
            if (await digest.end() !== span.stored_sha256) reject('A frame has the wrong SHA-256.');
          }
          try {
            for (const chunk of frameBlocks(frame, span.raw_size)) {
              consume(chunk);
              await raw.write(chunk);
            }
          } catch { reject('The compressed file is not a complete Zstandard frame of the declared size.'); }
        }
      }
      if (await stored.end() !== e.stored_sha256) reject('A stored file has the wrong SHA-256.');
      if (raw && await raw.end() !== e.raw_sha256) reject('A decoded file has the wrong SHA-256.');
      if (script?.fault()) reject('An uploaded script ' + script.fault() + '.');
      blobs.push(row(e, snapPack ? -1 : crc));
    }
    if (pending.length || !(await reader.read()).done) reject('The pack has unexpected trailing bytes.');
    complete = true;
    return blobs;
  } finally {
    if (!complete) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function verifyTransfer(env, batch, receipts, checks) {
  const { objects = [], direct, scripts } = batch;
  if (!Array.isArray(receipts) || receipts.length !== objects.reduce((n, o) => n + o.parts.length, 0)) {
    reject('Supply a receipt for every part.');
  }
  let cursor = 0;
  const uploads = objects.map(o => receipts.slice(cursor, cursor += o.parts.length));
  checkSnapPackScripts(objects, scripts);
  const lua = new Set(scripts);
  const packs = [];
  // Finish independent multipart objects together. Check packs one at a time
  // so the isolate never holds multiple large Zstandard windows at once.
  await Promise.all(objects.map((o, i) => finish(env, o, direct, uploads[i])));
  for (const o of objects) {
    packs.push({ object: o.object, size: o.size, blobs: await checkPack(env, o, lua, checks) });
  }
  return packs;
}

export function stripe(entries) {
  const ranges = [];
  entries.sort((a, b) => a.object.localeCompare(b.object) || a.offset - b.offset);
  for (const { object, total, header, parts, frames, ...e } of entries) {
    if (frames) {
      let offset = e.offset, rawOffset = 0;
      // A long series of page frames with a compact suffix is a
      // candidate pyramid. Give its prefix and suffix separate GETs
      // so the receiver can schedule them first. This size heuristic
      // affects latency only. The codec validates the actual recipe.
      let tail = frames.length;
      if (e.codec === 'spk1' && e.stored_size > 8 << 20 && frames.length >= 8) {
        while (tail > 1 && frames[tail - 1].stored_size * 16 < frames[tail - 1].raw_size) tail--;
      }
      const streaming = tail < frames.length;
      for (const [i, f] of frames.entries()) {
        const split = streaming && (i === 1 || i === tail);
        const limit = streaming && i < tail ? 8 << 20 : SLICE;
        // The hash on an individual frame cannot authenticate a concatenation.
        // Never merge through a multipart raw checksum or a gap.
        let range = ranges.at(-1);
        if (split || !range || range.object !== object || range.offset + range.size !== offset ||
            range.size + f.stored_size > limit || (range.sha256 && !range.entries[0].frame_size)) {
          range = { object, total, offset, size: 0, entries: [], sha256: f.stored_sha256 };
          ranges.push(range);
        } else delete range.sha256;
        range.entries.push({ ...e, offset, stored_size: f.stored_size, stored_sha256: f.stored_sha256,
          raw_offset: rawOffset, frame_size: f.raw_size });
        range.size += f.stored_size;
        offset += f.stored_size;
        rawOffset += f.raw_size;
      }
      continue;
    }
    const last = ranges.at(-1);
    const gap = last && e.offset - last.offset - last.size;
    // Only include a small gap for legacy ZIP headers. Never span another
    // member just to save a request on a filtered download.
    if (last && !last.sha256 && last.object === object && gap >= 0 && gap <= header && last.size + gap + e.stored_size <= SLICE) {
      last.size += gap + e.stored_size;
      last.entries.push(e);
      continue;
    }
    for (let i = 0; i < e.stored_size; i += SLICE) {
      ranges.push({ object, total, offset: e.offset + i, size: Math.min(SLICE, e.stored_size - i), entries: [e],
        ...(parts && { sha256: parts[i / SLICE] }) });
    }
  }
  return ranges;
}
