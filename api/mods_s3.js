// The Worker and the offline operations preflight sign exactly the same S3 requests.
const utf8 = new TextEncoder();
const encode = value => encodeURIComponent(value).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const hex = bytes => [...new Uint8Array(bytes)].map(n => n.toString(16).padStart(2, '0')).join('');

async function hmac(key, text) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, utf8.encode(text));
}

export function checksumBase64(sha) {
  return btoa(String.fromCharCode(...sha.match(/../g).map(n => parseInt(n, 16))));
}

export function directConfigured(env) {
  return !!(env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY);
}

// Derive the date-scoped signing key once for the batch. Signed ranges keep a URL for
// one member of a shared pack from granting access to the rest of the object.
export async function s3Signer(env, now = new Date()) {
  const { R2_ACCOUNT_ID: account, R2_ACCESS_KEY_ID: access, R2_SECRET_ACCESS_KEY: secret } = env;
  const bucket = env.R2_MODS_BUCKET || 'snapmap-plus-mods';
  if (!directConfigured(env) || !/^[a-z0-9-]+$/i.test(account) || !/^[a-z0-9.-]+$/.test(bucket)) {
    throw new Error('Invalid R2 configuration');
  }
  const endpoint = env.LOCAL_DEVELOPMENT === '1' && /^http:\/\/127\.0\.0\.1:\d+$/.test(env.R2_S3_ENDPOINT)
    ? env.R2_S3_ENDPOINT : 'https://' + account + '.r2.cloudflarestorage.com';
  const host = new URL(endpoint).host;
  const timestamp = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = timestamp.slice(0, 8), scope = date + '/auto/s3/aws4_request';
  let key = utf8.encode('AWS4' + secret);
  for (const step of scope.split('/')) key = await hmac(key, step);
  return async (method, object = '', { size, sha256, uploadId, partNumber, offset, expires = 900 } = {}) => {
    const path = '/' + bucket + (object ? '/' + object.split('/').map(encode).join('/') : '');
    const headers = { host };
    if (method === 'PUT') {
      headers['content-length'] = String(size);
      headers['x-amz-checksum-sha256'] = checksumBase64(sha256);
    } else if (method === 'GET') {
      headers.range = 'bytes=' + offset + '-' + (offset + size - 1);
    }
    const names = Object.keys(headers).sort();
    const signed = names.join(';');
    const query = {
      'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': access + '/' + scope,
      'X-Amz-Date': timestamp, 'X-Amz-Expires': String(expires), 'X-Amz-SignedHeaders': signed,
    };
    if (uploadId) Object.assign(query, { partNumber: String(partNumber), uploadId });
    const params = Object.keys(query).sort().map(k => encode(k) + '=' + encode(query[k])).join('&');
    const canonical = [method, path, params, names.map(k => k + ':' + headers[k] + '\n').join(''), signed, 'UNSIGNED-PAYLOAD'].join('\n');
    const hash = hex(await crypto.subtle.digest('SHA-256', utf8.encode(canonical)));
    const signature = hex(await hmac(key, ['AWS4-HMAC-SHA256', timestamp, scope, hash].join('\n')));
    return endpoint + path + '?' + params + '&X-Amz-Signature=' + signature;
  };
}
