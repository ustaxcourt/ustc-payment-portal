---
"@ustaxcourt/payment-portal": patch
---

PAY-518: dependency updates for the week of 2026-12-07.

- Bump direct dependency ranges and refresh the lock file's in-range updates:
  `@aws-sdk/*` clients 3.1187.0 and `objection` 4.4.6 (reviewed against our
  queries; see `docs/dependency-caveats.md`). `js-yaml` 5.6.0,
  `@types/node` 24.19.4 and `@aws-crypto/sha256-js` 6.0.0 are dev-only.
- Bump the Terraform AWS provider lock in `bootstrap/` from 6.73.0 to 6.75.0,
  matching the other six AWS roots, and restore the missing platform hashes in
  `foundation/stg-networking`. All eight root lockfiles were refreshed; the
  other providers (archive, random, `integrations/github`) were already latest.
- No runtime vulnerability is fixed: `npm audit --omit=dev` reports 0 before
  and after. The remaining dev-only findings are documented in
  `docs/dependency-caveats.md`, including the `ws` advisory that was filed
  under `cross-spawn`.
