import { z } from "zod";

const trackingId = z.string().regex(/\S/, "Tracking ID cannot be blank");

export const PayGovGetDetailsProbeSchema = z.union([
  z.strictObject({ agency_tracking_id: trackingId }),
  z.strictObject({ paygov_tracking_id: trackingId }),
]);
