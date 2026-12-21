# Website source

The landing page, player guide, modding guide, privacy policy and changelog share Liquid templates and assets. Run `npm run build` from the repository root to render them to `build/site` for Workers Static Assets. All public pages serve clean extensionless URLs, and legacy `.html` paths redirect permanently.

Workshop, account linking and Discussions pages use Worker-rendered HTML. Shared styling and client interactions live in `assets/`. The Download button and changelog fetch the Worker route `/releases/latest`. The reviewed release notes remain in the product's GitHub releases.

Use the [local connector](../docs/PRODUCT-CONNECTOR-CONTRACT.md) to preview the whole site with sign-in and write flows.
