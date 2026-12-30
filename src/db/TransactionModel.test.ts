import type { DbPaymentMethod } from "@schemas/PaymentMethod.schema";
import { ConflictError } from "@/errors/conflict";
import { getKnex } from "./knex";
import { MAX_TOKEN_AGE_MS } from "@/config/constants";
import TransactionModel, {
  isExpiredInitiatedTransaction,
  isStaleProcessingTransaction,
} from "./TransactionModel";

jest.mock("./knex", () => ({
  getKnex: jest.fn(),
}));

const getKnexMock = getKnex as jest.MockedFunction<typeof getKnex>;

const CHAINABLE_METHODS = [
  "alias",
  "join",
  "select",
  "where",
  "andWhere",
  "andWhereILike",
  "whereRaw",
  "whereIn",
  "whereNot",
  "orderBy",
  "orderByRaw",
  "limit",
  "offset",
  "count",
  "groupBy",
  "patch",
  "returning",
  "forUpdate",
  "noWait",
] as const;

const RESOLVING_METHODS = [
  "first",
  "findOne",
  "findById",
  "insertAndFetch",
  "patchAndFetchById",
  "resultSize",
] as const;

interface QueryBuilderStub extends Record<
  (typeof CHAINABLE_METHODS)[number] | (typeof RESOLVING_METHODS)[number],
  jest.Mock
> {
  resolvesTo: unknown;
  then: (
    onFulfilled?: (value: unknown) => unknown,
    onRejected?: (reason: unknown) => unknown,
  ) => Promise<unknown>;
}

// Chainable stand-in for Objection's query builder. Chain methods return the
// builder itself; awaiting the builder resolves to `resolvesTo`, matching the
// thenable builder the real static methods return or await.
const createQueryBuilder = (): QueryBuilderStub => {
  const builder = { resolvesTo: undefined } as QueryBuilderStub;
  // biome-ignore lint/suspicious/noThenProperty: stand-in mimics Objection's thenable query builder so `await` resolves it directly
  builder.then = (onFulfilled, onRejected) =>
    Promise.resolve(builder.resolvesTo).then(onFulfilled, onRejected);
  for (const method of CHAINABLE_METHODS) {
    builder[method] = jest.fn().mockReturnValue(builder);
  }
  for (const method of RESOLVING_METHODS) {
    builder[method] = jest.fn().mockResolvedValue(undefined);
  }
  return builder;
};

const spyOnQuery = () => {
  const builder = createQueryBuilder();
  jest.spyOn(TransactionModel, "query").mockReturnValue(builder as never);
  return builder;
};

beforeEach(() => {
  getKnexMock.mockResolvedValue({} as never);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("TransactionModel", () => {
  describe("$parseDatabaseJson", () => {
    // Uses the real (unmocked) class to exercise the load-bearing coercion:
    // the pg driver returns transactionAmount as a decimal string, and it must
    // be cast to a number before hitting the response schema's z.number().
    it("casts transactionAmount from a Postgres decimal string to a number", () => {
      const instance = new TransactionModel();
      const result = instance.$parseDatabaseJson({
        transactionAmount: "60.50",
      });
      expect(typeof result.transactionAmount).toBe("number");
      expect(result.transactionAmount).toBe(60.5);
    });

    it("leaves transactionAmount null when the join produces null", () => {
      const instance = new TransactionModel();
      const result = instance.$parseDatabaseJson({ transactionAmount: null });
      expect(result.transactionAmount).toBeNull();
    });

    it("leaves transactionAmount absent when the column is not in the row", () => {
      const instance = new TransactionModel();
      const result = instance.$parseDatabaseJson({
        agencyTrackingId: "TEST-123",
      });
      expect(result.transactionAmount).toBeUndefined();
    });

    it("passes through a known paymentMethod value", () => {
      const instance = new TransactionModel();
      const result = instance.$parseDatabaseJson({ paymentMethod: "ach" });
      expect(result.paymentMethod).toBe("ach");
    });

    it("leaves paymentMethod null when the column is null", () => {
      const instance = new TransactionModel();
      const result = instance.$parseDatabaseJson({ paymentMethod: null });
      expect(result.paymentMethod).toBeNull();
    });

    it("leaves paymentMethod absent when the column is not in the row", () => {
      const instance = new TransactionModel();
      const result = instance.$parseDatabaseJson({
        agencyTrackingId: "TEST-123",
      });
      expect(result.paymentMethod).toBeUndefined();
    });

    // The column is a plain varchar with no DB-level enum/CHECK constraint, so
    // this is the only guard against a legacy row or manual edit silently
    // reaching the API with a value outside the union.
    it("throws when paymentMethod holds a value outside the known union", () => {
      const instance = new TransactionModel();
      expect(() =>
        instance.$parseDatabaseJson({ paymentMethod: "venmo" }),
      ).toThrow("Unknown payment method: venmo");
    });
  });

  describe("createReceived", () => {
    it("should create a received transaction", async () => {
      const builder = spyOnQuery();
      const data = {
        agencyTrackingId: "TEST-123",
        fee: "PETITION_FILING_FEE",
        clientName: "test-client",
        transactionReferenceId: "TXN-REF-001",
        transactionAmount: 60,
        paymentMethod: "plastic_card" as DbPaymentMethod,
      };
      builder.insertAndFetch.mockResolvedValueOnce({
        ...data,
        transactionStatus: "received",
        paymentStatus: "pending",
      });

      const transaction = await TransactionModel.createReceived(data);

      expect(transaction).toBeDefined();
      expect(transaction.agencyTrackingId).toBe(data.agencyTrackingId);
      expect(transaction.transactionStatus).toBe("received");
      expect(transaction.paymentStatus).toBe("pending");
    });
  });

  describe("cancelExpiredBatch", () => {
    it("bounds the sweep, skips locked rows, and returns the cancelled ids", async () => {
      const raw = jest
        .fn()
        .mockResolvedValue({ rows: [{ agency_tracking_id: "AGENCY-1" }] });
      getKnexMock.mockResolvedValue({ raw } as never);

      const cancelled = await TransactionModel.cancelExpiredBatch(500);

      expect(cancelled).toEqual(["AGENCY-1"]);

      const [sql, bindings] = raw.mock.calls[0];
      expect(sql).toContain("FOR UPDATE SKIP LOCKED");
      expect(sql).toContain("transaction_status = 'initiated'");
      expect(sql).toContain("RETURNING agency_tracking_id");
      // Seconds derived from the shared TTL constant, not a hard-coded '3 hours'.
      expect(bindings).toEqual([MAX_TOKEN_AGE_MS / 1000, 500]);
    });

    it("returns an empty array when nothing is expired", async () => {
      const raw = jest.fn().mockResolvedValue({ rows: [] });
      getKnexMock.mockResolvedValue({ raw } as never);

      await expect(TransactionModel.cancelExpiredBatch(500)).resolves.toEqual(
        [],
      );
    });
  });

  describe("updateToCancelled", () => {
    // No returnCode/returnDetail, and lastUpdatedAt is the trigger's business.
    it("sets cancelled/failed and writes nothing else", async () => {
      const builder = spyOnQuery();
      builder.resolvesTo = 1;

      const cancelled =
        await TransactionModel.updateToCancelled("TEST-CANCEL-01");

      expect(builder.patch).toHaveBeenCalledWith({
        transactionStatus: "cancelled",
        paymentStatus: "failed",
      });
      expect(cancelled).toBe(1);
    });

    // Guards the claimForProcessing race: a row that moved on must not be clobbered.
    it("scopes the write to the id and an still-initiated row", async () => {
      const builder = spyOnQuery();
      builder.resolvesTo = 0;

      const cancelled =
        await TransactionModel.updateToCancelled("TEST-CANCEL-02");

      expect(builder.where).toHaveBeenCalledWith(
        "agencyTrackingId",
        "TEST-CANCEL-02",
      );
      expect(builder.where).toHaveBeenCalledWith(
        "transactionStatus",
        "initiated",
      );
      expect(cancelled).toBe(0);
    });
  });

  describe("updateToFailed", () => {
    it("should set both transactionStatus and paymentStatus to failed", async () => {
      const builder = spyOnQuery();
      builder.first.mockResolvedValueOnce({
        agencyTrackingId: "TEST-123",
        transactionStatus: "failed",
        paymentStatus: "failed",
      });

      const updated = await TransactionModel.updateToFailed("TEST-123");

      expect(builder.patch).toHaveBeenCalledWith({
        transactionStatus: "failed",
        paymentStatus: "failed",
        returnCode: undefined,
        returnDetail: undefined,
      });
      expect(builder.whereNot).toHaveBeenCalledWith(
        "transactionStatus",
        "processed",
      );
      expect(builder.whereNot).toHaveBeenCalledWith(
        "transactionStatus",
        "pending",
      );
      expect(updated?.transactionStatus).toBe("failed");
      expect(updated?.paymentStatus).toBe("failed");
    });

    it("should persist returnCode and returnDetail when provided", async () => {
      const builder = spyOnQuery();
      builder.first.mockResolvedValueOnce({
        agencyTrackingId: "TEST-FAIL-01",
        returnCode: 3001,
        returnDetail: "Card declined",
      });

      const updated = await TransactionModel.updateToFailed(
        "TEST-FAIL-01",
        3001,
        "Card declined",
      );

      expect(builder.patch).toHaveBeenCalledWith({
        transactionStatus: "failed",
        paymentStatus: "failed",
        returnCode: 3001,
        returnDetail: "Card declined",
      });
      expect(updated?.returnCode).toBe(3001);
      expect(updated?.returnDetail).toBe("Card declined");
    });

    it("returns a conflict rather than overwriting a paid or settling transaction", async () => {
      const builder = spyOnQuery();
      builder.first.mockResolvedValueOnce(undefined);
      await expect(
        TransactionModel.updateToFailed("TEST-PAID"),
      ).rejects.toThrow(ConflictError);
    });
  });

  describe("failObservedProcessing", () => {
    it("guards against overwriting a transaction whose state changed", async () => {
      const builder = spyOnQuery();

      builder.first.mockResolvedValueOnce(undefined);

      await expect(
        TransactionModel.failObservedProcessing(
          "TEST-123",
          "2026-11-18T19:02:13.325Z",
          5009,
          "expired",
        ),
      ).rejects.toThrow(new ConflictError(ConflictError.PERSIST_RACE_MESSAGE));

      expect(builder.where).toHaveBeenCalledWith(
        "transactionStatus",
        "processing",
      );

      expect(builder.where).toHaveBeenCalledWith(
        "lastUpdatedAt",
        "2026-11-18T19:02:13.325Z",
      );
    });
  });

  describe("updateAfterPayGovResponse", () => {
    it("persists paygovTrackingId, statuses, paymentMethod, and dates", async () => {
      const builder = spyOnQuery();
      builder.patchAndFetchById.mockResolvedValueOnce({
        agencyTrackingId: "TEST-OK-01",
        paygovTrackingId: "25PC41EF",
        transactionStatus: "processed",
        paymentStatus: "success",
        paymentMethod: "plastic_card",
        transactionDate: "2016-01-11T16:01:46",
        paymentDate: "2016-01-11",
      });

      const updated = await TransactionModel.updateAfterPayGovResponse(
        "TEST-OK-01",
        "25PC41EF",
        "processed",
        "success",
        "plastic_card",
        "2016-01-11T16:01:46",
        "2016-01-11",
      );

      expect(builder.patchAndFetchById).toHaveBeenCalledWith("TEST-OK-01", {
        paygovTrackingId: "25PC41EF",
        transactionStatus: "processed",
        paymentStatus: "success",
        paymentMethod: "plastic_card",
        transactionDate: "2016-01-11T16:01:46",
        paymentDate: "2016-01-11",
      });
      expect(updated?.paygovTrackingId).toBe("25PC41EF");
      expect(updated?.transactionStatus).toBe("processed");
      expect(updated?.paymentStatus).toBe("success");
      expect(updated?.paymentMethod).toBe("plastic_card");
      expect(updated?.transactionDate).toBe("2016-01-11T16:01:46");
      expect(updated?.paymentDate).toBe("2016-01-11");
    });

    it("throws ConflictError when no row is returned (race with another writer)", async () => {
      const builder = spyOnQuery();
      builder.patchAndFetchById.mockResolvedValueOnce(undefined);

      await expect(
        TransactionModel.updateAfterPayGovResponse(
          "TEST-MISSING",
          "TRACK-3",
          "processed",
          "success",
          "ach",
          undefined,
          undefined,
        ),
      ).rejects.toThrow(new ConflictError(ConflictError.PERSIST_RACE_MESSAGE));
    });

    it("patches conditionally on the current transactionStatus and returns the updated row when the guard matches", async () => {
      const builder = spyOnQuery();
      const updatedRow = { agencyTrackingId: "TEST-OK-03" };
      const lastUpdatedAt = "2026-11-18T19:02:13.325Z";

      builder.first.mockResolvedValueOnce(updatedRow);

      const result = await TransactionModel.updateAfterPayGovResponse(
        "TEST-OK-03",
        "TRACK-4",
        "processed",
        "success",
        "ach",
        undefined,
        undefined,
        "processing",
        lastUpdatedAt,
      );

      expect(builder.patch).toHaveBeenCalledWith({
        paygovTrackingId: "TRACK-4",
        transactionStatus: "processed",
        paymentStatus: "success",
        paymentMethod: "ach",
      });

      expect(builder.where).toHaveBeenNthCalledWith(
        1,
        "agencyTrackingId",
        "TEST-OK-03",
      );

      expect(builder.where).toHaveBeenNthCalledWith(
        2,
        "transactionStatus",
        "processing",
      );

      expect(builder.where).toHaveBeenNthCalledWith(
        3,
        "lastUpdatedAt",
        lastUpdatedAt,
      );

      expect(builder.returning).toHaveBeenCalledWith("*");
      expect(result).toBe(updatedRow);
    });

    it("throws ConflictError when the guarded transactionStatus no longer matches", async () => {
      const builder = spyOnQuery();
      builder.first.mockResolvedValueOnce(undefined);

      await expect(
        TransactionModel.updateAfterPayGovResponse(
          "TEST-STALE",
          "TRACK-5",
          "processed",
          "success",
          "ach",
          undefined,
          undefined,
          "processing",
          "2026-11-18T19:02:13.325Z",
        ),
      ).rejects.toThrow(new ConflictError(ConflictError.PERSIST_RACE_MESSAGE));
    });
  });

  describe("findByPaygovTrackingId", () => {
    it("returns a TransactionModel when a matching paygovTrackingId exists", async () => {
      const builder = spyOnQuery();
      const row = {
        agencyTrackingId: "TEST-LOOKUP-01",
        paygovTrackingId: "TRACK-123",
      };
      builder.findOne.mockResolvedValueOnce(row);

      const found = await TransactionModel.findByPaygovTrackingId("TRACK-123");

      expect(builder.findOne).toHaveBeenCalledWith({
        paygovTrackingId: "TRACK-123",
      });
      expect(found).toBeDefined();
      expect(found?.paygovTrackingId).toBe("TRACK-123");
      expect(found?.agencyTrackingId).toBe("TEST-LOOKUP-01");
    });

    it("returns undefined when no matching paygovTrackingId exists", async () => {
      const builder = spyOnQuery();
      builder.findOne.mockResolvedValueOnce(undefined);

      const found = await TransactionModel.findByPaygovTrackingId(
        "NON-EXISTENT-TRACKING",
      );
      expect(found).toBeUndefined();
    });
  });

  describe("updateToInitiated", () => {
    // FLAGGED: main's version referenced `agencyTrackingId`, a variable set as a side effect
    // of the earlier "createReceived" test in a different describe block -- an implicit
    // cross-test ordering dependency that only worked because of file declaration order.
    // There's no shared mock state to preserve here, so this uses a literal id instead.
    // Also, main's test read back `updated?.transactionStatus` via a follow-up
    // `TransactionModel.query().findById(...)` call, but the real `updateToInitiated`
    // returns `Promise<void>` -- that read-back only ever worked because the old mock kept
    // its own shared `mockTransaction` object across calls. There's no equivalent production
    // behavior to assert on, so that part of the test is dropped in favor of asserting the
    // patch/where call directly.
    it("should update transaction to initiated", async () => {
      const builder = spyOnQuery();
      const paygovToken = "TOKEN123456";

      await TransactionModel.updateToInitiated("TEST-123", paygovToken);

      expect(builder.patch).toHaveBeenCalledWith({
        transactionStatus: "initiated",
        paygovToken,
      });
      expect(builder.where).toHaveBeenCalledWith(
        "agencyTrackingId",
        "TEST-123",
      );
    });
  });

  describe("findByPaygovToken", () => {
    it("should return a TransactionModel when a matching token exists", async () => {
      const builder = spyOnQuery();
      const paygovToken = "PAYGOV-TOKEN-123";
      const row = { agencyTrackingId: "TEST-456", paygovToken };
      builder.findOne.mockResolvedValueOnce(row);

      const found = await TransactionModel.findByPaygovToken(paygovToken);

      expect(builder.findOne).toHaveBeenCalledWith({ paygovToken });
      expect(found).toBeDefined();
      expect(found?.paygovToken).toBe(paygovToken);
      expect(found?.agencyTrackingId).toBe("TEST-456");
    });

    it("should return undefined when no matching token exists", async () => {
      const builder = spyOnQuery();
      builder.findOne.mockResolvedValueOnce(undefined);

      const found =
        await TransactionModel.findByPaygovToken("NON-EXISTENT-TOKEN");
      expect(found).toBeUndefined();
    });
  });

  describe("findByReferenceId", () => {
    const referenceId = "550e8400-e29b-41d4-a716-446655440000";

    it("returns the matching transaction(s) when the reference id exists", async () => {
      const builder = spyOnQuery();
      builder.resolvesTo = [
        { agencyTrackingId: "TEST-REF-1", transactionReferenceId: referenceId },
      ];

      const found = await TransactionModel.findByReferenceId(referenceId);

      expect(builder.where).toHaveBeenCalledWith({
        transactionReferenceId: referenceId,
      });
      expect(found).toHaveLength(1);
      expect(found[0].transactionReferenceId).toBe(referenceId);
    });

    it("returns an empty array when the reference id is not found", async () => {
      const builder = spyOnQuery();
      builder.resolvesTo = [];

      const found = await TransactionModel.findByReferenceId(
        "00000000-0000-0000-0000-000000000000",
      );
      expect(found).toEqual([]);
    });
  });

  describe("findPendingOrProcessedByReferenceId", () => {
    const clientName = "test-client";
    const referenceId = "TXN-REF-001";
    const paygovToken = "TOKEN-PENDING-123";

    it("returns a transaction when status is pending/processed and referenceId matches", async () => {
      const builder = spyOnQuery();
      const row = {
        agencyTrackingId: "TEST-789",
        transactionReferenceId: referenceId,
      };
      builder.first.mockResolvedValueOnce(row);

      const found = await TransactionModel.findPendingOrProcessedByReferenceId(
        clientName,
        referenceId,
        { excludeToken: "OTHER-TOKEN" },
      );

      expect(builder.whereIn).toHaveBeenCalledWith("transactionStatus", [
        "pending",
        "processed",
      ]);
      expect(found).toBeDefined();
      expect(found?.transactionReferenceId).toBe(referenceId);
    });

    it("returns undefined when referenceId does not match", async () => {
      const builder = spyOnQuery();
      builder.first.mockResolvedValueOnce(undefined);

      const found = await TransactionModel.findPendingOrProcessedByReferenceId(
        clientName,
        "DIFFERENT-REF",
        { excludeToken: "OTHER-TOKEN" },
      );

      expect(builder.where).toHaveBeenCalledWith(
        "transactionReferenceId",
        "DIFFERENT-REF",
      );
      expect(found).toBeUndefined();
    });

    it("skips the token exclusion when no token is given (initPayment has none yet)", async () => {
      const builder = spyOnQuery();
      const row = { agencyTrackingId: "TEST-789", paygovToken };
      builder.first.mockResolvedValueOnce(row);

      const found = await TransactionModel.findPendingOrProcessedByReferenceId(
        clientName,
        referenceId,
      );

      expect(builder.whereNot).not.toHaveBeenCalled();
      expect(found).toBe(row);
    });

    it("returns undefined when the matching transaction is the excluded token", async () => {
      const builder = spyOnQuery();
      builder.first.mockResolvedValueOnce(undefined);

      const found = await TransactionModel.findPendingOrProcessedByReferenceId(
        clientName,
        referenceId,
        { excludeToken: paygovToken },
      );

      expect(builder.whereNot).toHaveBeenCalledWith("paygovToken", paygovToken);
      expect(found).toBeUndefined();
    });

    it("returns undefined when transaction status is not pending or processed", async () => {
      const builder = spyOnQuery();
      builder.first.mockResolvedValueOnce(undefined);

      const found = await TransactionModel.findPendingOrProcessedByReferenceId(
        clientName,
        referenceId,
        { excludeToken: "OTHER-TOKEN" },
      );

      expect(builder.whereIn).toHaveBeenCalledWith("transactionStatus", [
        "pending",
        "processed",
      ]);
      expect(found).toBeUndefined();
    });
  });

  describe("findByReferenceIdAndTransactionStatus", () => {
    const clientName = "test-client";
    const referenceId = "TXN-REF-001";

    it("filters by clientName, transactionReferenceId, and the given transactionStatus list", async () => {
      const builder = spyOnQuery();
      const row = { agencyTrackingId: "TEST-INFLIGHT" };
      builder.first.mockResolvedValueOnce(row);

      const found =
        await TransactionModel.findByReferenceIdAndTransactionStatus(
          clientName,
          referenceId,
          ["initiated", "processing", "pending", "processed"],
        );

      expect(builder.where).toHaveBeenCalledWith("clientName", clientName);
      expect(builder.where).toHaveBeenCalledWith(
        "transactionReferenceId",
        referenceId,
      );
      expect(builder.whereIn).toHaveBeenCalledWith("transactionStatus", [
        "initiated",
        "processing",
        "pending",
        "processed",
      ]);
      expect(found).toBe(row);
    });

    it("passes the caller's transactionStatus list through as-is rather than hardcoding one", async () => {
      const builder = spyOnQuery();
      builder.first.mockResolvedValueOnce(undefined);

      await TransactionModel.findByReferenceIdAndTransactionStatus(
        clientName,
        referenceId,
        ["failed"],
      );

      expect(builder.whereIn).toHaveBeenCalledWith("transactionStatus", [
        "failed",
      ]);
    });

    it("orders by createdAt ascending so the oldest matching attempt wins", async () => {
      const builder = spyOnQuery();
      builder.first.mockResolvedValueOnce(undefined);

      await TransactionModel.findByReferenceIdAndTransactionStatus(
        clientName,
        referenceId,
        ["initiated"],
      );

      expect(builder.orderBy).toHaveBeenCalledWith("createdAt", "asc");
    });

    it("returns undefined when there is no matching attempt", async () => {
      const builder = spyOnQuery();
      builder.first.mockResolvedValueOnce(undefined);

      const found =
        await TransactionModel.findByReferenceIdAndTransactionStatus(
          clientName,
          "NO-MATCH",
          ["initiated", "processing", "pending", "processed"],
        );

      expect(found).toBeUndefined();
    });
  });

  describe("queryLog", () => {
    const baseFilter = {
      from: new Date("2026-08-01T00:00:00Z"),
      to: new Date("2026-08-02T00:00:00Z"),
      sort: "lastUpdatedAt" as const,
      order: "desc" as const,
      limit: 50,
      offset: 0,
    };

    it("filters by timeframe only when no optional filters are given", async () => {
      const builder = spyOnQuery();
      builder.resolvesTo = [];

      await TransactionModel.queryLog(baseFilter);

      expect(builder.where).toHaveBeenCalledWith(
        "lastUpdatedAt",
        ">=",
        baseFilter.from,
      );
      expect(builder.andWhere).toHaveBeenCalledWith(
        "lastUpdatedAt",
        "<",
        baseFilter.to,
      );
      expect(builder.andWhere).not.toHaveBeenCalledWith(
        "paymentStatus",
        expect.anything(),
      );
      expect(builder.andWhereILike).not.toHaveBeenCalled();
    });

    it("filters by status, fee, and payment method when given", async () => {
      const builder = spyOnQuery();
      builder.resolvesTo = [];

      await TransactionModel.queryLog({
        ...baseFilter,
        status: "failed",
        fee: "PETITION_FILING_FEE",
        paymentMethod: "ach" as DbPaymentMethod,
      });

      expect(builder.andWhere).toHaveBeenCalledWith("paymentStatus", "failed");
      expect(builder.andWhere).toHaveBeenCalledWith(
        "fee",
        "PETITION_FILING_FEE",
      );
      expect(builder.andWhere).toHaveBeenCalledWith("paymentMethod", "ach");
    });

    it("filters by transaction status when given", async () => {
      const builder = spyOnQuery();
      builder.resolvesTo = [];

      await TransactionModel.queryLog({
        ...baseFilter,
        transactionStatus: "processed",
      });

      expect(builder.andWhere).toHaveBeenCalledWith(
        "transactionStatus",
        "processed",
      );
    });

    it("matches a metadata key with a case-insensitive substring, escaping LIKE wildcards", async () => {
      const builder = spyOnQuery();
      builder.resolvesTo = [];

      await TransactionModel.queryLog({
        ...baseFilter,
        metadataSearch: { key: "docketNumber", value: "50%_x" },
      });

      expect(builder.whereRaw).toHaveBeenCalledWith("metadata ->> ? ILIKE ?", [
        "docketNumber",
        "%50\\%\\_x%",
      ]);
    });

    it("omits the metadata predicate when no metadata search is given", async () => {
      const builder = spyOnQuery();
      builder.resolvesTo = [];

      await TransactionModel.queryLog({ ...baseFilter });

      expect(builder.whereRaw).not.toHaveBeenCalled();
    });

    it("skips the total query when withTotal is false", async () => {
      const builder = spyOnQuery();
      builder.resolvesTo = [];

      await TransactionModel.queryLog({ ...baseFilter, withTotal: false });

      expect(builder.resultSize).not.toHaveBeenCalled();
    });

    it("runs the total query when withTotal is not false", async () => {
      const builder = spyOnQuery();
      builder.resolvesTo = [];

      await TransactionModel.queryLog(baseFilter);

      expect(builder.resultSize).toHaveBeenCalled();
    });
  });

  describe("isStaleProcessingTransaction", () => {
    it("returns true for a transaction with status 'processing' and lastUpdatedAt older than 10 minutes", () => {
      const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000 - 1);
      const transaction = {
        transactionStatus: "processing",
        lastUpdatedAt: tenMinutesAgo.toISOString(),
      } as TransactionModel;
      const result = isStaleProcessingTransaction(transaction);
      expect(result).toBe(true);
    });

    it("returns false for a transaction with status 'processing' and lastUpdatedAt within 10 minutes", () => {
      const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
      const transaction = {
        transactionStatus: "processing",
        lastUpdatedAt: fiveMinutesAgo.toISOString(),
      } as TransactionModel;
      const result = isStaleProcessingTransaction(transaction);
      expect(result).toBe(false);
    });

    it("returns false for a transaction with status other than 'processing'", () => {
      const transaction = {
        transactionStatus: "pending",
        lastUpdatedAt: new Date().toISOString(),
      } as TransactionModel;
      const result = isStaleProcessingTransaction(transaction);
      expect(result).toBe(false);
    });
  });

  describe("isExpiredInitiatedTransaction", () => {
    const agoIso = (ms: number) => new Date(Date.now() - ms).toISOString();

    it("returns true for an 'initiated' transaction created past the token TTL", () => {
      const transaction = {
        transactionStatus: "initiated",
        createdAt: agoIso(MAX_TOKEN_AGE_MS + 1000),
      } as TransactionModel;

      expect(isExpiredInitiatedTransaction(transaction)).toBe(true);
    });

    it("returns false for an 'initiated' transaction created within the token TTL", () => {
      const transaction = {
        transactionStatus: "initiated",
        createdAt: agoIso(MAX_TOKEN_AGE_MS - 1000),
      } as TransactionModel;

      expect(isExpiredInitiatedTransaction(transaction)).toBe(false);
    });

    // Date.now() is frozen: reading it twice can straddle a millisecond and flip the result.
    it("returns false exactly at the TTL boundary", () => {
      const now = Date.now();
      jest.spyOn(Date, "now").mockReturnValue(now);
      const transaction = {
        transactionStatus: "initiated",
        createdAt: new Date(now - MAX_TOKEN_AGE_MS).toISOString(),
      } as TransactionModel;

      expect(isExpiredInitiatedTransaction(transaction)).toBe(false);
    });

    it("ignores lastUpdatedAt when deciding expiry", () => {
      const transaction = {
        transactionStatus: "initiated",
        createdAt: agoIso(MAX_TOKEN_AGE_MS + 1000),
        lastUpdatedAt: new Date().toISOString(),
      } as TransactionModel;

      expect(isExpiredInitiatedTransaction(transaction)).toBe(true);
    });

    it.each(["received", "processing", "processed", "failed", "pending"])(
      "returns false for a '%s' transaction however old",
      (transactionStatus) => {
        const transaction = {
          transactionStatus,
          createdAt: agoIso(MAX_TOKEN_AGE_MS * 10),
        } as TransactionModel;

        expect(isExpiredInitiatedTransaction(transaction)).toBe(false);
      },
    );
  });

  describe("replaceObservedProcessing", () => {
    const expectedLastUpdatedAt = "2026-11-18 19:02:13.325123+00";

    const existingTransaction = {
      agencyTrackingId: "EXISTING-123",
      clientName: "test-client",
      transactionReferenceId: "TXN-REF-001",
      fee: "PETITION_FILING_FEE",
      transactionStatus: "processing",
      lastUpdatedAt: expectedLastUpdatedAt,
    };

    const replacementData = {
      agencyTrackingId: "NEW-456",
      clientName: "test-client",
      transactionReferenceId: "TXN-REF-001",
      fee: "PETITION_FILING_FEE",
      transactionAmount: 60,
    };

    const setup = () => {
      const builder = spyOnQuery();

      const trx = {} as never;

      const transaction = jest.fn(
        async (callback: (trx: never) => Promise<unknown>) => {
          return callback(trx);
        },
      );

      getKnexMock.mockResolvedValue({
        transaction,
      } as never);

      return { builder, transaction };
    };

    it("marks the existing processing transaction as failed and creates a replacement", async () => {
      const { builder, transaction } = setup();

      builder.first.mockResolvedValueOnce(existingTransaction);
      builder.resolvesTo = 1;

      const replacement = {
        ...replacementData,
        transactionStatus: "received",
        paymentStatus: "pending",
      };

      builder.insertAndFetch.mockResolvedValueOnce(replacement);

      const result = await TransactionModel.replaceObservedProcessing(
        existingTransaction.agencyTrackingId,
        expectedLastUpdatedAt,
        replacementData,
        4061,
        "No data found for search criteria entered",
      );

      expect(transaction).toHaveBeenCalledTimes(1);

      expect(builder.forUpdate).toHaveBeenCalled();

      expect(builder.patch).toHaveBeenCalledWith({
        transactionStatus: "failed",
        paymentStatus: "failed",
        returnCode: 4061,
        returnDetail: "No data found for search criteria entered",
      });

      expect(builder.where).toHaveBeenCalledWith(
        "lastUpdatedAt",
        expectedLastUpdatedAt,
      );

      expect(builder.insertAndFetch).toHaveBeenCalledWith({
        ...replacementData,
        paymentStatus: "pending",
        transactionStatus: "received",
      });

      expect(result).toEqual(replacement);
    });

    it("rejects replacement when the existing transaction is no longer processing", async () => {
      const { builder } = setup();

      builder.first.mockResolvedValueOnce({
        ...existingTransaction,
        transactionStatus: "processed",
      });

      await expect(
        TransactionModel.replaceObservedProcessing(
          existingTransaction.agencyTrackingId,
          expectedLastUpdatedAt,
          replacementData,
        ),
      ).rejects.toThrow(new ConflictError(ConflictError.PERSIST_RACE_MESSAGE));

      expect(builder.patch).not.toHaveBeenCalled();
      expect(builder.insertAndFetch).not.toHaveBeenCalled();
    });

    it("rejects replacement when the existing transaction no longer exists", async () => {
      const { builder } = setup();

      builder.first.mockResolvedValueOnce(undefined);

      await expect(
        TransactionModel.replaceObservedProcessing(
          existingTransaction.agencyTrackingId,
          expectedLastUpdatedAt,
          replacementData,
        ),
      ).rejects.toThrow(new ConflictError(ConflictError.PERSIST_RACE_MESSAGE));

      expect(builder.patch).not.toHaveBeenCalled();
      expect(builder.insertAndFetch).not.toHaveBeenCalled();
    });

    it("rejects replacement when lastUpdatedAt changed", async () => {
      const { builder } = setup();

      builder.first.mockResolvedValueOnce(existingTransaction);

      // Simulate the compare-and-swap UPDATE affecting zero rows.
      builder.resolvesTo = 0;

      await expect(
        TransactionModel.replaceObservedProcessing(
          existingTransaction.agencyTrackingId,
          expectedLastUpdatedAt,
          replacementData,
        ),
      ).rejects.toThrow(new ConflictError(ConflictError.PERSIST_RACE_MESSAGE));

      expect(builder.where).toHaveBeenCalledWith(
        "lastUpdatedAt",
        expectedLastUpdatedAt,
      );

      expect(builder.insertAndFetch).not.toHaveBeenCalled();
    });

    it("propagates an insertion failure", async () => {
      const { builder } = setup();

      builder.first.mockResolvedValueOnce(existingTransaction);
      builder.resolvesTo = 1;

      const insertError = Object.assign(
        new Error("duplicate key value violates unique constraint"),
        { code: "23505" },
      );

      builder.insertAndFetch.mockRejectedValueOnce(insertError);

      await expect(
        TransactionModel.replaceObservedProcessing(
          existingTransaction.agencyTrackingId,
          expectedLastUpdatedAt,
          replacementData,
        ),
      ).rejects.toBe(insertError);

      expect(builder.patch).toHaveBeenCalled();
      expect(builder.insertAndFetch).toHaveBeenCalled();
    });

    it("rejects replacement when the client or reference ID differs", async () => {
      const { builder } = setup();

      builder.first.mockResolvedValueOnce(existingTransaction);

      await expect(
        TransactionModel.replaceObservedProcessing(
          existingTransaction.agencyTrackingId,
          expectedLastUpdatedAt,
          {
            ...replacementData,
            clientName: "different-client",
          },
        ),
      ).rejects.toThrow(new ConflictError(ConflictError.PERSIST_RACE_MESSAGE));

      expect(builder.patch).not.toHaveBeenCalled();
      expect(builder.insertAndFetch).not.toHaveBeenCalled();
    });
  });
});
