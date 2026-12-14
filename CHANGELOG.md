# @ustaxcourt/payment-portal

## 1.1.0

### Minor Changes

- c8f5671: Move to Node.js 26 LTS.
  
  - **Breaking:** `engines.node` is now `>=26.15.0 <27.0.0` (was
    `>=24.22.3 <25.0.0`). Consumers that install with `engine-strict=true`,
    including DAWSON, must be on Node 26.15.0 or later before taking this release.
  - `.nvmrc` pins `26.15.0`, and `@types/node` moves to `^26.6.11` to match.
  - The deployed Lambdas move from `nodejs24.x` to `nodejs26.x`, with the
    esbuild bundle targeting `node26`. The local stack's `db-init` container
    uses `node:26`.
  - Remove the unused `uuid` and `@types/node-fetch` devDependencies.
- 47577a0: Raise the minimum supported Node.js version to `24.19.0` to align with DAWSON's Node version. `engines.node` is now `>=24.19.0 <25.0.0` and `.nvmrc` pins `24.19.0`. Consumers on Node `24.18.x` or earlier will need to upgrade.
- 25d91a3: `GET /transaction-log` accepts `includeFeeBreakdown=true`, which adds a `feeBreakdown` array tallying successful payments per fee — count and summed amount — for the requested timeframe. Both the parameter and the field default off, so existing callers are unaffected.
  
  The breakdown honours `from`/`to` but ignores the `status` filter, so the figures hold steady while the user filters the log. Every configured fee appears even with nothing collected, rows are ordered by subtotal descending, and on export requests the field follows the same first-page-only rule as `counts` and `totals`.
- 4644864: Expand `GET /transaction-log` with fee, payment method, and transaction status filters, plus fixed-period revenue totals and year-over-year trend data when `includeTotals=true`. The totals and trend figures remain stable while row-level filters are applied, and the response/OpenAPI docs now describe the added `yoyTrends` payload.
  
  Harden dummy transaction seeding by validating `SEED_START_DATE`, supporting historical seed ranges without rewriting production fee activation dates, and documenting the current seed controls.
- ba8e13f: `TransactionStatus` gains a terminal `cancelled` value. An `initiated` transaction whose Pay.gov token has outlived its three-hour TTL now resolves to `transactionStatus: 'cancelled'` with `paymentStatus: 'failed'`, rather than remaining `initiated` / `pending` indefinitely. Nothing failed — the payer never completed the hosted collection session — so cancelled rows carry no `returnCode` or `returnDetail`.
  
  Consumers that switch on `transactionStatus` should handle `cancelled`; those reading `paymentStatus` are unaffected, since a cancelled attempt resolves to `failed` like any other unsuccessful obligation. `GET /details` reports a cancelled-only obligation as `failed` and no longer refreshes it against Pay.gov.
  
  Cancellation happens on the next `POST /init` for the same obligation, or through a scheduled sweep. Cancelling releases the `transaction_reference_id`, so a payer who abandoned a session can start a new attempt.
- 8f4a908: moved fees out of the database and into the codebase.
- a8fe684: `GET /transaction-log` accepts `includeTotals=true`, which adds a `totals` block holding summed revenue for five fixed periods to date — day, week, month, fiscal quarter and fiscal year. Both the parameter and the field default off, so existing callers are unaffected.
  
  Totals cover successful payments only and ignore `from`/`to` and `status`, so the figures hold steady while the user filters the log. Each period echoes the `from`/`to` it was summed over, resolved in `America/New_York`; weeks open on Sunday and the fiscal year opens on October 1.
- 22b0a86: `GET /transaction-log` accepts `sort` and `order`, so the dashboard can order the log by any column it displays. `sort` is a closed list of the ten displayed columns and `order` is `asc`/`desc`; both default to the previous behaviour — `lastUpdatedAt` descending — so existing callers are unaffected.
  
  Fee type and payment method order by the label the response returns rather than the value stored in the column: `paypal` sorts before `plastic_card`, but "Credit/Debit Card" sorts before "PayPal". Rows with no value for the sorted column are listed last in both directions, and every ordering is broken by the primary key so results are stable across identical requests. The response echoes the resolved `sort` and `order` alongside the existing `from`/`to`/`page`/`pageSize`.
- c7e5a26: Add an export mode to `GET /transaction-log`. Passing `export=true` raises the `pageSize` ceiling from 200 to 5000 so file exports can walk the timeframe in few requests, and on export pages after the first the response omits `counts` and `total` (the caller already has them from page 1), skipping both COUNT queries. Non-export requests are unchanged; `pageSize` above 200 without the flag is rejected with a 400.
- ab2a364: Dependency updates for the week of 2026-09-14.
  
  - Raised the supported Node.js floor from `24.19.0` to `24.20.0`. `engines.node`
    is now `>=24.20.0 <25.0.0` and `.nvmrc` pins `24.20.0`, keeping the package
    aligned with DAWSON's Node version. Consumers on `24.19.x` will need to
    upgrade; `24.21.0` was not adopted because DAWSON runs `24.20.0` with
    `engine-strict=true`, which would fail its install.
  
  - Refreshed the npm manifest and lockfile: AWS SDK clients to `3.1135.0`, `jest`
    to `30.5.1`, `zod` to `4.6.5`, `@biomejs/biome` to `2.5.14`, `@playwright/test`
    to `1.63.0`, `@changesets/cli` to `3.0.3`, plus `@smithy/core`, `ts-jest`,
    `tsx`, `fast-xml-parser`, `js-yaml`, and `@asteasolutions/zod-to-openapi`.
  - Bumped `@ustaxcourt/ustc-pay-gov-test-server` to `^0.3.0`.
  - Upgraded Terraform from `~> 1.15.0` to `~> 1.16.0` across all modules and
    environments. The CI `terraform_version` moved from the exact `1.15.9` to the
    range `~1.16.0`, so workflows track patch releases within the same minor the
    `required_version` constraint allows.
  - Dropped the inert `@istanbuljs/load-nyc-config` → `js-yaml` override. It
    forced a major over the `^3.13.1` that package declares, guarded a code path
    this repo never executes (no `.nycrc`), and no advisory covers the version it
    falls back to.
  - Replaced the deprecated `data.aws_region.current.name` with
    `data.aws_region.current.region` in the `api-gateway` and `rds-proxy` modules,
    which the AWS 6.x provider flags on every plan.
  - Added the missing `validateClient` entry to the `api-gateway` module's test
    fixtures, which had been broken since the endpoint was introduced.
- d6401ea: Remove the unused `GET /transactions`, `GET /transactions/{paymentStatus}` and `GET /transaction-payment-status` endpoints.
  
  - Drop their API Gateway resources, Lambda functions and public resource-policy statement from Terraform, along with the `enable_public_dashboard` variable.
  - Remove their dev server routes, handlers, use cases, schemas and OpenAPI entries, and the `getAllTransactionsHandler`, `getTransactionsByStatusHandler` and `getTransactionPaymentStatusHandler` package exports.
  - Remove the `TransactionModel.getAll`, `getByPaymentStatus` and `getAggregatedPaymentStatus` methods that only served them.
  - Point the staging unsigned-access smoke test at `/transaction-log`.
  - Documentation updates to reflect removing the 3 unused endpoints.
- ecf967a: Add `GET /revenue-summary`: everything the dashboard's revenue totals table needs in one SigV4 call — summed revenue and per-fee tallies for the day, week, month, fiscal quarter, and fiscal year to date, plus year-over-year trends. Totals and tallies are computed in a single SQL statement, so a period's total always equals its summed fees; `yoyTrends` is omitted when prior-year totals cannot be computed. The endpoint takes no query parameters by design and replaces the dashboard composing `includeTotals` and five per-period `includeFeeBreakdown` calls on `/transaction-log`.
- 68d29b8: Add a metadata search filter to `GET /transaction-log`. `metadataKey` (one of `docketNumber`, `email`, `fullName`, `accessCode`) and `metadataValue` must be supplied together; rows are narrowed by a case-insensitive substring match on `metadata ->> metadataKey`. Like the other filters, it narrows `data` and `total` but leaves `counts` and `totals` untouched.
- 173cc21: Upgrade the local dev Postgres container from `postgres:14` to `postgres:18.6` to match the RDS upgrade. Postgres 18 cannot start on Postgres 14 data, so the consumer stack now uses a new named volume (`payment_portal_dev_db_pg18`) and starts with an empty database; migrations and seeds run on first start. The old `payment_portal_dev_db` volume is no longer used and can be removed with `docker volume rm`.
- 03dec0f: Add timeframe query support for dashboard transaction retrieval.
  
  - `GET /transaction-log` now accepts dashboard timeframe filters using inclusive `MM/DD/YYYY` dates, plus status and pagination controls, and returns aggregate counts for the requested range.
  - Dashboard timeframe inputs are normalized to Court-local day bounds. The transaction-log API also continues to accept ISO datetimes, now requiring an explicit timezone offset.
- 98f4658: `GET /transaction-log` accepts new optional additive `fee`, `paymentMethod`, and `transactionStatus` filters, alongside the existing `status` filter. None of these filters narrow the response's `counts` or `totals` — those aggregates only ever reflect the requested timeframe, same as before.

### Patch Changes

- 7ce8787: Scheduled update for NPM and Terraform dependencies - Week of 2026-10-12
  
  - Bump runtime dependencies to their latest minor/patch versions, including
    `express` 5.3.0, `dotenv` 18.0.8, and `@aws-sdk/*` 3.1152.0.
  - Pin `objection` to `~3.1.5`. Its 3.2–3.9 releases come from a new fork
    line; see `docs/dependency-caveats.md`.
  - Refresh the Terraform provider lockfiles to `hashicorp/aws` 6.68.0.
- 9546d67: Weekly dependency maintenance updates (week of 2026-11-09).
  
  - Update AWS SDK packages:
    - `@aws-sdk/client-lambda` `^3.1162.0` → `^3.1167.0`
    - `@aws-sdk/client-secrets-manager` `^3.1162.0` → `^3.1167.0`
    - `@aws-sdk/client-ssm` `^3.1162.0` → `^3.1167.0`
    - `@aws-sdk/client-sts` `^3.1162.0` → `^3.1167.0`
  - Update supporting libraries:
    - `dotenv` `^18.0.9` → `^18.0.10`
    - `@smithy/core` `^3.39.0` → `^3.40.0`
  - Update development tooling:
    - `@biomejs/biome` `^2.6.5` → `^2.6.7`
    - `@playwright/test` `^1.64.1` → `^1.65.0`
    - `jest` `^30.5.1` → `^30.5.2`
  - Refresh the lock file's in-range transitive updates.
  
  No vulnerability was fixed through a direct dependency; `npm audit --omit=dev` reports 0. No application behavior changes were made.
- b283a0c: PAY-508: dependency updates for the week of 2026-11-16.
  
  - Pin `.nvmrc` to Node 24.22.3, the November Node.js security release. This
    picks up fixes for multiple high-severity vulnerabilities, including
    CVE-2026-123863 (HTTP/2 remote denial of service),
    CVE-2026-123864 (HTTPS memory disclosure),
    CVE-2026-123865 (HTTP/2 session cleanup/resource exhaustion), and
    CVE-2026-126051 (remotely reachable TLS server crash), along with additional
    HTTP/2 and TLS security fixes. `engines.node` requires
    `>=24.22.3 <25.0.0` for downstream consumers to catch the security update. The Lambda runtime is AWS-managed and
    picks up the fix when AWS rolls it out. See the Node.js 24.22.3 security
    release notes.
  - Bump direct dependency ranges and refresh the lock file's in-range updates:
    `@aws-sdk/*` clients 3.1176.0, `fast-xml-parser` 5.12.1 and
    `@ustaxcourt/ustc-pay-gov-test-server` 0.4.1. `@smithy/core` 3.41.1,
    `@biomejs/biome` 2.6.9 and `@playwright/test` 1.65.1 are dev-only.
  - Bump the Terraform AWS provider lock from 6.73.0 to 6.74.0 in all six
    `.terraform.lock.hcl` files.
  - Add an `allowScripts` policy to `package.json` so npm install scripts are
    explicit: `esbuild` and `@scarf/scarf` are allowed; `@parcel/watcher`,
    `@playwright/browser-chromium`, `protobufjs`, `unix-dgram` and `fsevents` are
    blocked. No install script is needed in CI or at runtime for the blocked
    packages.
- ba65e08: Update application and infrastructure dependencies, including the npm package manifest and lockfile, plus the Terraform v1.15.9 upgrade and refreshed provider lockfiles.
- 6bc87f3: Scheduled update for NPM and Terraform dependencies - Week of 2026-09-21
- f9bf57d: Weekly dependency maintenance updates.
  
  - Update AWS SDK packages:
    - `@aws-sdk/client-lambda` `^3.1156.0` → `^3.1162.0`
    - `@aws-sdk/client-secrets-manager` `^3.1156.0` → `^3.1162.0`
    - `@aws-sdk/client-ssm` `^3.1156.0` → `^3.1162.0`
    - `@aws-sdk/client-sts` `^3.1156.0` → `^3.1162.0`
  - Update supporting libraries:
    - `fast-xml-parser` `^5.11.2` → `^5.12.0`
    - `@smithy/core` `^3.36.2` → `^3.39.0`
    - `@smithy/signature-v4` `^5.7.4` → `^5.7.5`
  - Update development tooling:
    - `@biomejs/biome` `^2.6.2` → `^2.6.5`
    - `rimraf` `^6.1.3` → `^6.1.4`
  - Refresh Terraform provider lockfiles and update locked provider versions, including `hashicorp/aws` `6.70.0` → `6.72.0`.
  
  No application behavior or infrastructure configuration changes were made.
- 6e842c5: Deploy the Case Services & Finance dashboard endpoints to `Stg` and wire them for `Prod` (PAY-503).
  
  - `Stg` now serves the two SigV4 endpoints the dashboard calls,
    `GET /transaction-log` and `GET /revenue-summary`, backed by the
    `getTransactionLog` and `getRevenueSummary` Lambdas.
  - `Prod` is wired the same way (Lambdas, artifacts, routes) but remains offline.
  - The two routes are no longer gated per environment in the API Gateway module.
    `moved` blocks keep existing `dev` and `pr-*` state in place; remove them after
    the next apply in those environments.
  - Their Lambda invoke permissions are now scoped with `source_arn` to this API's
    routes.
  - `staging-deploy.yml` and `prod-deploy.yml` check for and pass the two new
    artifacts. The staging deploy also validates the `cancelExpired` artifact and
    smoke-tests that unsigned requests are rejected.
  - No application code or public API changes.
- 47577a0: Refresh dependency locks. Direct npm updates include @aws-sdk/client-lambda,
  @aws-sdk/client-secrets-manager, @aws-sdk/client-ssm, @aws-sdk/client-sts,
  @smithy/core, @smithy/signature-v4, and @biomejs/biome; package-lock was
  regenerated to pick up the corresponding transitive updates across the AWS SDK,
  Smithy runtime, rollup platform binaries, and @babel/*. No range changes in
  package.json and no major version bumps. No public API changes; routine
  maintenance to keep the published package's dependencies current.
  
  @changesets/cli 2.31.1 → 3.0.0 was deferred to its own ticket — it requires
  moving changesets/action from v1 to v2 in the publish workflow. See
  docs/dependency-caveats.md.
- 911f2f2: - Reconcile stale processing transactions with Pay.gov before marking them failed, updating completed payments from Pay.gov and returning the correct payment status for recovered transactions.
- 2eb0e48: Dependency updates, including replacing `npm-run-all` with `npm-run-all2` and resolving vulnerabilities from transitive dependencies via selective override.
- bd6e24e: Block `POST /init` from minting a new checkout token when the `transactionReferenceId` has already been paid; previously a processed obligation could be re-initiated, allowing a customer to overpay.
  
  - Extend `idx_transactions_unique_active` to include `processed`, so the database enforces at most one paid attempt per `(client_name, transaction_reference_id)` and the guard holds under concurrency. The migration first retires any superseded non-terminal attempt (marking it failed with return code 5009) so pre-existing rows can satisfy the new constraint, and aborts with the full list if an obligation has more than one paid attempt, since a genuine duplicate payment needs reconciliation rather than a schema change.
  - Add an already-paid guard to `initPayment` returning HTTP 409, replacing the misleading "in-flight" message a `pending` attempt previously received. A settled attempt returns `ConflictError.ALREADY_PAID_MESSAGE`; one still clearing returns `ConflictError.PAYMENT_SETTLING_MESSAGE`, which notes that ACH can take 1-2 business days.
  - Distinguish a lost `createReceived` race from an already-paid obligation so overpayment attempts are no longer reported under the `persist_race` metric; adds the `already_paid` conflict reason.
  - Scope `TransactionModel.findInFlightByReferenceId` by `clientName` to match the unique index, and reuse `findPendingOrProcessedByReferenceId` in `claimForProcessing` instead of a duplicated inline query.
- 7fa551b: Fixed the prior-year weekly bounds used for dashboard year-over-year trends.
  `previousCourtPeriodBounds` closed the comparison week by adding the current
  week's elapsed milliseconds to that week's start, which preserves elapsed time
  rather than Court-local wall-clock time. When a daylight saving change fell
  inside one of the two compared weeks but not the other, the prior-year window
  ended exactly an hour off — either direction, depending on which week held the
  change — so `getRevenueSummary` and `getTransactionLog` reported weekly trends
  against a window that did not match the current one. The week now closes on the
  Court-local weekday and time of day, matching how the `day`, `month`, `quarter`,
  and `fiscalYear` periods already behaved. Only the `week` period changes, and
  only for weeks where a transition is in play.
  
  Gave `zonedDateTimeToUtc` a defined policy for local times that never occurred.
  The clocks jump 02:00 to 03:00 each spring, so a request for a time inside that
  hour has no matching instant; the function resolved it to an hour *before* the
  one asked for. It now advances past the transition instead, so a period end is
  never pulled back before the time it was asked for. This reaches every period
  end through `shiftCourtYear`, so the five periods agree. Times that really
  occurred are unaffected, as is the ambiguous hour repeated each fall. Note that
  the two windows still end on different Court clock readings inside that gap —
  no instant carries the requested reading — but the resolved end now sits the
  same elapsed distance into its period as the current one.
- ef79e48: Refresh npm dependencies. Direct updates: @ustaxcourt/ustc-pay-gov-test-server (0.3.0 → 0.4.0, the one `package.json` range change), @aws-sdk/client-lambda, @aws-sdk/client-secrets-manager, @aws-sdk/client-ssm and @aws-sdk/client-sts (3.1139.0 → 3.1147.0), @smithy/core, @smithy/signature-v4, @biomejs/biome, @playwright/test, @types/aws-lambda, @types/node (24.x), dotenv, fast-xml-parser, js-yaml, pg, pino, pino-pretty and ts-jest. The rest are within existing `package.json` ranges. The lockfile was regenerated to pick up the corresponding transitive updates. No major version bumps.
  
  Remove the `npm-run-all2` and `nodemon` dependencies, along with the `dev` and `dev:start` scripts and the unreferenced `runIntegration.sh`. `npm run dev` rebuilt and ran `node .`, which loads the package entry (exports only) and never started the Express server; use `npm run start:all` or `npm run start:dev-server` instead. `prepack` now chains `npm run` commands with `&&`. Dropping `nodemon` (also via the test server 0.4.0 upgrade) clears the `braces` advisory from the production dependency tree. No public API changes.
  
  Stop sending a bearer token to the Pay.gov test server when running locally, following `@ustaxcourt/ustc-pay-gov-test-server@0.4.0`, which skips its token check when `APP_ENV=local`.
  
  - `getPayGovAuthHeaders` now only fetches and sends the token when `APP_ENV=dev`.
  - `start-pay-gov-test-server` no longer passes `ACCESS_TOKEN` and forces `APP_ENV=local` for the child process.
  - Remove `PAY_GOV_DEV_SERVER_TOKEN_SECRET_ID` and `PAY_GOV_TEST_SERVER_ACCESS_TOKEN` from `.env.example`, the `ustc-payment-portal` bin, the Dependabot validation workflow, and `running-locally.md`.
- 92a76bb: Update runtime dependencies: @aws-sdk/client-secrets-manager,
  @aws-sdk/client-ssm, and @aws-sdk/client-sts to 3.1094.0. No public API changes;
  routine maintenance to keep the published package's dependencies current.
- 1007e11: Refresh dependency locks across the package and Terraform modules. Direct npm
  updates include @aws-sdk/client-lambda, @aws-sdk/client-secrets-manager,
  @aws-sdk/client-ssm, @aws-sdk/client-sts, @biomejs/biome, @playwright/test,
  esbuild, js-yaml, pg, and tsx; package-lock was regenerated to
  pick up the corresponding transitive updates. Terraform lockfiles were also
  refreshed to move the hashicorp/aws provider from 6.56.0 to 6.58.0.
- 50f3bdd: Return HTTP 410 Gone from `POST /process` when a Pay.gov payment token has exceeded its 3-hour TTL, directing the client to retry `POST /init` with the same `transactionReferenceId` to mint a fresh token.
  
  - Add a token-age check to `TransactionModel.claimForProcessing` (`MAX_TOKEN_AGE_MS`, now shared via `src/config/constants.ts` and also used by `initPayment`), applied uniformly to both an unclaimed `initiated` token and a reclaimed stale `processing` token — but never to an actively in-flight `processing` claim, which still returns 409 Conflict.
  - Document the new 410 cause on `POST /process` in the OpenAPI spec.
- e918a44: - Removed npm `overrides` entries that are no longer needed: `read-yaml-file` (orphaned — nothing in the dependency tree requires it), the six `@opentelemetry/exporter-*` pins (the vulnerable pinner, `artillery-plugin-publish-metrics`, is no longer in the tree; `artillery` now declares a safe range directly), and `ejs`/`glob` (their parent packages, `@oclif/core` and `jest`, now declare safe ranges directly). No functional or runtime change — `npm audit` remains clean.
  - General minor and patch updates from running `npm update`.
  - GHSA-8cw4-87c7-c6xx — csv-parse@<7.0.2 (moderate) vulnerability accepted for now in `dependency-caveats.md`, we don't currently use the CSV payload file feature of Artillery (the parent package that uses csv-parse).
  - `Changelogs` schema update to `v4.0.0`.
  - Bumps `@ustaxcourt/ustc-pay-gov-test-server` to `0.3.0`.
- d76eb25: Routine dependency maintenance:
  
  - Updated npm dependencies and lockfiles.
  - Refreshed Terraform provider lockfiles.
  - Updated Biome schema configuration.
  - Updated security advisory documentation and accepted vulnerability tracking.
- 7ee0873: Upgrade `objection` from 3.1.5 to 4.4.3 (PAY-506).
  
  - objection 4 is ESM-only. The package build now bundles it, along with the
    also ESM-only `node-fetch`, into `dist/`. Consumers whose Jest tests import
    this package no longer fail with "Must use import to load ES Module".
  - No public API or type changes. ORM behavior, including `claimForProcessing`,
    is pinned by a new `TransactionModel` integration test that passes unedited on
    both versions.
  - See `docs/dependency-caveats.md` for the fork review and the Jest, Lambda,
    and tsup workarounds.
- 27eb899: Scheduled update for NPM and Terraform dependencies - Week of 2026-10-19
  
  - Bump runtime dependencies to their latest minor/patch versions:
    `dotenv` 18.0.9 and `@aws-sdk/*` 3.1156.0.
  - Upgrade `tsup` to 9.0.0 and drop the `tsup` → `esbuild` override, which
    9.0.0 no longer needs. Published JS output is unchanged.
  - Pin `.nvmrc` to Node 24.22.1 for the October Node.js security release.
    `engines.node` stays `>=24.20.0 <25.0.0`.
  - Move the deployed Lambdas from `nodejs22.x` to `nodejs24.x`, with the
    esbuild bundle targeting `node24`.
  - Move the Terraform CLI to `~> 1.17.0` (all roots, modules and CI) and
    refresh the provider lockfiles to `hashicorp/aws` 6.70.0.
- 59469e4: Update runtime dependencies: knex 3.2.10 → 3.3.0, @aws-sdk/client-secrets-manager
  and @aws-sdk/client-sts to 3.1084.0, tsx 4.22.4 → 4.23.0. No public API changes;
  routine maintenance to keep the published package's dependencies current.
- 3088595: Update package metadata dependencies and regenerate the npm lockfile.
  
  - Bump the AWS SDK packages used by the app and Lambda tooling: `@aws-sdk/client-secrets-manager`, `@aws-sdk/client-ssm`, `@aws-sdk/client-sts`, and `@aws-sdk/client-lambda`.
  - Refresh supporting tooling dependencies, including `@biomejs/biome` and `js-yaml`, and capture the resulting transitive updates in `package-lock.json`.
  - Bump to `changesets/action@v2` to account for updating the `@changesets/cli` package from `v2` to `v3` in a previous update branch. Updated documentation to account for the changeset update.
- 6fbdcaa: Fix the `/health` deploy gate, which has failed on every real Dev deploy since it was introduced, blocking auto-tagging and promotion to Staging.
  
  - `secrets` check no longer requires an mTLS agent in environments that don't use one. Dev's `SOAP_URL` points at the mock `ustc-pay-gov-test-server`, which authenticates via a bearer token instead of a client cert, so the requirement is now gated by an explicit allowlist of mTLS-optional environments (`dev`, `local`); Stg, Prod, and any unrecognized `APP_ENV` still fail closed and require a working mTLS agent.
  - `payGov` check now sends the same bearer auth headers the mock test server requires on every request, including the WSDL fetch; previously it sent none, so the probe always got rejected in Dev.
  - Extracted the Pay.gov bearer-token header logic into a shared `getPayGovAuthHeaders` helper, replacing three near-duplicate copies across `appContext.ts`'s `postHttpRequest`, `testCert.ts`, and the healthCheck's WSDL probe.
- 0f091ce: Update dependency range: @asteasolutions/zod-to-openapi ^8.5.0 → ^9.0.0 and move
  the generated OpenAPI spec from 3.1.0 to 3.2.0 (switches to the new
  OpenApiGeneratorV32; the only change to the spec is the declared `openapi`
  version — schema output is otherwise identical). Refreshed in-range patch
  resolutions for @aws-sdk/*, fast-xml-parser, and tsx (no range changes).
- 5f61386: Serialize concurrent `POST /process` requests for the same checkout token so only one Pay.gov SOAP call proceeds; duplicate in-flight requests receive HTTP 409 Conflict.
  
  - Add transient `processing` transaction status and extend `idx_transactions_unique_active` to treat it as in-flight.
  - Add `TransactionModel.claimForProcessing` (row lock + atomic claim) and wire it into `processPayment`.
  - Document 409 on `POST /process` in OpenAPI; add unit, handler, and integration concurrency tests.
  - Fix local Pay.gov test server startup to use `PAY_GOV_TEST_SERVER_ACCESS_TOKEN` so it matches `PAY_GOV_DEV_SERVER_TOKEN_SECRET_ID`.

## 1.0.1

### Patch Changes

- 719270e: Update dependencies to address security vulnerabilities and update the Pay.gov test server to reduce intermittent test failures.
- a2cf4b7: Upgrade TypeScript to v6.0.3 and update compiler configuration for TypeScript 6 deprecations.

  Remove the deprecated unused `baseUrl` and catch-all `paths` settings, and add `ignoreDeprecations: "6.0"` to preserve the current `moduleResolution: "node"` behavior while acknowledging the TypeScript 6 warning ahead of a future TypeScript 7 migration.

  Update `tsconfig.json` and `tsconfig.test-types.json` to target ES2022.

## 1.0.0

### Major Changes

- fe27c84: 1.0.0 — First-class dev dependency release

  - **CLI entrypoint**: `npx payment-portal start` brings up the full local stack (Payment Portal API + Pay.gov Test Server + Postgres) with zero configuration required.
  - **Pay.gov Test Server** (`@ustaxcourt/ustc-pay-gov-test-server`) promoted from devDependency to dependency — consumers no longer need to install it separately.
  - **Zero-config defaults**: No `.env` required. All ports have documented defaults (API 8080, Pay.gov 3366, DB 5433). Override via `.env.payment-portal` in the consumer's project root.
  - **Clean database on every start**: The CLI performs a full schema reset (`DROP SCHEMA public CASCADE`) followed by `knex migrate:latest` and `knex seed:run` before the API accepts requests. No leftover transactions between sessions.
  - **TypeScript-native migrations and seeds** ship as `.ts` source in `db/` — run via `tsx` (bundled as a dependency). No pre-compilation step; consumers are assumed to be TypeScript projects.
  - **Public type exports**: `InitPaymentRequest`, `InitPaymentResponse`, `ProcessPaymentRequest`, `ProcessPaymentResponse`, `GetDetailsPathParams`, `GetDetailsResponse` exported from the package root for downstream TypeScript consumers.
  - **Breaking change**: The package now targets consumers who run it as a dev dependency. The `start:all` npm script no longer loads `.env` by default when invoked through the CLI; use `.env.payment-portal` instead.

### Minor Changes

- 9e76e35: ## What Changed?

  ### Database / Migrations

  Single migration (`20260515000001_add_fee_versioning.ts`) covers both schema changes:

  - **`fees` table**: added `fee_key varchar(100) NOT NULL` (backfilled as `fee_key = fee_id`) and `activation_date timestamptz NOT NULL` (backfilled as `activation_date = created_at`). Added `idx_fees_fee_key` index and a `UNIQUE(fee_key, activation_date)` constraint preventing two versions of the same key from sharing an activation timestamp.
  - **`transactions` table**: dropped `transaction_amount` column and its `transactions_transaction_amount_nonneg` CHECK constraint. Historical records are unaffected — the charge amount is now always derivable from `transactions.fee_id → fees.amount`.

  `FeesModel` gains `feeKey` and `activationDate` model properties and a new `getActiveFeeByKey(feeKey)` method, which selects the most recent version with `activation_date <= NOW() ORDER BY activation_date DESC LIMIT 1`.

  ### Seeding

  - `db/seeds/data/fees.ts` (`FeesRow` type + data): both fee rows now include `fee_key` (= `fee_id`) and `activation_date`.
  - `db/seeds/data/transactions.ts`: removed `transaction_amount` from `TransactionRow` type and the insert payload; `feesList` query no longer selects `amount`.

  ### Fee Versioning — initPayment / processPayment / getDetails

  - `initPayment` resolves the fee via `FeesModel.getActiveFeeByKey(fee)` and stores the version-specific `fee.feeId` FK on the transaction. `transactionAmount` is still calculated for the Pay.gov SOAP request but is no longer persisted.
  - `processPayment` and `getDetails` previously called `authorizeClient(client, transaction.feeId)` — incorrect after versioning because `transaction.feeId` is version-specific but `allowedFeeKeys` contains the stable key. Both now load the fee via `getFeeById(transaction.feeId)` **before** the auth check and pass `fee.feeKey` to `authorizeClient`.

  ### API / Shared Schema

  - `initPayment` request field renamed `feeId` → `fee` — **breaking change for callers**.
  - `FeeId.schema.ts` → `FeeKey.schema.ts`; exports renamed `FeeIdSchema`/`FeeId` → `FeeKeySchema`/`FeeKey`; OpenAPI `$ref` changes from `#/components/schemas/FeeId` to `#/components/schemas/FeeKey`.
  - `ClientPermission.allowedFeeIds` → `allowedFeeKeys` — **breaking change for Secrets Manager config**.
  - Dashboard `transactionAmount` response field is unchanged for consumers. It is now sourced from `f.amount as transactionAmount` via the fee JOIN rather than the dropped column. The join alias was renamed from the intermediate `feeAmount` to `transactionAmount` directly, so `TransactionModel` gains a `transactionAmount?: number` property (replacing `feeAmount?: number`) and the explicit `transactionAmount: row.feeAmount` mapping previously required in `getRecentTransactions` and `getTransactionsByStatus` is removed — the spread of the model row now includes `transactionAmount` without transformation. `TransactionModel.$parseDatabaseJson` re-applies `Number()` to handle Postgres returning decimals as strings.

  ### Client Permissions

  `permissionsClient.ts` parse loop coerces `allowedFeeIds` → `allowedFeeKeys` for secrets that haven't been migrated yet. This allows existing Secrets Manager entries to continue working after deploy without a coordinated pre-deploy update.

  ***

  ## Testing

  - All unit test files updated for renamed fields (`feeId` → `fee`, `allowedFeeIds` → `allowedFeeKeys`).
  - `permissionsClient.test.ts`: new test verifies the `allowedFeeIds` → `allowedFeeKeys` coercion path produces a `ClientPermission` with `allowedFeeKeys` set and no `allowedFeeIds` residue.
  - Integration tests (`initPayment.test.ts`, `processPayment.test.ts`, `transaction.test.ts`, `sigv4Smoke.test.ts`): request bodies updated from `feeId` to `fee`.
  - `migration.test.ts`: comment on `transactionAmount` assertion updated to note it is now sourced from the fee join.
  - `TransactionModel.test.ts`: `$parseDatabaseJson` tests updated from `feeAmount` → `transactionAmount`; fixture fields in `getRecentTransactions.test.ts` and `getTransactionsByStatus.test.ts` updated to match.

- ec8bc86: PAY-308: add one-command local startup for the full stack (Pay.gov test server + Postgres + portal API), with port-conflict preflight and a smoke check.

  - New `npm run start:all` brings up `docker compose` (waiting for Postgres to be healthy), then the Pay.gov test server, then the portal — and stops the docker stack on shutdown.
  - New `npm run start:server:autokill` does the same but auto-frees the configured ports first (prompts the user otherwise).
  - New `npm run start:portal` brings up docker + portal only (skips the Pay.gov test server) for portal-only iteration.
  - New `npm run check:local-flow` runs an end-to-end `/init` → `/pay` smoke test against the local stack and verifies `/pay` returns the expected mock payment HTML (the mock holds the token server-side rather than echoing it).
  - Local startup ports are configurable via `.env`: `API_PORT`, `DB_PORT`, `PAY_GOV_TEST_SERVER_PORT`. Defaults are `8080`, `5433`, `3366`.
  - `src/devServer.ts` now binds to `API_PORT`; `docker-compose.yml` Postgres host port now uses `DB_PORT`.
  - `running-locally.md` is reorganized into explicit "Setting up" and "Running" sections per the acceptance criteria.

### Patch Changes

- 9b0916e: PAY-257: Separate `NODE_ENV` (Node runtime) from `APP_ENV` (deployment topology).

  `NODE_ENV` is restricted to `development | production | test`. A new `APP_ENV` variable (`local | dev | stg | prod | test`) drives all deployment-topology branching in our code, read via the typed accessor in `src/config/appEnv.ts` (`getAppEnv()`, `isLocal()`, `isDeployed()`). TypeScript now rejects any string equality between `NODE_ENV` and disallowed values like `"local"` or `"staging"`.

  Notable behavior change: stg Lambdas now run with `NODE_ENV=production` (previously `staging`) so they behave like prod at the Node-runtime layer (no verbose Express errors, no dev-only middleware). The deployment-topology distinction is carried by `APP_ENV=stg`.

  Deployment: all deployed Lambdas now require `APP_ENV` in their environment block — Terraform updates in this PR provide it for dev/stg/prod. Local developers must update their `.env` files: `NODE_ENV="local"` is no longer valid; use `NODE_ENV="development"` + `APP_ENV="local"`.

  See [ADR 0007](docs/architecture/decisions/0007-app-env-vs-node-env.md) for full rationale.

- 1ff3bed: PAY-324: Adopt Biome as the linter and remove deprecated TSLint.

  TSLint (deprecated since 2019) is removed entirely — the `tslint` dependency and `tslint.json` are gone. Biome now performs linting via `biome.json` (recommended ruleset; formatter disabled — formatting is deferred to PAY-319) and respects `.gitignore` through its VCS integration.

  Linting runs in warning-only mode for now: pre-existing violations surface as warnings rather than build-breaking errors, so adoption isn't blocked on the existing backlog (to be addressed in follow-up tickets). CI runs `lint:ci` (`biome lint --reporter=github`) so warnings render as inline PR annotations.

  The type-aware `noFloatingPromises` rule is enabled (as a warning) to guard against unhandled async failures — relevant for a Pay.gov/Lambda service. The current codebase has zero violations; the rule prevents regressions going forward.

  Tooling only — no runtime or public API changes.

  See [ADR 0008](docs/architecture/decisions/0008-Linting-And-Formatting-Decision.md).

- d6d8af6: Updates transaction integration test to cover success/fail/pending outcomes across plastic_card, ach, and paypal.
- 7adbff8: PAY-310: `GetRequestRequest` now branches on the SOAP envelope before parsing.
  A success envelope is Zod-validated against `PayGovGetDetailsResponseSchema`
  (throws `ZodError` on contract drift); any other envelope shape is routed
  through `handleFault` and throws `FailedTransactionError` carrying Pay.gov's
  `return_code` / `return_detail` for on-call diagnosis. Behavior at the public
  API is unchanged — `getDetails` continues to coerce all entity-layer failures
  to `PayGovError(500)` per PAY-306. Internal-only refactor: the duplicate
  `TransactionDetails` type was removed in favor of the schema-inferred
  `PayGovGetDetailsTransaction`.
- fecf4ef: Converts console logs and errors in initPayment to Pino log statements per PAY-249, and updates `safeUpdateToFailed()` to log a pino error if the DB update fails.
- 261294f: ## What Changed?

  ### `processPayment` Error Handling

  Refactored `processPayment.ts` to split the original single `try/catch` into two sequential blocks, making the failure mode unambiguous:

  - **First `try`** wraps `req.makeSoapRequest`. On failure:
    - `FailedTransactionError` — existing path preserved: `updateToFailed` with Pay.gov's code/detail, return `paymentStatus: "failed"`.
    - `ZodError` — Pay.gov returned a body that failed schema validation: `safeUpdateToFailed` + throw `PayGovError` (504). Previously this reached `handleError`'s `ZodError → 400` branch, incorrectly blaming the client.
    - Anything else (network, parse, etc.) — `safeUpdateToFailed` + throw `PayGovError` (504) with a retry-encouraging message.
  - **Second `try`** wraps `TransactionModel.updateAfterPayGovResponse`. On failure: `safeUpdateToFailed` + throw `ServerError` (500), since the DB is our infrastructure, not Pay.gov's.

  Also reordered `ZodError` and `PayGovError` branches in `handleError.ts` so that Pay.gov-originated `PayGovError`s are matched before the generic `ZodError → 400` branch, preserving correct 400 behavior for request-body validation while ensuring Pay.gov faults yield 504.

  ### `safeUpdateToFailed` Utility (`src/utils/safeUpdateToFailed.ts`)

  **instead of writing a identical try-catch calling `updateToFailed`, anywhere we need to mark the row as failed just use `safeUpdateToFailed`.**
  Extracted a new shared helper that wraps `TransactionModel.updateToFailed`, logs any DB error from the recovery attempt, and returns `void`. This prevents a failure-in-recovery from masking the primary error thrown to the caller. The helper is now used in both `processPayment` and `initPayment`.

  ### `initPayment` Refactor

  Replaced two inline `.catch((dbErr) => console.error(...))` patterns (after `makeSoapRequest` failure and after `updateToInitiated` failure) with `await safeUpdateToFailed(...)`. Behavior is identical; the refactor ensures the recovery pattern is shared and consistent across use cases.

  ***

  ## Testing

  - **`src/utils/safeUpdateToFailed.test.ts`** (new): covers the happy path, swallowing of rejections without throwing, and logging of the `agencyTrackingId` + error on failure.
  - **`src/useCases/processPayment.test.ts`** (updated): added unit tests for ZodError from Pay.gov response validation, network failure from `makeSoapRequest`, and DB write failure in `updateAfterPayGovResponse`. Tests assert both the error type/code returned to the caller and that `updateToFailed` is called (or not called) as expected.

- b435d07: Ensure `handleError` logs with request context.

  - `handleError` now follows the shared use case convention by accepting `AppContext` as the first parameter, and includes `statusCode` in structured log fields.
  - Error severity behavior is preserved: 4xx responses log at `warn`, 5xx responses log at `error`.
  - Local dev server and Lambda handler now pass `AppContext` to `handleError`, so request context is available for logging.
  - For JSON parse failures in the dev server, a minimal request context is created so invalid-body errors still log with method/path context.

- 014abbd: PAY-271: PR environment RDS isolation — each PR gets its own database for integration testing
- e54887e: - Updated FK constraint for `fee_id` as NOT VALID so Postgres skips the historical row check (fees table is empty at migration time; 01_reference_data seeds it after);

  - inlined known fee amounts in the transaction_amount backfill for the same reason.

  - Validate **POST** `/process` requests — tighten ProcessPaymentRequestSchema with `.strict()` (reject unknown fields) and `.min(1)` (reject empty token strings), matching the pattern already established for /init.
  - Standardize error responses — handleError now returns a consistent { message, errors } JSON envelope for all error types (Zod validation, InvalidRequestError, PayGovError, and generic 500s), replacing the previous mix of plain text and JSON
  - Extract shared parseAndValidate helper in `lambdaHandler.ts` — both initPaymentHandler and processPaymentHandler now use the same JSON-parse + Zod-validation pipeline with a discriminated union return type (ParseResult<T>) for proper type narrowing (eliminates non-null assertions)

  - Align OpenAPI docs — added `ValidationErrorResponseSchema` and `GatewayErrorSchema`; updated `/process` 400 response from text/plain to application/json and added 504 response using `GatewayErrorSchema` to match what the API actually returns; regenerated openapi.json and openapi.yaml

  - Comprehensive test coverage — unit tests cover missing body, empty body, malformed JSON, missing token, wrong type, empty token, too-short token, unknown fields (with unrecognized_keys assertion), PayGovError propagation, and generic 500; integration tests cover malformed JSON, missing token, and unknown fields against the deployed endpoint

- 39c35ba: PAY-219: initPayment returns Pay.gov token and computed redirect URL with 504/500 error handling
- da3f1aa: #### `initPayment` Use Case

  - Replaced the blanket `ConflictError` throw for duplicate `transactionReferenceId` with a two-path check keyed on `lastUpdatedAt`:
    - **Token < 3 hours old** (`MAX_TOKEN_AGE_MS = 10_800_000`): returns the existing `paygovToken` and reconstructed `paymentRedirect` URL without touching Pay.gov.
    - **Token ≥ 3 hours old**: calls `TransactionModel.updateToFailed(agencyTrackingId, 5009, "Existing token expired")` on the stale record, then falls through to the normal Pay.gov token-request path.

  ### `TransactionModel.findInFlightByReferenceId`

  - Narrowed the status filter from `['received', 'initiated', 'pending']` to `['initiated']` — only `initiated` records have a Pay.gov token worth reusing.
  - Fixed a Knex bug introduced in that same commit: the value passed to `.whereIn` was the bare string `'initiated'` (which Knex iterates as individual characters), not the array `['initiated']`.

  ### Tests

  - **Unit** (`src/useCases/initPayment.test.ts`): replaced the old `it.each` ConflictError assertion with two focused cases — fresh-token reuse (asserts `createReceived` and `updateToFailed` are not called) and expired-token eviction (asserts `updateToFailed` fires with code 5009 and a new token is returned).
  - **Integration** (`src/test/integration/initPayment.test.ts`): added two cases — calling `/init` twice with the same `transactionReferenceId` returns identical token/redirect on the second call; calling with two distinct IDs returns two different tokens. Minor field-name sync with PAY-290 in the existing happy-path test.

- 4f35f7a: Adds running-locally markdown, minor version updates for package.json
- 434fec2: PAY-270: Remove unused environment variables (`SUBDOMAIN`, `TCS_APP_ID`, `CERT_PASSPHRASE`) from `.env.example` and the README. Reframe the README to clarify that `.env` is for local development only — deployed environments get their configuration from Terraform (see [ADR 0007](docs/architecture/decisions/0007-app-env-vs-node-env.md)).

  Drops the README's env-var table in favor of `.env.example` as the single source of truth for which variables exist; explanations for the conceptual env-layer flags (`APP_ENV`, `NODE_ENV`, `LOCAL_DEV`, `LOG_LEVEL`) move into README prose, and inline comments are added to `.env.example` for variables whose purpose isn't obvious from the name.

  Also drops the dead `CERT_PASSPHRASE` field from the `ProcessEnv` type declaration in `src/types/environment.d.ts` and renames two misleading tests in `src/appContext.test.ts` (their names referenced `CERT_PASSPHRASE` but the actual code gate is `PRIVATE_KEY_SECRET_ID` + `CERTIFICATE_SECRET_ID`).

  Note: the per-fee `tcsAppId` (camelCase) DB field used in ~20 files is unrelated to the removed `TCS_APP_ID` env var and is unaffected. The `CERT_PASSPHRASE_SECRET_ID` variable that drives stg/prod mTLS via AWS Secrets Manager is also unaffected.

- 5f043c1: ### `POST /process` Guards

  Two new checks are evaluated after the existing authorization check in `processPayment.ts`, before the Pay.gov SOAP call is made:

  1. **Sibling check** — `TransactionModel.findPendingOrProcessedByReferenceId` queries for any other transaction row sharing the same `transactionReferenceId` with a `transactionStatus` of `"pending"` or `"processed"`. If found, throws `GoneError` with a message directing the client to use `getDetails`.
  2. **Status check** — if no sibling exists but the current transaction's `transactionStatus` is not `"initiated"`, throws `GoneError` with a simpler "token is no longer valid" message.

  Both guards are future-proofed: they become fully operational once the DB-write-after-process story lands and begins updating `transactionStatus` away from `"initiated"`.

  ### Errors / HTTP Status Codes

  - Added `src/errors/gone.ts` — `GoneError` class with `statusCode: 410`, following the same pattern as `ForbiddenError` and `NotFoundError`.
  - `handleError.ts` requires no changes — the existing `statusCode < 500` branch handles 410 generically.

  ### `TransactionStatus` Schema Consolidation

  **This is out of scope of 224, but doing it makes checking transactions to see if they are processed cleaner.**

  - `TransactionStatusSchema` (`src/schemas/TransactionStatus.schema.ts`) now uses lowercase values: `"received" | "initiated" | "processed" | "failed" | "pending"`.
  - `"processed"` replaces `"success"` to avoid confusion with `PaymentStatus` (`"success" | "failed" | "pending"`). Pay.gov's `"Success"` and `"Settled"` responses are translated to `"processed"` in `parseTransactionStatus`.
  - `DashboardTransactionStatusSchema` is removed from `TransactionDashboard.schema.ts`. `TransactionStatusSchema` is now used directly — including in `DashboardTransactionSchema.transactionStatus` and `TransactionModel`'s `TransactionStatus` type alias.
  - All DB write methods in `TransactionModel` (`createReceived`, `updateToInitiated`, `updateToFailed`) updated to use the canonical lowercase values.
  - `initPayment.ts` updated accordingly (`"received"` on create).

  ### API / Shared Schema

  - `GoneErrorSchema` added to `src/schemas/Error.schema.ts` and registered in `src/openapi/registry.ts`.
  - `POST /process` OpenAPI spec gains a `410` response entry.
  - `TransactionStatusSchema` example updated from `"Success"` to `"processed"`.

  ***

  ## Testing

  - `src/errors/gone.test.ts` — new unit tests for `GoneError` (custom message + default message).
  - `src/useCases/processPayment.test.ts` — three new tests covering: sibling in `pending` state, sibling in `processed` state, and current transaction not in `initiated` state. `beforeEach` mock updated to include `transactionStatus: "initiated"` so all existing happy-path tests continue to pass.
  - `src/lambdaHandler.test.ts` — new handler-level 410 test.
  - `src/useCases/parseTransactionStatus.test.ts` — assertions updated to lowercase (`"processed"`, `"failed"`, `"pending"`).
  - All other affected test files updated to use lowercase `TransactionStatus` values.

  ## Out of Scope / Follow-up Tickets

  - The sibling and status guards are no-ops until `processPayment` writes its outcome back to the DB — **PAY-226** (or equivalent write-after-process story)

- 54fe561: ### processPayment
  **updated to return transaction array returned from DB for both the success and fail cases**

  - `toTransactionSummary()` was removed from `getDetails.ts`, and placed in its own util file so we can use it for both `processPayment.ts` and `getDetails.ts`. See `src/utils/toTransactionRecordSummary.ts`.
  - Calls `findByReferenceId` after updating the DB (both on success and on `FailedTransactionError`) and returns the full `transactions` array alongside `paymentStatus`

  #### toTransactionSummary

  - Parameters were updated to pull transactionStatus from row, instead of a separate parameter.

  ### Seeding

  `generateTransactions` gained a `multiAttemptGroups` parameter. Each group produces a set of rows sharing `transactionReferenceId`, `feeId`, `clientName`, and base timestamp, with attempts spaced 20–60 minutes apart to reflect the 3-hour Pay.gov token window. `02_dummy_data.ts` seeds 10 groups of `['failed', 'success']` to populate the dev/CI environment with realistic multi-attempt data.

  ### Database

  `20260424164039_remove_idx_transactions_client_ref.ts`: The down function no longer restores the original full UNIQUE constraint on (client_name, transaction_reference_id). Once multi-attempt transactions exist it can never be safely re-added.

  ***

  ## Testing

  - `processPayment.test.ts` unit test was updated to mock `findByReferenceId` with representative row fixtures for each outcome: processed, failed, pending, and fault. `returnCode` was added to the mock failed row.
  - `processPayment.test.ts` integration test was refactored to test transactions with multiple attempts (separate case for succeeding on the second attempt to pay, and a case for failing on the first and second try.)

- a096a51: PAY-309: InitPayment now validates the Pay.gov `startOnlineCollection` response with a Zod schema and handles `S:Fault` envelopes via a dedicated `handleFault`, so malformed payloads and vendor faults fail fast with diagnostic logging instead of silently corrupting the transaction record.
- d09c026: PAY-260: Persist Pay.gov response fields to the DB when getDetails polls pending transactions.
- d09c026: ### `GET /details/{transactionReferenceId}` — request validation, lookup, and DB-as-cache refresh

  The endpoint now matches its OpenAPI contract: keyed on `transactionReferenceId` (UUIDv4) instead of `payGovTrackingId`, returning the published `{paymentStatus, transactions[]}` response shape. When the obligation is already resolved (`success`/`failed`), Pay.gov is not called — the DB is authoritative.

  #### Behavior changes

  - **Path parameter is now `transactionReferenceId`** (UUIDv4). Previously the handler read `payGovTrackingId`.
  - **Lookup uses `TransactionModel.findByReferenceId`** — a new finder ordered by `createdAt asc`, returning all rows for a given `transactionReferenceId`.
  - **Response shape now matches `GetDetailsResponseSchema`** — `{paymentStatus, transactions: TransactionRecordSummary[]}` instead of the previous flat `{trackingId, transactionStatus}`.
  - **DB-as-cache short-circuit:** the obligation's `paymentStatus` is derived from the cached DB rows first. If it's `success` or `failed`, the response is built from cached data and Pay.gov is not contacted.
  - **Pay.gov SOAP refresh** is now scoped to the `pending` path only, and within that path only fires for rows with a `paygovTrackingId` AND a non-terminal `transactionStatus`. SOAP failures for a single attempt are caught and logged; the cached status for that row is returned so one bad attempt doesn't poison sibling responses.
  - **Single fee lookup per request** — per Fee-invariance (all attempts under a `transactionReferenceId` share the same `feeId`), `FeesModel.getFeeById` is called once using `rows[0].feeId`.
  - **Refresh produces new objects** rather than mutating `TransactionModel` instances — keeps DB rows immutable for any downstream reader.

  #### Errors / HTTP Status Codes

  | Case                                                     | Status | Error class           | Message                                                                                 |
  | -------------------------------------------------------- | ------ | --------------------- | --------------------------------------------------------------------------------------- |
  | Path param missing or not a UUID                         | 400    | `InvalidRequestError` | `"Transaction Reference Id was invalid"`                                                |
  | `transactionReferenceId` valid but no transaction exists | 404    | `NotFoundError`       | `"Transaction Reference Id was not found"`                                              |
  | Fee row missing OR `tcsAppId` missing on fee             | 500    | `ServerError`         | (server-side data corruption — diagnostic logged to CloudWatch, not leaked in response) |

  `getDetails` does not authorize by `clientName`: UUIDv4 collision across clients is infeasible (~1 in 5×10³⁶), so the lookup keyed on `transactionReferenceId` alone is sufficient.

  All routed by the existing `handleError` `statusCode < 500` branch — no `handleError` changes needed.

  ### `POST /init` — TOCTOU-safe duplicate prevention

  Two-layer protection against concurrent `initPayment` calls for the same `(clientName, transactionReferenceId)`:

  - **App-level** (fast path, common case): pre-create check via new `TransactionModel.findInitiatedByReferenceId` → `ConflictError` (409).
  - **DB-level** (race path): a new partial unique index `idx_transactions_unique_active` rejects concurrent `createReceived` inserts. A new `isUniqueViolation` helper in `src/db/pgErrors.ts` detects pg `SQLSTATE 23505` and `initPayment` converts it to the same `ConflictError` so callers see a consistent 409 regardless of which layer caught the duplicate.

  #### New error class

  - `ConflictError` (`src/errors/conflict.ts`) — `statusCode: 409`. Same shape as the existing error classes, routed by `handleError` automatically.

  ### Database (PAY-294)

  New forward migration `db/migrations/20260424164039_remove_idx_transactions_client_ref.ts`:

  - **Removes** the full `(client_name, transaction_reference_id)` unique constraint. Multiple historical attempts for one obligation are now allowed (enables retries after a failure).
  - **Adds** a partial unique index `idx_transactions_unique_active ON (client_name, transaction_reference_id) WHERE transaction_status IN ('received', 'initiated', 'pending')`. Caps at most one in-flight attempt per obligation while leaving terminal/historical rows unbounded — covers every non-terminal status so the partial index and the app-level pre-check stay aligned.
  - **Keeps** a regular composite index on `(client_name, transaction_reference_id)` for query performance.
  - Idempotent (`DROP CONSTRAINT IF EXISTS` + `CREATE INDEX IF NOT EXISTS`) so it runs cleanly against any environment.

  New finders on `TransactionModel`:

  - `findByReferenceId(refId)` — used by `getDetails` to fetch all attempts for an obligation.
  - `findInFlightByReferenceId(refId)` — used by `initPayment` as the app-level pre-check; matches the same `('received', 'initiated', 'pending')` set as the partial unique index.

  ### API / Shared Schema

  - New `GetDetailsPathParamsSchema` (UUIDv4, strict) and `ConflictErrorSchema`, both registered in `src/openapi/registry.ts`.
  - `/details/{transactionReferenceId}` references `GetDetailsPathParamsSchema` for the path param (was an inline `z.string()`), gains a `404` response, and updates `400`/`403` descriptions for the new validation/auth semantics.
  - `/init` gains a `409` response for the new conflict path.
  - `derivePaymentStatus` made generic — accepts any array of objects with a `transactionStatus` field. New companion `derivePaymentStatusFromSingleTransaction(status)` for callers evaluating a single status (`processPayment` adopts this).
  - Regenerated `docs/openapi.json` and `docs/openapi.yaml`.

  ### Infrastructure

  - `terraform/modules/api-gateway/main.tf`: path part renamed to `{transactionReferenceId}`. Added all path resource IDs to `aws_api_gateway_deployment.deployment.triggers` so future path-part changes force a fresh stage snapshot — without this, the stage kept serving stale routing despite the resource being updated.
  - `src/devServer.ts` local route updated to match the deployed contract.

  ### Data

  - `db/seeds/data/transactions.ts` now generates `transaction_reference_id` as UUIDv4 (via `faker.string.uuid()`) instead of the legacy `TXN-REF-XXXXXXXXX` format. Required so locally seeded rows are queryable through the validated endpoint.

  ### Docs

  - New design doc `docs/architecture/proposals/getDetails-paygov-concurrency.md` capturing the remaining Pay.gov fan-out concern and the three options for resolution. Sequential refresh recommended.

  #### Testing

  - `src/db/TransactionModel.test.ts` — new tests for `findByReferenceId` (empty result, single match) and `findInitiatedByReferenceId`.
  - `src/useCases/getDetails.test.ts` — rewritten for the new contract. Covers `NotFoundError` (no rows), `ServerError` (misconfigured fee — both fail modes), terminal-status short-circuit (no SOAP call), non-terminal without `paygovTrackingId` (no SOAP call), non-terminal refresh with Pay.gov response, SOAP-failure-per-attempt handling, and multi-row aggregation.
  - `src/useCases/initPayment.test.ts` — new tests for both layers of the conflict guard: app-level pre-check returns 409, and DB-level pg `23505` violation converts to 409.
  - `src/lambdaHandler.test.ts` — `getDetailsHandler` tests updated for the new response shape + path param. Added 400 (invalid UUID, missing/undefined params) and 404 (`NotFoundError` propagation). Existing 403/`ForbiddenError`-propagation routing test is retained at the handler level even though `getDetails` no longer raises it.
  - `src/utils/derivePaymentStatus.test.ts` — added `derivePaymentStatusFromSingleTransaction` coverage.
  - `src/test/integration/getDetails.test.ts` — new integration test covering 400 on invalid UUID, 404 on not-found UUID, and reaching-Lambda smoke check.
  - `src/test/integration/transaction.test.ts` — end-to-end test now drives `/details` via `transactionReferenceId` and asserts the new response shape.
  - **257 unit tests passing**; integration tests verified against PR-197.

  ## Out of Scope / Follow-up

  - **Bound Pay.gov SOAP concurrency in `refreshPendingAttempts`** — `Promise.all` fan-out remains for `pending` obligations with N > 1 attempts. Sequential processing recommended in the new design doc. **PAY-###**
  - **Enforce Fee-invariance** at the `initPayment` or DB layer (currently convention, not enforced).
  - **Retry queue / async status reconciliation** — would replace the synchronous Pay.gov refresh entirely. Not planned in this work; mentioned for context.

- 4f73d70: Update dependencies for Pay.gov Test Server to address vulnerabilities
- 24b7c54: PAY-290: Make the integration test suite reproducible locally with parity to PR GitHub Actions.

  - `devServer.ts` now validates `/init` and `/process` request bodies against the same Zod schemas as the Lambda handler, returning the same 400 error shape (missing body, invalid JSON, validation error). Validation is centralized in a `parseRequestBody` helper that mirrors `lambdaHandler.ts`'s `parseAndValidate`.
  - The `init`, `process`, and `transaction` integration suites now run locally without SigV4: their `describeWithEnv` gate runs whenever `BASE_URL` is set, and they pick `fetch` vs `signedFetch` via `isLocal()` from `src/config/appEnv.ts` (`APP_ENV=local` locally, `APP_ENV=dev` in CI).
  - The `sigv4Smoke` suite is skipped locally — every block now gates on `describeWithCreds`, and the `test:integration:dev` script also passes `--testPathIgnorePatterns=sigv4Smoke.test.ts` as a belt-and-suspenders skip.
  - New `npm run test:integration:dev` script (`APP_ENV=local …`) and a "Running integration tests locally" section in `running-locally.md` document the local workflow end-to-end.
  - Drive-by fix: `migration.test.ts` schema-shape assertion picked `body.data[0]`, which is now a pending row (transactions left behind by PAY-291's expanded scenarios). Since `paymentMethod` is `.optional()` in `TransactionDashboard.schema.ts` and omitted from pending rows, the assertion failed against the deployed env. Now asserted against a non-pending row.

- 552779c: ## What Changed?

  ### GetDetails Use Case

  Previously, when the Pay.gov refresh inside `getDetails` failed for any of three reasons — schema validation (ZodError), SOAP/network error, or a DB write rejection — the failure was silently logged and stale data was returned to the client.

  `getDetails` is a read; a refresh failure means our source of truth is temporarily unreachable, not that the underlying transaction failed. The use case now:

  - **SOAP/Zod/parse failure on the refresh:** throw `PayGovError(500)` with a retry-encouraging message. The row's state is left untouched — it stays `pending` until Pay.gov is reachable and we can confirm a definitive status.
  - **DB failure on `updateAfterPayGovResponse`:** same — throw `PayGovError(500)`. We had a fresh Pay.gov status but couldn't persist it; the next call will re-fetch and re-persist.

  We deliberately do **not** call `updateToFailed` here: marking a `pending` row as `failed` because Pay.gov is briefly unreachable would conflate "we don't know" with "it failed," and a real success would become a false failure once Pay.gov came back online.

  ### GetDetailsRequest entity

  - Added Zod validation of the Pay.gov response shape against `PayGovGetDetailsResponseSchema`.
  - The previous bare `Error("Could not find any transaction details")` is replaced by schema rejection (empty `transactions` array fails `.nonempty()`).
  - `TransactionDetails.transaction_amount` corrected from `string` to `number` to match what the XML parser actually produces.
  - Removed the `console.log("getDetails api response", response)` debug line on the success path. The schema-failure path retains a structured `console.error` with the raw response for on-call diagnosis; the success-path log was untyped noise.

  ### PayGovError

  - `statusCode` is now an optional constructor argument (default `504`, preserving existing `initPayment` behavior). `getDetails` passes `500` per acceptance criteria.

  ### Schemas

  - New `PayGovGetDetailsResponse.schema.ts` (Pay.gov inbound SOAP response — distinct from the existing outbound `GetDetails.schema.ts`).
  - The schema validates only the two fields the use case actually consumes (`paygov_tracking_id`, `transaction_status`); `agency_tracking_id`, `transaction_amount`, and the date/payment_type fields are optional. The dev Pay.gov fake omits some of the strict-required fields the original schema specified, and we don't read those fields downstream anyway — the DB row already has them.

  ### Testing

  - `getDetails.test.ts` failure-path tests rewritten — they previously asserted the bug ("logs and continues"); they now assert the correct fail-fast contract, including the multi-row partial-write-then-throw case.
  - `GetDetailsRequest.test.ts` extended with ZodError cases and migrated to `jest.spyOn` + `restoreAllMocks`.
  - `payGovError.test.ts` and `handleError.test.ts` extended for the configurable statusCode.

- c09689e: ## What Changed?

  ### initPayment Use Case

  **SOAP Call Try-Catch**

  - Log a console error with details if marking the row as failed in the DB fails.
  - If the SOAP call fails, handle it in the `catch` statement by logging the details in a console error, and throw a `PayGovError` back to the user, encouraging a retry.

  **Mark as Initiated in DB Try-Catch**

  - Mark as failed in DB if marking as Initiated fails, and if marking it as `failed` fails, log a console error with details.
  - Log a console error with details if `updateToInitiated` fails, and throw a ServerError back to the user. (This is where the custom messaging in handleError for ServerErrors get used.)

  ### handleError

  - Added a specific error case for `ServerError` that allows us to give the client. a custom message for it in the response.

  ### Testing

  **InitPayment Unit Test Cases:**

  - `updates transaction to failed if SOAP request fails`
  - `still throws PayGovError if updateToFailed itself rejects when SOAP request fails`
  - `calls updateToFailed and throws ServerError when updateToInitiated fails`
  - `throws PayGovError when Pay.gov SOAP request fails with a network error`
  - `throws PayGovError with the generic retry message when Pay.gov returns an unparseable response (ZodError, handled by base case of catch)`

  **HandleError Unit Test Cases**

  - Unit tests updated to account for new `ServerError` case of `handleError.ts`

- 117a044: PAY-282: Fix deploy-to-dev by adding ssm:DescribeParameters IAM permission and fix SigV4 smoke test to use GET /test
- 04a7d8c: Dependency updates and audit fixes.

## 0.1.3

### Patch Changes

- 597abb4: align supported node engine range with ef-cms (Node 24.12)

## 0.1.2

### Patch Changes

- ee9199f: testing ci pipeline run

## 0.1.1

### Patch Changes

- a1dd736: Finalize npm publish setup: CI/Publish workflows, changesets init, build to dist"
