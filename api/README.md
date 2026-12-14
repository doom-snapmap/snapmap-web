# Website API

The Worker handles the static website, accounts, Workshop, Community, screenshots and published map content. Production uses two custom domains on the same Worker. D1 holds relational data. SESSIONS KV holds the release cache. MODS and MEDIA are R2 buckets. The store's existing SQLite Durable Objects coordinate retention, validation and write limits.

See the [product connector](../docs/PRODUCT-CONNECTOR-CONTRACT.md) for the local stack and HTTP contract, [owner setup](../docs/TECH-STACK-AND-SETUP.md) for provisioning and cutover, and [verification](../tests/README.md) for local tests.

| Module | Routes |
|---|---|
| accounts.js | /auth, /account, /link and the account pages |
| workshop.js | /workshop, catalog, releases, heads, reports and moderation |
| community.js | /community, owned posts, comments, reactions, /media |
| mods_store.js | /mods, map claims, uploads and immutable downloads |
| worker.js | HTTP entry, CSP, CORS, static assets, /releases/latest and cron |

## Accounts

Sign-in uses one flow per provider: a state and a browser-bound `sp_login` cookie, then PKCE (S256) for the OAuth providers Google, Discord and GitHub, or a verified OpenID assertion for Steam. A provider is on only when it is configured, and `enabledProviders` in `site_shell.js` is the single list behind the buttons, the Sign in page and `GET /auth/providers`. Google needs `GOOGLE_CLIENT_ID` under `[vars]` in `wrangler.toml` and `npx wrangler secret put GOOGLE_CLIENT_SECRET --config api/wrangler.toml`. Create the client in the Google Cloud Console as a Web application with the authorized redirect URI `https://www.snapmapplus.com/auth/callback/google` and the scopes `openid profile`. Google tokens are used once to read the userinfo `sub`, name and picture and are never stored.

`GET /auth/providers` returns `{"providers":[...]}` with a five-minute public cache; the static pages use it to show only the enabled buttons. `GET /auth/signin?return=<path>` is the no-script Sign in page, and signed-in visitors are redirected to the return path. `GET /account` is the signed-in page of subscriptions and linked PCs, and sends signed-out visitors to the Sign in page. `POST /auth/logout` replies with JSON to `fetch` callers; the header's plain form posts URL-encoded fields with a `return` path and receives a 303 redirect. `GET /link` and `POST /link` render the device-link confirmation.

## Mod store

Maps and Workshop releases share one content-addressed store. A unit names
immutable files and a claim protects a set of units. Files and archives are
readable by hash without a session. Workshop accesses the store through three
operations in `mods_store.js` to read held manifests, replace its own claims
and apply or remove blob sanctions.

### Publishing and recovering a map claim

1. Send the format-2 manifest to `POST /mods/unit/<hash>/begin`. The response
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

Each multipart PUT signs the part bytes and includes `X-Blob-Size`,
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

A single archive PUT accepts 95 MiB. A multipart PUT accepts up to 16 MiB,
and a multipart upload holds up to 10,000 parts. Manifests and claim bodies
are limited to 16 MiB. `WRITE_QUOTAS` meters signed writes by publishing key
and hashed client address. The hourly limits are 1,024 begins, 20,000 reads
per address, 256 claims/releases and 64 GiB uploaded (the hourly byte
threshold admits the request that crosses it). A refused hourly rate answers
HTTP 429 with `Retry-After`.

The hard caps are 200 GiB uploaded per address per UTC day and 20 GiB of
distinct claimed unit bytes per publishing key, including manifest lengths.
Every signed part transmission spends its actual length, including retries.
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
