import { RequestError } from './request_body.js';
import { addressKey } from './mods_store.js';

async function consumeBucket(env, bucket, kind) {
  let result;
  try {
    const limit = env.WRITE_QUOTAS.get(env.WRITE_QUOTAS.idFromName(bucket));
    result = await limit.consume(kind);
  } catch {
    throw new RequestError('Write quota unavailable.', 503);
  }
  if (typeof result?.allowed !== 'boolean') throw new RequestError('Write quota unavailable.', 503);
  if (!result.allowed)
    throw Response.json(
      { error: 'rate' },
      { status: 429, headers: { 'Retry-After': String(3600 - (Math.floor(Date.now() / 1000) % 3600)) } }
    );
}

// Hourly per-account write limits (quota_store.js LIMITS), held by one Durable Object per account.
export async function checkRate(env, account, kind) {
  return consumeBucket(env, 'account:' + account.id, kind);
}

// Hourly per-address write limits for unauthenticated write endpoints (e.g. device/start).
export async function checkIpRate(req, env, kind) {
  const key = await addressKey(req, env);
  return consumeBucket(env, 'ip:' + key, kind);
}
