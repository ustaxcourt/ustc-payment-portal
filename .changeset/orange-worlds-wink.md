---
"@ustaxcourt/payment-portal": patch
---

Prevent stale processing transactions from being retried without Pay.gov reconciliation. Support transaction lookups using `agency_tracking_id` and atomically replace transactions when Pay.gov confirms they are safe to retry.
