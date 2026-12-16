import type { AppContext } from "@appTypes/AppContext";
import type { TransactionStatus } from "@appTypes/TransactionStatus";
import { GetRequestRequest } from "@entities/GetDetailsRequest";
import { ConflictError } from "@errors/conflict";
import { PayGovError } from "@errors/payGovError";
import type { PayGovGetDetailsTransaction } from "@schemas/PayGovGetDetailsResponse.schema";
import { logError } from "@utils/logError";
import type TransactionModel from "../db/TransactionModel";
import { emitPaymentOutcomeUnknownMetric } from "../health/paymentOutcomeUnknownMetric";
import { parseTransactionStatus } from "./parseTransactionStatus";

type ProcessingTransactionDetails =
  | {
      outcome: "found";
      result: PayGovGetDetailsTransaction;
      status: TransactionStatus;
    }
  | {
      outcome: "not_found";
    };

export const getProcessingTransactionDetails = async (
  appContext: AppContext,
  transaction: TransactionModel,
  tcsAppId: string,
): Promise<ProcessingTransactionDetails> => {
  if (!transaction.paygovTrackingId) {
    emitPaymentOutcomeUnknownMetric(1);
    appContext.logger.warn(
      "Payment outcome unknown: missing Pay.gov tracking ID",
      {
        agencyTrackingId: transaction.agencyTrackingId,
      },
    );
    throw new ConflictError(ConflictError.PAYMENT_OUTCOME_UNKNOWN_MESSAGE);
  }

  try {
    const result = await new GetRequestRequest({
      tcsAppId,
      payGovTrackingId: transaction.paygovTrackingId,
    }).makeSoapRequest(appContext);
    return {
      outcome: "found",
      result,
      status: parseTransactionStatus(result.transaction_status),
    };
  } catch (err) {
    logError(appContext, "Failed to reconcile Pay.gov payment status", err, {
      agencyTrackingId: transaction.agencyTrackingId,
    });
    throw new PayGovError(
      "Could not confirm the payment outcome with Pay.gov. Please retry the request.",
      502,
    );
  }
};
