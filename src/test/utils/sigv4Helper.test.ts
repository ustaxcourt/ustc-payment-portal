import {
  recomputeSigV4,
  redactSigV4Secrets,
  SIGNATURE_MAX_RETRIES,
  SIGNATURE_RETRY_DELAY_MS,
  signedFetchWithCredentials,
  signRequest,
} from "../integration/sigv4Helper";

const FAKE_CREDENTIALS = {
  accessKeyId: "AKIDFAKEFORTESTS0000",
  secretAccessKey: "fake-secret-access-key-for-unit-tests",
  sessionToken: "FAKESESSIONTOKENabc123+/=",
};
const URL_UNDER_TEST = "https://abc123.execute-api.us-east-1.amazonaws.com/dev/test";

type FetchInit = { method?: string; headers: Record<string, string> };

const canonicalHashOf = (url: string, init: FetchInit): string => {
  const result = recomputeSigV4({
    method: init.method ?? "GET",
    url,
    headers: init.headers,
    secretAccessKey: FAKE_CREDENTIALS.secretAccessKey,
  });
  if (!result) {
    throw new Error("request was not signed");
  }
  return result.canonicalRequestHash;
};

// Matches the real gateway body: raw newlines inside the "message" string make it invalid JSON.
const mismatchResponse = (stringToSignHash: string): Response =>
  new Response(
    '{"message":"The request signature we calculated does not match the signature you provided.\n\n' +
      "The Canonical String for this request should have been\n" +
      `'GET\n/dev/test\n\nhost:abc123.execute-api.us-east-1.amazonaws.com\nx-amz-security-token:${FAKE_CREDENTIALS.sessionToken}\n'\n\n` +
      "The String-to-Sign should have been\n" +
      `'AWS4-HMAC-SHA256\n20261203T000000Z\n20261203/us-east-1/execute-api/aws4_request\n${stringToSignHash}'\n"}`,
    { status: 403, headers: { "x-amzn-requestid": "req-1", "x-amz-apigw-id": "apigw-1" } },
  );

// The gateway echoes back exactly what the client signed, i.e. the client was right.
const rejectCorrectSignature: typeof fetch = async (input, init) =>
  mismatchResponse(canonicalHashOf(String(input), init as unknown as FetchInit));

describe("sigv4Helper", () => {
  let fetchMock: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    fetchMock = jest.spyOn(global, "fetch");
    jest.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe("recomputeSigV4", () => {
    const withEnvCredentials = async <T>(fn: () => Promise<T>): Promise<T> => {
      const saved = { ...process.env };
      process.env.AWS_ACCESS_KEY_ID = FAKE_CREDENTIALS.accessKeyId;
      process.env.AWS_SECRET_ACCESS_KEY = FAKE_CREDENTIALS.secretAccessKey;
      process.env.AWS_SESSION_TOKEN = FAKE_CREDENTIALS.sessionToken;
      try {
        return await fn();
      } finally {
        process.env = saved;
      }
    };

    it("agrees with the smithy signer", async () => {
      const headers = await withEnvCredentials(() => signRequest(URL_UNDER_TEST, { method: "GET" }));

      const result = recomputeSigV4({
        method: "GET",
        url: URL_UNDER_TEST,
        headers,
        secretAccessKey: FAKE_CREDENTIALS.secretAccessKey,
      });

      expect(result?.signatureMatchesHeader).toBe(true);
    });

    it("reports a tampered signature as not matching", async () => {
      const headers = await withEnvCredentials(() => signRequest(URL_UNDER_TEST, { method: "GET" }));
      headers.authorization = headers.authorization.replace(/Signature=[a-f0-9]+/, `Signature=${"0".repeat(64)}`);

      const result = recomputeSigV4({
        method: "GET",
        url: URL_UNDER_TEST,
        headers,
        secretAccessKey: FAKE_CREDENTIALS.secretAccessKey,
      });

      expect(result?.signatureMatchesHeader).toBe(false);
    });

    it("returns undefined without a SigV4 authorization header", () => {
      expect(
        recomputeSigV4({ method: "GET", url: URL_UNDER_TEST, headers: {}, secretAccessKey: "x" }),
      ).toBeUndefined();
    });
  });

  describe("redactSigV4Secrets", () => {
    it("masks the session token echoed in a mismatch body", async () => {
      const body = await mismatchResponse("a".repeat(64)).text();

      const logged = redactSigV4Secrets(body);

      expect(logged).not.toContain(FAKE_CREDENTIALS.sessionToken);
      expect(logged).toContain("x-amz-security-token:[REDACTED]");
    });

    it("masks the token, access key ID and signature in raw text", () => {
      const logged = redactSigV4Secrets(
        `x-amz-security-token: ${FAKE_CREDENTIALS.sessionToken} Credential=${FAKE_CREDENTIALS.accessKeyId}/20261203/us-east-1/execute-api/aws4_request, Signature=${"f".repeat(64)}`,
      );

      expect(logged).not.toContain(FAKE_CREDENTIALS.sessionToken);
      expect(logged).not.toContain(FAKE_CREDENTIALS.accessKeyId);
      expect(logged).not.toContain("f".repeat(64));
      expect(logged).toContain("Credential=[REDACTED]/20261203");
    });

    it("leaves ordinary messages readable", () => {
      expect(redactSigV4Secrets({ message: "Forbidden" })).toBe('{"message":"Forbidden"}');
    });
  });

  describe("signedFetchWithCredentials retry", () => {
    // The real delay is 10s per retry; fake timers keep the unit suite fast.
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it("does not retry a successful request", async () => {
      fetchMock.mockResolvedValueOnce(new Response("ok", { status: 200 }));

      const result = await signedFetchWithCredentials(URL_UNDER_TEST, FAKE_CREDENTIALS);

      expect(result.status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("waits the full retry delay, then retries with a fresh signature when the gateway rejects a correct signature", async () => {
      fetchMock
        .mockImplementationOnce(rejectCorrectSignature)
        .mockResolvedValueOnce(new Response("ok", { status: 200 }));

      const pending = signedFetchWithCredentials(URL_UNDER_TEST, FAKE_CREDENTIALS);
      await jest.advanceTimersByTimeAsync(SIGNATURE_RETRY_DELAY_MS - 1);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(1);
      const result = await pending;

      expect(result.status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const [firstInit, retryInit] = fetchMock.mock.calls.map(([, init]) => init as FetchInit);
      expect(retryInit.headers["x-amz-date"]).not.toBe(firstInit.headers["x-amz-date"]);
    });

    it("keeps retrying through a burst and returns the first success", async () => {
      fetchMock
        .mockImplementationOnce(rejectCorrectSignature)
        .mockImplementationOnce(rejectCorrectSignature)
        .mockImplementationOnce(rejectCorrectSignature)
        .mockResolvedValueOnce(new Response("ok", { status: 200 }));

      const pending = signedFetchWithCredentials(URL_UNDER_TEST, FAKE_CREDENTIALS);
      await jest.advanceTimersByTimeAsync(SIGNATURE_RETRY_DELAY_MS * 3);
      const result = await pending;

      expect(result.status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(4);
    });

    it("returns the last 403 after exhausting every retry", async () => {
      fetchMock.mockImplementation(rejectCorrectSignature);

      const pending = signedFetchWithCredentials(URL_UNDER_TEST, FAKE_CREDENTIALS);
      await jest.advanceTimersByTimeAsync(SIGNATURE_RETRY_DELAY_MS * SIGNATURE_MAX_RETRIES);
      const result = await pending;

      expect(result.status).toBe(403);
      expect(fetchMock).toHaveBeenCalledTimes(SIGNATURE_MAX_RETRIES + 1);
    });

    it("does not retry when the server's canonical request differs from the client's", async () => {
      fetchMock.mockResolvedValueOnce(mismatchResponse("b".repeat(64)));

      const result = await signedFetchWithCredentials(URL_UNDER_TEST, FAKE_CREDENTIALS);

      expect(result.status).toBe(403);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("does not retry a 403 that is not a signature mismatch", async () => {
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "Client not registered" }), { status: 403 }),
      );

      const result = await signedFetchWithCredentials(URL_UNDER_TEST, FAKE_CREDENTIALS);

      expect(result.status).toBe(403);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});
