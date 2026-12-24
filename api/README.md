# Website API

The Worker handles the static website, accounts, Workshop, Community, screenshots and published map content. Production uses two custom domains on the same Worker. D1 holds relational data. SESSIONS KV holds the release cache. MODS and MEDIA are R2 buckets. The store's existing SQLite Durable Objects coordinate retention, validation and write limits.

See the [product connector](../docs/PRODUCT-CONNECTOR-CONTRACT.md) for the local stack and HTTP contract, [owner setup](../docs/TECH-STACK-AND-SETUP.md) for provisioning and cutover, and [verification](../tests/README.md) for local tests.

| Module | Routes |
|---|---|
| accounts.js | /auth, /account, /link and the account pages |
| workshop.js | /workshop, catalog, releases, heads, reports and moderation |
| workshop_social.js | Workshop comments, replies and listing or comment upvotes |
| community.js | /discussions (and legacy /community redirects), owned posts, comments, reactions, /media |
| mods_store.js | /mods, map claims, uploads and immutable downloads |
| worker.js | HTTP entry, CSP, CORS, static assets, /releases/latest and cron |
| product_releases.js | Signed GitHub notifications and authenticated public release reads |
| release_sync.js, release_queue.js | Per-repository delivery history, batching and retry alarms |

## Product releases

The website serves the Download button and changelog from `product:releases:1`
in KV. Only signed GitHub release events and hook pings trigger a refresh.
Visitors and scheduled maintenance never request releases from GitHub.

1. Bind the existing site OAuth app's `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.
   If either is missing, refreshes stop and the previous public list stays available.
2. Set a separate random `RELEASE_WEBHOOK_SECRET` using Wrangler's protected input.
   Configure the same value on the **doom-snapmap/snapmap-plus** repository webhook.
   Use `https://api.snapmapplus.com/hooks/github/releases`, JSON, TLS verification
   and only the **Releases** event. Keep the secret out of source and logs.
3. Verify the registration ping receives HTTP 202. The Worker verifies the
   SHA-256 signature over the original bytes and checks the repository ID and name.
   It records the delivery in the repository's `ReleaseSync` Durable Object.
   Repeated delivery IDs are ignored while pending or among the last 64 completed IDs.

After five seconds, authenticated requests read 100-entry pages across `Link`
`rel="next"` from the fixed GitHub Releases API URL. The webhook payload never
supplies published content. A cached ETag permits 304 responses. Errors leave KV
intact. Failed
batches retry after 30 seconds, two minutes, ten minutes, one hour and six hours,
respecting a later GitHub rate-limit reset or retry instruction. A new event
during a read gets a separate refresh. No alarm runs once the work finishes.

If the site falls behind, check GitHub's recent webhook deliveries and the
Worker's `refreshReleases` logs. GitHub [does not automatically redeliver failed
webhooks](https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries).
Redeliver a failed request after restoring the bindings or use the repository
webhook's [ping endpoint](https://docs.github.com/en/rest/repos/webhooks#ping-a-repository-webhook)
to reconcile the current list. Check `/releases/latest` after KV propagation.

## Accounts

Sign-in uses one flow per provider: a state and a browser-bound `sp_login` cookie, then PKCE (S256) for the OAuth providers Google, Discord and GitHub, or a verified OpenID assertion for Steam. A provider is on only when it is configured, and `enabledProviders` in `site_shell.js` is the single list behind the buttons, the Sign in page and `GET /auth/providers`. Google needs `GOOGLE_CLIENT_ID` under `[vars]` in `wrangler.toml` and `npx wrangler secret put GOOGLE_CLIENT_SECRET --config api/wrangler.toml`. Create the client in the Google Cloud Console as a Web application with the authorized redirect URI `https://www.snapmapplus.com/auth/callback/google` and the scopes `openid profile`. Google tokens are used once to read the userinfo `sub`, name and picture and are never stored.

`GET /auth/providers` returns `{"providers":[...]}` with a five-minute public cache; the static pages use it to show only the enabled buttons. `GET /auth/signin?return=<path>` is the no-script Sign in page, and signed-in visitors are redirected to the return path. `GET /account` is the signed-in page of subscriptions and linked PCs, and sends signed-out visitors to the Sign in page. `POST /auth/logout` replies with JSON to `fetch` callers; the header's plain form posts URL-encoded fields with a `return` path and receives a 303 redirect. `GET /link` and `POST /link` render the device-link confirmation.

## Mod store

Maps and Workshop releases share one content-addressed store. A unit names
immutable files and a claim protects a set of units. Files and archives are
readable by hash without a session. Workshop accesses the store through three
operations in `mods_store.js` to read held manifests, replace its own claims
and apply or remove blob sanctions.

Each Workshop listing has one live release. A publish protects the incoming
unit and the current unit until a single D1 batch retires the old release,
moves the head and charges only the unique bytes in that head. The same
request then replaces the Workshop claim with the new unit alone. If the
request stops between those steps, the scheduled reconciler finishes the
claim change. Published maps keep their independent claims. Historical
blob hashes remain in D1 so moderation can still cover a map that uses an
older file. A takedown holds removed units until review. A successful
restore brings back only the head.

For existing catalogs, apply D1 migration `0006_workshop_single_release.sql`
with this Worker update. It retires older live rows, corrects storage totals
and flags affected claims for the next scheduled reconciliation. Rolling
back the Worker cannot recover unclaimed files after cleanup.

Apply D1 migration `0007_workshop_social.sql` after 0006 and before running
this Worker. Existing listings start with zero ratings and comments. Triggers
maintain the counters and invalidate cached Workshop pages without changing
listing timestamps. The catalog supports `sort=rated` (alias `top`) and
`sort=comments`. Workshop comments
use the Community editor, media bucket, write limits and Turnstile keys
with the distinct action `workshop_comment`. See the connector contract for
the session-only write routes and public comment pagination.

### Batched transfers

Map publishers and Workshop authors use the same protocol. A plan applies
to one signing key. Use the version 1 signature below for the three write
requests. The unit address remains the SHA-256 of the exact format-2 manifest.

1. Send `POST /mods/upload-plan` with `{"units":[{"hash":"...","manifest":"..."}]}`.
   The manifest is a UTF-8 JSON string. The response names a `plan`, the
   already `held` unit hashes and the distinct `missing` file hashes. Assemble
   only those files. With none missing, go straight to commit.
2. Send the same route `{"plan":"...","objects":[...]}`. Each object has
   `size`, `sha256`, `parts` (each with `size` and `sha256`) and `entries`.
   Each entry specifies `offset`, `codec` (`raw`, `zstd` or `spk1`), `raw_size`,
   `raw_sha256`, `stored_size` and `stored_sha256`. Offsets are absolute
   within the stored object. Entries cover the object once in order.
   A pack up to 32 MiB uses one part. A larger object contains one file
   with 32 MiB parts and a possibly shorter last part. A large compressed
   file has an ordered `frames` array on its entry. Each frame gives
   `raw_size`, `stored_size` and `stored_sha256`. Each length is in the
   range 1 byte through 32 MiB. The two sums must equal their respective
   entry lengths. Zstandard usually uses 16 MiB of input per frame.
   SnapPack groups whole virtual texture pages, so its frame sizes vary.
   The concatenated frames have one stored hash and may cross PUT part
   boundaries. The store charges the missing stored bytes once and assigns
   immutable random keys.
3. Send the returned `puts` concurrently. The order in the array is object
   order then part order. PUT the exact `size` as `Content-Length` and the
   standard Base64 digest of those bytes as `x-amz-checksum-sha256`.
   Keep the ETag and, when present, `X-Transfer-Receipt`. On a transient
   failure retry just that request.
4. Send `POST /mods/upload-commit` with
   `{"plan":"...","receipts":[{"etag":"...","receipt":"..."}]}` in the same
   order. Use an empty receipt string for direct PUTs. The store checks
   the results, completes multipart uploads and checks the stored hashes of
   packed members. It decodes packed Zstandard members to check their raw
   hashes. For SnapPack it checks the 32-byte header and IEEE CRC-32 on
   each frame. A single PUT uses the same streaming pass as the stored
   hash check. Multipart objects use one 32-byte range read per frame
   after part verification. The native receiver verifies decoded bytes
   against the canonical raw SHA-256. A script digest cannot use SnapPack,
   including when another path or unit shares that digest.
   A successful retry returns the same `{"held":true}`. Publish the claim
   as usual. Plans expire after a day. Unclaimed content stays staged for
   the ordinary upload window.

`POST /mods/download-plan` takes `{"units":["..."],"exclude":["..."]}`.
The optional exclusions are known raw file hashes. The equivalent single
unit route is `GET /mods/unit/<hash>/download-plan`. The response carries
`units` with each hash, state and held manifest, and `ranges` with the object
key, `offset`, `size`, signed `url` and member `entries`. Request exactly
`Range: bytes=offset-(offset+size-1)`, using the calculated decimal bounds.
Expect HTTP 206. Each raw stripe repeats the whole entry descriptor and
includes a slice `sha256` when available. Each indexed compressed frame
gets its own range, stored length, offset and digest. Its entry keeps
the file's raw hash and total size and specifies the destination in
`raw_offset` and the decoded length in `frame_size`.
Verify the manifest and all raw file hashes before using a file. Multipart
checksums authenticate the parts individually. They cannot establish a
whole-file SHA-256 independently of the publisher. The receiving client
checks the complete staged file. Legacy readers can trigger a whole-file
check to cache the ZIP CRC. SnapPack entries keep CRC -1. Requests for
those entries through the legacy archive or blob routes return HTTP 409
with "This mod requires a newer Snapmap+. Run the installer to update."

Direct transfers require all three Worker secrets `R2_ACCOUNT_ID`,
`R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. The optional `R2_MODS_BUCKET`
must match the MODS binding (default `snapmap-plus-mods`). The operations
helper reports the selected mode in `status`. Its `secret` command tests
a signed bucket HEAD before uploading one setting. It takes companion
values from the process environment or secure prompts. A successful HEAD
checks bucket access only. Verify checksum rejection and multipart
completion on a disposable staging bucket before enabling direct transfers.

Without the tuple, the Worker issues signed streaming tickets. Set
`MODS_TRANSFER_KEY` to a random secret to manage rotation. Otherwise the
Worker uses a separate key derived from `MODS_ADDRESS_KEY` when available,
or creates a private key in the MODS bucket under `internal/`. The local
stack and tests need no production credentials. Links are bearer grants
valid for 15 minutes. Moderation applies to new plans and commits. Previously
issued URLs can remain usable through expiry. Keep URLs out of logs.
The Worker caches complete immutable slices internally and answers the
client with the corresponding range. The slice size stays bounded regardless
of the size of the release.

Raw ZIP packs and loose blobs already in the store keep their existing
addresses and offsets. The additive storage columns default to raw
semantics. The nullable `unit_blob.script` marker identifies script
references. An older reference with no marker requires a manifest check
before the registry can adopt a SnapPack blob for that hash. The legacy archive route decodes compressed members using
[fzstd 0.1.1](https://github.com/101arrowz/fzstd) with a local block
iterator (license in `api/vendor/fzstd.LICENSE`). Shared-pack compaction
copies the stored frames unchanged. HTTP 404 on a plan route tells a new
client to use the legacy routes below.

### Publishing and recovering a map claim

1. For legacy uploads, send the format-2 manifest to `POST /mods/unit/<hash>/begin`. The response
   gives `held: true` or the missing blob hashes, part size and request bound.
   Upload missing files to `PUT /mods/unit/<hash>/archive` in stored ZIPs
   with the original `unit.json`. Upload larger files through signed multipart
   requests and call `POST /mods/unit/<hash>/complete`.
2. The client durably records `pending:<32 lowercase hex digits>` and sends
   `POST /mods/map/claim` with `{ref, units, secret, rev}`. Wait for this
   acknowledgement before publishing to Bethesda. Use a per-reference secret.
3. On a successful feed post, persist the Bethesda item ID, claim its units
   under that item ID, release the provisional reference, then clear the local
   record. Reconcile old provisional claims against the complete, paginated
   owner listing after ten minutes. Keep active publishes protected. A cancelled
   publish can release its pending claim directly.
4. A new claim starts at revision 1. Replacing or releasing a claim requires
   the next revision. A retry requesting the current unit set acknowledges the
   stored revision. A released claim retains its revision and can be reactivated
   at the next revision. HTTP 409 returns the current `rev` or the list of
   missing units. A claim containing moderated content returns HTTP 451 and
   identifies removed units. Remaining eligible units may still be claimed.
5. Recover a lost revision using signed `GET /mods/map/claim?ref=...` with the
   64-character hex secret in `X-Claim-Secret`. Sign the pathname and query with
   an empty body. The reply contains `state`, `rev` and `digest`, the lowercase
   SHA-256 of the sorted distinct unit hashes joined with LF.
   Public claim and release routes reject Workshop's reserved `ws:` prefix.

### Publishing keys and names

Map writes carry `X-Publisher-Key` (unpadded base64url of the 65-byte P-256
point), optional `X-Publisher-Name` (percent-encoded SnapMap name) and
`X-Publisher-Signature` (unpadded base64url of the 64-byte P1363 signature).
Sign five UTF-8 fields joined with LF in this order.

1. `snapmap-plus/request/1`
2. HTTP method
3. Path, including the query for claim lookup
4. Name header or empty string
5. Lowercase hex SHA-256 of the body

Each legacy multipart PUT signs the part bytes and includes `X-Blob-Size`,
`Content-Length` and `Content-Type: application/octet-stream`. The joined file
is checked again at completion. Account and Workshop device signatures include
a timestamp and use the separate version 2 message described in the
[product connector contract](../docs/PRODUCT-CONNECTOR-CONTRACT.md).

A claim's secret authorizes access. The signing key identifies the publisher
for byte limits and binds an optional account name first come, first served
after NFC normalization and case folding. A name already bound to another key
stays with its owner.

### Storage, release and recovery

`UNIT_REGISTRY` runs SQLite schema 8. Schemas 5 through 7 upgrade in place.
The registry retains released claim revisions, tracks source-specific blob
sanctions and throttles `last_wanted` and `last_asserted` telemetry to a write
per UTC day. Claimed units never expire automatically. Staged uploads have a
day to acquire a claim. Releasing or replacing the last map or Workshop claim
removes the unit and its unique blob references in one transaction. Moderation
blocks and active multipart leases protect their units. The request deletes
unused manifests and empty packs from R2. The daily purge retries queued
deletes and removes expired stages and released units whose holds have cleared.
The registry counts removed releases in `moderationHolds` so a moderator
can restore a release even when every blob also belongs to another author.

Older registries recorded both staging and release in `unclaimed_at`. The
upgrade marks a held unit due when that timestamp follows creation and matches
a claim release or replacement. Ambiguous rows retain the staging window.

Each checked unit ZIP becomes an R2 pack with one row per distinct blob and a
reference for each unit naming it. A multipart blob occupies a pack of one.
Recording that pack removes the matching upload row in the same transaction.
Part and completion requests refresh the upload lease and pending-unit retention.
A retry can finish an upload that R2 has already sealed. The daily purge abandons
idle uploads past a day and sweeps unreferenced R2 objects older than a day.
If a request stops after R2 creates a multipart ID and before the registry
records it, the empty multipart session is covered by the bucket lifecycle.
R2 defaults to aborting incomplete sessions after seven days.
[Multipart lifecycle](https://developers.cloudflare.com/r2/objects/upload-objects/#incomplete-upload-lifecycles)

Releasing part of a shared pack immediately copies its surviving entries.
The daily purge retries up to 64 slack packs within a 256-read budget. It
skips broken packs before selecting its batch. Up to 16 contiguous ranges are
copied individually. More fragmented packs use one sequential scan. The
registry switches locations only if every source blob is still in place and
keeps the old object for 15 minutes to protect in-flight readers. A registry
alarm deletes superseded objects at their deadlines.
`pack_slack`, `dead_later` and the durable delete queue track these operations.
The admin stats include `packBytes`, `liveBytes`, `slackBytes` and SQL row counts.
`tests/worker_rows_test.js` measures publish and download costs.

### Manifest checks and downloads

A manifest must match its address. The checker verifies format 2, sorted unique
file paths, known root kinds, exact sizes and SHA-256 identities. Root kinds
include `entity`, `toybox`, `module`, `asset`, `map`, `support`, `rule`, `stock`
and `release`. The author layout supports `rules/<id>/rule.json`. Format 1
returns HTTP 410. Upload archives must include the begun manifest, verified
file data and ZIP CRCs. Matching begin requests repair a missing external
manifest. `POST /mods/units` accepts up to 4,096 unit hashes.

Whole-unit archive and blob GETs use the edge Cache API after a registry
eligibility check. Browser responses require revalidation. A blocked blob
makes units containing it unavailable with HTTP 451 even after a cache fill.
A whole release archive synthesizes `mod.json` from the held release manifest
when `?release=<id>` matches its root. It streams file bytes from the same
R2 packs used for map slices. Responses above the standard 512 MiB edge
object limit, range reads and masked archives stream directly from R2.

### Limits

A single archive PUT accepts 95 MiB. A legacy multipart PUT accepts up to 16 MiB,
and a multipart upload holds up to 10,000 parts. Manifests and claim bodies
are limited to 16 MiB. `WRITE_QUOTAS` meters signed writes by publishing key
and hashed client address. The hourly limits are 1,024 begins, 20,000 reads
per address, 256 claims/releases and 64 GiB uploaded (the hourly byte
threshold admits the request that crosses it). A refused hourly rate answers
HTTP 429 with `Retry-After`.

The hard caps are 200 GiB uploaded per address per UTC day and 20 GiB of
distinct claimed unit bytes per publishing key, including manifest lengths.
Every legacy signed part transmission spends its actual length, including retries.
The registry checks the receiving key's usage during a claim transfer.
Hard-cap refusals answer HTTP 403 with `error: "quota"`, `claimedBytes`,
`projectedBytes` and `limitBytes`. Local tests override the caps with
`MODS_DAILY_BYTES_LIMIT` and `MODS_KEY_CLAIMED_BYTES_MAX`.

### Moderation and the maintainer

The admin routes take `Authorization: Bearer <MODS_ADMIN_TOKEN>` and answer 404 while the secret is unset:

- `POST /mods/admin/block {unit, reason}` removes a unit: it is no longer served, its blobs no other unit names are
  deleted, claims stop naming it, and its hash is blocked, so no upload can put it back (status `removed`, 451).
  Players who already have it keep it. `POST /mods/admin/unblock {unit}` lifts the block.
- `POST /mods/admin/release-ref {ref}` releases every claim of one published item, at its publisher's request (D42).
- `POST /mods/admin/release-by-key {key}` releases every claim created or last updated by one publishing key in a single
  transaction. It removes uniquely claimed units and retains shared units.
- `POST /mods/admin/forget-key {key}` deletes a publishing key's record and its name binding, freeing the name for the
  next key that presents it; the key's claims stay, since their secrets authorise them (SPEC 4.4).
- `POST /mods/admin/stats` says what the store holds: units (held, pending, claimed, unclaimed), blobs, packs and their
  bytes, claims, `claimUnitRows` (claims' links to units), `unitBlobRows` (units' links to blobs), publishers, names,
  blocked units, uploads in parts, `dead` (objects queued for deletion), `deadLater` (compacted packs' old
  objects in their delay), `slackBytes` in `slackPacks` packs (bytes nothing uses, which the next purge compacts), and
  `retention` (day-granular `wanted` oldest/newest and 12/24-month stale unit/byte counts, plus `asserted` oldest/newest
  and 12/24-month stale claim counts).

The retired routes of earlier stores (`/mods/build/*`, `/mods/bundle/*`, `/mods/author/*`, `/mods/claim`,
`/mods/release`, `/mods/missing`, `PUT /mods/blob/<sha>`) answer 410 with "This version of Snapmap+ cannot use the mod
store; run the Snapmap+ installer to update."

### Production storage

The unit index uses its own SQLite namespace (`UNIT_REGISTRY`). Previously issued bundle URLs answer 410. A missing unit archive answers 404 and can be uploaded by a publisher. A moderated unit answers 451.

> **Irreversible `v5-delete-mod-registry` migration:** `wrangler.toml` declares `deleted_classes = ["ModRegistry"]` in migration tag `v5-delete-mod-registry` to retire the dormant v1 bundle registry. Deploying this migration to production **irreversibly deletes all v1 bundle records** stored in `ModRegistry` (v1 clients already receive 410). Applying this migration to production is gated on explicit maintainer deploy approval; staging and local tests do not touch production storage.

Keep the existing Worker name, route, session namespace, media bucket and secrets. The unit store uses the normal `snapmap-plus-mods` bucket. Inspect or clear old mod objects separately while publishing is paused. Screenshots and attachments live in `snapmap-plus-media`. A replacement Worker version must retain the class migration tags `v1` through `v5` in order. Reverting Worker code cannot restore removed mod objects or deleted Durable Object namespaces.
