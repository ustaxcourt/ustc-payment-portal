import type { AppContext } from "@appTypes/AppContext";
import type { TransactionStatus } from "@appTypes/TransactionStatus";
import { GetRequestRequest } from "@entities/GetDetailsRequest";
import { FailedTransactionError } from "@errors/failedTransaction";
import { PayGovError } from "@errors/payGovError";
import type { PayGovGetDetailsTransaction } from "@schemas/PayGovGetDetailsResponse.schema";
import { logError } from "@utils/logError";
import type TransactionModel from "../db/TransactionModel";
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
  const request = transaction.paygovTrackingId
    ? new GetRequestRequest({
        tcsAppId,
        payGovTrackingId: transaction.paygovTrackingId,
      })
    : new GetRequestRequest({
        tcsAppId,
        agencyTrackingId: transaction.agencyTrackingId,
      });

  try {
    const result = await request.makeSoapRequest(appContext);

    return {
      outcome: "found",
      result,
      status: parseTransactionStatus(result.transaction_status),
    };
  } catch (err) {
    if (err instanceof FailedTransactionError && err.code === 4061) {
      appContext.logger.info("Pay.gov returned no matching transaction", {
        agencyTrackingId: transaction.agencyTrackingId,
        paygovTrackingId: transaction.paygovTrackingId,
        returnCode: err.code,
      });

      return {
        outcome: "not_found",
      };
    }

    logError(appContext, "Failed to reconcile Pay.gov payment status", err, {
      agencyTrackingId: transaction.agencyTrackingId,
    });

    throw new PayGovError(
      "Could not confirm the payment outcome with Pay.gov. Please retry the request.",
      502,
    );
  }
};
