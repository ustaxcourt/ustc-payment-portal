import type { AppContext } from "@appTypes/AppContext";
import {
  PayGovGetDetailsResponseSchema,
  type PayGovGetDetailsTransaction,
} from "@schemas/PayGovGetDetailsResponse.schema";
import { type RequestType, SoapRequest } from "./SoapRequest";

export type RawGetDetailsRequest =
  | {
      tcsAppId: string;
      payGovTrackingId: string;
      agencyTrackingId?: never;
    }
  | {
      tcsAppId: string;
      agencyTrackingId: string;
      payGovTrackingId?: never;
    };

export type GetRequestRequestParams =
  | {
      tcs_app_id: string;
      paygov_tracking_id: string;
      agency_tracking_id?: never;
    }
  | {
      tcs_app_id: string;
      agency_tracking_id: string;
      paygov_tracking_id?: never;
    };

export class GetRequestRequest extends SoapRequest {
  private readonly trackingId:
    | { paygov_tracking_id: string }
    | { agency_tracking_id: string };

  private requestType: RequestType = "getDetails";

  constructor(request: RawGetDetailsRequest) {
    super(request);

    if (request.payGovTrackingId !== undefined) {
      this.trackingId = {
        paygov_tracking_id: request.payGovTrackingId,
      };
    } else {
      this.trackingId = {
        agency_tracking_id: request.agencyTrackingId,
      };
    }
  }

  async makeSoapRequest(
    appContext: AppContext,
  ): Promise<PayGovGetDetailsTransaction> {
    return this.useHttp(appContext);
  }

  useHttp = async (
    appContext: AppContext,
  ): Promise<PayGovGetDetailsTransaction> => {
    const params: GetRequestRequestParams = {
      tcs_app_id: this.tcsAppId,
      ...this.trackingId,
    };

    const responseBody = await SoapRequest.prototype.makeRequest(
      appContext,
      params,
      this.requestType,
    );

    if (responseBody["ns2:getDetailsResponse"]) {
      const raw = responseBody["ns2:getDetailsResponse"].getDetailsResponse;

      const parsed = PayGovGetDetailsResponseSchema.safeParse(raw);

      if (!parsed.success) {
        console.error(
          "getDetails schema validation failed",
          JSON.stringify({
            raw,
            errors: parsed.error.issues,
          }),
        );

        throw parsed.error;
      }

      const wrapper = Array.isArray(parsed.data.transactions)
        ? parsed.data.transactions[0]
        : parsed.data.transactions;

      return wrapper.transaction;
    }

    throw this.handleFault(responseBody["S:Fault"]);
  };
}
