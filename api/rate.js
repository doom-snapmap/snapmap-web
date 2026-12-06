import { RequestError } from './request_body.js';

// Hourly per-account write limits (quota_store.js LIMITS), held by one Durable Object per account.
export async function checkRate(env, account, kind) {
  let result;
  try {
    const limit = env.WRITE_QUOTAS.get(env.WRITE_QUOTAS.idFromName('account:' + account.id));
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
