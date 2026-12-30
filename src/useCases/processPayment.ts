import type { AppContext } from "@appTypes/AppContext";
import type { ClientPermission } from "@appTypes/ClientPermission";
import type { ProcessPaymentRequest } from "@appTypes/ProcessPaymentRequest";
import { CompleteOnlineCollectionWithDetailsRequest } from "@entities/CompleteOnlineCollectionWithDetailsRequest";
import { ConflictError } from "@errors/conflict";
import { FailedTransactionError } from "@errors/failedTransaction";
import { GoneError } from "@errors/gone";
import { NotFoundError } from "@errors/notFound";
import { PayGovError } from "@errors/payGovError";
import { ServerError } from "@errors/serverError";
import type { ProcessPaymentResponse } from "@schemas/ProcessPayment.schema";
import { derivePaymentStatusFromSingleTransaction } from "@utils/derivePaymentStatus";
import { logError } from "@utils/logError";
import { safeUpdateToFailed } from "@utils/safeUpdateToFailed";
import { toPaymentMethod } from "@utils/toPaymentMethod";
import { toTransactionRecordSummary } from "@utils/toTransactionRecordSummary";
import { ZodError } from "zod";
import { authorizeClient } from "../authorizeClient";
import { type ActiveFee, getActiveFee } from "../config/fees";
import { getPostgresErrorCode, isClaimContentionError } from "../db/pgErrors";
import TransactionModel, {
  isStaleProcessingTransaction,
} from "../db/TransactionModel";
import { emitPayGovErrorMetric } from "../health/payGovHealthMetric";
import { emitProcessPaymentConflictMetric } from "../health/processPaymentConcurrencyMetric";
import { getProcessingTransactionDetails } from "./getProcessingTransactionDetails";
import { parseTransactionStatus } from "./parseTransactionStatus";

export type ProcessPayment = (
  appContext: AppContext,
  params: {
    client: ClientPermission;
    request: ProcessPaymentRequest;
  },
) => Promise<ProcessPaymentResponse>;

const PAYGOV_RETRY_MESSAGE =
  "We could not complete this transaction with Pay.gov. Please retry the request.";

type ProcessPaymentLogFields = {
  token: string;
  agencyTrackingId: string;
  transactionReferenceId: string;
  clientName: string;
  metadata?: Record<string, string> | null;
};

type AuthorizedProcessPaymentContext = {
  fee: ActiveFee;
  baseLogFields: ProcessPaymentLogFields;
  existingTransaction: TransactionModel;
};

const buildLogFields = (
  request: ProcessPaymentRequest,
  transaction: TransactionModel,
): ProcessPaymentLogFields => ({
  token: request.token,
  agencyTrackingId: transaction.agencyTrackingId,
  transactionReferenceId: transaction.transactionReferenceId,
  clientName: transaction.clientName,
  metadata: transaction.metadata,
});

const loadAuthorizedContext = async (
  appContext: AppContext,
  client: ClientPermission,
  request: ProcessPaymentRequest,
): Promise<AuthorizedProcessPaymentContext> => {
  const existingTransaction = await TransactionModel.findByPaygovToken(
    request.token,
  );
  if (!existingTransaction) {
    throw new NotFoundError("Transaction could not be found");
  }

  const baseLogFields = buildLogFields(request, existingTransaction);

  let fee: ActiveFee;
  try {
    appContext.logger.info("Looking up active fee for transaction", {
      ...baseLogFields,
      fee: existingTransaction.fee,
    });

    fee = getActiveFee(existingTransaction.fee, existingTransaction.createdAt);
  } catch (err) {
    await safeUpdateToFailed(
      appContext,
      existingTransaction.agencyTrackingId,
      undefined,
      "Fee configuration not found for this transaction",
    );
    /* istanbul ignore next */
    logError(appContext, "Fee lookup failed", err, baseLogFields);
    throw new ServerError("Fee configuration not found for this transaction");
  }

  authorizeClient(client, fee.fee);

  return { fee, baseLogFields, existingTransaction };
};

const claimProcessingTransaction = async (
  appContext: AppContext,
  token: string,
  baseLogFields: ProcessPaymentLogFields,
): Promise<TransactionModel> => {
  try {
    const claimed = await TransactionModel.claimForProcessing(token);
    if (!claimed) {
      throw new NotFoundError("Transaction could not be found");
    }
    return claimed;
  } catch (err) {
    if (err instanceof NotFoundError || err instanceof GoneError) {
      throw err;
    }
    if (err instanceof ConflictError) {
      emitProcessPaymentConflictMetric("claim_in_progress");
      throw err;
    }
    if (isClaimContentionError(err)) {
      const postgresErrorCode = getPostgresErrorCode(err);
      emitProcessPaymentConflictMetric(
        postgresErrorCode === "40P01" ? "deadlock" : "lock_not_available",
      );
      appContext.logger.info(
        "processPayment claim rejected — concurrent request",
        {
          ...baseLogFields,
          postgresErrorCode,
        },
      );
      throw new ConflictError(ConflictError.PAYMENT_IN_FLIGHT_MESSAGE);
    }
    throw err;
  }
};

export const processPayment: ProcessPayment = async (
  appContext: AppContext,
  { client, request },
) => {
  appContext.logger.debug("Received processPayment request", {
    token: request.token,
  });

  const { fee, baseLogFields, existingTransaction } =
    await loadAuthorizedContext(appContext, client, request);

  // Reconcile before the claim's token-expiry check: Pay.gov may have completed
  // the payment before the original Lambda timed out.
  if (isStaleProcessingTransaction(existingTransaction)) {
    const reconciliation = await getProcessingTransactionDetails(
      appContext,
      existingTransaction,
      fee.tcsAppId,
    );

    if (reconciliation.outcome === "not_found") {
      appContext.logger.info(
        "Pay.gov did not find the processing transaction",
        {
          ...baseLogFields,
          fee: fee.fee,
        },
      );

      // PAY-515: Pay.gov returned 4061, indicating no matching transaction.
      // Do not retry until recovery is atomically authorized.
      throw new ConflictError(ConflictError.PAYMENT_OUTCOME_UNKNOWN_MESSAGE);
    }

    const { result: details, status } = reconciliation;

    switch (status) {
      case "processed":
      case "pending": {
        const paymentStatus = derivePaymentStatusFromSingleTransaction(status);

        await TransactionModel.updateAfterPayGovResponse(
          existingTransaction.agencyTrackingId,
          details.paygov_tracking_id,
          status,
          paymentStatus,
          details.payment_type ? toPaymentMethod(details.payment_type) : null,
          details.transaction_date,
          details.payment_date,
          "processing",
          existingTransaction.lastUpdatedAt,
        );

        const allRows = await TransactionModel.findByReferenceId(
          existingTransaction.transactionReferenceId,
        );

        return {
          paymentStatus,
          transactions: allRows.map((row) => toTransactionRecordSummary(row)),
        };
      }

      case "failed": {
        await TransactionModel.failObservedProcessing(
          existingTransaction.agencyTrackingId,
          existingTransaction.lastUpdatedAt,
        );

        const failedRows = await TransactionModel.findByReferenceId(
          existingTransaction.transactionReferenceId,
        );

        return {
          paymentStatus: "failed" as const,
          transactions: failedRows.map((row) =>
            toTransactionRecordSummary(row),
          ),
        };
      }

      default:
        // Never fall through to claimForProcessing on an unhandled outcome.
        throw new ConflictError(ConflictError.PAYMENT_OUTCOME_UNKNOWN_MESSAGE);
    }
  }

  const transaction = await claimProcessingTransaction(
    appContext,
    request.token,
    baseLogFields,
  );

  appContext.logger.info("Loaded processPayment request context", {
    ...baseLogFields,
    fee: fee.fee,
    requestParameters: {
      token: request.token,
    },
  });

  const req = new CompleteOnlineCollectionWithDetailsRequest({
    tcsAppId: fee.tcsAppId,
    token: request.token,
  });

  appContext.logger.info(
    "Calling Pay.gov completeOnlineCollectionWithDetails",
    {
      ...baseLogFields,
      fee: fee.fee,
      tcsAppId: fee.tcsAppId,
    },
  );

  let result: Awaited<ReturnType<typeof req.makeSoapRequest>>;
  try {
    result = await req.makeSoapRequest(appContext);
  } catch (err) {
    if (err instanceof FailedTransactionError) {
      appContext.logger.error("Pay.gov returned failed transaction", {
        ...baseLogFields,
        fee: fee.fee,
        returnCode: err.code,
        returnDetail: err.message,
      });

      await TransactionModel.updateToFailed(
        transaction.agencyTrackingId,
        err.code,
        err.message,
      );

      const failedRows = await TransactionModel.findByReferenceId(
        transaction.transactionReferenceId,
      );

      return {
        paymentStatus: "failed" as const,
        transactions: failedRows.map((row) => toTransactionRecordSummary(row)),
      };
    }

    if (err instanceof ZodError) {
      logError(appContext, "Pay.gov response failed schema validation", err, {
        ...baseLogFields,
        fee: fee.fee,
      });

      await safeUpdateToFailed(
        appContext,
        transaction.agencyTrackingId,
        undefined,
        "Pay.gov returned a response that failed schema validation",
      );
      throw new PayGovError(PAYGOV_RETRY_MESSAGE, 502);
    }

    /* istanbul ignore next: This branch is for Pay.gov communication failures, which are rare in normal operation */
    logError(appContext, "Error communicating with Pay.gov", err, {
      ...baseLogFields,
      fee: fee.fee,
    });

    emitPayGovErrorMetric();
    await safeUpdateToFailed(
      appContext,
      transaction.agencyTrackingId,
      undefined,
      "Error communicating with Pay.gov",
    );
    throw new PayGovError(PAYGOV_RETRY_MESSAGE);
  }

  appContext.logger.info("Received Pay.gov response", {
    ...baseLogFields,
    fee: fee.fee,
    payGovResponse: result,
  });

  const parsedStatus = parseTransactionStatus(result.transaction_status);
  const paymentStatus = derivePaymentStatusFromSingleTransaction(parsedStatus);

  try {
    await TransactionModel.updateAfterPayGovResponse(
      transaction.agencyTrackingId,
      result.paygov_tracking_id,
      parsedStatus,
      paymentStatus,
      toPaymentMethod(result.payment_type),
      result.transaction_date,
      result.payment_date,
      "processing",
    );
  } catch (err) {
    if (err instanceof ConflictError) {
      emitProcessPaymentConflictMetric("persist_race");
      appContext.logger.warn("Pay.gov response not persisted — state changed", {
        ...baseLogFields,
        fee: fee.fee,
        paygovTrackingId: result.paygov_tracking_id,
        parsedStatus,
        paymentStatus,
      });
      throw err;
    }

    /* istanbul ignore next: This branch is for database failures, which are rare in normal operation */
    logError(appContext, "Failed to persist Pay.gov response", err, {
      ...baseLogFields,
      fee: fee.fee,
      paygovTrackingId: result.paygov_tracking_id,
      parsedStatus,
      paymentStatus,
    });

    await safeUpdateToFailed(
      appContext,
      transaction.agencyTrackingId,
      undefined,
      "Failed to persist Pay.gov response",
    );
    throw new ServerError(
      "Failed to record the payment result. Please retry the request.",
    );
  }

  const allRows = await TransactionModel.findByReferenceId(
    transaction.transactionReferenceId,
  );

  appContext.logger.info("Completed processPayment", {
    ...baseLogFields,
    fee: fee.fee,
    paygovTrackingId: result.paygov_tracking_id,
    parsedStatus,
    paymentStatus,
    transactionCount: allRows.length,
  });

  return {
    paymentStatus,
    transactions: allRows.map((row) => toTransactionRecordSummary(row)),
  };
};
