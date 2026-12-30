import { MAX_TOKEN_AGE_MS } from "@/config/constants";
import { ConflictError } from "../errors/conflict";
import { GoneError } from "../errors/gone";
import TransactionModel from "./TransactionModel";

const mockTrx = { __trx: true };

jest.mock("./knex", () => ({
  getKnex: jest.fn(),
}));

import { getKnex } from "./knex";

const getKnexMock = getKnex as jest.MockedFunction<typeof getKnex>;

type QueryStep =
  | { kind: "first"; result: TransactionModel | undefined }
  | { kind: "patchAndFetchById"; result: TransactionModel };

const baseRow = (): TransactionModel =>
  ({
    agencyTrackingId: "agency-001",
    paygovToken: "token-abc",
    clientName: "Test Client",
    transactionReferenceId: "ref-123",
    transactionStatus: "initiated",
    paymentStatus: "pending",
    fee: "fee-123",
    createdAt: new Date().toISOString(),
    lastUpdatedAt: new Date().toISOString(),
  }) as TransactionModel;

const buildQueryMock = (steps: QueryStep[]) => {
  let stepIndex = 0;

  const next = () => {
    const step = steps[stepIndex++];
    if (!step) {
      throw new Error(`Unexpected query() call #${stepIndex}`);
    }
    return step;
  };

  const chain: Record<string, jest.Mock> = {
    select: jest.fn(),
    where: jest.fn(),
    whereIn: jest.fn(),
    whereNot: jest.fn(),
    orderBy: jest.fn(),
    forUpdate: jest.fn(),
    noWait: jest.fn(),
    first: jest.fn(),
    patchAndFetchById: jest.fn(),
  };

  for (const key of Object.keys(chain)) {
    if (key === "first") {
      chain.first.mockImplementation(async () => {
        const step = next();
        if (step.kind !== "first") {
          throw new Error(`Expected first(), got ${step.kind}`);
        }
        return step.result;
      });
    } else if (key === "patchAndFetchById") {
      chain.patchAndFetchById.mockImplementation(async () => {
        const step = next();
        if (step.kind !== "patchAndFetchById") {
          throw new Error(`Expected patchAndFetchById(), got ${step.kind}`);
        }
        return step.result;
      });
    } else {
      chain[key].mockReturnValue(chain);
    }
  }

  return chain;
};

beforeEach(() => {
  getKnexMock.mockResolvedValue({
    transaction: (cb: (trx: typeof mockTrx) => Promise<unknown>) => cb(mockTrx),
  } as never);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("TransactionModel.claimForProcessing", () => {
  it("returns undefined when no row exists for the token", async () => {
    jest
      .spyOn(TransactionModel, "query")
      .mockReturnValue(
        buildQueryMock([{ kind: "first", result: undefined }]) as never,
      );

    await expect(
      TransactionModel.claimForProcessing("missing-token"),
    ).resolves.toBeUndefined();
  });

  it("claims an initiated row by setting status to processing", async () => {
    const row = baseRow();
    const claimed = {
      ...row,
      transactionStatus: "processing",
    } as TransactionModel;

    jest.spyOn(TransactionModel, "query").mockReturnValue(
      buildQueryMock([
        { kind: "first", result: row },
        { kind: "first", result: undefined },
        { kind: "patchAndFetchById", result: claimed },
      ]) as never,
    );

    const result = await TransactionModel.claimForProcessing("token-abc");
    expect(result?.transactionStatus).toBe("processing");
  });

  it("throws GoneError when an initiated row's token has expired", async () => {
    const row = {
      ...baseRow(),
      createdAt: new Date(Date.now() - MAX_TOKEN_AGE_MS - 1_000).toISOString(),
    } as TransactionModel;

    jest.spyOn(TransactionModel, "query").mockReturnValue(
      buildQueryMock([
        { kind: "first", result: row },
        { kind: "first", result: undefined },
      ]) as never,
    );

    await expect(
      TransactionModel.claimForProcessing("token-abc"),
    ).rejects.toThrow(GoneError);
  });

  it("throws GoneError when a sibling is already pending or processed", async () => {
    const row = baseRow();
    const sibling = {
      ...row,
      agencyTrackingId: "agency-002",
      paygovToken: "other-token",
      transactionStatus: "processed",
    } as TransactionModel;

    jest.spyOn(TransactionModel, "query").mockReturnValue(
      buildQueryMock([
        { kind: "first", result: row },
        { kind: "first", result: sibling },
      ]) as never,
    );

    await expect(
      TransactionModel.claimForProcessing("token-abc"),
    ).rejects.toThrow(GoneError);
  });

  it("throws ConflictError when the row is already processing (fresh)", async () => {
    const row = {
      ...baseRow(),
      transactionStatus: "processing",
      lastUpdatedAt: new Date().toISOString(),
    } as TransactionModel;

    jest.spyOn(TransactionModel, "query").mockReturnValue(
      buildQueryMock([
        { kind: "first", result: row },
        { kind: "first", result: undefined },
      ]) as never,
    );

    await expect(
      TransactionModel.claimForProcessing("token-abc"),
    ).rejects.toThrow(
      new ConflictError(ConflictError.PAYMENT_IN_FLIGHT_MESSAGE),
    );
  });

  it("throws ConflictError, not GoneError, when a fresh processing row's token is technically expired", async () => {
    const row = {
      ...baseRow(),
      transactionStatus: "processing",
      lastUpdatedAt: new Date().toISOString(),
      createdAt: new Date(Date.now() - MAX_TOKEN_AGE_MS - 1_000).toISOString(),
    } as TransactionModel;

    jest.spyOn(TransactionModel, "query").mockReturnValue(
      buildQueryMock([
        { kind: "first", result: row },
        { kind: "first", result: undefined },
      ]) as never,
    );

    await expect(
      TransactionModel.claimForProcessing("token-abc"),
    ).rejects.toThrow(
      new ConflictError(ConflictError.PAYMENT_IN_FLIGHT_MESSAGE),
    );
  });

  it("rejects a stale processing transaction without reclaiming it", async () => {
    const staleTime = new Date(Date.now() - 601_000).toISOString();

    const row = {
      ...baseRow(),
      transactionStatus: "processing",
      lastUpdatedAt: staleTime,
    } as TransactionModel;

    const queryMock = buildQueryMock([
      { kind: "first", result: row },
      { kind: "first", result: undefined },
    ]);

    jest.spyOn(TransactionModel, "query").mockReturnValue(queryMock as never);

    await expect(
      TransactionModel.claimForProcessing("token-abc"),
    ).rejects.toThrow(
      new ConflictError(ConflictError.PAYMENT_IN_FLIGHT_MESSAGE),
    );

    // A stale processing transaction must not be reclaimed automatically.
    expect(queryMock.patchAndFetchById).not.toHaveBeenCalled();

    // The transaction must remain in its original processing state.
    expect(row.transactionStatus).toBe("processing");
    expect(row.lastUpdatedAt).toBe(staleTime);
  });

  it("rejects an expired stale processing transaction without reclaiming it", async () => {
    const row = {
      ...baseRow(),
      transactionStatus: "processing",
      lastUpdatedAt: new Date(Date.now() - 601_000).toISOString(),
      createdAt: new Date(Date.now() - MAX_TOKEN_AGE_MS - 1_000).toISOString(),
    } as TransactionModel;

    const queryMock = buildQueryMock([
      { kind: "first", result: row },
      { kind: "first", result: undefined },
    ]);

    jest.spyOn(TransactionModel, "query").mockReturnValue(queryMock as never);

    await expect(
      TransactionModel.claimForProcessing("token-abc"),
    ).rejects.toThrow(
      new ConflictError(ConflictError.PAYMENT_IN_FLIGHT_MESSAGE),
    );

    // Even an expired token must not bypass processing reconciliation.
    expect(queryMock.patchAndFetchById).not.toHaveBeenCalled();

    // The transaction remains processing until its outcome is confirmed.
    expect(row.transactionStatus).toBe("processing");
  });

  it("throws GoneError when transaction status is not initiated or processing", async () => {
    const row = {
      ...baseRow(),
      transactionStatus: "failed",
    } as TransactionModel;

    jest.spyOn(TransactionModel, "query").mockReturnValue(
      buildQueryMock([
        { kind: "first", result: row },
        { kind: "first", result: undefined },
      ]) as never,
    );

    await expect(
      TransactionModel.claimForProcessing("token-abc"),
    ).rejects.toThrow(GoneError);
  });

  it("propagates Postgres lock-not-available errors from the transaction", async () => {
    getKnexMock.mockResolvedValue({
      transaction: async () => {
        const err = new Error("could not obtain lock on row") as Error & {
          code: string;
        };
        err.code = "55P03";
        throw err;
      },
    } as never);

    await expect(
      TransactionModel.claimForProcessing("token-abc"),
    ).rejects.toMatchObject({
      code: "55P03",
    });
  });

  it("reclaims a processing transaction when the observed timestamp matches", async () => {
    const observedAt = "2026-12-30 12:00:00.123456";

    const row = {
      ...baseRow(),
      transactionStatus: "processing",
      lastUpdatedAt: observedAt,
    } as TransactionModel;

    const reclaimed = {
      ...row,
      lastUpdatedAt: "2026-12-30 12:00:01.123456",
    } as TransactionModel;

    const queryMock = buildQueryMock([
      { kind: "first", result: row },
      { kind: "first", result: undefined },
      { kind: "patchAndFetchById", result: reclaimed },
    ]);

    jest.spyOn(TransactionModel, "query").mockReturnValue(queryMock as never);

    const result = await TransactionModel.claimForProcessing("token-abc", {
      reclaimObservedAt: observedAt,
    });

    expect(result?.transactionStatus).toBe("processing");
    expect(result?.lastUpdatedAt).not.toBe(observedAt);
    expect(queryMock.patchAndFetchById).toHaveBeenCalledWith(
      row.agencyTrackingId,
      {
        transactionStatus: "processing",
      },
    );
  });

  it("rejects reclaim when the observed timestamp does not match", async () => {
    const row = {
      ...baseRow(),
      transactionStatus: "processing",
      lastUpdatedAt: "2026-12-30 12:00:00.123456",
    } as TransactionModel;

    const queryMock = buildQueryMock([
      { kind: "first", result: row },
      { kind: "first", result: undefined },
    ]);

    jest.spyOn(TransactionModel, "query").mockReturnValue(queryMock as never);

    await expect(
      TransactionModel.claimForProcessing("token-abc", {
        reclaimObservedAt: "2026-12-30 12:00:00.123455",
      }),
    ).rejects.toThrow(
      new ConflictError(ConflictError.PAYMENT_IN_FLIGHT_MESSAGE),
    );

    expect(queryMock.patchAndFetchById).not.toHaveBeenCalled();
  });

  it("rejects reclaim when the token has expired", async () => {
    const observedAt = "2026-12-30 12:00:00.123456";

    const row = {
      ...baseRow(),
      transactionStatus: "processing",
      lastUpdatedAt: observedAt,
      createdAt: new Date(Date.now() - MAX_TOKEN_AGE_MS - 1_000).toISOString(),
    } as TransactionModel;

    const queryMock = buildQueryMock([
      { kind: "first", result: row },
      { kind: "first", result: undefined },
    ]);

    jest.spyOn(TransactionModel, "query").mockReturnValue(queryMock as never);

    await expect(
      TransactionModel.claimForProcessing("token-abc", {
        reclaimObservedAt: observedAt,
      }),
    ).rejects.toThrow(GoneError);

    expect(queryMock.patchAndFetchById).not.toHaveBeenCalled();
  });
});
