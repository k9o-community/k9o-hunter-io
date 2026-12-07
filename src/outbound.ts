/**
 * k9o-hunter-io — outbound Hunter.io REST operations behind the credential
 * seam.
 *
 * No code in this file reads, stores, decrypts or forwards a vendor
 * credential, and none puts one in a URL. Every request is handed to an
 * injected `AuthenticatedSender`, which mirrors the platform oracle verb
 * `authenticated_send(role, request)`: the extension builds the canonical
 * request (method, path-relative url with NON-SECRET query only, non-secret
 * headers); the platform attaches the credential inside its own boundary,
 * sends it to the destination the install binds (never one the extension
 * names) and returns only the downstream response.
 *
 * In the deployed function the sender is the route sender (route-sender.ts): the operator binds the key to the role `hunter-api`
 * and the platform sets it as the `x-api-key` header, so no url carries it. `refusingSender` refuses every call with
 * HUNTER_IO_CREDENTIAL_BROKER_UNAVAILABLE and performs no network I/O; it is the default where no sender is injected.
 *
 * Operations (all GET):
 *   findEmail     /v2/email-finder?domain=&first_name=&last_name=
 *   verifyEmail   /v2/email-verifier?email=
 *   domainSearch  /v2/domain-search?domain=
 *   getAccount    /v2/account
 */

import { HunterIoExtensionError, HUNTER_IO_ERROR_CODE } from "./errors.ts";
import { validateFindEmailInput, validateEmail, validateDomain } from "./validate.ts";

// ---------------------------------------------------------------------------
// Seam
// ---------------------------------------------------------------------------

/** Credential role name the install descriptor binds for Hunter.io API calls. */
export const HUNTER_API_ROLE = "hunter-api";

export type SenderRequest = {
  method: string;
  /**
   * Path-relative request target including the non-secret query (e.g.
   * `/v2/email-verifier?email=a%40b.co`). The destination host is bound by
   * the install; a sender must ignore any host. The API key is NOT part of
   * this url: the platform sets it as a header.
   */
  url: string;
  headers?: Record<string, string>;
  body?: string;
};

export type SenderResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
};

/** Mirrors the oracle verb `authenticated_send(role, request)`. */
export interface AuthenticatedSender {
  send(role: string, request: SenderRequest): Promise<SenderResponse>;
}

/** Production default: refuses until the platform verb exists. */
export const refusingSender: AuthenticatedSender = {
  async send(): Promise<SenderResponse> {
    throw new HunterIoExtensionError(
      HUNTER_IO_ERROR_CODE.CREDENTIAL_BROKER_UNAVAILABLE,
      "Hunter.io calls require the platform's authenticated-send verb, which is not available yet. " +
        "No request was made.",
    );
  },
};

// ---------------------------------------------------------------------------
// Request + response mapping
// ---------------------------------------------------------------------------

async function hunterGet(sender: AuthenticatedSender, path: string): Promise<Record<string, unknown>> {
  const res = await sender.send(HUNTER_API_ROLE, {
    method: "GET",
    url: path,
    headers: { Accept: "application/json" },
  });

  if (res.status === 401 || res.status === 403) {
    throw new HunterIoExtensionError(HUNTER_IO_ERROR_CODE.API_KEY_INVALID, "Hunter.io API key invalid or revoked.");
  }
  if (res.status === 429) {
    throw new HunterIoExtensionError(HUNTER_IO_ERROR_CODE.QUOTA_EXCEEDED, "Hunter.io monthly API quota exhausted.");
  }

  // Hunter wraps all responses in { data: ..., meta: { ... } }. As before, other
  // statuses are not rejected here: an error body has no `data`, which the
  // operations below report as not-found.
  try {
    return JSON.parse(res.body) as Record<string, unknown>;
  } catch {
    throw new HunterIoExtensionError(
      HUNTER_IO_ERROR_CODE.API_ERROR,
      `Hunter.io returned a non-JSON response (${res.status}) at GET ${path.split("?")[0]}`,
    );
  }
}

export type HunterResult = {
  /** Normalised result, the shape the BFF returns and caches. */
  result: Record<string, unknown>;
  /** Percentage of the monthly quota used, when Hunter reported it. */
  usedPct: number | undefined;
};

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

export async function findEmail(
  raw: { firstName?: unknown; lastName?: unknown; domain?: unknown },
  sender: AuthenticatedSender = refusingSender,
): Promise<HunterResult> {
  const input = validateFindEmailInput(raw);
  const path =
    `/v2/email-finder?domain=${encodeURIComponent(input.domain)}` +
    `&first_name=${encodeURIComponent(input.firstName)}` +
    `&last_name=${encodeURIComponent(input.lastName)}`;
  const body = await hunterGet(sender, path);

  const data = body["data"] as Record<string, unknown> | undefined;
  const email = data?.["email"] as string | undefined;
  if (!email) {
    throw new HunterIoExtensionError(HUNTER_IO_ERROR_CODE.EMAIL_NOT_FOUND, "No email found for the given name and domain.");
  }

  const meta = body["meta"] as Record<string, unknown> | undefined;
  const usedPct =
    typeof meta?.["used"] === "number" && typeof meta?.["limit"] === "number" && meta["limit"] > 0
      ? Math.round(((meta["used"] as number) / (meta["limit"] as number)) * 100)
      : undefined;

  return {
    result: {
      email,
      score: data?.["score"],
      sources: data?.["sources"] ?? [],
      position: data?.["position"],
      company: data?.["company"],
    },
    usedPct,
  };
}

export async function verifyEmail(
  rawEmail: string,
  sender: AuthenticatedSender = refusingSender,
): Promise<HunterResult> {
  const email = validateEmail(rawEmail);
  const body = await hunterGet(sender, `/v2/email-verifier?email=${encodeURIComponent(email)}`);
  const data = body["data"] as Record<string, unknown> | undefined;
  return {
    result: {
      status: data?.["status"] ?? "unknown",
      score: data?.["score"],
      email: data?.["email"] ?? email,
      mxRecord: data?.["mx_records"] ?? null,
    },
    usedPct: undefined,
  };
}

export async function domainSearch(
  rawDomain: string,
  sender: AuthenticatedSender = refusingSender,
): Promise<HunterResult> {
  const domain = validateDomain(rawDomain);
  const body = await hunterGet(sender, `/v2/domain-search?domain=${encodeURIComponent(domain)}`);
  const data = body["data"] as Record<string, unknown> | undefined;
  return {
    result: {
      company: data?.["organization"] ?? data?.["name"],
      domain: data?.["domain"] ?? domain,
      emails: Array.isArray(data?.["emails"])
        ? (data["emails"] as Record<string, unknown>[]).map((e) => ({
            email: e["value"],
            score: e["confidence"],
            firstName: e["first_name"],
            lastName: e["last_name"],
            position: e["position"],
          }))
        : [],
    },
    usedPct: undefined,
  };
}

export type HunterAccountQuota = {
  /** `requests.searches.used`, when reported. */
  used: number | undefined;
  /** `requests.searches.available`, when reported. */
  available: number | undefined;
};

/** GET /v2/account — the call the install flow used to validate the key and read quota. */
export async function getAccount(sender: AuthenticatedSender = refusingSender): Promise<HunterAccountQuota> {
  const body = await hunterGet(sender, "/v2/account");
  const data = body["data"] as Record<string, unknown> | undefined;
  const requests = data?.["requests"] as Record<string, unknown> | undefined;
  const searches = requests?.["searches"] as Record<string, unknown> | undefined;
  return {
    used: searches?.["used"] as number | undefined,
    available: searches?.["available"] as number | undefined,
  };
}
