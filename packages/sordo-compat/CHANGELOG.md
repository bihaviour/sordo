# sordo

## 1.0.2

### Patch Changes

- Updated dependencies [a5aba21]
  - @sordo/core@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [abb1c32]
  - @sordo/core@1.0.1

## 1.0.0

### Major Changes

- 7f48eb7: The framework now publishes as `@sordo/core` and the scaffolder as `@sordo/create`; `sordo` and `create-sordo` remain as thin re-export shims for a deprecation window. Imports change from `sordo/*` to `@sordo/core/*` (run `sordo migrate scope` to rewrite imports and `package.json`), and `sordo upgrade` now tracks `@sordo/core`. The `sordo` CLI binary keeps its name.

### Patch Changes

- Updated dependencies [b9a7257]
- Updated dependencies [7f48eb7]
  - @sordo/core@1.0.0
