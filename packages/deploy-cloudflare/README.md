# @sordo/deploy-cloudflare

Deploy a Sordo `--target edge` build to Cloudflare Workers.

```sh
bun add -d @sordo/deploy-cloudflare
bunx wrangler login
```

```ts
// sordo.config.ts
import { defineConfig } from "@sordo/core/config";
import { cloudflare } from "@sordo/deploy-cloudflare";

export default defineConfig({
	target: "edge",
	plugins: [cloudflare({ name: "my-site" })],
});
```

```sh
sordo deploy --target edge
```

`sordo deploy` builds, then the plugin runs `bunx wrangler deploy`:

- A `wrangler.jsonc` / `wrangler.json` / `wrangler.toml` in the project root (or
  `options.config`) is used as-is.
- Otherwise `<outDir>/wrangler.generated.jsonc` is written with `name`,
  `main: "worker.js"`, `compatibility_date`, `triggers` for jobs, and `assets` when the build used
  `adapter.edge.assets: "external"`.

## Jobs

Each schedule in `app/jobs/` becomes a cron trigger in the generated config. With
your own Wrangler config, add them under `triggers.crons`; the plugin warns about
missing ones. Cloudflare reads cron expressions in **UTC**, whatever the job's
`tz` says, and numbers weekdays from 1 = Sunday, so prefer names (`MON-FRI`).

## Compatibility date

The Worker needs a `compatibility_date` of `2025-08-15` or later: React 19's
server build creates a `MessageChannel` at module scope, and on an older date the
Worker fails at startup with `MessageChannel is not defined`. The plugin warns
before deploying when the configured date is below that.

## Options

| Option | Default | |
|---|---|---|
| `name` | package.json `name` | Worker name in the generated config |
| `config` | auto-detect | Path to your own Wrangler config |
| `compatibilityDate` | today (UTC) | Generated config only |
| `wranglerEnv` | — | `wrangler deploy --env <name>`; a generated config gets an `env.<name>` block deploying `<name>-<env>`, so staging never overwrites production |
| `dryRun` | `false` | `--dry-run`; also `SORDO_DEPLOY_DRY_RUN=1` |
| `args` | — | Extra `wrangler deploy` arguments |

`sordo deploy --env` selects a deploy plugin by name; it is not forwarded to
Wrangler. Use `wranglerEnv`. Secrets stay in Wrangler (`wrangler secret put`).
