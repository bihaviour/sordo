---
"@sordo/core": patch
---

Readiness fixes for the production `bun` target (#101):

- `app/public/` files are served by `sordo start`, `--compile` binaries and `sordo dev` at the site root, with `/_sordo/assets/<name>` kept as an alias; the inline edge Worker serves them at the root too (#106). **A public file at the same path as a route now fails the build on every target.**
- React's production build is bundled whatever the building shell's `NODE_ENV` is, including in `--compile` binaries (#107).
- String and Blob responses keep their content type, and the built-in 404 and 405 are `text/plain` (#108).
- `[...name]` routes receive `params.name`, with `params["*"]` as an alias (#109).
- Each `ctx.cookies` change emits one `Set-Cookie` header (#110). `ctx.cookies` is now separate from Bun's `req.cookies`.
