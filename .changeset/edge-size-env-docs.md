---
"@sordo/core": patch
"@sordo/deploy-cloudflare": patch
---

edge: `sordo build --target edge` reports the inlined `public/` total and largest files, warns at `adapter.edge.warnBytes` and fails above `adapter.edge.maxBytes`, and prints the `worker.js` path last; docs state the `.sordo/worker.js` output path. deploy-cloudflare: `wranglerEnv` with a generated config now defines `env.<name>` (`<name>-<env>`) instead of deploying the unsuffixed Worker.
