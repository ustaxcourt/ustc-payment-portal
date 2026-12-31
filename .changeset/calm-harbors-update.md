---
"@ustaxcourt/payment-portal": patch
---

PAY-524: dependency updates for the week of 2026-12-28.

- Bump `@ustaxcourt/ustc-pay-gov-test-server` from `^0.5.1` to `^0.5.2`, the test
  server's own PAY-524 maintenance release.
- Runtime: `@aws-sdk/*` clients 3.1198.0, `@asteasolutions/zod-to-openapi`
  9.3.0, `fast-xml-parser` 5.12.2 and `tsx` 4.23.18. The generated OpenAPI spec
  is unchanged.
- Dev-only: `@aws-crypto/sha256-js`, `@aws-sdk/client-lambda`, `@biomejs/biome`,
  `@playwright/test`, `@smithy/core`, `@smithy/signature-v4`,
  `@types/aws-lambda`, `js-yaml`, `rimraf` and `ts-jest`, plus in-range lock file
  updates.
- CI and local development move to Node 26.15.1 (`.nvmrc`). `engines.node` stays at
  `>=26.15.0 <27.0.0`.
- No runtime vulnerability is fixed: `npm audit --omit=dev` reports 0 before and
  after. Three dev-only highs in `domutils` and `parse5` (via artillery) have no
  in-range fix and are accepted in `docs/dependency-caveats.md`.
- TypeScript 7 stays deferred, and the HashiCorp hold (HCSEC-2026-64) stays in
  place. No Terraform versions change.
