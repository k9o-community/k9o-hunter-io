/**
 * k9o-hunter-io — main entry point.
 *
 * Install / configure handling is RETIRED: no
 * extension holds a vendor credential, at install, at rest or at use. The
 * Hunter.io API key is bound and attached by the platform; that
 * authenticated send is reached through the route sender (route-sender.ts), built per request in background.ts; where no sender is
 * injected, every Hunter call refuses with HUNTER_IO_CREDENTIAL_BROKER_UNAVAILABLE (see outbound.ts).
 *
 * BFF handlers:
 *   POST /find-email      — email finder (firstName + lastName + domain)
 *   POST /verify-email    — email verifier (email)
 *   POST /domain-search   — domain intelligence (domain)
 */

import type { BffNamespace, DispatchContext, ExtensionClient } from "@k9o/extension-runtime";
import { HunterIoExtensionError, HUNTER_IO_ERROR_CODE } from "./errors.ts";
import { validateFindEmailInput, validateEmail, normalisedEmail, validateDomain, verifierCacheKey } from "./validate.ts";
import {
  findEmail,
  verifyEmail,
  domainSearch,
  refusingSender,
  type AuthenticatedSender,
} from "./outbound.ts";
import { HUNTER_IO_SETTINGS, type HunterIoSettings } from "./settings.ts";

export { HUNTER_IO_SETTINGS, type HunterIoSettings } from "./settings.ts";

export {
  findEmail,
  verifyEmail,
  domainSearch,
  getAccount,
  refusingSender,
  HUNTER_API_ROLE,
  type AuthenticatedSender,
  type SenderRequest,
  type SenderResponse,
  type HunterResult,
  type HunterAccountQuota,
} from "./outbound.ts";

/** Why every credential-handling entry point refuses. */
export const RETIRED_MESSAGE =
  "Hunter.io install is retired. An extension may not hold a vendor API key: the operator binds the key to the role `hunter-api` and the platform attaches it (ruling 2026-10-10).";

/** Retired: refuses. See RETIRED_MESSAGE. */
export async function install(..._args: unknown[]): Promise<never> {
  throw new HunterIoExtensionError(HUNTER_IO_ERROR_CODE.CREDENTIAL_BROKER_UNAVAILABLE, RETIRED_MESSAGE);
}

/** Retired: refuses. See RETIRED_MESSAGE. */
export async function configure(..._args: unknown[]): Promise<never> {
  throw new HunterIoExtensionError(HUNTER_IO_ERROR_CODE.CREDENTIAL_BROKER_UNAVAILABLE, RETIRED_MESSAGE);
}

/** Retired: nothing is held, so there is nothing to clear. */
export function uninstall(): void {}

const CACHE_TABLE = "hunter_io_cache";
const QUOTA_TABLE = "hunter_io_quota_usage";

type Host = Pick<ExtensionClient, "bff" | "tables" | "audit">;
type Body = Record<string, unknown> | null;

type RouteHandler = (req: { body?: unknown }) => Promise<{ status: number; body: unknown }>;

/** The routes this package serves. */
export const ROUTE_PATHS = ["/find-email", "/verify-email", "/domain-search"] as const;

/**
 * Build the route handlers over one client. Nothing is registered and no client is created here, so importing this module has no
 * side effects: `registerHandlers` binds one client (tests inject a fake client and a fake sender) and `registerRoutes` builds a
 * client per request, which is what the sandbox needs (the plugin token rides each frame, so a load-time client goes stale).
 */
export function buildHandlers(k9o: Pick<Host, "tables" | "audit">, sender: AuthenticatedSender = refusingSender, settings: HunterIoSettings = HUNTER_IO_SETTINGS): Record<string, RouteHandler> {
  const routes: Record<string, RouteHandler> = {};
  const route = (path: string, handler: RouteHandler): void => {
    routes[path] = handler;
  };

  async function cacheGet(cacheKey: string, ttlHours: number): Promise<Record<string, unknown> | null> {
    if (ttlHours === 0) return null;
    const { rows } = await k9o.tables.query(CACHE_TABLE, { cache_key: cacheKey }, { limit: 1 });
    const row = rows[0];
    if (!row) return null;
    const expiresAt = row["expires_at"] as string | undefined;
    if (expiresAt && new Date(expiresAt) < new Date()) return null;
    const result = row["result"];
    if (typeof result === "string") return JSON.parse(result) as Record<string, unknown>;
    return result as Record<string, unknown>;
  }

  async function cacheSet(cacheKey: string, email: string, result: Record<string, unknown>, ttlHours: number): Promise<void> {
    const expiresAt = new Date(Date.now() + ttlHours * 3_600_000).toISOString();
    // A cached email must not outlive its TTL: every cache write first removes the rows that are past it.
    await k9o.tables.delete(CACHE_TABLE, [{ field: "expires_at", op: "lt", value: new Date().toISOString() }]);
    await k9o.tables.upsert(
      CACHE_TABLE,
      {
        cache_key: cacheKey,
        email: normalisedEmail(email),
        result: JSON.stringify(result),
        cached_at: new Date().toISOString(),
        expires_at: expiresAt,
      },
      { conflictTarget: ["cache_key"] },
    );
  }

  async function recordQuotaUsage(callType: string): Promise<void> {
    const today = new Date().toISOString().slice(0, 10);
    const { rows } = await k9o.tables.query(QUOTA_TABLE, { date: today }, { limit: 1 });
    const existing = rows[0];
    const prev = typeof existing?.["calls_used"] === "number" ? (existing["calls_used"] as number) : 0;
    await k9o.tables.upsert(
      QUOTA_TABLE,
      { date: today, calls_used: prev + 1, last_call_type: callType },
      { conflictTarget: ["date"] },
    );
  }

  async function checkQuotaWarning(usedPct: number | undefined, threshold: number): Promise<void> {
    if (usedPct !== undefined && usedPct >= threshold) {
      await k9o.audit.emit("extension.hunter-io.enrichment.quota_warning", { used_pct: usedPct, threshold });
    }
  }

  // Install settings come from `settings` (spec defaults), never from the request body.
  const common = () => ({ ttlHours: settings.cacheTtlHours, threshold: settings.quotaWarningThresholdPct });

  route("/find-email", async (req) => {
    const body = req.body as Body;
    const { threshold } = common();
    const input = validateFindEmailInput({
      firstName: body?.["firstName"],
      lastName: body?.["lastName"],
      domain: body?.["domain"],
    });

    // Not cached: the request carries no email (name + domain), and the result is a person's email. A cache row would have no subject to erase by.
    const { result, usedPct } = await findEmail(input, sender);
    await recordQuotaUsage("find-email");
    await checkQuotaWarning(usedPct, threshold);
    return { status: 200, body: result };
  });

  route("/verify-email", async (req) => {
    const body = req.body as Body;
    const { ttlHours, threshold } = common();
    const email = validateEmail(typeof body?.["email"] === "string" ? body["email"] : "");

    const cacheKey = verifierCacheKey(email);
    const cached = await cacheGet(cacheKey, ttlHours);
    if (cached) return { status: 200, body: cached };

    const { result, usedPct } = await verifyEmail(email, sender);
    if (ttlHours > 0) await cacheSet(cacheKey, email, result, ttlHours);
    await recordQuotaUsage("verify-email");
    await checkQuotaWarning(usedPct, threshold);
    return { status: 200, body: result };
  });

  route("/domain-search", async (req) => {
    const body = req.body as Body;
    const { threshold } = common();
    const domain = validateDomain(typeof body?.["domain"] === "string" ? body["domain"] : "");

    // Not cached: the result lists people (names, emails, positions) with no single subject to erase by.
    const { result, usedPct } = await domainSearch(domain, sender);
    await recordQuotaUsage("domain-search");
    await checkQuotaWarning(usedPct, threshold);
    return { status: 200, body: result };
  });

  return routes;
}

/** Bind one client's routes on its own `bff`. For tests; the sandbox uses `registerRoutes`. */
export function registerHandlers(k9o: Host, sender: AuthenticatedSender = refusingSender, settings: HunterIoSettings = HUNTER_IO_SETTINGS): void {
  for (const [path, handler] of Object.entries(buildHandlers(k9o, sender, settings))) k9o.bff.handle(path, (req) => handler(req) as never);
}

/** Register the routes on a `bff` namespace, building the callback client from each request's dispatch context. */
export function registerRoutes(
  bff: BffNamespace,
  clientFor: (ctx: DispatchContext) => Pick<Host, "tables" | "audit">,
  senderFor: (ctx: DispatchContext) => AuthenticatedSender = () => refusingSender,
  settings: HunterIoSettings = HUNTER_IO_SETTINGS,
): void {
  for (const path of ROUTE_PATHS) {
    bff.handle(path, (req, ctx) => buildHandlers(clientFor(ctx), senderFor(ctx), settings)[path]!(req) as never);
  }
}
