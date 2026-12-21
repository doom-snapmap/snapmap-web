# Website architecture and owner setup

## Decision

Use Workers Static Assets for the static Liquid/Markdown site, Worker-rendered HTML for Workshop and Discussions links, native Google/Steam/Discord/GitHub sign-in, and one D1 database for people and listings. Keep the existing registry, checker and quota SQLite Durable Objects, the two R2 buckets and SESSIONS KV. Run the catalog and binary store in the same Worker. Workshop may read a held manifest, replace a fenced Workshop claim and set or clear blob sanctions. Keeping these three operations inside the store preserves atomic retention decisions. Anonymous website visitors need neither an account nor JavaScript to read a listing or preview.

## Monthly workload and bill

Planning estimates in USD for a 30-day month, using public rates checked December 5, 2026. Traffic and billable operations are assumptions to replace with actual usage. A page view does not imply a sign-in, a database scan, or a binary download. The ceiling is a capacity-planning scenario. A single D1 database stops at 10 GB and serializes writes. Monitor database size, query latency, rows scanned and write bursts. If catalog data approaches 8 GB, export and rehearse a Postgres cutover before hitting the limit. R2 stores mod bytes separately.

| Monthly input | Launch | Growth | Ceiling |
|---|---:|---:|---:|
| MAU / pageviews | 1k-5k / 20k-100k | 25k / 1M | 250k / 10M |
| Mods / binary storage | 50-300 / 100-500 GiB | 2k / 2-5 TiB | 10k / 20-50 TiB |
| Worker invocations at 5 ms CPU each (including Worker-first asset requests) | 0.2M | 2M | 20M |
| D1 size including indexes (GB) | 0.25 | 2 | 8 |
| Indexed row reads at 50 per page plus API allowance | 10M | 100M | 1B |
| D1 rows written at 10 logical writes/min x 4 rows, scaling 10x/100x | 1.73M | 17.28M | 172.8M |
| R2 class A / B operations | 0.1M / 0.2M | 1M / 2M | 10M / 20M |
| DO requests / duration (GB-s) | 0.1M / 4k | 1M / 40k | 10M / 400k |

| Cost component | Launch | Growth | Ceiling |
|---|---:|---:|---:|
| Workers including $5 minimum, 10M requests and 30M CPU-ms | 5 | 5 | 9.40 |
| D1 (50M writes, 25B reads, 5 GB included) | 0 | 0 | 125.05 |
| Standard R2, decimal GB budgeting, first 10 GB free | 1.47-7.91 | 32.85-82.32 | 329.72-824.49 |
| R2 operations beyond 1M A / 10M B, egress $0 | 0 | 0 | 44.10 |
| DO requests beyond 1M at $0.15/M | 0 | 0 | 1.35 |
| **Estimated total** | **6.47-12.91** | **37.85-87.32** | **509.62-1004.39** |

GB = 1e9 bytes in this conservative budget, GiB = 2^30. R2 storage averages daily peaks. For storage the table uses max(ceil(bytes / 1e9) - 10, 0) x $0.015. Example release burst: 500 x 500 MiB = 244.14 GiB transferred, $0 R2 egress. Range count and cache misses still consume B operations. KV assumes below 10M reads and 1M writes, with product releases refreshed only on signed GitHub events or webhook pings. These estimates assume registry SQL and storage separately stay within DO allowances. Beyond them add $1/M written rows, $0.001/M reads and $0.20/GB-month above 5 GB; extra DO active duration is $12.50/M GB-s. Compaction, migrations, per-blob indexes and excess logging can increase the bill. Domain renewal, optional backup copies and tax are separate. At launch 5-20 logical writes/min gives 0.864M-3.456M indexed writes/month under this model. Doubling ceiling write amplification from 4 to 8 adds $172.80/month. [Workers](https://developers.cloudflare.com/workers/platform/pricing/) | [R2](https://developers.cloudflare.com/r2/pricing/) | [D1](https://developers.cloudflare.com/d1/platform/pricing/) | [DO](https://developers.cloudflare.com/durable-objects/platform/pricing/) | [KV](https://developers.cloudflare.com/kv/platform/pricing/)

## Frontend and hosting

Hosting figures below isolate frontend compute. Add the binary and registry bill once. All options can generate real title, description and OpenGraph HTML before JS runs. Keep downloads on the Worker/R2 route in every comparison.

| Host | 1x / 10x / 100x monthly compute model | Solo maintenance and previews |
|---|---|---|
| Static Assets + Worker SSR | $5 / $5 / $9.40 including existing API and Worker-first security headers | Same-origin cookies and routes, one release and security policy. Preserve existing templates and guide links. |
| Pages + Functions | Same request/CPU rates as Workers; $5 / $5 / $9.40 shared | Good static previews; Pages Functions and existing API/DO Worker add separate deployments and cross-service routing. [Pages](https://developers.cloudflare.com/pages/functions/pricing/) |
| Astro / SvelteKit / Next on Workers | At 5 ms same cost; at 15 ms per dynamic request $5 / $5 / $13.40 | Astro islands fit static docs, SvelteKit adapters fit forms, Next requires a compatible Worker adapter/runtime and cache configuration. All add a framework migration and build dependencies for two dynamic sections. Actual CPU needs measurement. [Framework deployment](https://developers.cloudflare.com/workers/framework-guides/) |
| Fly Machines | 1 / 2 / 4 shared 1GB machines at $6.70 = $6.70 / $13.40 / $26.80, plus regional transfer (NA/EU $0.02/GB) | Containers support any SSR. Regions, availability and image updates become owner jobs. [Fly rates](https://docs.fly.io/about/pricing) |
| Railway | $7.00 / $28.01 / $140.07 estimated using 0.5/2/10 GB resident and 0.1/0.4/2 vCPU active for 30 days, approximately $10/GB and $20/vCPU monthly. Egress $0.05/GB extra | Easy deployments and logs; constantly resident RAM costs money at idle. [Railway](https://railway.com/pricing) |
| Vercel Pro | One $20 seat at each tier as a floor, includes credit. At 10M pages, 100 KB/page = 1 TB before assets and API; 2 requests/page exceeds included 10M by 10M. At $2/M in IAD this consumes the $20 credit. An extra 0.5 TB at $0.15/GB adds $75, for a $95 ceiling example before function usage | Strong Next preview and managed SSR, extra service and transfer overages; static pages can stay under quota with caching. [Vercel Pro](https://vercel.com/docs/plans/pro-plan) and [IAD prices](https://vercel.com/docs/pricing/regional-pricing/iad1) |
| Hetzner VPS | Illustrative EU CX43 EUR 15.99 each: 1/1/2 machines = EUR 15.99/15.99/31.98 plus backups, IP and redundancy | Predictable low-cost capacity, owner handles TLS, upgrades, restores, failover. Capacity examples are not throughput guarantees. [Hetzner regional prices](https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/) |

## Database and search

Compare the same catalog data and indexed write counts above. Every option still needs the registry's three operations. None can transact across catalog and registry, so protect before catalog commit and reconcile durable intents. Full-text queries should use bounded token input and indexes.

| Engine | 1x / 10x / 100x database cost | Operational implications |
|---|---|---|
| D1 | $0 / $0 / $125.05 incremental | Worker binding, no TCP pool. Local workerd D1/FTS5 exercises batching and SQL. FTS5 BM25 and token/prefix search suit titles and descriptions. Time Travel plus logical export; export base tables and rebuild FTS indexes on restore. Single-writer queues and 10 GB hard ceiling matter. [Limits](https://developers.cloudflare.com/d1/platform/limits/) |
| Turso/libSQL | $0 free / $5.99 Developer / $87.24 Scaler ($29 + 72.8M x $0.80/M above 100M writes) | HTTP client, no pool; local libSQL/SQLite, FTS and dump close to D1. Plan-dependent PITR. More network distance, second billing account. Scaler includes 24 GB. [Monthly pricing](https://turso.tech/pricing?frequency=monthly) |
| Neon Postgres Launch | Example 50/180/730 CU-hours at $0.106 plus $0.35/GB = $5.39 / $19.78 / $80.18 excluding retained history/transfer | HTTP driver or pooled connections, scale-to-zero wake-up, local Postgres differs from autoscaler. Strong weighted linguistic indexes and portable pg_dump, PITR. Rework FTS5 into tsvector/GIN and D1 batches into SQL transactions. [Neon](https://neon.com/pricing) |
| Supabase Postgres Pro | With Micro/Small/Medium compute: $25 / $30 / $75 including $10 credit; first 8 GB disk included | Supavisor transaction pooling or HTTP, conventional Postgres/tsvector, local container stack, paid backups; PITR is an additional option. Strong SQL portability. Idle paid compute, more services than needed. [Supabase](https://supabase.com/pricing) |
| Self-managed Postgres on Fly/VPS | Fly 1/2/4 GB examples $6.70/$13.39/$26.78 plus 5/10/20 GB volume at $0.15 = $7.45/$14.89/$29.78 before replicas and backups. EU VPS costs as above | No serverless wake-up if always on; Workers need HTTP gateway or pooled connections. Exact local Postgres possible. Owner maintains pg_dump, WAL, restore rehearsal, replicas, OS and TLS. No automatic failover included. [Fly](https://docs.fly.io/about/pricing) |

## Identity

All web sessions use opaque random cookies. SQL stores their digests and expiry. Browser writes check origin. Device keys sign the timestamp, method, target, name and body hash. GitHub numeric identities match imported authors. Steam verifies the provider assertion directly at the fixed Steam endpoint, with a state bound to the initiating browser. No Steam API key is needed to obtain the verified Steam ID. Discord uses identify scope. GitHub needs only public user identity. Google uses OAuth 2.0 authorization code with PKCE and the `openid profile` scopes: the Worker reads the userinfo `sub`, public name and picture once, then discards the tokens. The account is `google:<sub>`. [Steam authentication](https://partner.steamgames.com/doc/features/auth) | [OpenID 2.0](https://openid.net/specs/openid-authentication-2_0.html) | [Discord OAuth](https://docs.discord.com/developers/topics/oauth2) | [GitHub OAuth](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)

| Option | 1x / 10x / 100x auth fee | Fit |
|---|---|---|
| Native accounts on Workers | $0 / $0 / $0 per-MAU; SQL and CPU included above | Own validation, revocation, expiry and tests. Direct Steam verification, Google OIDC, explicit identity keys, and DPAPI device flow in one module. |
| Better Auth self-hosted | $0 / $0 / $0 license | Discord and GitHub supported; generic provider speaks OAuth2/OIDC; Steam 2.0 needs a dedicated integration. Framework device OAuth tokens differ from the product's P-256 ownership proof. [Plugins](https://better-auth.com/docs/plugins) |
| Auth.js / Lucia patterns | $0 / $0 / $0 license | OAuth adapters handle Discord/GitHub, Steam requires separate verification. Lucia is a learning resource. Must still implement database identity adoption and P-256 linking. [Auth.js](https://authjs.dev/) and [Lucia](https://lucia-auth.com/) |
| Clerk | $0 / $0 / about $3,720 with Pro annual base if all ceiling users are retained. 50k x $0.02 + 150k x $0.018 + $20 | MRU differs from MAU; recurring community users count. Steam requires a supported or bridged flow; physical device ownership remains custom. [Clerk pricing](https://clerk.com/pricing) |
| Auth0 | Free through 25k MAU, $0 / $0 / negotiated for 250k. Essentials starts $35 for 500 MAU; no public binding ceiling quote | Custom social connection can bridge Steam. External MAU contract and identity migration risk. [Auth0](https://auth0.com/pricing) |
| Supabase Auth | Pro model $25 / $25 / $512.50 incl plan: 150k above 100k x $0.00325 | Discord/GitHub available; OAuth/OIDC provider configuration needs a Steam OpenID 2.0 bridge. Includes Postgres project; avoid double-counting. [Providers](https://supabase.com/docs/guides/self-hosting/self-hosted-oauth) and [rates](https://supabase.com/pricing) |

A paid alternative can cost less for a persistently busy catalog. For example, the illustrative ceiling Neon compute figure is below the D1 row-write bill. The single-Worker decision buys local fidelity and one operational surface at launch. It depends on actual catalog size and write amplification at the ceiling. Zero egress applies to the R2 download path across all of these options.

## Owner setup checklist

Use the repository root in PowerShell. The live-local commands in the connector contract are independent of this production checklist. Replace the D1 placeholder with the id printed by create. Keep the existing DO migration history, KV id and R2 bucket bindings when adopting the Worker.

1. Install locked tooling, authenticate to the intended Cloudflare account, inspect existing resources and create the catalog.

```powershell
npm ci
npx wrangler login
npx wrangler whoami
npx wrangler kv namespace list
npx wrangler r2 bucket list
npx wrangler d1 create snapmap-platform
```

2. Set the returned `database_id` in `api/wrangler.toml` for binding `DB`. Apply the schema and inspect it. Existing installations retain their buckets and quota state. For a fresh account, run `npx wrangler r2 bucket create snapmap-plus-media`, `npx wrangler r2 bucket create snapmap-plus-mods` and `npx wrangler kv namespace create SESSIONS`, then substitute its id. [D1 commands](https://developers.cloudflare.com/workers/wrangler/commands/d1/)

```powershell
npx wrangler d1 migrations apply DB --remote --config api/wrangler.toml
npx wrangler d1 execute DB --remote --config api/wrangler.toml --command "SELECT name FROM sqlite_master WHERE type='table'"
```

3. Register a GitHub OAuth App in Settings > Developer settings > OAuth Apps > New OAuth App. In the Discord Developer Portal, create an application, open OAuth2 and add the redirect URI. In the Google Cloud Console, open APIs & Services > Credentials, configure the OAuth consent screen (external, scopes `openid` and `profile`, which need no verification) and create an OAuth client ID of type Web application with the authorized redirect URI `https://www.snapmapplus.com/auth/callback/google`. Local development needs no Google client because the loopback identity simulator stands in. Set homepage to `https://www.snapmapplus.com`. Register callbacks `https://www.snapmapplus.com/auth/callback/github` and `https://www.snapmapplus.com/auth/callback/discord` respectively. Steam realm is `https://www.snapmapplus.com/`, return URL is `https://www.snapmapplus.com/auth/callback/steam` with an individual state query. Steam needs no registration. Create a Turnstile managed widget for www.snapmapplus.com and api.snapmapplus.com. Set `GOOGLE_CLIENT_ID`, `GITHUB_CLIENT_ID`, `DISCORD_CLIENT_ID` and `TURNSTILE_SITE_KEY` under `[vars]` in api/wrangler.toml. The Google button, the Sign in page and `GET /auth/providers` stay hidden until both `GOOGLE_CLIENT_ID` and the secret are set, and `/auth/login/google` answers 503 `provider_unconfigured` until then. Leave `LOCAL_DEVELOPMENT` and `LOCAL_IDP_ORIGIN` out of production. Enter secrets interactively. These owner commands change the remote Worker and belong in its cutover window.

```powershell
npx wrangler secret put GOOGLE_CLIENT_SECRET --config api/wrangler.toml
npx wrangler secret put GITHUB_CLIENT_SECRET --config api/wrangler.toml
npx wrangler secret put DISCORD_CLIENT_SECRET --config api/wrangler.toml
npx wrangler secret put TURNSTILE_SECRET --config api/wrangler.toml
```

4. Make a repository-scoped GitHub token with Discussions read/write access for the owner performing cutover. Create a Cloudflare API token with D1 Write on the target account. Supply GITHUB_TOKEN and CLOUDFLARE_API_TOKEN to this PowerShell process from your secret manager. Set the two resource identifiers below from the Cloudflare account and D1 create output. Dry-run prints export counts. The first remote pass imports with existing discussion numbers so old URLs resolve.

```powershell
$env:CLOUDFLARE_ACCOUNT_ID = Read-Host 'Cloudflare account ID'
$env:CLOUDFLARE_DATABASE_ID = Read-Host 'D1 database UUID'
node scripts/migrate_discussions.mjs --dry-run
node scripts/migrate_discussions.mjs --remote
```
5. Build the static site. Connect both Worker custom domains in the zone. Remove the conflicting GitHub Pages www CNAME during cutover, configure an apex-to-www redirect preserving the path and query, preserve the existing API Worker name and R2/KV bindings, and select the domain routes declared in Wrangler. Check the Worker preview locally first. Deploy the schema before the Worker. Run the owner-only deploy command below, verify www and API, then close the Discussions write window. [Custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)

```powershell
npm run build
npx wrangler deploy --config api/wrangler.toml
```

6. Verify real callbacks for all four providers and confirm a signed device link. Check a migrated post, its replies, its existing media URL, Workshop HTML and the first [signed release webhook refresh](../api/README.md#product-releases). Then publish redirect banners and lock the historical threads. The final import rereads activity after locking. Turn off creation of new GitHub Discussions in the old community workflow before reopening composition on the website. The production OAuth consent and DNS checks belong to the owner after provisioning.

```powershell
Invoke-RestMethod https://api.snapmapplus.com/health
Invoke-RestMethod https://www.snapmapplus.com/releases/latest
node scripts/migrate_discussions.mjs --remote --lock-discussions
Remove-Item Env:GITHUB_TOKEN
Remove-Item Env:CLOUDFLARE_API_TOKEN
```

7. Assign moderator access by verified provider subject. Supply only digits to the following GitHub example. Review the account identity before granting the role. The same SELECT/UPDATE pattern works with the verified Steam or Discord subject. Monitor scheduled events, registry rows, D1 size and R2 usage in the dashboard.

```powershell
$subject = Read-Host 'Verified moderator GitHub numeric ID'
if ($subject -notmatch '^[0-9]{1,22}$') { throw 'Expected a numeric subject' }
npx wrangler d1 execute DB --remote --config api/wrangler.toml --command "SELECT a.id,a.display,i.subject FROM account a JOIN identity i ON i.account=a.id WHERE i.provider='github' AND i.subject='$subject'"
npx wrangler d1 execute DB --remote --config api/wrangler.toml --command "UPDATE account SET role='mod' WHERE id=(SELECT account FROM identity WHERE provider='github' AND subject='$subject')"
```

Record a D1 Time Travel bookmark before a later schema change using `npx wrangler d1 time-travel info DB --config api/wrangler.toml`. Export ordinary tables separately using `d1 export DB --remote --table <name> --output <file>`; rebuild FTS from migration SQL. Validate the restore in a separate database before changing live bindings. Keep one verified native product build with signed multipart support and the Claim First journal available when activating the new store routes.
