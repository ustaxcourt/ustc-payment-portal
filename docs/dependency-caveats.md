# Dependency Caveats

This document records dependencies that are intentionally **not** on their latest
version, and vulnerabilities that could not be resolved, along with the reasoning.
It is a required artifact of the recurring dependency-update work.

When you defer an upgrade or accept a vulnerability, add a dated entry below with
enough context that the next person doesn't have to re-derive the decision.

---

## How to use this file

- **Deferred upgrade** → add an entry under [Deferred upgrades](#deferred-upgrades)
  with the package, current vs. available version, the reason for waiting, and a
  link to any follow-up ticket.
- **Accepted vulnerability** → add an entry under
  [Accepted vulnerabilities](#accepted-vulnerabilities) with the advisory ID,
  severity, why it can't be fixed now, and any mitigation.
- Every accepted advisory gets an entry, including moderate and low ones that CI
  doesn't gate. Only high/critical IDs go in `ACCEPTED_ADVISORIES`.
- If an upgrade is involved enough to warrant its own ticket, cut the ticket,
  notify the PO, and reference it here.

---

## Deferred upgrades

### TypeScript 6.0.3 → 7.1.2 — deferred (2026-07-09, re-confirmed 2026-12-29)

- **Current:** `^6.0.3`. **Available latest:** `7.1.2`.
- **Reason:** TypeScript 7 is a major release. Our toolchain still targets the
  6.x line — `ts-jest@^29.4.15`, `tsup@^9.0.0`, `ts-node@^10.9.2`, and
  `@biomejs/biome@^2.6.7` — and none are confirmed compatible with the TS7
  compiler/API. A blind bump risks breaking type-check, the Jest transform, and
  the build in one step, with a blast radius across the whole package.
- **Plan:** Cut a dedicated follow-up ticket to validate the toolchain against
  TS7 (upgrade `ts-jest`/`tsup`/`ts-node` first, then the compiler), and flag
  the PO. Not appropriate to bundle into recurring dependency maintenance.
- **Ticket:** not cut yet as of 2026-12-09; the PO was asked for one in PAY-507
  and again in PAY-518.
- **Re-confirmed (2026-12-09):** `ts-jest@29.4.15` (latest) still declares
  `typescript: ">=4.3 <7"`, so TS7 would break the Jest transform's peer range.
- **Re-confirmed (2026-12-29, PAY-524):** `ts-jest@29.4.16` (latest) declares the
  same `<7` range.

### Node.js 26.15.0 → 26.15.1 in `.nvmrc`; `engines.node` floor held at 26.15.0 (2026-12-29, PAY-524)

- **Why:** 26.15.1 (2026-12-17) is the latest 26.x LTS patch. It isn't a security
  release. `.nvmrc` drives every CI `setup-node` step, including `publish.yml`.
- **Why the floor stays:** DAWSON installs with `engine-strict=true`, so raising
  `engines.node` for a non-security patch could fail its install for no benefit.
- **Lambda:** unchanged. `nodejs26.x` patch versions are AWS-managed.
- **Worth exercising:** the release changes `http` agent socket reuse (expired
  free sockets are no longer reused), which sits under the Pay.gov calls.
- **Source:** [Node.js v26.15.1 release notes](https://github.com/nodejs/node/releases/tag/v26.15.1).

### Node.js 24.22.3 → 26.15.0 LTS; `engines.node` floor raised to 26.15.0 (2026-12-08, PAY-513)

- **What moved together:** `.nvmrc` `26.15.0`, `engines.node`
  `>=26.15.0 <27.0.0`, `@types/node` `^26.6.11`, Lambda runtime `nodejs26.x`
  (GA November 2026), esbuild `--target=node26`, and the `db-init` Docker image
  `node:26`. Runtime, types, bundle target and CI stay on one line.
- **Floor raised, not widened:** DAWSON installs with `engine-strict=true`, so
  this release fails its install until DAWSON is on Node 26.15.0 or later. The
  changeset is `minor` rather than major only because the package is
  pre-release.
- **Breaking changes reviewed (26.0.0):** removed `_stream_*` modules,
  `http.Server.prototype.writeHeader()` and `--experimental-transform-types`;
  runtime-deprecated `module.register()` and crypto DEP0203/DEP0204; undici 8
  behind global `fetch`; new `NODE_MODULE_VERSION` 147. None are used in `src/`.
  Pay.gov mTLS goes through `node-fetch` with `https.Agent`, not undici. The only
  native addon is `unix-dgram` (artillery → hot-shots, perf tests only), which
  `npm ci` rebuilds.
- **Dependencies removed in the same change:** `uuid` (unused; code uses
  `crypto.randomUUID()`) and `@types/node-fetch` (v2 types; `node-fetch` 3
  ships its own).
- **Source:** [Node.js v26.0.0 release notes](https://nodejs.org/en/blog/release/v26.0.0),
  [AWS Lambda adds Node.js 26](https://aws.amazon.com/about-aws/whats-new/2026/11/aws-lambda-nodejs-26/).

### Removed: @types/node@^24 deferral — upgraded to `^26.6.11` (2026-12-08, PAY-513)

- **Removed because:** the deferral's condition was met. `@types/node` was held
  on 24 so types could not lead the runtime; PAY-513 moved `engines`, `.nvmrc`
  and the Lambda runtime to Node 26 in the same change.

### Node.js 24.22.1 → 24.22.3 in `.nvmrc`; `engines.node` floor held at 24.22.3 (2026-11-24, PAY-508)

- **Why:** 24.22.3 (2026-11-11) is a security release. Nine high CVEs: http2
  (CVE-2026-123863, -123865, -123866, -123874), tls/http (-123864), tls
  (-123872, -126051 remotely reachable server crash), plus medium and low
  fixes in http2, tls, https, zlib and the permission model. Bundled
  dependency updates include undici 7.30.2 and brotli 1.2.1. `.nvmrc` drives
  every CI `setup-node` step, including `publish.yml`.
- **Source:** [Node.js 24.22.3 release and security notes](https://nodejs.org/en/blog/release/v24.22.3).
- **Why the floor stays:** same reason as the 24.22.1 entry below. DAWSON
  installs with `engine-strict=true`, so raising `engines.node` would fail its
  install.
- **Lambda:** unchanged mechanism. `.nvmrc` does not affect the Lambda runtime,
  which is AWS-managed (Auto mode) and can't be pinned. These CVEs apply to the
  deployed functions only once AWS rolls out 24.22.3. The Lambdas are API
  Gateway-fronted and make outbound mTLS calls to Pay.gov, so the inbound
  http2/tls server fixes are most relevant to CI and local dev. Not yet
  verified against the deployed runtime; check `process.version` from a deployed
  function, as in the 24.22.1 entry.
- **Not an `ACCEPTED_ADVISORIES` item:** `npm audit` doesn't see Node runtime
  CVEs. The Lambda exposure is tracked in the CVE-2026-111497 entry under
  Accepted vulnerabilities, whose revisit check should now look for 24.22.3.

### Node.js 24.20.0 → 24.22.1 in `.nvmrc`; `engines.node` floor held at 24.20.0 (2026-10-23)

- **Why:** 24.22.1 (2026-10-20) is the security release for CVE-2026-111497
  (Brotli decoder), plus CVE-2026-105481, -105482, -105483, -106069, -106073
  and -106074. `.nvmrc` drives every CI `setup-node` step, including `publish.yml`.
- **Why the floor stays:** DAWSON installs with `engine-strict=true` (see
  `.changeset/quiet-moons-gather.md`), so raising `engines.node` past its Node
  version fails its install. The floor states compatibility; patching is each
  consumer's runtime decision.
- **Lambda:** `.nvmrc` does not affect the Lambda runtime. The Lambdas move to
  `nodejs24.x` in the same change. That does not deliver the fix by itself: no
  `runtime_management_config` is set, so the managed runtime is in Auto mode and
  picks up AWS's patched Node (24.22.1) as AWS rolls it out. Confirm via
  `process.version` from a deployed function; the `INIT_START` runtime ARN
  doesn't show the Node version (the test server found this on 2026-10-22). The
  exposure until then is recorded under Accepted vulnerabilities (CVE-2026-111497).
- **Checked 2026-10-23, before the move: not yet rolled out.** Every dev cold
  start over the prior 7 days ran `nodejs:22.mainline.v122` (ARN
  `…runtime:fcbc5912…10e9`); prod and stg had no cold starts to inspect. After
  deploy, check `process.version` instead (see above).

### Removed: objection 3.1.5 → 4.4.3 deferral — upgraded to `~4.4.3` (2026-11-13)

- **Removed because:** PAY-506 upgraded `objection` to `~4.4.3`. It was
  deferred on 2026-10-14 for two blockers: Jest could not load the ESM-only 4.x
  build (19 failing suites), and the `ditojs/objection` fork's behavior changes
  needed review against `TransactionModel`. Both are resolved below. The tilde
  pin stays: later releases on this fork line get the same review before the
  range widens.
- **The fork:** 3.2+ and 4.x are published from `ditojs/objection`, maintained
  by the original author with two long-time contributors, with npm provenance.
  4.x is ESM-only and needs Node `^20.19.0 || >=22.12.0`, `knex ^3.3.0`, and
  `typescript >=5.8`. `db-errors` is no longer a dependency; objection's own
  error classes still expose `nativeError`, which `src/db/pgErrors.ts` reads.
- **Behavior changes reviewed — none change our queries:**
  - `select()` now applies to `*AndFetch` refetches (#1938). We never call
    `select()` before `patchAndFetchById`, so the refetch SQL is unchanged.
  - Snake-case mapper changes (#2805). Output is identical to 3.1.5 for every
    column; raw `rows` keep snake_case and nested `metadata` keys stay unmapped,
    as before.
  - Aggregates now select only their alias. `countsInRange` and
    `countsAndFeeBreakdownInRange` use
    `.count()`/`.sum()`, but each selects its group-by columns explicitly, so
    their SQL is unchanged (pinned in the test below).
  - `where(undefined)` now throws. No call sites.
  - Stricter typings (`PartialModelPatch` rejects unknown columns). `tsc` is
    clean.
- **Evidence:** `src/test/integration/transactionModel.test.ts` passes
  unedited on both 3.1.5 and 4.4.3 (20 tests; on 3.1.5, run by installing
  `objection@3.1.5 --no-save`). It pins the SQL of `claimForProcessing`,
  `updateAfterPayGovResponse`, and the three aggregates, plus
  `claimForProcessing`'s single-transaction boundary and every typed-error
  branch. The SQL is compared with parentheses stripped, so a regrouped
  `where` clause (objection 3.7 wraps the id condition) doesn't count as a
  change. The unit suite (1092 tests) and integration suite (93 passed / 16
  skipped before this test's 3 aggregate cases, 96 after) match the 3.1.5
  baseline, and migrations roll back and forward with
  seeds on 4.4.3. CI's `migration-check` job runs this test and
  `cancelExpiredSweep.test.ts` against Postgres on every dependency or
  `src/db/` change; deployed-environment runs skip both.
- **ESM-only workarounds.** Keep all three until the repo moves to ESM, or Jest
  can load ESM without `--experimental-vm-modules`:
  1. **Jest:** `scripts/jest/esmToCjsTransform.js`, wired into both Jest
     configs, compiles objection to CommonJS with `ts.transpileModule`, using
     the same `target`, `module`, and `esModuleInterop` as `tsconfig.json`. It
     drops objection's `createRequire(import.meta.url)` line and throws on any
     other `import.meta`, so a release that adds one fails loudly instead of
     silently.
  2. **Lambda:** `terraform/scripts/build-lambda.sh` passes `IMPORT_META_SHIM`
     to every bundle: `--inject:scripts/esbuild/importMetaUrl.js` plus
     `--define:import.meta.url=importMetaUrl`. Without it, esbuild's CJS
     output leaves `import.meta.url` undefined and every Lambda throws
     `ERR_INVALID_ARG_VALUE` at load. Do not switch to `--banner`: it lands
     above `"use strict"` and silently turns off strict mode in every bundle.
  3. **npm package:** `tsup.config.ts` bundles objection and `node-fetch` into
     `dist/`, so consumers' Jest can `require` the package. `node-fetch` 3.x is
     also ESM-only — a break that predates this upgrade, fixed in the same
     config. `shims: true` also defines `__dirname` in `index.mjs`, so the
     ESM build's `__dirname` uses (`getRdsCredentials`, `migrationHandler`)
     now resolve to `dist/` instead of throwing. Verified by installing the
     packed tarball into a CommonJS consumer: default Jest, `require`,
     `import`, and the packaged `devServer` running the integration suite all
     pass.
- **Open:** both packages stay in `dependencies`, so consumers still install
  copies the bundle no longer uses. Moving them to `devDependencies` is a
  separate decision.
- **Revisit on any objection bump:** CI reruns `transactionModel.test.ts`. Also
  run `npm run build:lambda` and check that each bundle loads in Node and
  starts with `"use strict"`. Bundles throw `APP_ENV is not set` at load by
  design, so load them with `APP_ENV=dev`.
- **4.4.3 → 4.4.6 reviewed (2026-12-09, PAY-518):** range widened to `~4.4.6`.
  Diffed the published `lib/`; runtime dependencies are unchanged and no new
  `import.meta` was added. The changes: `distinct()` with no columns no longer
  counts as a column select; relation join, graph upsert, and key-clearing
  fixes; bounded memoize caches for parsed expressions; `handleRejections` so
  a rejected sibling promise can't crash Node; and `isSafeKey` guards in
  `modelSet` against prototype-polluting keys. We call none of `distinct()`,
  relation joins, graphs, or `relationMappings`, so no query of ours changes.
  Evidence: `transactionModel.test.ts` and `cancelExpiredSweep.test.ts` pass
  unedited (38 tests), `test:integration:dev` passes (108 passed, 10
  skipped), and all 9 `build:lambda` bundles start with `"use strict"` and
  load.

### HashiCorp provider and CLI upgrades — on hold for HCSEC-2026-64 (2026-12-14, PAY-518)

- **Why:** HashiCorp detected malicious activity in its CI systems on
  2026-12-05 ([HCSEC-2026-64](https://discuss.hashicorp.com/t/hcsec-2026-64-security-update-regarding-hashicorp-ci-systems-updated-december-11-2026/78844)).
  As of its 2026-12-14 update the investigation is not complete, no provider
  version is named safe or unsafe, and users are told to pin with lock files
  and "temporarily avoid automated upgrades".
- **What we hold:** no new `hashicorp/*` provider versions. `bootstrap/` stays
  on aws 6.73.0 instead of moving to 6.75.0 (released 2026-12-03, two days
  before detection). CI's Terraform CLI is pinned to exactly `1.17.2`
  (2026-11-11) in every `hashicorp/setup-terraform` step, instead of `~1.17.0`,
  which would install any new 1.17.x automatically; 1.17.3 (2026-12-02) is
  skipped for the same reason as 6.75.0.
- **Not changed here:** the other six AWS roots have been on 6.75.0 since
  PAY-516 (merged 2026-12-08), and dev has applied with it since. Moving them
  to 6.74.0 is a downgrade over state written by 6.75.0, so it needs a dev
  plan to prove no resource schema version changed. Needs a ticket if the team
  wants it.
- **Revisit:** when HashiCorp declares the investigation complete or names
  affected versions. Then refresh all roots to the newest version it confirms,
  and return the CLI pin to `~1.17.0` or keep an exact pin deliberately.
- **Re-confirmed (2026-12-29, PAY-524): hold stays.** HashiCorp's bulletin was
  last updated 2026-12-17. It reports published Terraform and AWS provider
  releases verified as authentic (12-09) and no unauthorized signing between
  12-04 and 12-12 (12-15), but it names no versions, doesn't declare the overall
  investigation complete, and hasn't withdrawn the "avoid automated upgrades"
  advice. Still held: CLI 1.17.2 (1.17.3 available) and `bootstrap/` on aws
  6.73.0 (6.75.0 available).

### Terraform provider lockfiles — what is and isn't in scope (2026-09-17, updated 2026-12-14)

- **Current:** the Terraform CLI was taken to `~> 1.17.0` repo-wide on
  2026-10-23 (from `~> 1.16.0` on 2026-09-17), with CI's `terraform_version`
  set to the matching npm-semver range `~1.17.0`. Tracked root lockfiles were
  refreshed to `hashicorp/aws` 6.72.0 on 2026-11-05 (from 6.70.0), with
  `terraform/bootstrap/` caught up on 2026-11-10, then to 6.73.0 on 2026-11-12.
  As of 2026-11-13, aws 6.73.0, archive 2.8.1, random 3.9.1 and
  `integrations/github` 6.13.0 are the latest releases; CLI 1.17.2 is within
  `~> 1.17.0`, so CI already picks it up.
- **2026-12-09 (PAY-518):** all 8 roots refreshed with
  `terraform init -upgrade -backend=false` (in a throwaway `TF_DATA_DIR`) and
  `terraform providers lock -platform=linux_amd64 -platform=linux_arm64
  -platform=darwin_amd64 -platform=darwin_arm64`. The six AWS roots other
  than `bootstrap/` stay on aws 6.75.0 (from PAY-516), with stale hashes
  dropped; `bootstrap/` stays on 6.73.0 (see the HCSEC-2026-64 hold below).
  archive 2.8.1, random 3.9.1 and `integrations/github` 6.13.0 are still the
  latest. PAY-516 left `foundation/stg-networking` with a single `h1:` hash;
  it now carries all four platforms. CI's Terraform CLI is pinned to exactly
  `1.17.2` (was `~1.17.0`).
- **All 8 tracked roots:** `bootstrap/`, `environments/{dev,stg,prod}/`,
  `environments/foundation/{dev,stg,prod}-networking/` and
  `environments/foundation/github/`. Refresh every one in each pass. On
  2026-09-17 the deprecated `data.aws_region.current.name` was replaced with
  `.region` in the `api-gateway` and `rds-proxy` modules.

- **Why module lockfiles are not in scope at all:** `.gitignore` excludes
  `terraform/modules/**/.terraform.lock.hcl`, so module-level lockfiles are
  never committed. A clean checkout has none, and `terraform init` simply
  resolves the newest provider satisfying each module's `~> 6.0` constraint.
  Any stale module lockfile you see locally (e.g. one still pinned to
  `aws 5.100.0` with `constraints = "~> 5.0"`) is a leftover working-directory
  artifact, not a repo defect. `terraform init -upgrade` in that module clears
  it, and nothing about it reaches CI or another developer.

### dotenv@18 — `dotenv/config` types unresolved under `moduleResolution: node` (2026-10-08)

- **Current:** `dotenv@^18.0.10`. Upstream issue:
  [motdotla/dotenv#1067](https://github.com/motdotla/dotenv/issues/1067), "fixed"
  in 18.0.5 by [#1068](https://github.com/motdotla/dotenv/pull/1068).
- **Reason:** v18 removed the root `config.js`/`config.d.ts`; `./config` is only
  reachable through the `exports` map. Upstream's fix adds a `types` entry there,
  which `moduleResolution: node` (node10) never reads, so `import "dotenv/config"`
  still fails `tsc` with TS2882 even on 18.0.10 (re-checked 2026-11-10 by
  removing the declaration). Runtime (Node, Jest) is unaffected.
- **Workaround:** the ambient declaration in
  [`src/types/dotenv-config.d.ts`](../src/types/dotenv-config.d.ts), which is the
  workaround suggested in the upstream issue.
- **Plan:** delete the declaration when `moduleResolution` moves off node10, which
  TS 7 requires anyway (`ignoreDeprecations: "6.0"` only defers it). Trial runs of
  `tsc --noEmit` showed `module: commonjs` + `moduleResolution: bundler` type-checks
  with zero errors and fixes this directly; `nodenext` needs ~8 test-file fixes.
  Fold that into the TS7 toolchain ticket above.

### @changesets/cli 3.x — publish-job gotcha (2026-08-26)

- Since v3, `changeset version` exits `1` (previously `0`) when there are no
  unreleased changesets. `changesets/action@v2` gates its internal call behind
  its own "has changesets" check, so this shouldn't surface in `publish.yml`'s
  normal push-to-`main` flow — but if the publish job ever starts failing
  specifically on merges with no pending changesets, check this first.

<!-- Format:
### <package> <current> → <available> — deferred (<date>)

- **Current:** `<version/range>`. **Available latest:** `<version>`.
- **Reason:** ...
- **Plan:** ... (link a follow-up ticket if one is cut; flag the PO if pursued)
-->

---

## Vulnerabilities

### Vulnerabilities resolved via override

Be cautious about doing overrides — reserve them for cases where the dependency is unlikely to fix the issue, or would take a long time to (e.g., a transitive dependency that isn't updated because it needs to support an old version of Node). If you do need an override, add the transitive dependency in question to `overrides` at the bottom of `package.json`.

### GHSA-mh99-v99m-4gvg — brace-expansion (<=5.0.7) (high) — resolved via override (2026-07-29, updated 2026-09-08)

**From: Jest**

- **Override:** `babel-plugin-istanbul@^8.0.2`, `test-exclude@^8.0.0`, and
  `matcher-collection` → `minimatch@^10.2.2`.
- **Why an override is still needed:** the advisory was originally reached
  through three chains. Two resolved upstream and those overrides were dropped
  on 2026-09-08 (`ejs` via `@oclif/core`, `glob` via jest) — do not re-add them.
  The two that remain are each capped by an immediate parent's declared range:
  - `@jest/transform` → `babel-plugin-istanbul@^8.0.0` (npm's `latest` dist-tag
    is still `8.0.0`; the fix landed in unpublicized patches `8.0.1`/`8.0.2`),
    and `babel-plugin-istanbul` → `test-exclude@^7.0.1` (behind the fixed
    `8.0.0`).
  - `matcher-collection` (via `artillery`'s `walk-sync`) is unmaintained since
    2019 and still declares `minimatch@^3.0.2` with no newer release to wait
    for. Its one usage in `artillery` is the legacy AWS ECS/Fargate
    test-packaging path (`run-ecs`), which this repo's performance scripts
    never invoke. (We don't use AWS ECS or Fargate here.)
- **Revisit:** re-run the full verification (test suite, coverage, artillery
  CLI smoke test) whenever `jest`, `ts-jest`, or `artillery` are next bumped —
  the remaining overrides sit outside the range each parent package actually
  declares as compatible, so a future parent version could shift what's safe
  here.
- **Verified (2026-09-17, after `jest` 30.4.2 → 30.5.1 and `ts-jest` 29.4.11 →
  29.4.12):** the revisit condition above fired, so the overrides were
  re-checked rather than assumed. Still required, and each link re-confirmed
  against the registry: `@jest/transform@30.5.1` still declares
  `babel-plugin-istanbul@^8.0.0` whose `latest` dist-tag is still `8.0.0`;
  `babel-plugin-istanbul@8.0.2` still declares `test-exclude@^7.0.1` (fix is in
  `8.0.0`); and `matcher-collection@2.0.1` — still the latest, still
  unmaintained — declares `minimatch@^3.0.2`. With the overrides in place the
  tree resolves to
  `babel-plugin-istanbul@8.0.2`, `test-exclude@8.0.0`, `minimatch@10.2.6`,
  `brace-expansion@5.0.12`, and `npm audit` reports no `brace-expansion`
  finding. Full unit suite green (1051/1051 across 89 suites), coverage 96.46%
  statements / 90% branches.
- **Verified (2026-10-02, after `ts-jest` 29.4.12 → 29.4.14 and `@jest/transform`
  → 30.5.2):** overrides still required. The tree resolves to
  `babel-plugin-istanbul@8.0.2`, `test-exclude@8.0.0`, `minimatch@10.2.6` (one
  deduped copy) and `brace-expansion@5.0.12`; `npm audit` reports no
  `brace-expansion` finding. `matcher-collection` is still unmaintained
  (`latest` is `2.0.1`, still `minimatch@^3.0.2`); `artillery`'s `walk-sync`
  actually resolves `1.1.2`, which has the same `minimatch@^3.0.2` range.
  Full unit suite green (1069/1069 across 90 suites), coverage 96.55%
  statements / 90.53% branches.
- **Verified (2026-10-23, after `ts-jest` 29.4.14 → 29.4.15):** overrides still
  required. `@jest/transform@30.5.2` still declares `babel-plugin-istanbul@^8.0.0`
  (`latest` still `8.0.0`), `babel-plugin-istanbul@8.0.2` still declares
  `test-exclude@^7.0.1`, and `matcher-collection` is still `2.0.1`. The tree
  resolves to `babel-plugin-istanbul@8.0.2`, `test-exclude@8.0.0`,
  `minimatch@10.2.6` and `brace-expansion@5.0.12`; `npm audit` reports no
  `brace-expansion` finding. Full unit suite green (1067/1067 across 90 suites),
  coverage 96.54% statements / 90.48% branches.
- **Verified (2026-11-10, after `jest` 30.5.1 → 30.5.2):** overrides still
  required; every declared range above is unchanged and `babel-plugin-istanbul`'s
  `latest` is still `8.0.0`. The tree resolves to `babel-plugin-istanbul@8.0.2`,
  `test-exclude@8.0.0`, `minimatch@10.2.6` and `brace-expansion@5.0.12`; `npm
  audit` reports no `brace-expansion` finding. `minimatch@10.2.6` is now itself
  flagged (GHSA-g3hv-75wg-m249, accepted below); bumping this override wouldn't
  clear it, because `glob`, `test-exclude` and `@oclif/core` pull the same copy.
  Full unit suite green (1092/1092 across 91 suites), coverage 96.55% statements
  / 90.5% branches.
- **Verified (2026-12-29, after `ts-jest` 29.4.15 → 29.4.16):** the overrides still
  resolve to `babel-plugin-istanbul@8.0.2`, `test-exclude@8.0.0` and
  `minimatch@10.2.6`, now with `brace-expansion@5.1.6`; `npm audit` reports no
  `brace-expansion` finding. Full unit suite green (1123/1123 across 88 suites) and
  a short `artillery run` succeeds. Coverage is 95.5% statements / 88.63%
  branches, identical before and after this update.

### Removed: GHSA-g7r4-m6w7-qqqr — esbuild `tsup` override (2026-10-23)

- **Removed because:** `tsup@9.0.0` declares `esbuild@^0.28.2`. Without the
  override, `npm ls esbuild` shows a single `0.28.2` deduped across the direct
  devDependency, `tsup`, `bundle-require` and `tsx`, and `npm audit` reports no
  esbuild finding. `npm run build` JS output is byte-identical to `tsup@8.5.1`;
  the `.d.ts` only reorders union members and splits `export type {}`.
- **History below** is kept for context.

**From: tsup**

- **Override:** `tsup` → `esbuild@^0.28.2`.
- **Why an override is needed:** `tsup@8.5.1` declares `esbuild@^0.27.0`, which
  resolves to a version inside the vulnerable range. The override forces tsup's
  nested copy to `0.28.2` and dedupes it with the direct `esbuild` devDependency
  used by `build:lambda`, leaving a single copy in the tree.
- **Verified (2026-09-17):** removing the override reintroduces the advisory
  (`npm audit` reports the finding against
  `node_modules/tsup/node_modules/esbuild@0.27.7`); restoring it returns `npm
audit` to the `csv-parse` finding alone. `npm run build` succeeds and `tsc` is
  clean with the override in place.
- **Revisit:** drop it once `tsup` declares `esbuild@^0.28.1` or newer. The
  override sits outside tsup's declared range, so re-verify the build whenever
  `tsup` is bumped.

### Removed: `@istanbuljs/load-nyc-config` → `js-yaml` (2026-09-17)

- **Was:** `@istanbuljs/load-nyc-config` → `js-yaml@^4.2.0`, forcing a full
  major over the `^3.13.1` that package declares.
- **Why it was dropped:** inert. No advisory covers the `js-yaml@3.15.2` it
  falls back to, and `load-nyc-config`'s only `js-yaml` call sits in its
  `.nycrc` YAML branch — this repo has no `.nycrc`/`nyc.config.*`, so that path
  never executes. Removing it changed nothing: `npm audit` still reports only
  the `csv-parse` finding, coverage is unchanged at 96.46% statements / 90%
  branches, and the full suite stays green.
- **Do not re-add** without an advisory that actually names `js-yaml`.

### Removed: GHSA-hp3w-g68c-fv3c — sprintf-js (moderate) — advisory withdrawn (2026-10-22)

- **Was:** accepted on 2026-10-08. Reached `sprintf-js@1.0.3` via
  `js-yaml@3.15.2` → `argparse@1.0.10`, under both Jest's
  `@istanbuljs/load-nyc-config` and `artillery`, with no patched release.
- **Why it was dropped:** GitHub withdrew the advisory on 2026-10-22, so
  `npm audit` no longer reports it even though `sprintf-js@1.0.3` is still in
  the tree. It was never in `ACCEPTED_ADVISORIES` (moderate is below the gate).

### Removed: GHSA-vfj7-8cjw-p6xm — braces (high) — advisory withdrawn (2026-11-10)

- **Was:** accepted on 2026-10-08. Reached `braces@3.0.3` via `artillery` →
  `chokidar@3.6.0`, with no patched release.
- **Why it was dropped:** GitHub withdrew the advisory on 2026-10-23, so
  `npm audit` no longer reports it even though `braces@3.0.3` is still in the
  tree. Removed from `ACCEPTED_ADVISORIES`.

### Removed: GHSA-xcx6-jx8p-x3h5 — @azure/msal-node@6.0.1 (high) — resolved in PAY-502, entry removed (2026-11-10)

- **Was:** accepted on 2026-10-26. Reached via `artillery` →
  `@azure/identity@4.14.0`, which capped `@azure/msal-node` at `^6.0.0`.
- **Why it was dropped:** `@azure/identity@4.14.1` allows the fixed 7.x line.
  PAY-502's lockfile already resolved `@azure/msal-node@7.2.0` (now `7.2.1`), but
  the entry and its `ACCEPTED_ADVISORIES` ID weren't removed until this pass.

### Removed: GHSA-gcqx-w48m-w2h4 — deepmerge@4.3.1 (low) — no longer reported (2026-12-09)

- **Was:** accepted on 2026-11-10. Reached via `jest` → `@jest/core` →
  `jest-config`; `4.3.1` is still the latest release, with no fix.
- **Why it was dropped:** `npm audit` no longer reports it, even though
  `deepmerge@4.3.1` is still in the tree. It was never in
  `ACCEPTED_ADVISORIES` (low is below the gate).

### Removed: GHSA-37g9-w4hg-h9qr — ws@8.21.3 (high) — resolved upstream (2026-12-14, PAY-518)

- **Was:** accepted on 2026-12-04 (filed under `cross-spawn`, corrected
  2026-12-09). Reached via `artillery@2.0.34` → `socket.io-client@4.8.4` →
  `engine.io-client` → `ws`; `engine.io-client@6.6.8` pinned `ws: ~8.21.0`.
- **Why it was dropped:** `engine.io-client@6.6.9` resolves `ws@8.23.2`, past
  the `8.23.0` fix, so `npm audit` no longer reports it. Removed from
  `ACCEPTED_ADVISORIES` in `scripts/security-audit.sh` so a regression fails the
  gate instead of passing silently.

### Accepted vulnerabilities

<!-- Format:
### <advisory-id> — <package>@<version> (<severity>)

- **Reason it can't be fixed now:** ...
- **Mitigation:** ...
- **Revisit:** <condition or date>
-->

### CVE-2026-111497 / GHSA-9v8h-qqgm-4m35 — Node.js Brotli decoder (critical) — accepted until AWS patches the Lambda runtime (2026-10-23)

**From: the AWS Lambda managed runtime** (`nodejs24.x`, Auto runtime mode)

- **Reason it can't be fixed now:** the fix ships in Node 24.22.1, but Lambda
  runtime patch versions are AWS-managed. AWS has patched its base images and is
  rolling the managed runtime out gradually, with no us-east-1 ETA. We can't pin
  a patch version, and a deploy doesn't speed it up. `.nvmrc` already covers CI,
  local dev and publish. `npm audit` doesn't see this, so it isn't in
  `ACCEPTED_ADVISORIES`.
- **Mitigation:** the bug needs attacker-controlled Brotli data. No code here
  calls `zlib` directly; the only automatic `br` decoding is `node-fetch` on the
  Pay.gov SOAP calls (`src/appContext.ts`, `src/health/probePayGovWsdl.ts`), and
  those responses come only from Pay.gov over TLS. Request bodies reach the
  Lambdas as decoded API Gateway JSON.
- **Revisit:** when a deployed function's `process.version` is 24.22.1 or
  later. Record it here and move this entry to "Removed". Prefer checking for
  24.22.3, which also carries the November security fixes (see the 24.22.3
  entry under Deferred upgrades).
- **Not yet verified (2026-11-10):** no runtime reading was taken this pass. The
  PO was asked for a ticket to check the version after the next deploy and to
  evaluate pinning the runtime, matching the test server's follow-up.
- **Superseded by the Node 26 move (2026-12-08, PAY-513):** the Lambdas move to
  `nodejs26.x`. After the PAY-513 deploy, read `process.version` from a
  deployed function and confirm it is 26.12.1 or later (the first 26.x release
  with the CVE-2026-111497 fix), then move this entry to "Removed".

### GHSA-qxr8-q827-836c, GHSA-c6wh-w8c3-cv3g — glob@13.0.7 (moderate) — accepted (2026-11-10, updated 2026-12-09)

**From: Jest** (`@jest/reporters`, `jest-config`, `jest-runtime` and
`test-exclude`, all on `glob@^13.0.6`)

- **Reason it can't be fixed now:** both are fixed only after `14.0.5`, a major
  past every parent's declared range, including `jest@30.5.2` (latest). No
  override was taken: forcing a major under Jest for a dev-only path isn't
  worth the risk. `rimraf`'s own `glob@14.0.9` is already past both.
- **Mitigation:** GHSA-qxr8-q827-836c is `ignore` patterns skipping the brace
  expansion limit (DoS); GHSA-c6wh-w8c3-cv3g (added 2026-12-09) is an absolute
  `ignore` pattern being skipped when `root`/`cwd` contains braces. Every
  pattern and path comes from this repo's Jest config and checkout, never
  untrusted input. Nothing from this chain ships in the Lambda artifact.
- **Corrected (2026-12-09):** the 2026-11-10 mitigation described
  GHSA-qxr8-q827-836c as an `AbortSignal` issue; the advisory is the
  `ignore`/brace-expansion limit above.
- **Revisit:** when Jest moves to `glob@^14.0.6` or later.
- **Re-confirmed (2026-12-29):** still `glob@13.0.7`. `npm audit` now reports only
  GHSA-qxr8-q827-836c.

### GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4 — minimatch@10.2.6 (moderate) — accepted (2026-11-10, updated 2026-12-09)

**From: Jest and Artillery** (`glob@13.0.7`, `test-exclude@8.0.0`,
`artillery` → `@oclif/core`, and our `matcher-collection` override)

- **Reason it can't be fixed now:** the fixes are in `11.0.1` and `11.0.8`.
  Every parent declares `^10`, so only a global major override would clear
  them. Bumping just the `matcher-collection` override would add a second copy
  and leave the finding. That override stays, because it blocks the high
  brace-expansion advisory above.
- **Mitigation:** GHSA-g3hv-75wg-m249 is DoS from a crafted brace pattern;
  GHSA-c859-jr93-m5j4 (added 2026-12-09) is `minimatch.escape()` output
  matching more or less than its literal input. The patterns here are Jest's
  `testMatch`/coverage globs and artillery's own CLI globs, never untrusted
  input. Dev-only; nothing ships in the Lambda artifact.
- **Resolved (2026-12-09):** GHSA-3924-r96c-gp9w, reported briefly against
  `rimraf`'s `minimatch@11.0.9`, cleared when `npm update` moved that copy to
  `11.0.12`.
- **Revisit:** together with `glob`, when Jest moves to `glob@^14`.

### GHSA-42h4-gpjh-8xhf, GHSA-67qx-9g9r-35qr — domutils@3.2.2 (high); GHSA-wp8c-jm64-5g84 — parse5@7.3.0 (high) — accepted (2026-12-29, PAY-524)

**From: Artillery** (`artillery@2.0.34` → `cheerio@1.2.0` → `domutils@3.2.2` and
`parse5@7.3.0`)

- **What they are:** denial of service from crafted HTML/XML: excessive CPU in
  `domutils` `removeSubsets()`, multiplied media objects in `domutils`
  `getFeed()`, and incorrect low-surrogate pairing in `parse5`.
- **Also accepted, moderate:** GHSA-5pwf-qwq7-cwxj, GHSA-f3vc-4w2g-4762,
  GHSA-pvqx-4ghw-x6gp and GHSA-qx47-vpjg-465w, all `domutils` stack overflows or
  quadratic time on deeply nested documents.
- **Reason it can't be fixed now:** the fixes are `domutils@4.1.0` and
  `parse5@8.1.1`, but `cheerio@1.2.0` (latest) declares `domutils: ^3.2.2` and
  `parse5: ^7.3.0`, and `artillery@2.0.34` is also latest. No override: it would
  force two majors inside cheerio for a path this repo doesn't use.
- **Mitigation:** artillery calls cheerio only for a scenario's `selector` capture
  and for `artillery ping` queries. Both scenarios in
  `src/test/performance/artillery/scenarios/` capture with `json:` only, and no
  script runs `ping`. Dev-only; `npm audit --omit=dev` reports 0.
- **Revisit:** when `cheerio` allows `domutils@^4.1` and `parse5@^8.1.1`, or if a
  scenario adds a `selector` capture. Remove the three high IDs from
  `ACCEPTED_ADVISORIES` at the same time.

### GHSA-4x64-245j-54h4, GHSA-2xp8-p559-r942, GHSA-9j36-46c5-8qff — css-what@6.2.2 (moderate) — accepted (2026-12-14, PAY-518)

**From: Artillery** (`artillery@2.0.34` → `cheerio@1.2.0` →
`cheerio-select@2.1.0` → `css-what@6.2.2`)

- **What they are:** CSS-delimiter injection when re-serialising selectors, and
  two stack overflows on deeply nested selectors (parse and stringify).
- **Reason it can't be fixed now:** the fix is `css-what@8.1.0` (published
  2026-12-02), but `cheerio-select@2.1.0`, its latest release, declares
  `css-what: ^6.1.0`. `npm audit fix --force` downgrades `artillery` to
  `0.0.2`. No override: a two-major jump inside cheerio for a path this repo
  doesn't use.
- **Mitigation:** cheerio only parses selectors that a scenario supplies
  (artillery's `selector` capture). Both scenarios in
  `src/test/performance/artillery/scenarios/` capture with `json:` only.
  Dev-only; `npm audit --omit=dev` reports 0.
- **Revisit:** when `cheerio-select` allows `css-what@^8.1`, or if a scenario
  adds a `selector` capture.

### GHSA-8cw4-87c7-c6xx — csv-parse@<7.0.2 (moderate) — accepted (2026-09-09, re-confirmed 2026-12-14)

**From: Artillery**

- **Reason it can't be fixed now:** `artillery@2.0.34` (the latest published
  version) still pins `csv-parse@^4.16.3`, three majors behind the `7.0.2`
  fix. `npm audit fix --force`'s suggested remediation downgrades `artillery`
  to `0.0.2` — an unrelated ancient release, not a real fix. No override was
  taken: forcing `csv-parse@^7.0.2` into `artillery@4.x`'s internals for a
  three-major jump risks breaking whatever CSV handling artillery relies on,
  for a path this repo doesn't exercise.
- **Mitigation:** the vulnerability requires attacker-controlled CSV input
  parsed via `csv-parse`'s `columns` option (artillery's `--payload` CSV
  feature). This repo has no `.csv` payload files and
  `scripts/run-performance-test.sh` never passes `--payload`/CSV flags to
  `artillery run` — the vulnerable path is unreachable through anything this
  repo actually does with artillery.
- **Revisit:** if `artillery` bumps its own `csv-parse` dependency past
  `7.0.2`, or if a future performance script starts using CSV payload files
  with artillery.
- **Re-confirmed (2026-09-17):** `artillery`'s `latest` dist-tag is still
  `2.0.34` and it still declares `csv-parse@^4.16.3`; the tree still resolves to
  a single `csv-parse@4.16.3`. The mitigation also still holds — no `.csv` files
  exist anywhere in the repo and `scripts/run-performance-test.sh` still passes
  no `--payload`/CSV flag. Remains the only finding in `npm audit`
  (2 moderate, both this one chain).
- **Re-confirmed (2026-10-02):** `artillery` is still `2.0.34` and the tree
  still resolves to `csv-parse@4.16.3`. No `.csv` files in the repo and
  `scripts/run-performance-test.sh` still has no `payload`/CSV reference.
- **Re-confirmed (2026-10-14):** `artillery` is still `2.0.34` and still declares
  `csv-parse@^4.16.3`. No longer the only finding: with `braces` and
  `sprintf-js` above, these three advisories account for all 24 findings
  `npm audit` reports.
- **Re-confirmed (2026-10-23):** `artillery` is still `2.0.34` and still declares
  `csv-parse@^4.16.3`. With `sprintf-js` withdrawn, `npm audit` reports 4
  findings: this one (moderate) and the `braces` → `chokidar` → `artillery`
  chain (3 high). `npm audit --omit=dev` reports 0.
- **Re-confirmed (2026-11-10):** `artillery` is still `2.0.34` and still declares
  `csv-parse@^4.16.3`. `npm audit` reports 26 findings (22 moderate, 4 low, no
  high/critical): this one plus `glob`, `minimatch` and `deepmerge` above.
  `npm audit --omit=dev` reports 0.
- **Re-confirmed (2026-12-09):** `artillery` is still `2.0.34` and still declares
  `csv-parse@^4.16.3`. `npm audit` reports 27 findings (23 moderate, 4 high, no
  critical): this one, `glob` and `minimatch` above, and the accepted `ws`
  chain (the 4 high). `npm audit --omit=dev` reports 0.
- **Re-confirmed (2026-12-14, Node 26.15.0):** still `artillery@2.0.34` and
  `csv-parse@4.16.3`. `npm audit` reports 28 moderate, 0 high: this one, `glob`,
  `minimatch` and `css-what`. The `ws` high cleared (see "Removed" above).
  `npm audit --omit=dev` reports 0.
- **Re-confirmed (2026-12-29, PAY-524):** still `artillery@2.0.34` and
  `csv-parse@4.16.3`. `npm audit` reports 33 findings (24 moderate, 9 high): this
  one, `glob`, `minimatch`, `css-what`, `domutils` and `parse5`. `npm audit
  --omit=dev` reports 0.
