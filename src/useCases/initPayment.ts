import type { AppContext } from "@appTypes/AppContext";
import type { ClientPermission } from "@appTypes/ClientPermission";
import { StartOnlineCollectionRequest } from "@entities/StartOnlineCollectionRequest";
import { ConflictError } from "@errors/conflict";
import { FeeNotFoundError } from "@errors/feeNotFound";
import { InvalidRequestError } from "@errors/invalidRequest";
import { PayGovError } from "@errors/payGovError";
import { ServerError } from "@errors/serverError";
import type {
  InitPaymentRequest,
  InitPaymentResponse,
} from "@schemas/InitPayment.schema";
import { generateAgencyTrackingId } from "@utils/generateTrackingId";
import { logError } from "@utils/logError";
import { safeUpdateToFailed } from "@utils/safeUpdateToFailed";
import { ZodError } from "zod";
import { MAX_TOKEN_AGE_MS } from "@/config/constants";
import { type ActiveFee, getActiveFee } from "@/config/fees";
import { getReturnCode } from "@/config/payGovReturnCodes";
import { derivePaymentStatusFromSingleTransaction } from "@/utils/derivePaymentStatus";
import { toPaymentMethod } from "@/utils/toPaymentMethod";
import { authorizeClient } from "../authorizeClient";
import { isUniqueViolation } from "../db/pgErrors";
import TransactionModel, {
  isExpiredInitiatedTransaction,
  isStaleProcessingTransaction,
} from "../db/TransactionModel";
import { FailedTransactionError } from "../errors/failedTransaction";
import { emitInitPaymentConflictMetric } from "../health/initPaymentConcurrencyMetric";
import { emitPayGovErrorMetric } from "../health/payGovHealthMetric";
import { getProcessingTransactionDetails } from "./getProcessingTransactionDetails";

type ReceivedTransactionParams = {
  agencyTrackingId: string;
  fee: string;
  clientName: string;
  transactionReferenceId: string;
  transactionAmount: number;
  metadata: InitPaymentRequest["metadata"];
};

type ProcessingRecovery = {
  outcome: "replace";
  agencyTrackingId: string;
  lastUpdatedAt: string;
  returnCode?: number;
  returnDetail?: string;
};

type InFlightResolution = InitPaymentResponse | ProcessingRecovery | null;

export type InitPayment = (
  appContext: AppContext,
  params: {
    client: ClientPermission;
    request: InitPaymentRequest;
  },
) => Promise<InitPaymentResponse>;

export const initPayment: InitPayment = async (
  appContext,
  { client, request },
) => {
  const {
    fee: feeKey,
    amount,
    transactionReferenceId,
    urlSuccess,
    urlCancel,
  } = request;
  const { clientName } = client;
  const clientLogFields = { transactionReferenceId, clientName, fee: feeKey };

  appContext.logger.debug("Received initPayment request", {
    ...clientLogFields,
    hasAmount: amount !== undefined,
    metadata: request.metadata,
  });

  authorizeClient(client, feeKey);

  /* istanbul ignore next */
  appContext.logger.info("Authorized client for initPayment", clientLogFields);

  const hasAmount = amount !== undefined;
  const fee = resolveFeeForRequest(feeKey, hasAmount);

  const shortCircuitResponse = await handleIfPaymentProcessedOrPending(
    appContext,
    clientName,
    transactionReferenceId,
    fee,
  );

  if (shortCircuitResponse && !("outcome" in shortCircuitResponse)) {
    return shortCircuitResponse;
  }

  const recovery =
    shortCircuitResponse?.outcome === "replace" ? shortCircuitResponse : null;

  // TODO: Add a unit test for a variable fee request (when we actually have one to support)
  /* istanbul ignore next */
  const transactionAmount = fee.isVariable ? amount! : fee.amount!;
  const agencyTrackingId = generateAgencyTrackingId();
  const baseLogFields = {
    transactionReferenceId,
    agencyTrackingId,
    clientName,
  };

  const req = new StartOnlineCollectionRequest({
    tcsAppId: fee.tcsAppId,
    agencyTrackingId,
    transactionAmount,
    urlSuccess,
    urlCancel,
  });

  appContext.logger.info("Initiating new transaction", {
    ...baseLogFields,
    transactionAmount,
    fee: feeKey,
  });

  const receivedParams: ReceivedTransactionParams = {
    agencyTrackingId,
    fee: feeKey,
    clientName,
    transactionReferenceId,
    transactionAmount,
    metadata: request.metadata,
  };

  if (recovery) {
    try {
      await TransactionModel.replaceObservedProcessing(
        recovery.agencyTrackingId,
        recovery.lastUpdatedAt,
        receivedParams,
        recovery.returnCode,
        recovery.returnDetail,
      );
    } catch (err) {
      if (isUniqueViolation(err)) {
        await rejectIfAlreadyPaid(
          appContext,
          clientName,
          transactionReferenceId,
        );

        emitInitPaymentConflictMetric("persist_race");

        throw new ConflictError(ConflictError.PERSIST_RACE_MESSAGE);
      }

      throw err;
    }
  } else {
    await recordReceivedTransaction(appContext, receivedParams, baseLogFields);
  }

  appContext.logger.info("Transaction received and recorded", {
    ...baseLogFields,
    transactionAmount,
    fee: feeKey,
    metadata: request.metadata,
  });

  let result: Awaited<ReturnType<typeof req.makeSoapRequest>>;
  try {
    result = await req.makeSoapRequest(appContext);
  } catch (err) {
    logError(
      appContext,
      "Error making SOAP request to Pay.gov",
      err,
      baseLogFields,
    );
    if (!(err instanceof ZodError || err instanceof FailedTransactionError)) {
      emitPayGovErrorMetric();
    }
    await safeUpdateToFailed(
      appContext,
      agencyTrackingId,
      undefined,
      "Error communicating with Pay.gov",
    );
    throw new PayGovError(
      "There was an error communicating with Pay.gov. Please retry your transaction.",
    );
  }

  try {
    await TransactionModel.updateToInitiated(agencyTrackingId, result.token);
  } catch (err) {
    /* istanbul ignore next */
    logError(
      appContext,
      "Failed to mark transaction as initiated",
      err,
      baseLogFields,
    );
    await safeUpdateToFailed(appContext, agencyTrackingId);
    throw new ServerError(
      "Failed to record payment session. Please retry your transaction.",
    );
  }

  appContext.logger.info("Successfully initiated transaction", {
    ...baseLogFields,
    token: result.token,
  });

  return {
    token: result.token,
    paymentRedirect: `${process.env.PAYMENT_URL}?token=${result.token}&tcsAppID=${fee.tcsAppId}`,
  };
};

const resolveFeeForRequest = (
  feeKey: string,
  hasAmount: boolean,
): ActiveFee => {
  let fee: ActiveFee;

  try {
    fee = getActiveFee(feeKey);
  } catch (error) {
    if (error instanceof FeeNotFoundError) {
      throw new InvalidRequestError(`Unknown fee: ${feeKey}`);
    }
    /* istanbul ignore next */
    throw error;
  }

  if (hasAmount !== fee.isVariable) {
    throw new InvalidRequestError(
      hasAmount
        ? `Fee ${feeKey} does not allow variable amounts`
        : `Fee ${feeKey} requires an amount`,
    );
  }

  return fee;
};

const rejectAlreadyPaidTransaction = (
  appContext: AppContext,
  clientName: string,
  transactionReferenceId: string,
  alreadyPaid: TransactionModel,
): never => {
  appContext.logger.info("Rejecting initPayment: transaction already paid", {
    transactionReferenceId,
    agencyTrackingId: alreadyPaid.agencyTrackingId,
    clientName,
    transactionStatus: alreadyPaid.transactionStatus,
    paymentStatus: alreadyPaid.paymentStatus,
  });
  emitInitPaymentConflictMetric("already_paid");
  if (alreadyPaid.transactionStatus === "pending") {
    throw new ConflictError(ConflictError.PAYMENT_SETTLING_MESSAGE);
  }
  throw new InvalidRequestError(ConflictError.ALREADY_PAID_MESSAGE);
};

const rejectIfAlreadyPaid = async (
  appContext: AppContext,
  clientName: string,
  transactionReferenceId: string,
): Promise<void> => {
  const alreadyPaid =
    await TransactionModel.findPendingOrProcessedByReferenceId(
      clientName,
      transactionReferenceId,
    );

  if (!alreadyPaid) return;

  rejectAlreadyPaidTransaction(
    appContext,
    clientName,
    transactionReferenceId,
    alreadyPaid,
  );
};

const recordReceivedTransaction = async (
  appContext: AppContext,
  createReceivedParams: ReceivedTransactionParams,
  baseLogFields: {
    transactionReferenceId: string;
    agencyTrackingId: string;
    clientName: string;
  },
): Promise<void> => {
  const { transactionReferenceId } = createReceivedParams;

  try {
    await TransactionModel.createReceived(createReceivedParams);
  } catch (err) {
    if (isUniqueViolation(err)) {
      await rejectIfAlreadyPaid(
        appContext,
        baseLogFields.clientName,
        transactionReferenceId,
      );

      const EXISTING_IN_FLIGHT_TRANSACTION_ERROR =
        "A payment session is already in-flight for this transactionReferenceId";
      logError(
        appContext,
        EXISTING_IN_FLIGHT_TRANSACTION_ERROR,
        err,
        baseLogFields,
      );
      emitInitPaymentConflictMetric("persist_race");
      throw new ConflictError(EXISTING_IN_FLIGHT_TRANSACTION_ERROR);
    }

    logError(
      appContext,
      "Failed to record received transaction",
      err,
      baseLogFields,
    );

    /* istanbul ignore next */
    throw new Error(
      `Failed to record received transaction: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
};

export const resolveInFlightTransaction = async (
  appContext: AppContext,
  transactionReferenceId: string,
  existingTransaction: TransactionModel,
  fee: ActiveFee,
): Promise<InFlightResolution> => {
  // Token age is measured from createdAt: the token is issued when the row goes
  // initiated, and lastUpdatedAt moves for unrelated writes.
  const tokenAgeMs =
    Date.now() - new Date(existingTransaction.createdAt).getTime();

  const staleProcessing = isStaleProcessingTransaction(existingTransaction);

  const inFlightLogFields = {
    transactionReferenceId,
    agencyTrackingId: existingTransaction.agencyTrackingId,
    tokenAgeMs,
  };

  if (
    existingTransaction.transactionStatus === "processing" &&
    !staleProcessing
  ) {
    appContext.logger.info(
      "Rejecting initPayment: transaction is actively processing",
      inFlightLogFields,
    );

    emitInitPaymentConflictMetric("processing_in_flight");

    throw new ConflictError(
      ConflictError.PAYMENT_IN_FLIGHT_TRANSACTION_MESSAGE,
    );
  }

  if (
    existingTransaction.paygovToken &&
    tokenAgeMs < MAX_TOKEN_AGE_MS &&
    !staleProcessing
  ) {
    if (existingTransaction.fee !== fee.fee) {
      throw new ConflictError(ConflictError.FEE_MISMATCH_MESSAGE);
    }

    appContext.logger.info("Returning existing in-flight transaction", {
      ...inFlightLogFields,
      transactionStatus: existingTransaction.transactionStatus,
    });

    return {
      token: existingTransaction.paygovToken,
      paymentRedirect: `${process.env.PAYMENT_URL}?token=${existingTransaction.paygovToken}&tcsAppID=${fee.tcsAppId}`,
    };
  }

  appContext.logger.info("Existing in-flight transaction requires recovery", {
    ...inFlightLogFields,
    transactionStatus: existingTransaction.transactionStatus,
    staleProcessing,
  });

  // Expired initiated transactions can be cancelled without Pay.gov
  // completion reconciliation because completion was never claimed.
  if (isExpiredInitiatedTransaction(existingTransaction)) {
    await TransactionModel.updateToCancelled(
      existingTransaction.agencyTrackingId,
    );

    return null;
  }

  if (
    existingTransaction.transactionStatus === "processing" &&
    staleProcessing
  ) {
    if (existingTransaction.fee !== fee.fee) {
      throw new ConflictError(ConflictError.FEE_MISMATCH_MESSAGE);
    }

    const reconciliation = await getProcessingTransactionDetails(
      appContext,
      existingTransaction,
      getActiveFee(existingTransaction.fee, existingTransaction.createdAt)
        .tcsAppId,
    );

    if (reconciliation.outcome === "not_found") {
      appContext.logger.info(
        "Pay.gov did not find the processing transaction",
        inFlightLogFields,
      );

      const returnCode = getReturnCode(4061);

      return {
        outcome: "replace",
        agencyTrackingId: existingTransaction.agencyTrackingId,
        lastUpdatedAt: existingTransaction.lastUpdatedAt,
        returnCode: returnCode?.returnCode,
        returnDetail: returnCode?.returnDetail,
      };
    }

    const { result, status: refreshedStatus } = reconciliation;

    if (refreshedStatus === "processed" || refreshedStatus === "pending") {
      await TransactionModel.updateAfterPayGovResponse(
        existingTransaction.agencyTrackingId,
        result.paygov_tracking_id,
        refreshedStatus,
        derivePaymentStatusFromSingleTransaction(refreshedStatus),
        result.payment_type ? toPaymentMethod(result.payment_type) : null,
        result.transaction_date,
        result.payment_date,
        "processing",
        existingTransaction.lastUpdatedAt,
      );

      if (refreshedStatus === "pending") {
        throw new ConflictError(ConflictError.PAYMENT_SETTLING_MESSAGE);
      }

      throw new InvalidRequestError(ConflictError.ALREADY_PAID_MESSAGE);
    }

    if (refreshedStatus === "failed") {
      return {
        outcome: "replace",
        agencyTrackingId: existingTransaction.agencyTrackingId,
        lastUpdatedAt: existingTransaction.lastUpdatedAt,
      };
    }

    // Unknown outcomes must not release the existing transaction.
    throw new ConflictError(ConflictError.PAYMENT_OUTCOME_UNKNOWN_MESSAGE);
  }

  return null;
};

const handleIfPaymentProcessedOrPending = async (
  appContext: AppContext,
  clientName: string,
  transactionReferenceId: string,
  fee: ActiveFee,
): Promise<InFlightResolution> => {
  const existingTransaction =
    await TransactionModel.findByReferenceIdAndTransactionStatus(
      clientName,
      transactionReferenceId,
      ["initiated", "processing", "pending", "processed"],
    );

  if (!existingTransaction) {
    return null;
  }

  switch (existingTransaction.transactionStatus) {
    case "initiated":
    case "processing":
      return resolveInFlightTransaction(
        appContext,
        transactionReferenceId,
        existingTransaction,
        fee,
      );

    case "pending":
    case "processed":
      return rejectAlreadyPaidTransaction(
        appContext,
        clientName,
        transactionReferenceId,
        existingTransaction,
      );

    /* istanbul ignore next */
    default:
      return null;
  }
};
