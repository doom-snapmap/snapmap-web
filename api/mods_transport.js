import { RequestError } from './request_body.js';
import { directConfigured, s3Signer } from './mods_s3.js';

export const SLICE = 32 * 1024 * 1024;
export const PRIVATE_KEY_OBJECT = 'internal/mods-transfer-key-v1';
const encoder = new TextEncoder();
const hex = bytes => [...new Uint8Array(bytes)].map(n => n.toString(16).padStart(2, '0')).join('');
const mac = (key, text) => crypto.subtle.sign('HMAC', key, encoder.encode(text));
const secretCache = new WeakMap();

// Existing deployments can turn this on without provisioning any new bindings.
// The random fallback key lives outside all user-addressable object prefixes.
// Never cache an in-flight operation across Worker request contexts.
async function ticketKey(env) {
  const cached = secretCache.get(env);
  if (cached) return cached;
  let secret = env.MODS_TRANSFER_KEY || env.MODS_ADDRESS_KEY;
  if (!secret) {
    let obj = await env.MODS.get(PRIVATE_KEY_OBJECT);
    if (!obj) {
      const value = hex(crypto.getRandomValues(new Uint8Array(32)));
      const written = await env.MODS.put(PRIVATE_KEY_OBJECT, value, { onlyIf: { etagDoesNotMatch: '*' } });
      if (written) secret = value;
      else obj = await env.MODS.get(PRIVATE_KEY_OBJECT);
    }
    if (!secret) secret = await obj.text();
  }
  const key = await crypto.subtle.importKey('raw', encoder.encode('snapmap-plus/transfer/v1/' + secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  secretCache.set(env, key);
  return key;
}

function to64(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
function from64(value) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
}

export async function transport(req, env) {
  if (directConfigured(env)) return { direct: true, url: await s3Signer(env) };
  const key = await ticketKey(env);
  const origin = new URL(req.url).origin;
  const expires = Date.now() + 900000;
  return {
    direct: false,
    async url(method, object, spec) {
      const payload = to64(encoder.encode(JSON.stringify({ object, expires, ...spec })));
      const path = '/mods/transfer/' + method.toLowerCase() + '/' + payload;
      return origin + path + '.' + to64(await mac(key, path));
    }
  };
}

async function readTicket(env, path) {
  const key = await ticketKey(env);
  try {
    const split = path.lastIndexOf('.');
    const token = path.slice(0, split);
    const sig = from64(path.slice(split + 1));
    if (await crypto.subtle.verify('HMAC', key, sig, encoder.encode(token))) {
      const data = JSON.parse(new TextDecoder().decode(from64(token.slice(token.lastIndexOf('/') + 1))));
      if (data.expires > Date.now()) return data;
    }
  } catch { /* Malformed or expired. */ }
  throw new RequestError('The transfer link is invalid or expired. Request a new plan.', 403);
}

function receiptMessage({ object, uploadId, partNumber, size, sha256 }, etag) {
  return encoder.encode(JSON.stringify(['receipt', object, uploadId, partNumber, size, sha256, etag]));
}

export async function verifyReceipt(env, spec, result) {
  const key = await ticketKey(env);
  try {
    return await crypto.subtle.verify('HMAC', key, from64(result.receipt), receiptMessage(spec, result.etag));
  } catch { return false; }
}

async function ingest(req, env, spec) {
  const { object, uploadId, partNumber, size, sha256 } = spec;
  if (req.headers.get('Content-Length') !== String(size) || (!req.body && size)) {
    throw new RequestError('The uploaded part has the wrong length.', 400);
  }
  const [write, hash] = (req.body || new Response(new Uint8Array()).body).tee();
  const stream = write.pipeThrough(new FixedLengthStream(size));
  const digest = new crypto.DigestStream('SHA-256');
  // Bind the single PUT checksum at R2 as well. A replay with different content
  // must never overwrite a committed key, even when no receipt is returned.
  const stored = uploadId
    ? env.MODS.resumeMultipartUpload(object, uploadId).uploadPart(partNumber, stream)
    : env.MODS.put(object, stream, { sha256 });
  const [result, checked] = await Promise.allSettled([
    stored, Promise.all([hash.pipeTo(digest), digest.digest])
  ]);
  if (checked.status !== 'fulfilled' || hex(checked.value[1]) !== sha256) {
    throw new RequestError('The uploaded bytes do not match the planned SHA-256.', 422);
  }
  if (result.status !== 'fulfilled' || !result.value?.etag || (!uploadId && result.value.size !== size)) {
    throw new RequestError('The store could not save this part. Retry it.', 503);
  }
  const { etag } = result.value;
  const receipt = await crypto.subtle.sign('HMAC', await ticketKey(env), receiptMessage(spec, etag));
  return new Response(null, { headers: { ETag: '"' + etag + '"', 'X-Transfer-Receipt': to64(receipt) } });
}

// Cache API accepts a complete 200, not a 206. The private cache key describes
// the exact immutable bytes, independent of the short-lived bearer signature.
async function deliver(req, env, ctx, { object, offset, size, total }, missing) {
  const interval = offset + '-' + (offset + size - 1);
  if (req.headers.get('Range') !== 'bytes=' + interval) throw new RequestError('Request the exact planned range.', 416);
  const key = new URL('/mods/slice/' + object + '/' + interval, req.url).href;
  const cache = ctx?.waitUntil && globalThis.caches?.default;
  let response = cache && await cache.match(key);
  const hit = !!response;
  if (!response) {
    const obj = await env.MODS.get(object, { range: { offset, length: size } });
    if (!obj) {
      await missing(object);
      throw new RequestError('This part is no longer held. Request a new plan.', 404);
    }
    response = new Response(obj.body, { headers: {
      'Content-Type': 'application/octet-stream', 'Content-Length': String(size),
      'Cache-Control': 'public, max-age=31536000, immutable',
    } });
    if (cache) ctx.waitUntil(cache.put(key, response.clone()).catch(() => {}));
  }
  const headers = new Headers(response.headers);
  headers.set('Content-Range', 'bytes ' + interval + '/' + total);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('X-Transfer-Cache', hit ? 'hit' : 'miss');
  return new Response(response.body, { status: 206, headers });
}

export async function transferBytes(req, env, path, ctx, missing) {
  if (!['GET', 'PUT'].includes(req.method) || !path.startsWith('/mods/transfer/' + req.method.toLowerCase() + '/')) {
    throw new RequestError('Use the method specified by the transfer plan.', 405);
  }
  const spec = await readTicket(env, path);
  return req.method === 'PUT' ? ingest(req, env, spec) : deliver(req, env, ctx, spec, missing);
}
