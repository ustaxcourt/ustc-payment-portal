import { request } from "node:https";
import {
  assumeRole,
  hasSigningCredentials,
  mustGetBaseUrl,
  signedFetch,
  signedFetchWithCredentials,
  signRequest,
  skipCiOnlyTest,
} from "./sigv4Helper";

jest.setTimeout(20000); // end-to-end calls can exceed Jest's 5s default

const parseJsonOrText = async (result: Response): Promise<any> => {
  const raw = await result.text();
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
};

// Sent on its own connection (agent: false => Connection: close). After a signature-mismatch
// rejection on the shared fetch pool, CI saw the next valid signed GET /test fail intermittently
// (cause inferred from experiments, not confirmed).
const postOnFreshConnection = (
  url: string,
  requestHeaders: Record<string, string>,
  payload: string,
): Promise<Response> =>
  new Promise((resolve, reject) => {
    const req = request(url, { method: "POST", headers: requestHeaders, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () =>
        // 500 stands in for a missing status so Response() doesn't throw; it still fails a 403 assertion.
        resolve(new Response(Buffer.concat(chunks).toString("utf8"), { status: res.statusCode ?? 500 }),
        ),
      );
    });
    req.setTimeout(10000, () => req.destroy(new Error("Request timed out after 10s")));
    req.on("error", reject);
    req.end(payload);
  });

const body = JSON.stringify({
  transactionReferenceId: "550e8400-e29b-41d4-a716-446655440000",
  fee: "PETITION_FILING_FEE",
  urlSuccess: "https://example.com",
  urlCancel: "https://example.com",
  metadata: { docketNumber: "123-26" },
});

const headers: Record<string, string> = {
  "Content-Type": "application/json",
};

/**
 * PURPOSE
 * -------
 * Validates that API Gateway enforces AWS_IAM authorization on /init:
 *   - Signed requests   → not 403  (request passed auth, reached Lambda)
 *   - Unsigned requests → 403  (rejected by API Gateway)
 *   - Tampered signatures → 403 (API Gateway detects signature mismatch)
 *
 * The signed test asserts "not 403" rather than "exactly 200" because Lambda may
 * return 400 for validation reasons (e.g. unseeded fees table). Any non-403 proves
 * the request passed SigV4 auth and reached the handler. Requires the caller's IAM
 * role to be registered in client-permissions (true in CI, not necessarily locally).
 *
 * HOW TO RUN
 * ----------
 * Requires AWS credentials in the environment (IAM role or static keys with
 * execute-api:Invoke permission on the deployed API Gateway).
 *
 *   BASE_URL=https://<api-id>.execute-api.us-east-1.amazonaws.com/<stage> \
 *   AWS_REGION=us-east-1 npx jest sigv4Smoke
 */
const describeWithCreds = hasSigningCredentials() ? describe : describe.skip;

describeWithCreds("SigV4 enforcement on protected endpoints", () => {
  let apiBaseUrl: string;

  beforeAll(() => {
    apiBaseUrl = mustGetBaseUrl();
  });

  it("signed request passes API Gateway auth", async () => {
    const result = await signedFetch(`${apiBaseUrl}/init`, {
      method: "POST",
      headers,
      body,
    });

    const data = await parseJsonOrText(result);
    console.log("Signed request response:", result.status, data);

    // A 403 means API Gateway rejected the SigV4 signature.
    // Any other status (200, 400) proves auth passed and Lambda was invoked.
    // Note: running locally with an unregistered role returns a Lambda-level 403
    // ("Client not registered") which will fail here — that's expected. In CI the
    // deployer role is registered in client-permissions.
    expect(result.status).not.toBe(403);
  });

  it("unsigned request returns 403", async () => {
    const result = await fetch(`${apiBaseUrl}/init`, {
      method: "POST",
      headers,
      body,
    });

    const data = await parseJsonOrText(result);
    console.log("Unsigned request response:", result.status, data);

    expect(result.status).toBe(403);
    if (typeof data === "object" && data !== null) {
      expect(data).toHaveProperty("message");
      expect((data as { message: string }).message).toMatch(/Missing Authentication Token|Forbidden/i);
    }
  });

});

describeWithCreds("Unsigned auth rejection", () => {
  let apiBaseUrl: string;

  beforeAll(() => {
    apiBaseUrl = mustGetBaseUrl();
  });

  it("unsigned GET /test returns 403", async () => {
    const result = await fetch(`${apiBaseUrl}/test`, {
      method: "GET",
    });

    const data = await parseJsonOrText(result);
    console.log("Unsigned request response:", result.status, data);

    expect(result.status).toBe(403);
    if (typeof data === "object" && data !== null) {
      expect(data.message).toMatch(/Missing Authentication Token|Forbidden/i);
    }
  });

  it("unsigned POST /init returns 403", async () => {
    const result = await fetch(`${apiBaseUrl}/init`, {
      method: "POST",
    });

    const data = await parseJsonOrText(result);
    console.log("Unsigned request response:", result.status, data);

    expect(result.status).toBe(403);
    if (typeof data === "object" && data !== null) {
      expect(data.message).toMatch(/Missing Authentication Token|Forbidden/i);
    }
  });
});

describeWithCreds("SigV4 helper behavior and credential handling", () => {
  let apiBaseUrl: string;

  beforeAll(() => {
    apiBaseUrl = mustGetBaseUrl();
  });

  it("signRequest returns SigV4 headers", async () => {
    const signedHeaders = await signRequest(`${apiBaseUrl}/test`, {
      method: "GET",
    });

    expect(signedHeaders.authorization).toMatch(/^AWS4-HMAC-SHA256/);
    expect(signedHeaders["x-amz-date"]).toBeDefined();
    expect(signedHeaders.host).toContain("execute-api");
  });

  it("signedFetchWithCredentials returns 200 with explicit credentials", async () => {
    if (skipCiOnlyTest("test requires credentials registered in CI client-permissions")) {
      return;
    }

    const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
    const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;

    if (!accessKeyId || !secretAccessKey) {
      throw new Error("AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY are required");
    }

    const result = await signedFetchWithCredentials(
      `${apiBaseUrl}/test`,
      {
        accessKeyId,
        secretAccessKey,
        sessionToken: process.env.AWS_SESSION_TOKEN,
      },
      { method: "GET" },
    );

    if (result.status !== 200) {
      // The request IDs are what an AWS Support case needs to trace a gateway-side rejection.
      console.log(
        "GET /test unexpected response:",
        result.status,
        {
          requestId: result.headers.get("x-amzn-requestid"),
          apigwId: result.headers.get("x-amz-apigw-id"),
        },
        await parseJsonOrText(result),
      );
    }
    expect(result.status).toBe(200);
  });
});

describeWithCreds("Credential guardrails", () => {
  let apiBaseUrl: string;

  beforeAll(() => {
    apiBaseUrl = mustGetBaseUrl();
  });

  it("throws a clear error when required AWS credentials are missing", async () => {
    const originalAccessKeyId = process.env.AWS_ACCESS_KEY_ID;
    const originalSecretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;

    try {
      delete process.env.AWS_ACCESS_KEY_ID;
      delete process.env.AWS_SECRET_ACCESS_KEY;

      await expect(
        signedFetch(`${apiBaseUrl}/test`, {
          method: "GET",
        }),
      ).rejects.toThrow(
        "AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY must be set to sign requests",
      );
    } finally {
      if (originalAccessKeyId) {
        process.env.AWS_ACCESS_KEY_ID = originalAccessKeyId;
      } else {
        delete process.env.AWS_ACCESS_KEY_ID;
      }

      if (originalSecretAccessKey) {
        process.env.AWS_SECRET_ACCESS_KEY = originalSecretAccessKey;
      } else {
        delete process.env.AWS_SECRET_ACCESS_KEY;
      }
    }
  });
});

/**
 * LAMBDA-LEVEL AUTHORIZATION TESTS
 * ================================
 * These tests validate that the Lambda correctly rejects requests that pass
 * API Gateway authentication but fail application-level authorization.
 *
 * REQUIREMENTS:
 * Set TEST_UNAUTHORIZED_ROLE_ARN environment variable to the ARN of a role that:
 *   - Is in an AWS account allowed by the API Gateway resource policy
 *   - Is NOT registered in the client-permissions Secrets Manager secret
 *
 * The Terraform creates this role automatically as `${namespace}-test-unauthorized-role`.
 * CI/CD passes the role ARN via Terraform outputs.
 *
 * These tests are skipped when TEST_UNAUTHORIZED_ROLE_ARN is not set.
 */
const testUnauthorizedRoleArn = process.env.TEST_UNAUTHORIZED_ROLE_ARN;
const describeLambdaAuth = testUnauthorizedRoleArn ? describe : describe.skip;

describeLambdaAuth("Lambda-level authorization", () => {
  let apiBaseUrl: string;

  beforeAll(() => {
    apiBaseUrl = mustGetBaseUrl();
  });

  it("unregistered client receives 403 with 'Client not registered'", async () => {
    // The test-unauthorized role's trust policy only allows the dev deployer role
    // to assume it. This test runs in CI where the runner IS already the deployer role.
    // Locally, this test is skipped because we cannot chain role assumptions with
    // the current helper (would require modifying assumeRole to accept explicit credentials).
    if (skipCiOnlyTest("test requires CI execution (runner must be deployer role)")) {
      return;
    }

    const credentials = await assumeRole(
      testUnauthorizedRoleArn!,
      "unregistered-client-test"
    );

    const result = await signedFetchWithCredentials(
      `${apiBaseUrl}/init`,
      credentials,
      {
        method: "POST",
        headers,
        body,
      }
    );

    const data = await parseJsonOrText(result);
    console.log("Unregistered client response:", result.status, data);

    expect(result.status).toBe(403);
    if (typeof data === "object" && data !== null) {
      expect(data).toHaveProperty("message");
      expect((data as { message: string }).message).toContain("Client not registered");
    }
  });
});

// Keep this last: when it ran before the signed GET /test call, that call failed
// intermittently in CI with a signature-mismatch 403. Order matters; cause not confirmed.
describeWithCreds("Tampered signature", () => {
  let apiBaseUrl: string;

  beforeAll(() => {
    apiBaseUrl = mustGetBaseUrl();
  });

  it("tampered signature returns 403", async () => {
    const signedHeaders = await signRequest(`${apiBaseUrl}/init`, {
      method: "POST",
      headers,
      body,
    });

    const tamperedAuth = signedHeaders.authorization.replace(
      /Signature=[a-f0-9]+/,
      "Signature=0000000000000000000000000000000000000000000000000000000000000000"
    );

    const result = await postOnFreshConnection(
      `${apiBaseUrl}/init`,
      { ...signedHeaders, authorization: tamperedAuth },
      body,
    );

    const data = await parseJsonOrText(result);
    console.log("Tampered signature response:", result.status, data);

    expect(result.status).toBe(403);
    if (typeof data === "object" && data !== null) {
      expect(data).toHaveProperty("message");
      expect((data as { message: string }).message).toMatch(/signature|Forbidden/i);
    }
  });
});
