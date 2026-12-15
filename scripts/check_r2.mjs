import { s3Signer } from '../api/mods_s3.js';

// Receive the complete candidate tuple on stdin, never in argv or output.
// Do not follow redirects or include a signed URL in an exception.
try {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const env = JSON.parse(input);
  const sign = await s3Signer({ ...env, LOCAL_DEVELOPMENT: '0' });
  const res = await fetch(await sign('HEAD', '', { expires: 60 }), {
    method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) {
    console.error('R2 HeadBucket returned HTTP ' + res.status + '.');
    process.exitCode = 1;
  }
} catch {
  console.error('Could not validate R2 bucket access. Check the account, bucket and key pair.');
  process.exitCode = 1;
}
