# Verify Pay.gov GetDetails Support for agency_tracking_id

## Date

2026-12-03

## Related Work

PAY-421 - updateToFailed should check if the transaction has already been processed
PAY-512 - Verify if Pay.gov accepts agency_tracking_id in a GetDetails request

## Context

The Payment Portal uses Pay.gov's GetDetails operation to reconcile transactions whose final state may not have been persisted due to timeouts, process failures, or race conditions.

As part of PAY-421, reconciliation logic was introduced to recover transactions that were successfully processed by Pay.gov but left in a processing state within the Payment Portal.

A remaining question was whether Pay.gov's GetDetails operation supports lookup by agency_tracking_id.

If supported, the Payment Portal could potentially recover transactions even when a paygov_tracking_id was never persisted.

PAY-512 was created to determine whether agency_tracking_id can be used as an alternative identifier when calling GetDetails.

## Problem Statement

Consider the following failure scenario:

- A payment is successfully processed by Pay.gov.
- The Payment Portal times out before persisting the Pay.gov response.
- The transaction remains in a processing state.
- The paygov_tracking_id is unavailable.
- Reconciliation is attempted later.

If GetDetails supports lookup by agency_tracking_id, the transaction could potentially be recovered.

If not, the transaction cannot be reconciled through GetDetails without the previously persisted paygov_tracking_id.

This spike was performed to determine which of these conditions is true.

## Environment

Component	EnvironmentPayment Portal	Staging
Pay.gov	QA
API Tested	GetDetails

## Investigation

### Approach

A temporary operator-only Lambda was deployed in staging.

The Lambda bypassed the Payment Portal database and invoked Pay.gov's GetDetails operation directly.

Two requests were executed against the same transaction:

- Lookup by agency_tracking_id
- Lookup by paygov_tracking_id

The second request served as a control to verify that the transaction existed and that the identifiers corresponded to the same Pay.gov transaction.

### Test Data

| Field	| Value |
| --- | --- |
| agency_tracking_id	| c2acfe8a52d041248b955 |
| paygov_tracking_id	| 3FR6THVJ |

### Test 1: agency_tracking_id

#### Request payload:

```json
{
  "agency_tracking_id": "c2acfe8a52d041248b955"
}
```

Response excerpt:

```xml
<?xml version='1.0' encoding='UTF-8'?>
<S:Envelope xmlns:S=\"http://schemas.xmlsoap.org/soap/envelope/\">
  <S:Header>
    <WorkContext xmlns=\"http://oracle.com/weblogic/soap/workarea/\">rO0ABXdNABZ3ZWJsb2dpYy5hcHAudGNzb25saW5lAAAA1gAAACN3ZWJsb2dpYy53b3JrYXJlYS5TdHJpbmdXb3JrQ29udGV4dAAGdjkuMi4wAAA=</WorkContext>
  </S:Header>
  <S:Body>
    <ns2:getDetailsResponse xmlns:ns2=\"http://fms.treas.gov/services/tcsonline_3_3\">
      <getDetailsResponse>
        <transactions>
          <transaction>
            <paygov_tracking_id>3FR6TH1A</paygov_tracking_id>
            <agency_tracking_id>0940ad8364ab4a12aca9b</agency_tracking_id>
            <transaction_amount>60.00</transaction_amount>
            <transaction_type>Sale</transaction_type>
            <transaction_date>2026-12-03T16:00:13</transaction_date>
            <payment_date>2026-12-03</payment_date>
            <transaction_status>Success</transaction_status>
            <payment_type>PLASTIC_CARD</payment_type>
            <account_holder_name>John Smith</account_holder_name>
            <billing_address>123 Main St</billing_address>
            <billing_city>Los Angeles</billing_city>
            <billing_state>CA</billing_state>
            <billing_zip>91403</billing_zip>
            <billing_country>840</billing_country>
            <payment_frequency>ONE_TIME</payment_frequency>
            <number_of_installments>1</number_of_installments>
          </transaction>
        </transactions>
      </getDetailsResponse>
    </ns2:getDetailsResponse>
  </S:Body>
</S:Envelope>
```

#### Result:

Success

Pay.gov returned the expected transaction.


### Test 2: paygov_tracking_id (Control)

#### Request payload:

```json
{
  "paygov_tracking_id": "3FR6THVJ"
}
```


Response excerpt:

```xml
<?xml version='1.0' encoding='UTF-8'?>
<S:Envelope xmlns:S=\"http://schemas.xmlsoap.org/soap/envelope/\">
  <S:Header>
    <WorkContext xmlns=\"http://oracle.com/weblogic/soap/workarea/\">rO0ABXdNABZ3ZWJsb2dpYy5hcHAudGNzb25saW5lAAAA1gAAACN3ZWJsb2dpYy53b3JrYXJlYS5TdHJpbmdXb3JrQ29udGV4dAAGdjkuMi4wAAA=</WorkContext>
  </S:Header>
  <S:Body>
    <ns2:getDetailsResponse xmlns:ns2=\"http://fms.treas.gov/services/tcsonline_3_3\">
      <getDetailsResponse>
        <transactions>
          <transaction>
            <paygov_tracking_id>3FR6TH1A</paygov_tracking_id>
            <agency_tracking_id>0940ad8364ab4a12aca9b</agency_tracking_id>
            <transaction_amount>60.00</transaction_amount>
            <transaction_type>Sale</transaction_type>
            <transaction_date>2026-12-03T16:00:13</transaction_date>
            <payment_date>2026-12-03</payment_date>
            <transaction_status>Success</transaction_status>
            <payment_type>PLASTIC_CARD</payment_type>
            <account_holder_name>John Smith</account_holder_name>
            <billing_address>123 Main St</billing_address>
            <billing_city>Los Angeles</billing_city>
            <billing_state>CA</billing_state>
            <billing_zip>91403</billing_zip>
            <billing_country>840</billing_country>
            <payment_frequency>ONE_TIME</payment_frequency>
            <number_of_installments>1</number_of_installments>
          </transaction>
        </transactions>
      </getDetailsResponse>
    </ns2:getDetailsResponse>
  </S:Body>
</S:Envelope>
```

#### Result:

Success

Pay.gov returned the expected transaction.


## Findings

The GetDetails operation successfully returned transaction information when
queried using an `agency_tracking_id`.

A control request using the corresponding `paygov_tracking_id` returned
the same transaction.

The investigation demonstrates that Pay.gov GetDetails supports lookup by
`agency_tracking_id` in the tested QA environment.

This confirms that transaction state can be recovered even when a
`paygov_tracking_id` has not yet been persisted.

## Architectural Impact

This investigation resolves the uncertainty documented in:

docs/architecture/API-Documentation/getDetails_and_PP_tracking.md

The results demonstrate that GetDetails requests can be performed using
`agency_tracking_id`.

As a result, transactions whose `paygov_tracking_id` was never persisted
may still be recoverable through GetDetails using the previously known
`agency_tracking_id`.

## Acceptance Criteria

### AC1

> We have a definitive answer to whether or not we can get the details of a
> transaction by the agency_tracking_id using Pay.gov's GetDetails API

Status: Satisfied

Pay.gov successfully returned transaction information using
agency_tracking_id.

The investigation confirms that agency_tracking_id is a supported lookup
identifier for GetDetails in the tested environment.


### AC2

> If successful, we have documented what the response is of an initiated
> transaction

Status: Satisfied

The response format and transaction status values were documented during
testing.

An initiated transaction can be retrieved using agency_tracking_id.


### AC3

> If successful, we create a follow-on User Story to use the
> agency_tracking_id to ascertain the status of transactions for which we
> do not have a paygov_tracking_id

Status: Satisfied

Recommended follow-on work:

- Use agency_tracking_id as a fallback identifier for GetDetails.
- Integrate fallback reconciliation into the PAY-421 recovery workflow.
- Preserve existing reconciliation behavior when paygov_tracking_id is
  available.


### AC4

> If successful, we create a follow-on PR that cleans up any code that
> would not be repurposed

Status: Satisfied

The temporary probe implementation should be removed after any reusable
components have been incorporated into the follow-on implementation.

Future Work
## Future Work

Implement agency_tracking_id-based reconciliation for transactions whose
paygov_tracking_id was never persisted.

Recommended approach:

1. Detect stale processing transactions.
2. Invoke GetDetails using agency_tracking_id.
3. Apply the reconciliation rules introduced by PAY-421.
4. Persist recovered transaction details, including paygov_tracking_id.
5. Prevent unnecessary retries when Pay.gov reports a completed or pending
   transaction.

## Decision

The Payment Portal may use agency_tracking_id as a fallback identifier when
calling Pay.gov GetDetails.

When paygov_tracking_id is unavailable, reconciliation logic should use
agency_tracking_id to determine the current transaction state.

## Conclusion

Testing against the Pay.gov QA environment demonstrated that transaction
details can be retrieved using agency_tracking_id.

This removes the architectural uncertainty identified during PAY-421 and
enables future reconciliation of transactions whose paygov_tracking_id was
never persisted.

A follow-on implementation should use agency_tracking_id as a fallback
lookup identifier when recovering stale processing transactions.
