---
"@ustaxcourt/payment-portal": patch
---

PAY-518: dependency updates for the week of 2026-12-07.

- Bump `@ustaxcourt/ustc-pay-gov-test-server` from `^0.5.0` to `^0.5.1`, the
  test server's own PAY-518 maintenance release (requires Node 26, matching
  this package's `engines` since PAY-513).
- Bump direct dependency ranges to the versions tested and refresh the lock
  file's in-range updates: `@aws-sdk/*` clients 3.1189.0, `objection` 4.4.6
  (reviewed against our queries; see `docs/dependency-caveats.md`) and
  `@asteasolutions/zod-to-openapi` 9.2.0 are runtime. `@aws-crypto/sha256-js`
  6.0.0, `js-yaml` 5.6.0, `@types/node` 26.6.12 and the remaining tooling bumps
  are dev-only.
- Hold HashiCorp upgrades while HashiCorp investigates its CI breach
  (HCSEC-2026-64): `bootstrap/` stays on AWS provider 6.73.0, and CI's
  Terraform CLI is pinned to exactly `1.17.2` instead of `~1.17.0`. Restore the
  missing platform hashes in `foundation/stg-networking` and drop stale hashes
  from the other 6.75.0 lockfiles. No provider version changes.
- No runtime vulnerability is fixed: `npm audit --omit=dev` reports 0 before
  and after. The dev-only `ws` high (GHSA-37g9-w4hg-h9qr, via artillery)
  cleared upstream and was removed from the audit gate's accepted list. The
  new dev-only `css-what` findings and the other remaining ones are documented
  in `docs/dependency-caveats.md`.
