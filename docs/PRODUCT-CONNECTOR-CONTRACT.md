# Local product connector

Run this from the snapmap-web worktree in PowerShell. Node, npm and Python 3 are required for the complete test suite.

~~~powershell
.\scripts\start_local_stack.ps1
~~~

Use http://127.0.0.1:8787 as the base for **both** the browser and product. GET /health returns {"ok":true}. The launcher applies SQL migrations and uses local workerd, D1, SQLite Durable Objects, KV, R2 and a loopback identity simulator. It defaults to GitHub test identity 4242, and a Google test identity (subject 109876543210987654321) is offered on the same consent page. No Google/GitHub/Discord credentials or Steam API key are needed. Keep the console running. Ctrl+C stops it; restarting uses the same build/standby data. Use -Port 8790 for a second port with the standby server stopped. To preload the historical discussion before startup:

~~~powershell
node scripts/migrate_discussions.mjs --fixture tests/community_fixture.json
~~~

GET / yields the home page. /changelog, /guides/player, /guides/modding, /privacy, /link, /workshop, /workshop/<slug-or-id>, /discussions and /discussions/<number> return HTML. Relative URLs in this contract use the base above. Production uses https://www.snapmapplus.com for browser sign-in and https://api.snapmapplus.com for client requests. A 302 archive location can be relative or absolute; resolve against the request origin. Follow redirects only to the configured store origin.

## Wire encoding

UTF-8 JSON. Body SHA-256 is the lowercase 64-character hex digest of the exact transmitted bytes, including whitespace. The empty body uses the SHA-256 of zero bytes. Digests and units in examples below stand for complete hex strings. All method names are uppercase. Sign line separators as one byte 0x0a. The last field has no trailing newline.

| Header | Encoding |
|---|---|
| X-Publisher-Key | Unpadded base64url of the 65-byte SEC1 uncompressed P-256 point (04, X, Y). Same key as the DPAPI-protected map publishing key. |
| X-Publisher-Signature | ECDSA P-256 with SHA-256 over the transcript below. Unpadded base64url of 32-byte big-endian r followed by 32-byte big-endian s, IEEE P1363. |
| X-Publisher-Name | Optional UTF-8 percent-encoded SnapMap display name. Sign its exact header text, or the empty string. |
| X-SP-Timestamp | Canonical positive integer Unix seconds. Required on key-authenticated /account and /workshop routes. Server accepts clock skew up to 300 seconds in either direction. |
| Content-Type | application/json for JSON, application/zip for unit upload, application/octet-stream for a part. |
| X-Claim-Secret | 64 lowercase hex characters derived per map ref by the client. Required on signed claim lookup. POST claims and releases carry secret in the JSON body. |

Existing store operations including the signed multipart PUT use this v1 transcript:

~~~text
snapmap-plus/request/1
METHOD
/path
NAME_HEADER
BODY_SHA256_HEX
~~~

The signed GET claim lookup uses the full path and original query string, including the encoded ref. Account and Workshop use the full path and query and the following v2 transcript:

~~~text
snapmap-plus/request/2
METHOD
/path?query
NAME_HEADER
TIMESTAMP
BODY_SHA256_HEX
~~~

Sign these bytes with the same key implementation used for store v1. When using a prehashed signing API, hash the transcript once with SHA-256 and sign that digest. Set a new timestamp and sign again when retrying after the window. An in-window duplicate can reach the operation. Subscriptions use timestamps and claim writes use revisions to converge. tests/workshop_client.mjs implements both formats with independently generated P-256 keys.

## Link and subscribe

1. Signed POST /account/device/start with {"name":"Desktop PC"}. Expect 200 {"user_code":"ABCD-EFGH","device_code":"<64 hex>","expires":<Unix seconds>,"verification_uri":"http://127.0.0.1:8787/link?code=ABCD-EFGH","interval":5}. A new start for the same key supersedes its prior code. Hold the device code in memory.
2. Open verification_uri. Sign in through /auth/login/google, /auth/login/steam, /auth/login/discord or /auth/login/github; GET /auth/providers lists the ones enabled, and GET /auth/signin?return=<path> renders them as a page. The browser confirms the code, name and public key using POST /link with URL-encoded code. Cookies use HttpOnly, Secure and SameSite=Lax. The production session has Domain=.snapmapplus.com. On loopback the cookie is host-only. Browser writes include an allowed Origin. Native requests use the key.
3. Signed POST /account/device/poll with {"device_code":"<64 hex>"} returns 200 {"state":"pending"} or {"state":"linked"}. Poll every five seconds for at most ten minutes. Expired or wrong-key codes return 410. GET /account/devices and POST /account/device/unlink {"key":"<point>"} use a browser session. Unlink immediately revokes that key.
4. GET /account/subscriptions, signed or with a cookie, returns {"subscriptions":[{"mod":"liftpack","state":"subscribed","changed_at":1760000000000}]}. POST the same shape with at most 256 changes per call. Unix **milliseconds** order changes per account and mod. "unsubscribed" persists as a tombstone and wins equal timestamps. Deleting a listing also clears its subscriptions and tombstones. Sync ignores missing IDs and returns the merged list. Signed-out subscriptions stay local.
5. Browser GET /auth/me returns the account's public handle, display, avatar, bio and optional role (never the internal id or sign-in providers). POST /auth/logout invalidates the session and expires the cookie; it replies with JSON, or with a 303 to the form's return path for a URL-encoded form post. GET /account shows the signed-in account's profile, Mod Subscriptions, linked PCs, connected sign-in methods, theme preference and sessions.

## Upload and Claim First

Use the existing format-2 canonical manifest. Root kinds are entity, toybox, module, asset, map, support, rule, stock and release. Carried paths can use rules/. The release root name is the eight-character mod salt matching [a-z][a-z0-9]{7}. Put the Workshop mod share and optional old-to-new "renamed" root mapping in the manifest's mod object.

| Method and path | Request | Successful result |
|---|---|---|
| POST /mods/units | {"units":["<unit>"]}, at most 4096 | Object keyed by unit: "held", "missing", "removed" |
| POST /mods/unit/<unit>/begin | Signed raw canonical manifest bytes | {"held":true} or {"missing":["<blob>"],"partSize":16777216,"oneRequest":99614720} |
| PUT /mods/unit/<unit>/archive | Signed stored ZIP of unit.json and missing files, Content-Length mandatory | 200/201, held flag |
| POST /mods/blob/<sha>/parts | Signed {"size":N} | 200/201, blob, size, partSize, parts and have[] |
| PUT /mods/blob/<sha>/parts/<n> | Signed part bytes, 1-based, X-Blob-Size total and Content-Length part size | 200, refreshed have[]; retries also consume bytes |
| POST /mods/blob/<sha>/complete | Signed {"size":N} | 200/201; 409 lists parts if incomplete |
| POST /mods/unit/<unit>/complete | Signed empty body | 200/201 if held |
| POST /mods/map/claim | Signed {"ref":"pending:<32 lowercase hex>","units":["<unit>"],"rev":1,"secret":"<hex64>"} | 201 new, 200 replace or idempotent retry; claim and rev |
| GET /mods/map/claim?ref=<encoded> | Signed empty body and X-Claim-Secret | {"state":"active","rev":1,"digest":"<hex64>"} or state "released" |
| POST /mods/map/release | Signed {"ref":"<ref>","secret":"<hex64>","rev":2} | 204, revision persists after release |
| GET /mods/blob/<sha> | Optional Range | 200 full or 206 partial |
| GET /mods/unit/<unit>/archive | Optional Range or ?want=<unpadded base64url mask> | Stored ZIP containing unit.json and requested carried files |

A set digest is SHA-256 of the sorted distinct lowercase unit hashes joined by LF, without a trailing LF. An empty set hashes the empty byte string. Matching active sets are idempotent at any positive rev. A changed set or reactivation of a released row must use the stored revision plus one. ws: references are internal.

Persist the pending journal entry before native publish. Wait for the pending claim acknowledgment before Bethesda publish. At feed success persist the Bethesda item id, claim its units, release pending, and then clear local intent. Persist cancel/release intent under the same cross-process lock. On a restart, replay idempotently. Inspect the stored digest and revision on conflict before replacing. Release unresolved provisional claims older than ten minutes only after exhausting the complete owner listing and accounting for every own map. An active publish, partial page, connection failure, or lost local write must preserve protection. The local crash driver simulates those external steps against the actual Worker.

## Workshop

| Route | Input | Output |
|---|---|---|
| GET /workshop/mods | q, tag (repeat or comma-separate), sort=relevance/updated/rated/subscribers/comments/newest, opaque cursor (URL-encode it) or page and per_page | {"mods":[listing...],"cursor":string or null}. Each listing includes author ({handle,display,avatar}), cover ("/media/..." or "") and media_count |
| GET /workshop/mods/<id> | Public | Listing, author (public handle, display name and avatar; never the account id), body_md, body_html, homepage, media ([{key,url,position}]) and releases containing only the current live release |
| GET /workshop/mods/<id>/comments | Public, optional after (offset) or comment (UUID) | {commentCount,thread,comments,pageInfo}. thread is chronological, comments nests replies on this page. |
| POST /workshop/mods/<id>/comments | Browser session, {"body":"Markdown","turnstile":"...","replyToId":"<optional parent UUID>"} | 201 {id,url}. Only top-level comments on this mod accept replies. |
| PATCH /workshop/comments/<commentId> | Browser session, {"body":"Markdown"} | {ok,url}. Comment author or moderator. |
| DELETE /workshop/comments/<commentId> | Browser session | {ok,url}. Comment author or moderator. Replies become top-level comments. |
| POST or DELETE /workshop/mods/<id>/reactions | Browser session, {"content":"THUMBS_UP"} with optional commentId (UUID on this mod) | {ok,reacted,count}. POST adds and DELETE removes one vote idempotently. Omit commentId to rate the listing. |
| POST /workshop/heads | {"mods":["liftpack"]}, up to 256 | {"liftpack":{"seq":2,"unit":"<hex64>","bytes":123,"name":"Foundry Lift","state":"listed","product_min":"1.0.0"}}. Missing id gives {"state":"missing"}. Removed/unpublished heads have null unit. A removal can supply reason. |
| POST /workshop/mods/<id>/releases | Linked signed key, {"unit":"<hex64>","label":"v2","notes":"New lift","product_min":"1.0.0","name":"Foundry Lift","summary":"A moving platform","tags":["props"]}. Only unit required. | 201 with seq/unit/bytes and computed changes, 200 for the current unit with listing_updated set to true if metadata changed |
| POST /workshop/releases or /workshop/publish | Linked signed key, same release body plus id | Same publish result. An ID reserved by another account returns 403. |
| PATCH /workshop/mods/<id> | Owner cookie or key, fields name, slug, summary, body_md, homepage, tags, state | Updated listing for listed/unlisted. Unpublish returns {"id":"liftpack","state":"unpublished","deleted":true}. |
| GET /workshop/mods/<id>/media | Public (451 if removed) | {"media":[{"key":"workshop/<id>/<32hex>.<ext>","url":"/media/workshop/<id>/<32hex>.<ext>","position":0}]} ordered by position, key |
| POST /workshop/mods/<id>/media | Owner/mod cookie or linked signed key; raw PNG/JPEG/WebP (image/png, image/jpeg, image/webp, application/octet-stream) or multipart/form-data ("image" field); max 4 MiB, max 8 per mod, magic-byte verified | 201 {"ok":true,"key","url","position","media"} (or 303 to /workshop/<slug>?notice=media_added for no-JS multipart form without Accept: application/json); 415 media_type, 413 media_size, 400 media_limit |
| PUT /workshop/mods/<id>/media/order | Owner/mod cookie or linked signed key, {"keys":[...]} containing the exact set of existing keys (index 0 is cover) | 200 {"ok":true,"media"} |
| DELETE /workshop/mods/<id>/media/<filename> | Owner/mod cookie or linked signed key; filename matches [0-9a-f]{32}.(png\|jpg\|webp) | 200 {"ok":true,"media"}; removes DB row, repacks positions 0..N-1, deletes R2 object. POST .../delete provides a no-JS form fallback |
| GET /workshop/mods/<id>/download | Public | 302 to /mods/unit/<head>/archive?release=<id>; ZIP contains a synthesized root mod.json and original carried file paths |
| POST /workshop/mods/<id>/report | Browser session, {"reason":"..."} | Report acknowledgment |
| POST /workshop/admin/delist, /takedown, /restore | Moderator or admin, {"id":"liftpack","reason":"...","report_id":1}. Report id optional. | {id,action,state}; audit record |

Repeat tag or separate values with commas to require every selected tag. Search matches mod names, summaries, READMEs, tags, slugs, IDs, and author display names or handles across terms. Cursor requests return up to 24 listings. For numbered results, send page (one-based) or per_page (1-24) without a cursor. The response adds page, per_page, total and total_pages for the current filters. The website shows 12 per page.

Publish and PATCH accept a nonempty name up to 100 characters, a summary up to 500 and up to 12 tags of 1-40 characters each. Tags are trimmed, lowercased, deduplicated and sorted. Use an empty summary or empty tags array to clear that field. On a new unit, omitted fields use the manifest's mod.name, mod.description and mod.tags when present. On the current unit only explicit fields change. The release sequence stays the same.

Listing fields include id, slug, name, summary, tags[], state, head_seq, subscribers, upvotes, comments, created, updated, plus cover and media_count on browse and media[] on detail. Release records include seq, unit, label, notes_md, bytes, changed_bytes, roots[], removed_roots[], changed_roots[], requires, product_min, state, and created. The background heads check omits root lists. Listing and release times use Unix milliseconds.

The catalog defaults to recently updated, or field-weighted search relevance on numbered web searches when q is set and no explicit column sort is chosen. The rated sort orders by listing upvotes (top is an alias), comments by total comments including replies, subscribers by subscribers and newest by creation time. Each column sort orders descending with ascending id for ties. Keep all filters and the sort when passing a cursor. Comment votes do not rate the listing. Social activity leaves updated unchanged.

Comments use ISO-8601 UTC createdAt and updatedAt. Pages contain up to 20 entries ordered by created time and UUID. Pass pageInfo.endCursor as after for the next page or comment to locate an entry. Public authors expose login, name, avatarUrl and an optional moderator role. Browser writes require the active session cookie and a trusted Origin. New comments and replies require a fresh workshop_comment Turnstile token. Comment bodies accept 1-60000 characters. Listed and unlisted mods support discussions. Missing and unpublished mods return 404, removed mods return 451 and only moderators can delete comments on removed mods. Unpublishing deletes the discussion and all votes.

Publishing replaces the Workshop download and charges each unique blob in the new release once toward the mod and account quotas. The prior release loses its Workshop claim immediately. A published map's independent claim keeps its own files through Workshop updates and author unpublish. A release whose bytes have already been purged needs a fresh publish after moderation restore.

Unpublish deletes the listing, releases, screenshots, closed reports and subscriptions. Open reports return 409 and moderation holds return 403. The old slug and ID return 404, and heads returns "missing". The original publisher retains the ID and starts at sequence 1 on republish. Upload any missing units first. The desktop releases route preserves HTTP 409 with "This salt belongs to another author." so the client can rotate a conflicting salt. The body-ID publish route returns HTTP 403 with "That mod id belongs to another publisher." for the same conflict.

## Status handling

| HTTP | Client action |
|---|---|
| 400 / 413 / 415 / 422 | Correct malformed request, size, type, or manifest. |
| 401 | Establish a session, check the signature, or synchronize the clock. |
| 403 with error "quota" | Show the storage or byte limit. Store uses claimedBytes, projectedBytes, limitBytes; Workshop uses scope, limit and caps in bytes. Workshop caps are 4 GiB/release, 10 GiB retained/mod, 50 GiB/account. |
| Other 403 | Inspect origin, active linked key, ownership or moderation requirement. |
| 404 / 410 | Unknown or retired resource, or expired device code. |
| 409 | Inspect rev, missing files, conflicting salt, or catalog conflict. Reread current state before retrying. |
| 429 | Rate limit. Honor Retry-After. |
| 451 | Content removed. Stop fetching. A map claim can keep its eligible units and report removed[] and rev for the others. |
| 503 | Temporary failure. Back off and honor Retry-After where supplied. |

GET /releases/latest returns {latest,releases:[...]}. A cold cache returns 503 with Retry-After: 600. A signed GitHub release event or webhook ping triggers the authenticated refresh. A failed refresh preserves the previous result. Form-encoded OAuth callbacks discard provider credentials after reading identity. Never persist a web session or a provider bearer token in the C client.
