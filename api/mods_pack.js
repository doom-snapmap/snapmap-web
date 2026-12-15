/* Content-addressed storage of the mod store: packs, unit archives and serving plans.
 *
 * A pack is an R2 object holding blobs (mods_registry_store.js). An uploaded unit archive is kept as
 * it is as a pack: each stored entry's bytes follow its ZIP local header, so a blob's bytes are a
 * range of the object. A blob uploaded in parts is a pack of one, with no header.
 *
 * GET /mods/unit/<hash>/archive answers a ZIP the store writes for the unit: unit.json (the
 * manifest's exact bytes) first, then every file the manifest lists at its path, stored, then the
 * central directory and end records (the product's modzip.c form, the one the upload check reads,
 * with ZIP64 records where a value needs them). The headers come from the manifest and the blobs'
 * sizes and CRC-32s; the files' bytes are pack ranges. A serving plan lists the archive in order as
 * [object, at, length] (pack bytes) and [null, at, length] (bytes of the written headers), and a GET
 * pipes the ranges it asks for to the response without the Worker touching the files' bytes. */

import { frameBlocks } from './vendor/fzstd.js';

const M32 = 0xffffffff, M16 = 0xffff;
const SIG_LOCAL = 0x04034b50, SIG_CENTRAL = 0x02014b50, SIG_END = 0x06054b50;
const SIG_ZIP64_END = 0x06064b50, SIG_ZIP64_LOCATOR = 0x07064b50;

function randomHex(bytes) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map(b => b.toString(16).padStart(2, '0')).join('');
}

/* A new object's key: pack/<unit>/<random> (an uploaded archive), blob/<sha>/<random> (a blob in
 * parts), manifest/<unit>/<random> (a manifest over MANIFEST_INLINE). */
export function newObjectKey(kind, hash) {
  return kind + '/' + hash + '/' + randomHex(16);
}

/* ---------------- CRC-32 ---------------- */

const CRC_TABLE = (() => {
  const t = new Int32Array(256 * 8);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  for (let n = 0; n < 256; n++) for (let k = 1; k < 8; k++) t[k * 256 + n] = (t[(k - 1) * 256 + n] >>> 8) ^ t[t[(k - 1) * 256 + n] & 0xff];
  return t;
})();

/* The running CRC-32 (IEEE, as ZIP has it) of bytes passed in order: crc = crc32(bytes, crc). Start
 * with 0; the result is an unsigned 32-bit number. Slicing by eight. */
export function crc32(bytes, crc = 0) {
  let c = ~crc;
  let i = 0;
  const n = bytes.length, t = CRC_TABLE;
  for (; i + 8 <= n; i += 8) {
    c ^= bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24);
    c = t[1792 + (c & 0xff)] ^ t[1536 + ((c >>> 8) & 0xff)] ^ t[1280 + ((c >>> 16) & 0xff)] ^ t[1024 + (c >>> 24)] ^
      t[768 + bytes[i + 4]] ^ t[512 + bytes[i + 5]] ^ t[256 + bytes[i + 6]] ^ t[bytes[i + 7]];
  }
  for (; i < n; i++) c = t[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

/* ---------------- the unit archive ---------------- */

class Bytes {
  constructor() { this.parts = []; this.length = 0; }
  u8(v) { this.push(Uint8Array.of(v & 0xff)); }
  u16(v) { this.push(Uint8Array.of(v & 0xff, (v >>> 8) & 0xff)); }
  u32(v) { this.push(Uint8Array.of(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff)); }
  u64(v) { this.u32(v % 0x100000000); this.u32(Math.floor(v / 0x100000000)); }
  push(bytes) { this.parts.push(bytes); this.length += bytes.byteLength; }
  bytes() {
    const out = new Uint8Array(this.length);
    let at = 0;
    for (const p of this.parts) { out.set(p, at); at += p.byteLength; }
    return out;
  }
}

const NAME_ENCODER = new TextEncoder();
const NAME_DECODER_LOOSE = new TextDecoder();
const u16At = (b, at) => b[at] | (b[at + 1] << 8);
const u32At = (b, at) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)) + b[at + 3] * 0x1000000;
function hexBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

// Each independently compressed frame occupies one contiguous physical run.
// The legacy range planner can seek directly to the first frame it needs.
export function compressedSpans(loc) {
  let at = loc.at;
  return (loc.frames || [{ raw_size: loc.size, stored_size: loc.stored_size }]).map(frame => {
    const span = [loc.object, at, frame.raw_size, frame.stored_size];
    at += frame.stored_size;
    return span;
  });
}

/* The archive of a unit: `manifest` (its exact bytes), `files` ([{ path, sha256, size }] in the
 * manifest's order) and `blobs` (sha -> { object, at, size, crc }: where each blob's bytes are).
 * Returns { size, plan, raw } or null when a blob has no location. Several files may hold one blob. */
export function unitArchive(manifest, files, blobs, descriptor = 'unit.json', extraInline = []) {
  const raw = new Bytes();
  const plan = [];
  const push = (object, at, length) => {
    if (!length) return;
    const last = plan[plan.length - 1];
    if (last && !last[3] && last[0] === object && last[1] + last[2] === at) last[2] += length;
    else plan.push([object, at, length]);
  };
  const entries = [{ name: descriptor, size: manifest.byteLength, crc: crc32(manifest), inline: manifest, flags: 0 }];
  for (const extra of extraInline) {
    entries.push({ name: extra.name, size: extra.bytes.byteLength, crc: crc32(extra.bytes), inline: extra.bytes, flags: 0 });
  }
  const placed = [];
  for (const f of files) {
    const loc = blobs[f.sha256];
    if (!loc || loc.size !== f.size) return null;
    placed.push({ name: f.path, size: f.size, crc: loc.crc, loc, flags: 0 });
  }
  /* Files in the order their bytes lie in the packs, so the plan reads a few long ranges: one request reads many
   * files (the platform bounds the requests one answer may make). A file whose blob arrived under this very path
   * keeps the header it arrived with, which lies in the pack before its bytes. */
  placed.sort((a, b) => (a.loc.object < b.loc.object ? -1 : a.loc.object > b.loc.object ? 1 : a.loc.at - b.loc.at));
  const seen = new Set();
  for (const e of placed) {
    const stored = e.loc.hlen && typeof e.loc.hdr === 'string' && e.loc.hdr.length === e.loc.hlen * 2 && !seen.has(e.loc.object + ':' + e.loc.at)
      ? hexBytes(e.loc.hdr) : null;
    if (stored && stored[0] === 0x50 && stored[1] === 0x4b && stored[2] === 3 && stored[3] === 4 &&
        u32At(stored, 14) === e.crc && u32At(stored, 18) === e.size && u32At(stored, 22) === e.size &&
        NAME_DECODER_LOOSE.decode(stored.subarray(30, 30 + u16At(stored, 26))) === e.name) {
      e.storedHeader = stored;
      e.flags = u16At(stored, 6);
      seen.add(e.loc.object + ':' + e.loc.at);
    }
    entries.push(e);
  }
  let offset = 0;
  for (const e of entries) {
    const name = NAME_ENCODER.encode(e.name);
    e.offset = offset;
    e.nameBytes = name;
    if (e.storedHeader) {
      push(e.loc.object, e.loc.at - e.loc.hlen, e.loc.hlen + e.size);
      offset += e.loc.hlen + e.size;
      continue;
    }
    const big = e.size >= M32;
    const h = new Bytes();
    h.u32(SIG_LOCAL); h.u16(big ? 45 : 20); h.u16(0); h.u16(0); h.u16(0); h.u16(0);
    h.u32(e.crc); h.u32(big ? M32 : e.size); h.u32(big ? M32 : e.size);
    h.u16(name.byteLength); h.u16(big ? 20 : 0);
    h.push(name);
    if (big) { h.u16(1); h.u16(16); h.u64(e.size); h.u64(e.size); }
    const header = h.bytes();
    const rawAt = raw.length;
    raw.push(header);
    push(null, rawAt, header.byteLength);
    if (e.inline) { const at = raw.length; raw.push(e.inline); push(null, at, e.inline.byteLength); }
    else if (e.loc.codec === 'zstd') {
      for (const span of compressedSpans(e.loc)) plan.push(span);
    }
    else push(e.loc.object, e.loc.at, e.size);
    offset += header.byteLength + e.size;
  }
  const cdOffset = offset;
  const cdStart = raw.length;
  for (const e of entries) {
    const mu = e.size >= M32, mo = e.offset >= M32;
    const extra = (mu ? 16 : 0) + (mo ? 8 : 0);
    const c = new Bytes();
    c.u32(SIG_CENTRAL); c.u16(mu || mo ? 45 : 20); c.u16(mu || mo ? 45 : 20); c.u16(e.flags); c.u16(0); c.u16(0); c.u16(0);
    c.u32(e.crc); c.u32(mu ? M32 : e.size); c.u32(mu ? M32 : e.size);
    c.u16(e.nameBytes.byteLength); c.u16(extra ? extra + 4 : 0); c.u16(0); c.u16(0); c.u16(0); c.u32(0);
    c.u32(mo ? M32 : e.offset);
    c.push(e.nameBytes);
    if (extra) { c.u16(1); c.u16(extra); if (mu) { c.u64(e.size); c.u64(e.size); } if (mo) c.u64(e.offset); }
    raw.push(c.bytes());
  }
  const cdSize = raw.length - cdStart;
  const n = entries.length;
  const z64 = n >= M16 || cdSize >= M32 || cdOffset >= M32;
  const t = new Bytes();
  if (z64) {
    const at = cdOffset + cdSize;
    t.u32(SIG_ZIP64_END); t.u64(44); t.u16(45); t.u16(45); t.u32(0); t.u32(0); t.u64(n); t.u64(n); t.u64(cdSize); t.u64(cdOffset);
    t.u32(SIG_ZIP64_LOCATOR); t.u32(0); t.u64(at); t.u32(1);
  }
  t.u32(SIG_END); t.u16(0); t.u16(0);
  t.u16(n >= M16 ? M16 : n); t.u16(n >= M16 ? M16 : n);
  t.u32(cdSize >= M32 ? M32 : cdSize); t.u32(cdOffset >= M32 ? M32 : cdOffset); t.u16(0);
  raw.push(t.bytes());
  push(null, cdStart, raw.length - cdStart);
  const bytes = raw.bytes();
  return { size: plan.reduce((s, p) => s + p[2], 0), plan, raw: bytes };
}

/* ---------------- serving plans ---------------- */

export const COALESCE_GAP_BYTES = 256 * 1024;  // merge adjacent same-object spans separated by at most this gap
export const PACK_MAX_RANGES = 16;             // maximum R2 range reads per monotonic run of one pack
export const PLAN_MAX_RANGES = 128;            // maximum total R2 range reads across one planStream
const MAX_REPEAT_CACHE = 4 * 1024 * 1024;      // in-stream buffer cap when replaying duplicate blobs from one pass
const DEFAULT_WINDOW = 6;                      // R2 range reads prefetched ahead

/* Reduces sorted non-overlapping range groups to at most `maxRanges` by merging the smallest gaps
 * first (keeping the `maxRanges - 1` largest gaps as split boundaries). */
function mergeGroupsByGap(groups, maxRanges) {
  if (groups.length <= maxRanges) return groups;
  const gaps = [];
  for (let i = 0; i < groups.length - 1; i++) {
    gaps.push({ i, gap: groups[i + 1].start - groups[i].end });
  }
  gaps.sort((a, b) => b.gap - a.gap || a.i - b.i);
  const splits = new Set(gaps.slice(0, Math.max(0, maxRanges - 1)).map(g => g.i));
  const merged = [groups[0]];
  for (let i = 0; i < groups.length - 1; i++) {
    const next = groups[i + 1];
    if (splits.has(i)) {
      merged.push(next);
    } else {
      const cur = merged[merged.length - 1];
      cur.end = next.end;
      for (const s of next.spans) cur.spans.push(s);
    }
  }
  return merged;
}

function coalesceChunk(object, spans, maxGap, maxRanges) {
  const groups = [];
  for (const span of spans) {
    const prev = groups[groups.length - 1];
    if (prev && span.start - prev.end <= maxGap) {
      prev.end = span.end;
      prev.spans.push(span);
    } else {
      groups.push({ kind: 'range', object, start: span.start, end: span.end, spans: [span] });
    }
  }
  return mergeGroupsByGap(groups, maxRanges);
}

/* Turns [from, to) of `plan` into an ordered list of inline raw ops and coalesced R2 range ops so
 * fragmented subsets of a pack never exhaust the Worker subrequest limit. */
export function buildPlanOps(plan, from, to, {
  maxGap = COALESCE_GAP_BYTES,
  packMaxRanges = PACK_MAX_RANGES,
  planMaxRanges = PLAN_MAX_RANGES,
} = {}) {
  const parts = [];
  let pos = 0;
  for (const [object, at, length, compressed] of plan) {
    const a = Math.max(from, pos), b = Math.min(to, pos + length);
    if (a < b) parts.push(compressed
      ? { object, at, length: compressed, frame: { size: length, from: a - pos, to: b - pos } }
      : { object, at: at + (a - pos), length: b - a });
    pos += length;
  }
  const sequence = [];
  let i = 0;
  while (i < parts.length) {
    if (parts[i].object === null) {
      sequence.push({ kind: 'raw', at: parts[i].at, length: parts[i].length });
      i++;
      continue;
    }
    const object = parts[i].object;
    let runEnd = i;
    let lastObj = i;
    while (runEnd < parts.length && (parts[runEnd].object === object || parts[runEnd].object === null)) {
      if (parts[runEnd].object === object) lastObj = runEnd;
      runEnd++;
    }
    let spans = [];
    let pendingRaw = [];
    const flushChunk = () => {
      if (spans.length) {
        sequence.push({ kind: 'chunk', object, ranges: coalesceChunk(object, spans, maxGap, packMaxRanges) });
        spans = [];
      }
    };
    for (let k = i; k <= lastObj; k++) {
      const p = parts[k];
      if (p.object === null) {
        pendingRaw.push({ at: p.at, length: p.length });
        continue;
      }
      const spanStart = p.at, spanEnd = p.at + p.length;
      const prev = spans[spans.length - 1];
      if (!prev) {
        for (const r of pendingRaw) sequence.push({ kind: 'raw', at: r.at, length: r.length });
        pendingRaw = [];
        spans.push({ start: spanStart, end: spanEnd, frame: p.frame, beforeRaw: [], captureStart: Infinity, captureEnd: 0, after: [] });
        continue;
      }
      if (spanStart >= prev.end) {
        spans.push({ start: spanStart, end: spanEnd, frame: p.frame, beforeRaw: pendingRaw, captureStart: Infinity, captureEnd: 0, after: [] });
        pendingRaw = [];
        continue;
      }
      const nextCapStart = Math.min(prev.captureStart, spanStart);
      const nextCapEnd = Math.max(prev.captureEnd, spanEnd);
      if (!p.frame && !prev.frame && spanStart >= prev.start && spanEnd <= prev.end && nextCapEnd - nextCapStart <= MAX_REPEAT_CACHE) {
        for (const r of pendingRaw) prev.after.push({ kind: 'raw', at: r.at, length: r.length });
        pendingRaw = [];
        prev.after.push({ kind: 'repeat', start: spanStart, end: spanEnd });
        prev.captureStart = nextCapStart;
        prev.captureEnd = nextCapEnd;
        continue;
      }
      flushChunk();
      for (const r of pendingRaw) sequence.push({ kind: 'raw', at: r.at, length: r.length });
      pendingRaw = [];
      spans.push({ start: spanStart, end: spanEnd, frame: p.frame, beforeRaw: [], captureStart: Infinity, captureEnd: 0, after: [] });
    }
    flushChunk();
    i = lastObj + 1;
  }
  let totalRanges = 0;
  for (const item of sequence) if (item.kind === 'chunk') totalRanges += item.ranges.length;
  if (totalRanges > planMaxRanges) {
    const gaps = [];
    for (let ci = 0; ci < sequence.length; ci++) {
      const item = sequence[ci];
      if (item.kind !== 'chunk' || item.ranges.length <= 1) continue;
      for (let ri = 0; ri < item.ranges.length - 1; ri++) {
        gaps.push({ ci, ri, gap: item.ranges[ri + 1].start - item.ranges[ri].end });
      }
    }
    gaps.sort((a, b) => a.gap - b.gap || a.ci - b.ci || a.ri - b.ri);
    const mergeCount = Math.min(gaps.length, totalRanges - planMaxRanges);
    const toMerge = new Map();
    for (let m = 0; m < mergeCount; m++) {
      const { ci, ri } = gaps[m];
      if (!toMerge.has(ci)) toMerge.set(ci, new Set());
      toMerge.get(ci).add(ri);
    }
    for (const [ci, mergeSet] of toMerge) {
      const ranges = sequence[ci].ranges;
      const merged = [ranges[0]];
      for (let ri = 0; ri < ranges.length - 1; ri++) {
        const next = ranges[ri + 1];
        if (mergeSet.has(ri)) {
          const cur = merged[merged.length - 1];
          cur.end = next.end;
          for (const s of next.spans) cur.spans.push(s);
        } else {
          merged.push(next);
        }
      }
      sequence[ci].ranges = merged;
    }
  }
  const ops = [];
  for (const item of sequence) {
    if (item.kind === 'raw') ops.push(item);
    else for (const r of item.ranges) ops.push(r);
  }
  return ops;
}

async function streamGroup(body, op, raw, writable) {
  const writer = writable.getWriter();
  const reader = body.getReader();
  let done = false;
  try {
    let pos = op.start;
    let idx = 0;
    let beforeEmitted = false;
    let capture = null;
    const spans = op.spans;
    for (;;) {
      const step = await reader.read();
      if (step.done) { done = true; break; }
      const chunk = step.value;
      const chunkEnd = pos + chunk.byteLength;
      while (idx < spans.length) {
        const span = spans[idx];
        if (span.end <= pos) { idx++; beforeEmitted = false; capture = null; continue; }
        if (span.start >= chunkEnd) break;
        if (!beforeEmitted) {
          for (const r of span.beforeRaw) await writer.write(raw.subarray(r.at, r.at + r.length));
          beforeEmitted = true;
          if (span.frame) capture = new Uint8Array(span.end - span.start);
          else if (span.captureEnd > span.captureStart) capture = new Uint8Array(span.captureEnd - span.captureStart);
        }
        const absStart = Math.max(pos, span.start);
        const absEnd = Math.min(chunkEnd, span.end);
        if (absEnd > absStart) {
          if (span.frame) {
            capture.set(chunk.subarray(absStart - pos, absEnd - pos), absStart - span.start);
          } else if (capture) {
            const capA = Math.max(absStart, span.captureStart);
            const capB = Math.min(absEnd, span.captureEnd);
            if (capB > capA) capture.set(chunk.subarray(capA - pos, capB - pos), capA - span.captureStart);
          }
          if (!span.frame) await writer.write(chunk.subarray(absStart - pos, absEnd - pos));
        }
        if (span.end <= chunkEnd) {
          if (span.frame) {
            // A legacy ZIP range can begin and end inside a compressed file.
            const { size, from, to } = span.frame;
            let at = 0;
            for (const block of frameBlocks(capture, size)) {
              const a = Math.max(0, from - at), b = Math.min(block.length, to - at);
              if (b > a) await writer.write(block.subarray(a, b));
              at += block.length;
            }
          }
          for (const item of span.after) {
            if (item.kind === 'raw') await writer.write(raw.subarray(item.at, item.at + item.length));
            else await writer.write(capture.subarray(item.start - span.captureStart, item.end - span.captureStart));
          }
          idx++;
          beforeEmitted = false;
          capture = null;
        } else {
          break;
        }
      }
      pos = chunkEnd;
      if (idx >= spans.length) break;
    }
    if (idx < spans.length) throw new Error('a stored pack ended early');
  } finally {
    writer.releaseLock();
    if (!done) { try { await reader.cancel(); } catch { /* Already closed or errored. */ } }
    reader.releaseLock();
  }
}

/* Bytes [from, to) of a plan, as a stream of known length: written bytes from `raw`, pack ranges
 * coalesced across small gaps and bounded in subrequest count, reading `window` ranges ahead.
 * onMissing(object) is called, and the stream fails, when a pack is gone. */
export function planStream(env, plan, raw, from, to, onMissing, window = DEFAULT_WINDOW) {
  const ops = buildPlanOps(plan, from, to);
  const { readable, writable } = new FixedLengthStream(to - from);
  const fetchOp = op => op.kind === 'raw'
    ? Promise.resolve({ op, bytes: raw.subarray(op.at, op.at + op.length) })
    : env.MODS.get(op.object, { range: { offset: op.start, length: op.end - op.start } })
      .then(obj => ({ op, obj: obj || { missing: op.object } }));
  (async () => {
    const ahead = [];
    let next = 0;
    const fill = () => { while (ahead.length < window && next < ops.length) { const f = fetchOp(ops[next++]); f.catch(() => {}); ahead.push(f); } };
    try {
      fill();
      while (ahead.length) {
        const got = await ahead.shift();
        fill();
        if (got.bytes) {
          const w = writable.getWriter();
          try { await w.write(got.bytes); } finally { w.releaseLock(); }
        } else if (got.obj.missing) {
          await onMissing(got.obj.missing);
          throw new Error('a stored pack is missing');
        } else if (got.op.spans.length === 1 && !got.op.spans[0].frame && !got.op.spans[0].after.length) {
          const before = got.op.spans[0].beforeRaw;
          if (before.length) {
            const w = writable.getWriter();
            try { for (const r of before) await w.write(raw.subarray(r.at, r.at + r.length)); } finally { w.releaseLock(); }
          }
          await got.obj.body.pipeTo(writable, { preventClose: true });
        } else {
          await streamGroup(got.obj.body, got.op, raw, writable);
        }
      }
      await writable.close();
    } catch (error) {
      try { await writable.abort(error); } catch { /* The reader has gone. */ }
      for (const f of ahead) f.then(r => r && r.obj && r.obj.body && r.obj.body.cancel().catch(() => {}), () => {});
    }
  })();
  return readable;
}

/* Streams the live byte spans (`ranges`: sorted, non-overlapping [object, at, length] entries all in
 * `object`, totaling `totalBytes`) out of `object` in a single R2 read spanning from the first live
 * byte to the last, discarding dead gaps on the fly in constant memory. Used when a fragmented pack
 * has many discontiguous live spans so compaction never skips a pack or spends hundreds of range
 * subrequests on one object. */
export function compactPackStream(env, object, ranges, totalBytes, onMissing) {
  if (!totalBytes || !ranges.length) {
    return new ReadableStream({ start(c) { c.close(); } });
  }
  const spanStart = ranges[0][1];
  const last = ranges[ranges.length - 1];
  const spanLength = last[1] + last[2] - spanStart;
  const { readable, writable } = new FixedLengthStream(totalBytes);
  (async () => {
    const writer = writable.getWriter();
    let reader = null;
    let done = false;
    try {
      const obj = await env.MODS.get(object, { range: { offset: spanStart, length: spanLength } });
      if (!obj) {
        await onMissing(object);
        throw new Error('a stored pack is missing');
      }
      reader = obj.body.getReader();
      let pos = spanStart;
      let idx = 0;
      for (;;) {
        const step = await reader.read();
        if (step.done) { done = true; break; }
        const chunk = step.value;
        const chunkEnd = pos + chunk.byteLength;
        while (idx < ranges.length) {
          const rStart = ranges[idx][1];
          const rEnd = rStart + ranges[idx][2];
          if (rEnd <= pos) { idx++; continue; }
          if (rStart >= chunkEnd) break;
          const sliceStart = Math.max(pos, rStart) - pos;
          const sliceEnd = Math.min(chunkEnd, rEnd) - pos;
          if (sliceEnd > sliceStart) await writer.write(chunk.subarray(sliceStart, sliceEnd));
          if (rEnd <= chunkEnd) idx++;
          else break;
        }
        pos = chunkEnd;
        if (idx >= ranges.length) break;
      }
      await writer.close();
    } catch (error) {
      try { await writer.abort(error); } catch { /* The reader has gone. */ }
    } finally {
      writer.releaseLock();
      if (reader) {
        if (!done) { try { await reader.cancel(); } catch { /* Already closed or errored. */ } }
        reader.releaseLock();
      }
    }
  })();
  return readable;
}

/* Deletes objects the registry queued and forgets them; what fails stays queued. */
export async function deleteNow(env, reg, objects) {
  const keys = (objects || []).filter(Boolean);
  for (let i = 0; i < keys.length; i += 1000) {
    const batch = keys.slice(i, i + 1000);
    await env.MODS.delete(batch);
    reg.forgetDead(batch);
  }
}

/* Empties the delete queue until the deadline. */
export async function drainDead(env, reg, deadline) {
  for (;;) {
    const dead = reg.deadObjects(1000);
    if (!dead.length || Date.now() > deadline) break;
    await deleteNow(env, reg, dead);
  }
}
