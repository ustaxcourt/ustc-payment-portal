---
"@ustaxcourt/ustc-pay-gov-test-server": minor
---

PAY-401: upgrade the repository from Node.js 24 to Node.js 26.

- Move `.nvmrc` from Node 24 to Node 26.
- Change `engines` from `>=24.20.0 <25.0.0` to
  `>=26.0.0 <27.0.0`.
- Update the Lambda runtime from `nodejs24.x` to `nodejs26.x`.
- Move the Lambda bundle esbuild `--target` from `node24` to `node26` to match
  the Lambda runtime.
- Update `esbuild` from `0.28.1` to `0.28.2`.
- Refresh CI and local-development tooling to use Node 26.

This release drops support for Node 24. Consumers must use Node 26 or later
within the supported engine range.
