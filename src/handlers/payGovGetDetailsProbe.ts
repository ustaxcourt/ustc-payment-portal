import { SoapRequest } from "@entities/SoapRequest";
import { ServerError } from "@errors/serverError";
import { PayGovGetDetailsProbeSchema } from "@schemas/PayGovGetDetailsProbe.schema";
import { createAppContext } from "../appContext";
import { getAppEnv } from "../config/appEnv";

export async function handler(event: {
  agency_tracking_id: string;
  tcs_app_id: string;
}): Promise<{ upstreamBody: string }> {
  const tracking = PayGovGetDetailsProbeSchema.parse(event);
  const tcsAppId = process.env.PAYGOV_PROBE_TCS_APP_ID;

  if (
    getAppEnv() !== "stg" ||
    !tcsAppId?.trim() ||
    !process.env.SOAP_URL ||
    !process.env.PRIVATE_KEY_SECRET_ID ||
    !process.env.CERTIFICATE_SECRET_ID
  ) {
    throw new ServerError(
      "The Pay.gov probe requires staging mTLS configuration and a TCS app ID",
    );
  }

  const appContext = createAppContext();
  const soap = new SoapRequest({ tcsAppId });
  const xml = soap.buildXml(
    { tcs_app_id: tcsAppId, ...tracking },
    "getDetails",
  );

  // The unparsed body preserves SOAP faults and response shapes for comparison.
  return { upstreamBody: await appContext.postHttpRequest(appContext, xml) };
}
