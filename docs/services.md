# External services

The services behind the website and its API, who holds their credentials, and
what a fork must provision. The API Worker runs on Cloudflare Workers Paid
(`[limits] cpu_ms = 300000`); hosting charges depend on the account plan and
usage. The mod store is the service whose cost grows with community use; at
Cloudflare's listed Workers Paid and R2 prices it is expected to cost dollars
per month at plausible scale.

| Service | Purpose | Credentials or bindings | Without it |
|---|---|---|---|
| Namecheap | Registrar for `snapmapplus.com` | Registrar account | The domain lapses. |
| Cloudflare DNS | Zone for `snapmapplus.com`; required for the Worker's custom domain | Cloudflare account | `api.snapmapplus.com` cannot exist; the Worker is reachable only at `*.workers.dev`. |
| GitHub Pages | Serves `site/` at `www.snapmapplus.com` | Workflow Pages permissions; `site/CNAME` | The site cannot publish. |
| GitHub Releases API (snapmap-plus) | Changelog page and Download button, read in the browser | None (public) | The changelog page shows its fallback link. |
| Community GitHub App (`snapmap-plus-community`) | Reads Discussions on this repository; GitHub sign-in | Worker secrets `APP_ID`, `APP_PRIVATE_KEY`, `CLIENT_SECRET`; optional `GITHUB_TOKEN` read fallback | Community reads or sign-in fail. |
| Workers KV | Sessions and OAuth state | `SESSIONS` binding | Sign-in and authenticated routes fail. |
| SQLite Durable Objects | Per-account write quotas | `WRITE_QUOTAS` binding and its migration | Authenticated writes fail closed with HTTP 503. |
| R2 | Screenshot uploads | `MEDIA` binding | Uploads and media retrieval fail. |
| R2 (mod store) | Published map units, file packs and unit manifests in `snapmap-plus-mods`; billed per use for storage, Class A writes and Class B reads, with free egress | `MODS` binding | Players cannot fetch the mods a map needs; installed mods and vanilla maps are unaffected. |
| SQLite Durable Object (mod index) | Units, map claims, publishing keys, per-key claimed-byte caps, day-granular retention telemetry and moderation. Per-address (hourly and daily) and per-key limits use `WRITE_QUOTAS`. | `UNIT_REGISTRY` and `MOD_CHECKER`. Migration `v5-delete-mod-registry` retires the dormant v1 `ModRegistry` class (applying it on production deletes v1 bundle records irreversibly, gated on owner deploy). Optional secrets include `MODS_ADDRESS_KEY` and `MODS_ADMIN_TOKEN`. | Mod store routes fail closed with HTTP 503. |
| Workers Cron Trigger | Daily purge of unclaimed units after 24 hours and of unused mod objects | `[triggers]` in `api/wrangler.toml` | Unclaimed units and their files stay stored longer. |
| Turnstile | Optional write challenge | Worker secret `TURNSTILE_SECRET` and matching site setup | The Worker skips the challenge when the secret is absent. |

## DNS

The zone lives on Cloudflare; the registrar only points its nameservers there.

| Record | Target | Proxy |
|---|---|---|
| `A @` | GitHub Pages: `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153` | DNS only |
| `CNAME www` | `doom-snapmap.github.io` | DNS only |
| `api` | Managed by the Worker custom domain in `api/wrangler.toml` | Proxied (automatic) |

GitHub Pages serves `www.snapmapplus.com` and redirects the apex to it. Keep the
Pages records DNS-only so GitHub can issue and renew the certificate.

## Worker

[api/README.md](../api/README.md) covers the App, OAuth callback, KV, Durable
Objects and R2. App credentials live in Cloudflare as Worker secrets, separately
from GitHub Actions. The Worker stores signed-in users' GitHub tokens in KV and
sends browsers opaque session IDs; writes use the user's token. The Worker keeps
its original Cloudflare name, `snapmap-plus-community`, so its bindings and
secrets carried over from the product repository unchanged.

A fork must provision its own zone, KV namespace, R2 bucket and GitHub App, set
the App callback URL to its Worker's `/auth/callback`, and replace the
account-specific IDs and origin constants in `api/worker.js` and
`site/assets/community.js`.
