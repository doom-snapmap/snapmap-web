# Worker tests

## Purpose

Checks the API Worker's request-body bounds, write quotas and local runtime behavior without touching GitHub or deployed storage.

## Contents

- `worker_body_test.js` covers streamed body limits, JSON validation, CORS on refusals, upload overflow and quota refusals.
- `worker_quota_test.js` covers the SQLite quota store's atomic admission and rollback.
- `worker_mods_test.js` exercises the store against SQLite-backed registry doubles, including revision recovery, key transfers, signed multipart PUTs, readiness by size and SHA, large-manifest repair, reserved Workshop references, compaction and schema 7 upgrades.
- `worker_contract_test.js` replays the map-content connector protocol against Miniflare. The original C client capture is described in `contract/client.json`. Stage 1 extends its expectations for signed multipart PUTs, matching claim retries and monotonic revisions after release.
- `worker_store_crash_test.mjs` enumerates multipart, compaction and Claim First interruptions using Miniflare with real R2 and SQLite Durable Objects. Its map protocol driver stores simulated client journal and Bethesda owner-listing records in local D1. It checks pending and final claims against every accepted map, paginates the owner listing, checks the seven-day margin, exercises long multipart uploads, and verifies cached reads after takedown and restore.
- `worker_runtime_test.js` runs the Worker under Miniflare with local KV, R2 and Durable Objects, checking concurrent per-account quotas, persistence across restarts, established sessions and media, and a unit's upload (an archive and a file in parts), reads, claims, release-by-key, and retention stats across a restart.
- `worker_purge_test.js` runs, under Miniflare with a short local `MODS_DELETE_DELAY_MS`, a map published, unpublished and purged through the scheduled handler, and checks the store's stats and its bucket are empty afterwards; that a file another unit still names survives the purge of one, its pack compacted to the live blobs (no slack left, the live unit's archive byte-identical whole and across a ranged download, the old object deleted a delay later); that a unit claimed again within its delay is kept; and that without the variable the purge keeps 24 hours.
- `worker_rows_test.js` measures, under Miniflare, the rows the mod store's Durable Objects write (as the platform counts them, `api/sql_meter.js`) for a map publish of one unit of N files and a player's download of it in one request, against the file-by-file download it replaced. The full suite runs the 300-file measurement: `node tests/worker_rows_test.js node_modules/miniflare [files] [worker root]`.

## Complete verification

Install the locked dependencies with `npm ci`, then run `npm test`. The runner uses local workerd storage and writes its temporary state beneath build/. Node 22.13 or newer and Python 3 are required. The live browser suites use Playwright Core with an installed Chromium, Chrome or Edge. Set SNAPMAP_BROWSER and CHROME_BIN to the browser executable for a nonstandard installation.

- worker_timestamp_test.mjs checks the signed v2 transcript and clock window.
- community_test.mjs covers Markdown escaping, GraphQL pagination and replay-safe D1 migration.
- workshop_crash_test.mjs exercises storage caps, twenty versions, byte-for-byte slice survival, concurrent publishers and interrupted catalog, claim and moderation writes.
- community_live_test.mjs and e2e_live_stack_test.mjs use real HTTP on ephemeral loopback ports. The latter verifies session cookies, key linking, publish, extraction of a real ZIP, subscription sync and takedown. The local service simulates upstream identity, releases and Turnstile. Worker code verifies the simulated responses through its ordinary callbacks.

When the product's client changes, record its exchanges again (`contract/README.md`) and update `contract/client.json` with the Worker change that follows it. Preserve fixture data unless intentionally changing the case it represents.
