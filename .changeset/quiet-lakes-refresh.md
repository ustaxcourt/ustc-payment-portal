---
"@ustaxcourt/payment-portal": patch
---

PAY-518: dependency updates for the week of 2026-12-07.

- Bump direct dependency ranges and refresh the lock file's in-range updates:
  `@aws-sdk/*` clients 3.1187.0 and `objection` 4.4.6 (reviewed against our
  queries; see `docs/dependency-caveats.md`). `js-yaml` 5.6.0,
  `@types/node` 24.19.4 and `@aws-crypto/sha256-js` 6.0.0 are dev-only.
- Bump the Terraform AWS provider lock to 6.75.0 in all eight
  `.terraform.lock.hcl` files, including `bootstrap/` (was 6.73.0), and restore
  the missing platform hashes in `foundation/stg-networking`.
- No runtime vulnerability is fixed: `npm audit --omit=dev` reports 0 before
  and after. The remaining dev-only findings are documented in
  `docs/dependency-caveats.md`, including the `ws` advisory that was filed
  under `cross-spawn`.
