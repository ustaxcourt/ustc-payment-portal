import { createHash, createHmac } from "node:crypto";
import { Sha256 } from "@aws-crypto/sha256-js";
import { AssumeRoleCommand, STSClient } from "@aws-sdk/client-sts";
import { HttpRequest } from "@smithy/core/protocols";
import { SignatureV4 } from "@smithy/signature-v4";
import type { AwsCredentialIdentity } from "@smithy/types";

/** Reads env directly: defaultProvider()'s ESM dynamic imports break Jest. */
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

/** Recomputes SigV4 independently of smithy, to tell a signer bug from a gateway rejection.
 * Assumes paths need no extra URI encoding (true for the routes under test). */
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

/** API Gateway's mismatch body echoes the signed session token; mask it before logging. */
export const redactSigV4Secrets = (value: unknown): string => {
  const text = typeof value === "string" ? value : (JSON.stringify(value) ?? String(value));
  return text
    .replace(/(x-amz-security-token\s*[:=]\s*)[^\s'"\\,&]+/gi, "$1[REDACTED]")
    .replace(/(Credential=)[^/\s'"\\,]+/g, "$1[REDACTED]")
    .replace(/(Signature=)[0-9a-f]+/g, "$1[REDACTED]");
};

/** The raw JSON body has escaped "\n"s; the String-to-Sign regex only matches the parsed message. */
const errorMessageText = (raw: string): string => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null && "message" in parsed && typeof parsed.message === "string") {
      return parsed.message;
    }
  } catch {
    // not JSON
  }
  return raw;
};

type SignedRequestRecord = {
  method: string;
  url: string;
  headers: Record<string, string>;
  secretAccessKey: string;
};

/** Logs mismatch diagnostics and reports whether the client provably signed correctly.
 * Never throws: diagnostics must not change a test's outcome on their own. */
const diagnoseSignatureMismatch = async (
  response: Response,
  request: SignedRequestRecord,
): Promise<{ clientSignedCorrectly: boolean }> => {
  try {
    if (response.status !== 403) {
      return { clientSignedCorrectly: false };
    }
    const body = errorMessageText(await response.clone().text());
    if (!body.includes("signature we calculated")) {
      return { clientSignedCorrectly: false };
    }

    const serverStringToSignHash = /String-to-Sign should have been\s+'[^']*?([0-9a-f]{64})'/.exec(body)?.[1];
    const local = recomputeSigV4(request);
    const canonicalRequestsMatch =
      serverStringToSignHash !== undefined && local?.canonicalRequestHash === serverStringToSignHash;
    const clientSignatureRecomputesCorrectly = local?.signatureMatchesHeader === true;
    console.log("SigV4 mismatch diagnostics:", {
      method: request.method,
      path: new URL(request.url).pathname,
      xAmzDate: request.headers["x-amz-date"],
      requestId: response.headers.get("x-amzn-requestid"),
      apigwId: response.headers.get("x-amz-apigw-id"),
      clientCanonicalRequestHash: local?.canonicalRequestHash,
      serverCanonicalRequestHash: serverStringToSignHash,
      canonicalRequestsMatch,
      clientSignatureRecomputesCorrectly,
    });
    return { clientSignedCorrectly: canonicalRequestsMatch && clientSignatureRecomputesCorrectly };
  } catch (error) {
    console.log("SigV4 mismatch diagnostics failed:", error);
    return { clientSignedCorrectly: false };
  }
};

/** x-amz-date has 1s resolution; the retry must get a new one. */
export const SIGNATURE_RETRY_DELAY_MS = 1100;

const signAndFetch = async (
  url: string,
  credentials: AwsCredentialIdentity,
  options: RequestInit,
): Promise<{ response: Response; record: SignedRequestRecord }> => {
  const urlObj = new URL(url);
  const signer = new SignatureV4({
    credentials,
    region: process.env.AWS_REGION ?? "us-east-1",
    service: "execute-api",
    sha256: Sha256,
  });

  const request = new HttpRequest({
    method: (options.method ?? "GET").toUpperCase(),
    hostname: urlObj.hostname,
    path: urlObj.pathname,
    query: Object.fromEntries(urlObj.searchParams),
    headers: {
      host: urlObj.hostname,
      ...(options.headers as Record<string, string>),
    },
    body: options.body as string | undefined,
  });

  const signed = await signer.sign(request);
  const response = await fetch(url, { ...options, headers: signed.headers });
  return {
    response,
    record: {
      method: request.method,
      url,
      headers: signed.headers as Record<string, string>,
      secretAccessKey: credentials.secretAccessKey,
    },
  };
};

/** Retries once only for a provably correct signature, so a real signing bug still fails. */
const fetchSignedWithRetry = async (
  url: string,
  credentials: AwsCredentialIdentity,
  options: RequestInit,
): Promise<Response> => {
  const first = await signAndFetch(url, credentials, options);
  const { clientSignedCorrectly } = await diagnoseSignatureMismatch(first.response, first.record);
  if (!clientSignedCorrectly) {
    return first.response;
  }

  console.log("Gateway rejected a correctly signed request; retrying once with a fresh signature:", {
    requestId: first.response.headers.get("x-amzn-requestid"),
    apigwId: first.response.headers.get("x-amz-apigw-id"),
  });
  await first.response.body?.cancel();
  await new Promise((resolve) => setTimeout(resolve, SIGNATURE_RETRY_DELAY_MS));

  const retry = await signAndFetch(url, credentials, options);
  await diagnoseSignatureMismatch(retry.response, retry.record);
  return retry.response;
};

/** Assumes an IAM role and returns its temporary credentials. */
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

/** signedFetch with explicit credentials, e.g. an assumed role. */
export const signedFetchWithCredentials = async (
  url: string,
  credentials: AwsCredentialIdentity,
  options: RequestInit = {},
): Promise<Response> => fetchSignedWithRetry(url, credentials, options);

/** Returns signed headers without sending, for tampered-signature tests. */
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

/** SigV4-signs (execute-api, AWS_REGION or us-east-1) with env credentials and calls fetch. */
export const signedFetch = async (
  url: string,
  options: RequestInit = {},
): Promise<Response> => fetchSignedWithRetry(url, credentialsFromEnv(), options);

/** Guards shared by the deployed-API lanes, so their skip rules can't drift apart. */

/** Whether the environment carries credentials that can sign a request. */
export const hasSigningCredentials = (): boolean =>
  Boolean(process.env.AWS_ACCESS_KEY_ID) &&
  Boolean(process.env.AWS_SECRET_ACCESS_KEY);

/** DEV_AWS_DEPLOYER_ROLE_ARN is set locally but not on the runner, so its presence
 * means the caller isn't the CI deployer role the test needs. */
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

/** JSON when possible, else raw text: callers must handle both. */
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
