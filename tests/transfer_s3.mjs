// Loopback only. Verify SigV4 independently with Node's native crypto, then write to
// the same Miniflare R2 bucket the Worker uses for multipart initiation and completion.
import http from 'node:http';
import { createHash, createHmac } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

function valid(req, url, id, secret) {
  const p = url.searchParams;
  const stamp = p.get('X-Amz-Date') || '';
  const date = stamp.slice(0, 8);
  const when = Date.parse(stamp.replace(/^(....)(..)(..)T(..)(..)(..)Z$/, '$1-$2-$3T$4:$5:$6Z'));
  const ttl = Number(p.get('X-Amz-Expires'));
  const scope = date + '/auto/s3/aws4_request';
  if (p.get('X-Amz-Algorithm') !== 'AWS4-HMAC-SHA256' || p.get('X-Amz-Credential') !== id + '/' + scope ||
      !Number.isFinite(when) || !(ttl > 0 && ttl <= 604800) || Date.now() < when - 60000 || Date.now() >= when + ttl * 1000) return false;
  const signed = p.get('X-Amz-SignedHeaders');
  if (signed !== ({ PUT: 'content-length;host;x-amz-checksum-sha256', GET: 'host;range', HEAD: 'host' })[req.method]) return false;
  const lines = signed.split(';').map(key => key + ':' + req.headers[key]).join('\n');
  const params = url.search.slice(1).split('&').filter(k => !k.startsWith('X-Amz-Signature=')).sort().join('&');
  const canonical = [req.method, url.pathname, params, lines, '', signed, 'UNSIGNED-PAYLOAD'].join('\n');
  let key = 'AWS4' + secret;
  for (const field of scope.split('/')) key = createHmac('sha256', key).update(field).digest();
  const message = ['AWS4-HMAC-SHA256', stamp, scope, createHash('sha256').update(canonical).digest('hex')].join('\n');
  return createHmac('sha256', key).update(message).digest('hex') === p.get('X-Amz-Signature');
}

export async function createS3Mock({ accessKeyId, secretAccessKey, bucket = 'snapmap-plus-mods', getBucket, beforeRequest }) {
  const server = http.createServer(async (req, res) => {
    try {
      await beforeRequest?.(req, res);
      if (res.writableEnded) return;
      const u = new URL(req.url, 'http://127.0.0.1');
      const [, name, ...path] = u.pathname.split('/');
      if (name !== bucket || !valid(req, u, accessKeyId, secretAccessKey)) return res.writeHead(403).end();
      if (req.method === 'HEAD') return res.writeHead(200).end();
      const key = path.map(decodeURIComponent).join('/');
      const r2 = await getBucket();
      if (req.method === 'GET') {
        const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range) || [];
        const size = Number(end) - Number(start) + 1;
        if (!start || size < 1) return res.writeHead(416).end();
        const obj = await r2.get(key, { range: { offset: Number(start), length: size } });
        if (!obj) return res.writeHead(404).end();
        res.writeHead(206, { 'Content-Length': size, 'Content-Range': 'bytes ' + start + '-' + end + '/' + obj.size, ETag: obj.httpEtag });
        await pipeline(Readable.fromWeb(obj.body), res);
        return;
      }
      const chunks = [], digest = createHash('sha256');
      for await (const chunk of req) { chunks.push(chunk); digest.update(chunk); }
      const sha = digest.digest();
      if (sha.toString('base64') !== req.headers['x-amz-checksum-sha256']) return res.writeHead(400).end();
      const data = Buffer.concat(chunks);
      const uploadId = u.searchParams.get('uploadId');
      const obj = uploadId
        ? await (await r2.resumeMultipartUpload(key, uploadId)).uploadPart(Number(u.searchParams.get('partNumber')), data)
        : await r2.put(key, data, { sha256: sha.toString('hex') });
      res.writeHead(200, { ETag: '"' + obj.etag + '"', 'x-amz-checksum-sha256': sha.toString('base64') }).end();
    } catch (err) {
      console.error('Local R2 adapter:', err.message);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); })
  };
}
