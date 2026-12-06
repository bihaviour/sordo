# sordo (deprecated)

This package is a thin alias of [`@sordo/core`](https://www.npmjs.com/package/@sordo/core). It re-exports every
subpath (`sordo/config`, `sordo/plugin`, …) and the `sordo` CLI so existing apps keep working during the
deprecation window. It will be marked deprecated on npm and then removed.

## Migrate

```sh
bun remove sordo && bun add @sordo/core
```

Then rewrite imports from `sordo/*` to `@sordo/core/*` (`sordo migrate scope` does this for you). The `sordo`
CLI binary keeps its name.
