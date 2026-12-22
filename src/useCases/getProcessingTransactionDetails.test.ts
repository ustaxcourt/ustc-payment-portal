import type TransactionModel from "../db/TransactionModel";
import { GetRequestRequest } from "@entities/GetDetailsRequest";
import { FailedTransactionError } from "@errors/failedTransaction";
import { PayGovError } from "@errors/payGovError";
import { ZodError } from "zod";
import { testAppContext as appContext } from "../test/testAppContext";
import { getProcessingTransactionDetails } from "./getProcessingTransactionDetails";

const TCS_APP_ID = "USTAXCOURTPETITION";
const AGENCY_TRACKING_ID = "agency-tracking-id-001";
const PAYGOV_TRACKING_ID = "paygov-tracking-id-001";

const mockTransaction = {
  agencyTrackingId: AGENCY_TRACKING_ID,
  paygovTrackingId: PAYGOV_TRACKING_ID,
  transactionReferenceId: "ref-123",
  transactionStatus: "processing",
  paymentStatus: "pending",
  lastUpdatedAt: "2026-11-17T16:53:50.789Z",
} as TransactionModel;

const mockPayGovResponse = {
  agency_tracking_id: AGENCY_TRACKING_ID,
  paygov_tracking_id: PAYGOV_TRACKING_ID,
  transaction_status: "Success" as const,
  payment_type: "ACH",
  transaction_date: "2026-11-17T16:53:50.789Z",
  payment_date: "2026-11-17",
};

describe("getProcessingTransactionDetails", () => {
  let makeSoapRequestSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();

    makeSoapRequestSpy = jest.spyOn(
      GetRequestRequest.prototype,
      "makeSoapRequest",
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe("tracking ID selection", () => {
    it("uses paygovTrackingId when it is available", async () => {
      makeSoapRequestSpy.mockResolvedValueOnce(mockPayGovResponse);

      const result = await getProcessingTransactionDetails(
        appContext,
        mockTransaction,
        TCS_APP_ID,
      );

      expect(makeSoapRequestSpy).toHaveBeenCalledTimes(1);

      expect(makeSoapRequestSpy).toHaveBeenCalledWith(appContext);

      expect(result).toEqual({
        outcome: "found",
        result: mockPayGovResponse,
        status: "processed",
      });
    });

    it("falls back to agencyTrackingId when paygovTrackingId is null", async () => {
      const transaction = {
        ...mockTransaction,
        paygovTrackingId: null,
      } as TransactionModel;

      makeSoapRequestSpy.mockResolvedValueOnce(mockPayGovResponse);

      const result = await getProcessingTransactionDetails(
        appContext,
        transaction,
        TCS_APP_ID,
      );

      expect(makeSoapRequestSpy).toHaveBeenCalledTimes(1);

      expect(result).toEqual({
        outcome: "found",
        result: mockPayGovResponse,
        status: "processed",
      });
    });

    it("falls back to agencyTrackingId when paygovTrackingId is undefined", async () => {
      const transaction = {
        ...mockTransaction,
        paygovTrackingId: undefined,
      } as TransactionModel;

      makeSoapRequestSpy.mockResolvedValueOnce(mockPayGovResponse);

      const result = await getProcessingTransactionDetails(
        appContext,
        transaction,
        TCS_APP_ID,
      );

      expect(makeSoapRequestSpy).toHaveBeenCalledTimes(1);

      expect(result).toMatchObject({
        outcome: "found",
        status: "processed",
      });
    });

    it("falls back to agencyTrackingId when paygovTrackingId is empty", async () => {
      const transaction = {
        ...mockTransaction,
        paygovTrackingId: "",
      } as TransactionModel;

      makeSoapRequestSpy.mockResolvedValueOnce(mockPayGovResponse);

      const result = await getProcessingTransactionDetails(
        appContext,
        transaction,
        TCS_APP_ID,
      );

      expect(makeSoapRequestSpy).toHaveBeenCalledTimes(1);

      expect(result).toMatchObject({
        outcome: "found",
        status: "processed",
      });
    });
  });

  describe("Pay.gov transaction statuses", () => {
    it.each(["Success", "Settled"] as const)(
      "returns processed when Pay.gov reports %s",
      async (status) => {
        const response = {
          ...mockPayGovResponse,
          transaction_status: status,
        };

        makeSoapRequestSpy.mockResolvedValueOnce(response);

        const result = await getProcessingTransactionDetails(
          appContext,
          mockTransaction,
          TCS_APP_ID,
        );

        expect(result).toEqual({
          outcome: "found",
          result: response,
          status: "processed",
        });
      },
    );

    it.each(["Pending", "Received", "Waiting", "Submitted"] as const)(
      "returns pending when Pay.gov reports %s",
      async (status) => {
        const response = {
          ...mockPayGovResponse,
          transaction_status: status,
        };

        makeSoapRequestSpy.mockResolvedValueOnce(response);

        const result = await getProcessingTransactionDetails(
          appContext,
          mockTransaction,
          TCS_APP_ID,
        );

        expect(result).toEqual({
          outcome: "found",
          result: response,
          status: "pending",
        });
      },
    );

    it.each(["Failed", "Cancelled", "Retired"] as const)(
      "returns failed when Pay.gov reports %s",
      async (status) => {
        const response = {
          ...mockPayGovResponse,
          transaction_status: status,
        };

        makeSoapRequestSpy.mockResolvedValueOnce(response);

        const result = await getProcessingTransactionDetails(
          appContext,
          mockTransaction,
          TCS_APP_ID,
        );

        expect(result).toEqual({
          outcome: "found",
          result: response,
          status: "failed",
        });
      },
    );
  });

  describe("Pay.gov return code 4061", () => {
    it("returns not_found when Pay.gov returns 4061", async () => {
      makeSoapRequestSpy.mockRejectedValueOnce(
        new FailedTransactionError(
          "No data found for search criteria entered",
          4061,
        ),
      );

      const result = await getProcessingTransactionDetails(
        appContext,
        mockTransaction,
        TCS_APP_ID,
      );

      expect(result).toEqual({
        outcome: "not_found",
      });

      expect(makeSoapRequestSpy).toHaveBeenCalledTimes(1);
    });

    it("returns not_found for 4061 when using agencyTrackingId", async () => {
      const transaction = {
        ...mockTransaction,
        paygovTrackingId: null,
      } as TransactionModel;

      makeSoapRequestSpy.mockRejectedValueOnce(
        new FailedTransactionError(
          "No data found for search criteria entered",
          4061,
        ),
      );

      const result = await getProcessingTransactionDetails(
        appContext,
        transaction,
        TCS_APP_ID,
      );

      expect(result).toEqual({
        outcome: "not_found",
      });

      expect(makeSoapRequestSpy).toHaveBeenCalledTimes(1);
    });

    it("does not treat another Pay.gov return code as not_found", async () => {
      makeSoapRequestSpy.mockRejectedValueOnce(
        new FailedTransactionError(
          "Unexpected Pay.gov transaction error",
          5009,
        ),
      );

      await expect(
        getProcessingTransactionDetails(
          appContext,
          mockTransaction,
          TCS_APP_ID,
        ),
      ).rejects.toBeInstanceOf(PayGovError);
    });

    it("does not treat a generic transaction fault as not_found", async () => {
      makeSoapRequestSpy.mockRejectedValueOnce(
        new FailedTransactionError(
          "Pay.gov returned a fault without error details",
        ),
      );

      await expect(
        getProcessingTransactionDetails(
          appContext,
          mockTransaction,
          TCS_APP_ID,
        ),
      ).rejects.toBeInstanceOf(PayGovError);
    });
  });

  describe("Pay.gov errors", () => {
    it("throws PayGovError when Pay.gov is unavailable", async () => {
      makeSoapRequestSpy.mockRejectedValueOnce(new Error("Connection reset"));

      await expect(
        getProcessingTransactionDetails(
          appContext,
          mockTransaction,
          TCS_APP_ID,
        ),
      ).rejects.toMatchObject({
        statusCode: 502,
      });
    });

    it("throws PayGovError when the SOAP response fails schema validation", async () => {
      makeSoapRequestSpy.mockRejectedValueOnce(
        new ZodError([
          {
            code: "custom",
            path: ["transaction_status"],
            message: "Invalid transaction status",
          },
        ]),
      );

      await expect(
        getProcessingTransactionDetails(
          appContext,
          mockTransaction,
          TCS_APP_ID,
        ),
      ).rejects.toBeInstanceOf(PayGovError);
    });

    it("throws PayGovError when Pay.gov returns an unknown status", async () => {
      makeSoapRequestSpy.mockResolvedValueOnce({
        ...mockPayGovResponse,
        transaction_status: "UnknownStatus",
      });

      await expect(
        getProcessingTransactionDetails(
          appContext,
          mockTransaction,
          TCS_APP_ID,
        ),
      ).rejects.toMatchObject({
        statusCode: 502,
      });
    });

    it("does not return not_found for a network error", async () => {
      const transaction = {
        ...mockTransaction,
        paygovTrackingId: null,
      } as TransactionModel;

      makeSoapRequestSpy.mockRejectedValueOnce(new Error("ECONNRESET"));

      await expect(
        getProcessingTransactionDetails(appContext, transaction, TCS_APP_ID),
      ).rejects.toBeInstanceOf(PayGovError);
    });

    it("does not retry the SOAP request after an error", async () => {
      makeSoapRequestSpy.mockRejectedValueOnce(
        new Error("Pay.gov unavailable"),
      );

      await expect(
        getProcessingTransactionDetails(
          appContext,
          mockTransaction,
          TCS_APP_ID,
        ),
      ).rejects.toBeInstanceOf(PayGovError);

      expect(makeSoapRequestSpy).toHaveBeenCalledTimes(1);
    });
  });
});
