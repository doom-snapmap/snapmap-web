import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const temp = path.join(root, 'build', 'temp');
mkdirSync(temp, { recursive: true });
const env = {
  ...process.env,
  TMP: temp,
  TEMP: temp,
  TMPDIR: temp,
  NO_COLOR: '1',
  WRANGLER_LOG_PATH: path.join(temp, 'wrangler.log'),
  WRANGLER_SEND_METRICS: 'false'
};
const suites = [
  ['tests/product_releases_test.mjs'],
  ['tests/release_events_test.mjs'],
  ['tests/worker_body_test.js'],
  ['tests/worker_quota_test.js'],
  ['tests/worker_mods_test.js'],
  ['tests/worker_transfer_test.mjs'],
  ['tests/worker_timestamp_test.mjs'],
  ['tests/community_test.mjs'],
  ['tests/site_shell_test.mjs'],
  ['tests/auth_google_test.mjs'],
  ['tests/account_profile_test.mjs'],
  ['tests/worker_runtime_test.js'],
  ['tests/worker_contract_test.js'],
  ['tests/worker_purge_test.js'],
  ['tests/worker_store_crash_test.mjs'],
  ['tests/workshop_crash_test.mjs'],
  ['tests/workshop_discovery_test.mjs'],
  ['tests/workshop_social_test.mjs'],
  ['tests/workshop_media_test.mjs'],
  ['tests/pipeline_fixes_test.mjs'],
  ['tests/community_live_test.mjs'],
  ['tests/e2e_live_stack_test.mjs'],
  ['tests/header_consistency_test.mjs'],
  ['tests/worker_rows_test.js', 'node_modules/miniflare', '300', '.']
];
let failures = 0;
for (const args of suites) {
  // node:test uses portable TAP even when run directly from a Windows terminal.
  const cmd = ['--test-reporter=tap', ...args];
  console.log('\n$ node ' + cmd.join(' '));
  const result = spawnSync(process.execPath, cmd, { cwd: root, env, stdio: 'inherit' });
  if (result.error) console.error(result.error.message);
  console.log('exit ' + result.status);
  if (result.status !== 0) failures++;
}
console.log(suites.length - failures + ' of ' + suites.length + ' suite commands passed');
process.exitCode = failures ? 1 : 0;
