# Website services

The Worker named `snapmap-plus-community` serves the website and API. The production resource names, estimated monthly costs and cutover procedure are in [Tech stack and setup](TECH-STACK-AND-SETUP.md).

| Dependency | Purpose | Credential or binding |
|---|---|---|
| Registrar and Cloudflare DNS | Domain registration, TLS and routing for www and api | Owner's accounts |
| Workers Static Assets | Built site including guide, changelog, images and scripts | ASSETS |
| GitHub release webhook | Signed notification on release changes | RELEASE_WEBHOOK_SECRET verifies deliveries to /hooks/github/releases |
| GitHub public Releases API | Authenticated refresh after a verified event | GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET, last successful list in SESSIONS KV |
| D1 | Accounts, expiring sessions and login challenges, device links, Workshop and Community | DB |
| Steam, Discord and GitHub | Player sign-in by verified provider subject | Steam realm, OAuth client ids and two Worker secrets |
| Turnstile | Compose and comment verification | TURNSTILE_SITE_KEY and TURNSTILE_SECRET |
| R2 | Community screenshots and packed mod content | MEDIA and MODS |
| SQLite Durable Objects | Write admission, unit registry, byte verification, release synchronization | WRITE_QUOTAS, UNIT_REGISTRY, MOD_CHECKER and RELEASE_SYNC |
| Worker scheduler | Claim reconciliation, retention and session cleanup | Two cron triggers in Wrangler |

The operator needs separate temporary GitHub Discussions access and D1 credentials during cutover. The running Worker discards provider access tokens after reading identity and reads posts from D1. Keep the existing R2 buckets and DO migration history through cutover. The store's optional MODS_ADDRESS_KEY and MODS_ADMIN_TOKEN remain Worker secrets.
