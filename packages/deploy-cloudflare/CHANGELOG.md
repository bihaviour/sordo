# @sordo/deploy-cloudflare

## 0.5.0

## 0.4.0

### Minor Changes

- b266211: New `@sordo/deploy-cloudflare` deploy plugin: `sordo deploy --target edge` runs `wrangler deploy` against the edge build, generating a minimal Wrangler config when the project has none. The README now documents the plugin and the manual Wrangler path (`.sordo/worker.js`, `bun run build`, external assets served under `/_sordo/assets/`), and the `sordo deploy` hint no longer calls the plugin unpublished.

### Patch Changes

- Updated dependencies [b266211]
- Updated dependencies [5ebcc79]
  - sordo@0.4.0
