---
"@sordo/core": patch
"@sordo/deploy-cloudflare": patch
---

Edge target fixes (#101):

- Inline binary assets are decoded once per isolate, not on every request (#117).
- Inline assets are looked up by decoded pathname, so a name with `@`, `+` and the like is found however the client encodes it (#118).
- CSS entry: a root-absolute `url("/…")` is left as written instead of failing the build, and an inlined font that carries a `#fragment` is extracted (#120).
- External assets: the asset manifest moved from `worker-assets/manifest.json` (and `worker-assets/_sordo/manifest.json`), where it was publicly served, to `<outDir>/worker-assets-manifest.json` (#121). Upgrade `@sordo/deploy-cloudflare` together with `@sordo/core`: an older plugin generates a config without the assets directory.
- The Cloudflare plugin warns when `compatibility_date` is older than `2025-08-15`, below which the Worker fails at startup (#122).
