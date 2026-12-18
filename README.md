# Snapmap+ website

The website, Workshop, Community and map-content API run on one Cloudflare Worker at www.snapmapplus.com and api.snapmapplus.com. A [signed release webhook](api/README.md#product-releases) triggers updates to the Download button and changelog from the public snapmap-plus GitHub repository.

## Run locally

From the repository root in PowerShell, run:

```powershell
.\scripts\start_local_stack.ps1
```

Open http://127.0.0.1:8787/. The launcher builds the site, applies D1 migrations and starts local R2, KV and SQLite Durable Objects. The sign-in simulator accepts local test identities. Keep this terminal open while testing. Local state lives in the ignored build directory.

- [Product connector](docs/PRODUCT-CONNECTOR-CONTRACT.md) documents signing, linking and publishing.
- [Architecture, prices and setup](docs/TECH-STACK-AND-SETUP.md) covers the production cutover.
- [API and storage](api/README.md) describes the store, retention and quotas.
- [Verification](tests/README.md) describes the local suites. Run `npm test` with Node 22.13 or later and Python 3.
- [Website source](site/README.md) describes the static pages and assets.

The product and its feedback relay live in [snapmap-plus](https://github.com/doom-snapmap/snapmap-plus). MIT license. See [LICENSE](LICENSE).
