# Website source

The landing page, guide, privacy policy and changelog share Liquid templates and assets. Run `npm run build` from the repository root to render them to `build/site` for Workers Static Assets. The Windows build reads the same Markdown, front matter, layout and includes as Jekyll. The CI Jekyll build also checks the original site format.

Workshop, account linking and Community pages use Worker-rendered HTML. The static Community URLs redirect to their current routes. Shared styling and client interactions live in `assets/`. The Download button and changelog fetch the Worker route `/releases/latest`. The reviewed release notes remain in the product's GitHub releases.

Use the [local connector](../docs/PRODUCT-CONNECTOR-CONTRACT.md) to preview the whole site with sign-in and write flows.
