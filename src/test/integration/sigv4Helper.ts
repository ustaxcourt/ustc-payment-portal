import { createHash, createHmac } from "node:crypto";
import { Sha256 } from "@aws-crypto/sha256-js";
import { AssumeRoleCommand, STSClient } from "@aws-sdk/client-sts";
import { HttpRequest } from "@smithy/core/protocols";
import { SignatureV4 } from "@smithy/signature-v4";
import type { AwsCredentialIdentity } from "@smithy/types";

/**
 * Reads AWS credentials directly from environment variables.
 * Avoids defaultProvider() from @aws-sdk/credential-provider-node, which uses
 * ESM dynamic imports that break Jest without --experimental-vm-modules.
 */
const credentialsFromEnv = (): AwsCredentialIdentity => {
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;

  if (!accessKeyId || !secretAccessKey) {
    throw new Error(
      "AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY must be set to sign requests. " +
        "Run `aws sso login --profile <profile>` and export credentials, or set them directly.",
    );
  }

  return {
    accessKeyId,
    secretAccessKey,
    sessionToken: process.env.AWS_SESSION_TOKEN,
  };
};

const sha256Hex = (data: string): string =>
  createHash("sha256").update(data).digest("hex");

const hmacSha256 = (key: string | Buffer, data: string): Buffer =>
  createHmac("sha256", key).update(data).digest();

/**
 * Rebuilds the SigV4 canonical request and signature from the signed headers
 * without using @smithy/signature-v4, so a mismatch can be attributed to the
 * signer or to the gateway. Assumes path segments need no extra URI encoding
 * (true for the routes under test).
 */
export const recomputeSigV4 = (args: {
  method: string;
  url: string;
  headers: Record<string, string>;
  secretAccessKey: string;
}): { canonicalRequestHash: string; signatureMatchesHeader: boolean } | undefined => {
  const headers = Object.fromEntries(
    Object.entries(args.headers).map(([name, value]) => [name.toLowerCase(), value]),
  );
  const auth = headers.authorization ?? "";
  const credential = /Credential=([^,\s]+)/.exec(auth)?.[1];
  const signedHeaderList = /SignedHeaders=([^,\s]+)/.exec(auth)?.[1];
  const headerSignature = /Signature=([a-f0-9]+)/.exec(auth)?.[1];
  if (!credential || !signedHeaderList || !headerSignature) {
    return undefined;
  }

  const [, dateStamp, region, service] = credential.split("/");
  const urlObj = new URL(args.url);
  const canonicalQuery = [...urlObj.searchParams]
    .map(([key, value]) => [encodeURIComponent(key), encodeURIComponent(value)])
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  const canonicalHeaders = signedHeaderList
    .split(";")
    .map((name) => `${name}:${String(headers[name]).trim().replace(/\s+/g, " ")}\n`)
    .join("");

  const canonicalRequest = [
    args.method.toUpperCase(),
    urlObj.pathname,
    canonicalQuery,
    canonicalHeaders,
    signedHeaderList,
    headers["x-amz-content-sha256"],
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    headers["x-amz-date"],
    `${dateStamp}/${region}/${service}/aws4_request`,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const signingKey = [dateStamp, region, service, "aws4_request"].reduce<string | Buffer>(
    (key, part) => hmacSha256(key, part),
    `AWS4${args.secretAccessKey}`,
  );
  const signature = createHmac("sha256", signingKey).update(stringToSign).digest("hex");

  return {
    canonicalRequestHash: sha256Hex(canonicalRequest),
    signatureMatchesHeader: signature === headerSignature,
  };
};

/**
 * On API Gateway's signature-mismatch 403, prints what the client signed next to
 * what the server says it expected, plus the request IDs AWS Support needs. If
 * the canonical hashes match and the recomputed signature matches the header, the
 * client signed correctly and the gateway rejected it. Never throws: diagnostics
 * must not change a test's outcome.
 */
const logSignatureMismatch = async (
  response: Response,
  request: { method: string; url: string; headers: Record<string, string>; secretAccessKey: string },
): Promise<void> => {
  try {
    if (response.status !== 403) {
      return;
    }
    const body = await response.clone().text();
    if (!body.includes("signature we calculated")) {
      return;
    }

    const serverStringToSignHash = /String-to-Sign should have been\s+'[^']*?([0-9a-f]{64})'/.exec(body)?.[1];
    const local = recomputeSigV4(request);
    console.log("SigV4 mismatch diagnostics:", {
      method: request.method,
      path: new URL(request.url).pathname,
      xAmzDate: request.headers["x-amz-date"],
      requestId: response.headers.get("x-amzn-requestid"),
      apigwId: response.headers.get("x-amz-apigw-id"),
      clientCanonicalRequestHash: local?.canonicalRequestHash,
      serverCanonicalRequestHash: serverStringToSignHash,
      canonicalRequestsMatch: local?.canonicalRequestHash === serverStringToSignHash,
      clientSignatureRecomputesCorrectly: local?.signatureMatchesHeader,
    });
  } catch (error) {
    console.log("SigV4 mismatch diagnostics failed:", error);
  }
};

/**
 * Assumes an IAM role and returns temporary credentials.
 * Used for testing with different IAM identities.
 */
export const assumeRole = async (
  roleArn: string,
  sessionName: string = "test-session",
): Promise<AwsCredentialIdentity> => {
  const sts = new STSClient({ region: process.env.AWS_REGION ?? "us-east-1" });
  const command = new AssumeRoleCommand({
    RoleArn: roleArn,
    RoleSessionName: sessionName,
    DurationSeconds: 900, // 15 minutes
  });

  const response = await sts.send(command);

  if (!response.Credentials) {
    throw new Error(`Failed to assume role ${roleArn}`);
  }

  const { AccessKeyId, SecretAccessKey, SessionToken } = response.Credentials;

  if (!AccessKeyId || !SecretAccessKey || !SessionToken) {
    throw new Error(`Assumed role ${roleArn} returned incomplete credentials`);
  }

  return {
    accessKeyId: AccessKeyId,
    secretAccessKey: SecretAccessKey,
    sessionToken: SessionToken,
  };
};

/**
 * Signs an HTTP request using specific credentials and calls fetch.
 * Useful for testing with assumed role credentials.
 */
export const signedFetchWithCredentials = async (
  url: string,
  credentials: AwsCredentialIdentity,
  options: RequestInit = {},
): Promise<Response> => {
  const urlObj = new URL(url);
  const region = process.env.AWS_REGION ?? "us-east-1";

  const signer = new SignatureV4({
    credentials,
    region,
    service: "execute-api",
    sha256: Sha256,
  });

  const body = options.body as string | undefined;
  const request = new HttpRequest({
    method: (options.method ?? "GET").toUpperCase(),
    hostname: urlObj.hostname,
    path: urlObj.pathname,
    query: Object.fromEntries(urlObj.searchParams),
    headers: {
      host: urlObj.hostname,
      ...(options.headers as Record<string, string>),
    },
    body,
  });

  const signed = await signer.sign(request);

  const result = await fetch(url, {
    ...options,
    headers: signed.headers,
  });
  await logSignatureMismatch(result, {
    method: request.method,
    url,
    headers: signed.headers as Record<string, string>,
    secretAccessKey: credentials.secretAccessKey,
  });
  return result;
};

/**
 * Signs an HTTP request and returns the signed headers (without making the request).
 * Useful for testing tampered signatures.
 */
export const signRequest = async (
  url: string,
  options: RequestInit = {},
): Promise<Record<string, string>> => {
  const urlObj = new URL(url);
  const region = process.env.AWS_REGION ?? "us-east-1";

  const signer = new SignatureV4({
    credentials: credentialsFromEnv(),
    region,
    service: "execute-api",
    sha256: Sha256,
  });

  const body = options.body as string | undefined;
  const request = new HttpRequest({
    method: (options.method ?? "GET").toUpperCase(),
    hostname: urlObj.hostname,
    path: urlObj.pathname,
    query: Object.fromEntries(urlObj.searchParams),
    headers: {
      host: urlObj.hostname,
      ...(options.headers as Record<string, string>),
    },
    body,
  });

  const signed = await signer.sign(request);
  return signed.headers as Record<string, string>;
};

/**
 * Signs an HTTP request with AWS Signature Version 4 and calls fetch.
 *
 * Reads credentials directly from AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY /
 * AWS_SESSION_TOKEN environment variables. Throws a clear error if the required
 * vars are missing, rather than failing silently during signing.
 *
 * The service is hard-coded to "execute-api" (API Gateway). Region defaults to
 * AWS_REGION env var, falling back to "us-east-1".
 *
 * @param url     - Fully-qualified URL to request
 * @param options - Standard RequestInit options (method, headers, body)
 * @returns       - The same Response you would get from plain fetch()
 */
export const signedFetch = async (
  url: string,
  options: RequestInit = {},
): Promise<Response> => {
  const urlObj = new URL(url);
  const region = process.env.AWS_REGION ?? "us-east-1";
  const credentials = credentialsFromEnv();

  const signer = new SignatureV4({
    credentials,
    region,
    service: "execute-api",
    sha256: Sha256,
  });

  // Build a @smithy HttpRequest — this is what SignatureV4.sign() expects.
  const body = options.body as string | undefined;
  const request = new HttpRequest({
    method: (options.method ?? "GET").toUpperCase(),
    hostname: urlObj.hostname,
    path: urlObj.pathname,
    query: Object.fromEntries(urlObj.searchParams),
    headers: {
      // "host" header is required for SigV4 signing.
      host: urlObj.hostname,
      ...(options.headers as Record<string, string>),
    },
    body,
  });

  const signed = await signer.sign(request);

  // signed.headers now contains Authorization, x-amz-date, and x-amz-security-token (if STS).
  const result = await fetch(url, {
    ...options,
    headers: signed.headers,
  });
  await logSignatureMismatch(result, {
    method: request.method,
    url,
    headers: signed.headers as Record<string, string>,
    secretAccessKey: credentials.secretAccessKey,
  });
  return result;
};

/**
 * Lane gating shared by the integration suites that require a deployed API
 * Gateway (sigv4Smoke, deployHealthSmoke, validateClient). These run in their own
 * npm scripts rather than the generic `test:integration*` folder run, so each one
 * needs the same credential/BASE_URL guards — keeping them here stops the skip
 * heuristic drifting between lanes.
 */

/** Whether the environment carries credentials that can sign a request. */
export const hasSigningCredentials = (): boolean =>
  Boolean(process.env.AWS_ACCESS_KEY_ID) &&
  Boolean(process.env.AWS_SECRET_ACCESS_KEY);

/**
 * True when running locally against a CI-only fixture. DEV_AWS_DEPLOYER_ROLE_ARN
 * is set in a developer's shell but not on the runner, so its presence means the
 * caller is not the deployer role the test needs.
 */
export const skipCiOnlyTest = (reason: string): boolean => {
  if (!process.env.DEV_AWS_DEPLOYER_ROLE_ARN) {
    return false;
  }

  console.log(`Skipping: ${reason}`);
  return true;
};

/** BASE_URL of the deployed stage under test. Throws rather than silently passing. */
export const mustGetBaseUrl = (): string => {
  const url = process.env.BASE_URL;
  if (!url) {
    throw new Error("BASE_URL is required for SigV4 integration tests");
  }
  return url;
};

/**
 * Reads a response body as JSON, falling back to raw text. API Gateway's own
 * errors are JSON, but a non-JSON body is possible, so callers must handle both.
 */
export const parseJsonOrText = async <T = unknown>(
  result: Response,
): Promise<T | string> => {
  const raw = await result.text();
  try {
    return JSON.parse(raw) as T;
  } catch {
    return raw;
  }
};
