---
"@ustaxcourt/payment-portal": minor
---

Move to Node.js 26 LTS.

- **Breaking:** `engines.node` is now `>=26.15.0 <27.0.0` (was
  `>=24.22.3 <25.0.0`). Consumers that install with `engine-strict=true`,
  including DAWSON, must be on Node 26.15.0 or later before taking this release.
- `.nvmrc` pins `26.15.0`, and `@types/node` moves to `^26.6.11` to match.
- The deployed Lambdas move from `nodejs24.x` to `nodejs26.x`, with the
  esbuild bundle targeting `node26`. The local stack's `db-init` container
  uses `node:26`.
- Remove the unused `uuid` and `@types/node-fetch` devDependencies.
