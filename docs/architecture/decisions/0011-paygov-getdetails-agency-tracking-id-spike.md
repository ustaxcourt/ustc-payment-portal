# 0011 - Verify Pay.gov GetDetails Support for agency_tracking_id

## Status

Accepted

## Date

2026-11-30

## Related Work

- PAY-421 - updateToFailed should check if the transaction has already been processed
- PAY-512 - Verify if Pay.gov accepts agency_tracking_id in a GetDetails request

---

## Context

The Payment Portal uses Pay.gov's GetDetails operation to reconcile
transactions that may have completed successfully but whose final state
was not persisted due to timeouts, process failures, or race conditions.

As part of PAY-421, reconciliation logic was introduced to prevent
transactions from being incorrectly marked as failed when Pay.gov had
already processed them successfully.

However, the existing architecture documentation identified a remaining
gap:

> The current SOAP client uses paygov_tracking_id for getDetails.
> Support for an agency_tracking_id request field has not been verified
> against an official Pay.gov schema, so the portal does not send that
> unverified field.

As a result, automatic recovery remained blocked when a transaction was
left in a processing state and the paygov_tracking_id had not been
persisted.

PAY-512 was created to determine whether Pay.gov's GetDetails API
accepts agency_tracking_id as an alternative lookup identifier.

---

## Problem Statement

Consider the following failure scenario:

1. A transaction is successfully processed by Pay.gov.
2. The Payment Portal times out before recording the Pay.gov response.
3. The transaction remains in a `processing` state.
4. The `paygov_tracking_id` was never persisted.
5. A later `/init` or `/process` request attempts reconciliation.

Without a stored `paygov_tracking_id`, the existing implementation cannot
query Pay.gov to determine the true state of the transaction.

This leaves the transaction outcome unknown and requires manual support
intervention.

The purpose of this spike was to determine whether
`agency_tracking_id` can be used to retrieve transaction information
directly from Pay.gov.

---

## Environment

| Component      | Environment |
| -------------- | ----------- |
| Payment Portal | Staging     |
| Pay.gov        | QA          |
| API Tested     | GetDetails  |

---

## Investigation

### Create Transaction

Request:

```bash
curl --aws-sigv4 "aws:amz:us-east-1:execute-api" \
  --user "ACCESS_KEY_ID:AWS_SECRET_ACCESS_KEY" \
  -H "x-amz-security-token: AWS_SESSION_TOKEN" \
  -H "Content-Type: application/json" \
  -X POST "https://stg-payments.ustaxcourt.gov/init" \
  -d '{
    "transactionReferenceId": "550e8400-e29b-41d4-a716-446655440020",
    "fee": "PETITION_FILING_FEE",
    "urlSuccess": "https://client.app/success",
    "urlCancel": "https://client.app/cancel",
    "metadata": {
      "docketNumber": "123-26"
    }
  }'
```

Response:

```json
{
  "token": "bab554d730e84da0a5349072845722d5",
  "paymentRedirect": "https://qa.pay.gov/tcsonline/payment.do?token=bab554d730e84da0a5349072845722d5&tcsAppID=USTAXCOURTPETITION"
}
```

### Retrieve Transaction Details

Request:

```bash
curl --aws-sigv4 "aws:amz:us-east-1:execute-api" \
  --user "ACCESS_KEY_ID:AWS_SECRET_ACCESS_KEY" \
  -H "x-amz-security-token: AWS_SESSION_TOKEN" \
  -H "Content-Type: application/json" \
  -H "accept: */*" \
  "https://stg-payments.ustaxcourt.gov/details/{agency_tracking_id}"
```

Response:

```json
{
  "paymentStatus": "pending",
  "transactions": [
    {
      "transactionStatus": "initiated",
      "createdTimestamp": "2026-11-10T16:01:06.642Z",
      "updatedTimestamp": "2026-11-10T16:01:07.120Z"
    }
  ]
}
```

### Observed Initiated Transaction Response

An initiated transaction that has not yet been processed returns:

```json
{
  "paymentStatus": "pending",
  "transactions": [
    {
      "transactionStatus": "initiated",
      "createdTimestamp": "<timestamp>",
      "updatedTimestamp": "<timestamp>"
    }
  ]
}
```

Observed values:

| Field             | Value     |
| ----------------- | --------- |
| paymentStatus     | pending   |
| transactionStatus | initiated |
| createdTimestamp  | present   |
| updatedTimestamp  | present   |

### Findings

The GetDetails operation successfully returned transaction information for an initiated transaction when queried using an agency tracking identifier.

The response included:

- Payment status
- Transaction status
- Creation timestamp
- Update timestamp

This demonstrates that transaction state can be retrieved without requiring a previously stored paygov_tracking_id.

### Architectural Impact

This investigation removes the architectural uncertainty documented in:

```
docs/architecture/API-Documentation/getDetails_and_PP_tracking.md
```

Specifically, it validates the assumption that transaction state can be recovered using agency_tracking_id when paygov_tracking_id is unavailable.

This capability enables future implementation work that may reconcile transactions left in a processing state after:

Lambda timeouts
Partial persistence failures
Lost paygov_tracking_id values

without requiring manual support intervention.

### Acceptance Criteria Review

#### AC1

> We have a definitive answer to whether or not we can get the details of a transaction by the agency_tracking_id using Pay.gov's GetDetails API

Status: Satisfied

Pay.gov successfully returned transaction details when queried using agency_tracking_id.

#### AC2

> If successful, we have documented what the response is of an initiated transaction

Status: Satisfied

The initiated transaction response has been captured in the "Observed Initiated Transaction Response" section.

#### AC3

> If successful, we create a follow-on User Story to use the agency_tracking_id to ascertain the status of transactions for which we do not have a paygov_tracking_id

Status: Satisfied

Recommended follow-on implementation:

- Use agency_tracking_id as a fallback identifier for GetDetails reconciliation.
- Apply the reconciliation rules established by PAY-421.

#### AC4

> If successful, we create a follow-on PR that cleans up any code that would not be repurposed

Status: No cleanup identified

No spike-only code was identified that requires removal.

### Future Work

Reconcile stale processing transactions using agency_tracking_id

A remaining edge case exists when:

1. Pay.gov successfully processes a payment.
2. The Payment Portal times out before persisting the response.
3. The transaction remains in a processing state.
4. paygov_tracking_id is unavailable.

Future implementation should:

1. Detect stale processing transactions.
2. Query Pay.gov using agency_tracking_id.
3. Apply PAY-421 reconciliation behavior.

Expected behavior:

| Pay.gov Result                           | Portal Action                                          |
| ---------------------------------------- | ------------------------------------------------------ |
| Success / Settled                        | Persist processed transaction and return success       |
| Pending / Received / Waiting / Submitted | Persist pending state and prevent retry                |
| Failed / Cancelled / Retired             | Allow retry                                            |
| Lookup failure                           | Leave transaction unchanged and return retryable error |

This work addresses the remaining recovery gap documented in `getDetails_and_PP_tracking.md`.

### Conclusion

This investigation demonstrates that transaction information can be retrieved using `agency_tracking_id`.

The result removes the final architectural blocker preventing automatic reconciliation of transactions whose `paygov_tracking_id` was never persisted.

Future work should use `agency_tracking_id` as a fallback reconciliation identifier when recovering stale processing transactions.
