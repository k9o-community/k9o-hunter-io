import { describe, expect, test } from "bun:test";
import { validateDomain, validateEmail } from "../src/validate.ts";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { manifest } from "../manifest.ts";
import * as main from "../src/main.ts";
import { install, configure, uninstall, registerHandlers, RETIRED_MESSAGE } from "../src/main.ts";
import { HUNTER_IO_ERROR_CODE } from "../src/errors.ts";
import { HUNTER_IO_SETTINGS, type HunterIoSettings } from "../src/settings.ts";
import type { AuthenticatedSender, SenderRequest } from "../src/outbound.ts";

type Handler = (req: { body: unknown }) => Promise<{ status?: number; body: unknown }>;

function harness(reply: { status?: number; body?: unknown } = {}, settings?: HunterIoSettings) {
  const handlers = new Map<string, Handler>();
  const cache = new Map<string, Record<string, unknown>>();
  const quota = new Map<string, Record<string, unknown>>();
  const upserts: { table: string; row: Record<string, unknown> }[] = [];
  const audits: { name: string; payload: unknown }[] = [];
  const sent: SenderRequest[] = [];
  const order: string[] = [];
  const deletes: { table: string; filter: unknown }[] = [];
  const k9o = {
    bff: { handle: (p: string, h: Handler) => void handlers.set(p, h) },
    tables: {
      query: async (table: string, where: Record<string, unknown>) => {
        const r = table === "hunter_io_cache" ? cache.get(String(where["cache_key"])) : quota.get(String(where["date"]));
        return { rows: r ? [r] : [] };
      },
      delete: async (table: string, filter: unknown) => {
        deletes.push({ table, filter });
        order.push("delete");
        return { rows: [], rowCount: 0 };
      },
      upsert: async (table: string, row: Record<string, unknown>) => {
        order.push(`upsert:${table}`);
        upserts.push({ table, row });
        if (table === "hunter_io_cache") cache.set(String(row["cache_key"]), row);
        else quota.set(String(row["date"]), row);
      },
    },
    audit: { emit: async (name: string, payload: unknown) => void audits.push({ name, payload }) },
  };
  const sender: AuthenticatedSender = {
    async send(_role, request) {
      sent.push(request);
      return {
        status: reply.status ?? 200,
        headers: {},
        body: JSON.stringify(reply.body ?? { data: { email: "a@acme.com", score: 90 }, meta: { used: 90, limit: 100 } }),
      };
    },
  };
  registerHandlers(k9o as never, sender, settings);
  const call = (path: string, body: unknown) => handlers.get(path)!({ body });
  return { handlers, call, sent, upserts, audits, deletes, order };
}

describe("hunter-io manifest", () => {
  test("slug", () => {
    expect(manifest.slug).toBe("hunter-io");
  });

  test("declares no hooks and no webhookIngress", () => {
    expect((manifest as Record<string, unknown>)["hooks"]).toBeUndefined();
    expect((manifest as Record<string, unknown>)["webhookIngress"]).toBeUndefined();
  });

  test("declares the one vendor role on issuer hunter and the authenticated_send grant for it", () => {
    expect((manifest as Record<string, unknown>)["requires"]).toEqual([
      { role: "hunter-api", issuer: "hunter", shape: "bearer", destination_hosts: ["api.hunter.io"] },
    ]);
    expect(manifest.permissions).toContainEqual({ domain: "egress", action: "authenticated_send", qualifier: ["hunter-api"] });
    const text = readFileSync(join(import.meta.dir, "..", "manifest.ts"), "utf8");
    expect(text).not.toContain("PENDING platform support");
  });
});

describe("retired entry points", () => {
  test("install and configure refuse with the typed code whatever they are given", async () => {
    for (const fn of [install, configure]) {
      for (const args of [[], [{ api_key: "hunter_FAKE_key" }], [{}, {}]]) {
        let err: unknown;
        try {
          await fn(...args);
        } catch (e) {
          err = e;
        }
        expect((err as { code?: string }).code).toBe(HUNTER_IO_ERROR_CODE.CREDENTIAL_BROKER_UNAVAILABLE);
        expect((err as Error).message).toBe(RETIRED_MESSAGE);
      }
    }
  });

  test("uninstall is a harmless no-op", () => {
    expect(uninstall()).toBeUndefined();
  });

  test("main.ts re-exports the seam and the operations", () => {
    for (const k of ["findEmail", "verifyEmail", "domainSearch", "getAccount", "refusingSender", "HUNTER_API_ROLE"]) {
      expect((main as Record<string, unknown>)[k]).toBeDefined();
    }
  });

  test("no /hooks/* BFF handler is registered", () => {
    const h = harness();
    expect([...h.handlers.keys()].sort()).toEqual(["/domain-search", "/find-email", "/verify-email"]);
  });
});

describe("BFF handlers (fake client + fake sender)", () => {
  test("find-email: sends each time, counts quota, never caches (no email subject)", async () => {
    const h = harness();
    const first = await h.call("/find-email", { firstName: "A", lastName: "B", domain: "acme.com" });
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ email: "a@acme.com", score: 90, sources: [], position: undefined, company: undefined });
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.url).not.toContain("api_key");
    expect(h.upserts.map((u) => u.table)).toEqual(["hunter_io_quota_usage"]);
    await h.call("/find-email", { firstName: "A", lastName: "B", domain: "acme.com" });
    expect(h.sent).toHaveLength(2);
  });

  test("domain-search is never cached (result lists people)", async () => {
    const h = harness();
    await h.call("/domain-search", { domain: "acme.com" });
    await h.call("/domain-search", { domain: "acme.com" });
    expect(h.sent).toHaveLength(2);
    expect(h.upserts.filter((u) => u.table === "hunter_io_cache")).toHaveLength(0);
  });

  test("verify-email: caches with the lower-cased email in the email column; second call from cache", async () => {
    const h = harness();
    await h.call("/verify-email", { email: "A@Acme.com" });
    const row = h.upserts.find((u) => u.table === "hunter_io_cache")!.row;
    expect(row["email"]).toBe("a@acme.com");
    expect(row["cache_key"]).toBe("verifier:a@acme.com");
    await h.call("/verify-email", { email: "a@acme.com" });
    expect(h.sent).toHaveLength(1);
  });

  test("verify-email: mixed-case, whitespace-padded input is stored trimmed and lower-cased (value reaching the upsert)", async () => {
    const h = harness();
    await h.call("/verify-email", { email: "  A@Acme.COM \t" });
    const writes = h.upserts.filter((u) => u.table === "hunter_io_cache");
    expect(writes).toHaveLength(1);
    expect(writes[0]!.row["email"]).toBe("a@acme.com");
    expect(writes[0]!.row["cache_key"]).toBe("verifier:a@acme.com");
    // lookup key and stored key agree: a differently-cased call hits the cache
    await h.call("/verify-email", { email: "a@ACME.com" });
    expect(h.sent).toHaveLength(1);
  });

  test("cache_ttl_hours 0 disables the cache", async () => {
    const h = harness({}, { ...HUNTER_IO_SETTINGS, cacheTtlHours: 0 });
    await h.call("/verify-email", { email: "a@acme.com" });
    await h.call("/verify-email", { email: "a@acme.com" });
    expect(h.sent).toHaveLength(2);
    expect(h.upserts.filter((u) => u.table === "hunter_io_cache")).toHaveLength(0);
  });

  test("quota warning audit fires at/above threshold for find-email only", async () => {
    const h = harness();
    await h.call("/find-email", { firstName: "A", lastName: "B", domain: "acme.com" });
    expect(h.audits).toEqual([
      { name: "extension.hunter-io.enrichment.quota_warning", payload: { used_pct: 90, threshold: 80 } },
    ]);
    const g = harness({}, { ...HUNTER_IO_SETTINGS, quotaWarningThresholdPct: 95 });
    await g.call("/find-email", { firstName: "A", lastName: "B", domain: "acme.com" });
    expect(g.audits).toHaveLength(0);
  });

  test("find-email: EMAIL_NOT_FOUND propagates and nothing is cached", async () => {
    const h = harness({ body: { data: {} } });
    await expect(h.call("/find-email", { firstName: "A", lastName: "B", domain: "acme.com" })).rejects.toMatchObject({
      code: HUNTER_IO_ERROR_CODE.EMAIL_NOT_FOUND,
    });
    expect(h.upserts).toHaveLength(0);
  });

  test("an api_key in the request body is never forwarded", async () => {
    const h = harness();
    await h.call("/domain-search", { domain: "acme.com", api_key: "hunter_FAKE_key" });
    for (const r of h.sent) expect(JSON.stringify(r)).not.toContain("hunter_FAKE_key");
  });

  test("validation errors precede any send", async () => {
    const h = harness();
    await expect(h.call("/verify-email", { email: "nope" })).rejects.toMatchObject({
      code: HUNTER_IO_ERROR_CODE.INVALID_EMAIL,
    });
    await expect(h.call("/domain-search", { domain: "" })).rejects.toMatchObject({
      code: HUNTER_IO_ERROR_CODE.INVALID_DOMAIN,
    });
    expect(h.sent).toHaveLength(0);
  });
});

describe("no vendor-credential custody in src", () => {
  const srcDir = join(import.meta.dir, "..", "src");
  const files = readdirSync(srcDir).filter((f) => f.endsWith(".ts"));

  test("src has files to check", () => {
    expect(files).toContain("outbound.ts");
    expect(files).not.toContain("auth.ts");
  });

  test("no src file mentions kibo, client_secret, refresh_token, Authorization or process.env", () => {
    const offenders: string[] = [];
    for (const f of files) {
      const text = readFileSync(join(srcDir, f), "utf8");
      // route-sender.ts sends the plugin token to the platform's own route as `authorization`; nothing else may name it.
      const needles = f === "route-sender.ts" ? [/kibo/i, /client_secret/i, /refresh_token/i, /process\.env/] : [/kibo/i, /client_secret/i, /refresh_token/i, /authorization/i, /process\.env/];
      for (const needle of needles) {
        if (needle.test(text)) offenders.push(`${f}: ${needle}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test("no src code names a host or builds an api_key query parameter", () => {
    const offenders: string[] = [];
    for (const f of files) {
      const code = readFileSync(join(srcDir, f), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "")
        // background.ts builds its registry client from an inert boot context; that loopback literal is the only URL allowed.
        .replace(f === "background.ts" ? /"http:\/\/127\.0\.0\.1:0"/g : /$^/, "")
        // route-sender.ts names exactly the one origin the `hunter` issuer pins.
        .replace(f === "route-sender.ts" ? /"https:\/\/api\.hunter\.io"/g : /$^/, "");
      if (/https?:\/\//.test(code)) offenders.push(`${f}: url`);
      if (/api_key/.test(code)) offenders.push(`${f}: api_key`);
    }
    expect(offenders).toEqual([]);
  });

  test("outbound.ts does not import the extension client or call fetch", () => {
    const text = readFileSync(join(srcDir, "outbound.ts"), "utf8");
    expect(text).not.toContain("@k9o/extension-runtime");
    expect(/\bfetch\s*\(/.test(text)).toBe(false);
  });
});

describe("no module-load client, and per-request wiring", () => {
  test("importing main.ts creates no client and registers nothing (it needs no K9O_PLUGIN_TOKEN)", () => {
    const src = readFileSync(join(import.meta.dir, "..", "src", "main.ts"), "utf8");
    expect(src).not.toMatch(/createExtensionClient\s*\(/);
  });

  test("registerRoutes builds a client from each request's dispatch context, not one client for all", async () => {
    const { registerRoutes, ROUTE_PATHS } = await import("../src/main.ts");
    const registered = new Map<string, (req: { body: unknown }, ctx: { client: { tag: string } }) => Promise<unknown>>();
    const bff = { handle: (p: string, h: never) => void registered.set(p, h) };
    const built: string[] = [];
    registerRoutes(bff as never, (ctx) => {
      built.push((ctx as unknown as { client: { tag: string } }).client.tag);
      return { tables: { query: async () => ({ rows: [{ result: { cached: true }, expires_at: new Date(Date.now() + 60_000).toISOString() }] }), upsert: async () => {}, delete: async () => ({ rows: [], rowCount: 0 }) }, audit: { emit: async () => {} } } as never;
    });
    expect([...registered.keys()]).toEqual([...ROUTE_PATHS]);
    const h = registered.get("/verify-email")!;
    await h({ body: { email: "a@acme.com" } }, { client: { tag: "frame-1" } });
    await h({ body: { email: "a@acme.com" } }, { client: { tag: "frame-2" } });
    expect(built).toEqual(["frame-1", "frame-2"]);
  });

  test("the manifest names the host function and grants table read and write on its own tables", () => {
    const m = manifest as unknown as Record<string, any>;
    expect(m.surfaces.runtime_api.function).toBe("bff");
    expect(m.surfaces.background_logic.functions.map((f: { name: string; tier: string }) => [f.name, f.tier])).toEqual([["bff", "sandbox"]]);
    expect(m.permissions).toContainEqual({ domain: "tables", action: "read", qualifier: "_self" });
    expect(m.permissions).toContainEqual({ domain: "tables", action: "write", qualifier: "_self" });
  });
});

// Documented defaults: cache_ttl_hours = 168, quota_warning_threshold_pct = 80.
describe("install settings come from the spec default, never the request body", () => {
  test("effective defaults equal the spec defaults", () => {
    expect(HUNTER_IO_SETTINGS.cacheTtlHours).toBe(168);
    expect(HUNTER_IO_SETTINGS.quotaWarningThresholdPct).toBe(80);
  });

  test("body cache_ttl_hours 0 does not disable the cache", async () => {
    const h = harness();
    const body = { email: "a@acme.com", cache_ttl_hours: 0 };
    await h.call("/verify-email", body);
    await h.call("/verify-email", body);
    expect(h.sent).toHaveLength(1);
    expect(h.upserts.filter((u) => u.table === "hunter_io_cache")).toHaveLength(1);
  });

  test("body cache_ttl_hours does not change the stored expiry", async () => {
    const h = harness();
    await h.call("/verify-email", { email: "a@acme.com", cache_ttl_hours: 1 });
    const exp = new Date(String(h.upserts[0]!.row["expires_at"])).getTime() - Date.now();
    expect(Math.abs(exp - 168 * 3_600_000)).toBeLessThan(60_000);
  });

  test("body quota_warning_threshold_pct does not change the warning threshold", async () => {
    const h = harness();
    await h.call("/find-email", { firstName: "A", lastName: "B", domain: "acme.com", quota_warning_threshold_pct: 99 });
    expect(h.audits).toEqual([
      { name: "extension.hunter-io.enrichment.quota_warning", payload: { used_pct: 90, threshold: 80 } },
    ]);
  });
});

describe("cached emails do not outlive their lifetime", () => {
  test("a cache write first deletes the rows past expires_at, then upserts", async () => {
    const h = harness();
    await h.call("/verify-email", { email: "a@acme.com" });
    expect(h.deletes).toHaveLength(1);
    expect(h.deletes[0]!.table).toBe("hunter_io_cache");
    expect(h.deletes[0]!.filter).toEqual([{ field: "expires_at", op: "lt", value: expect.any(String) }]);
    expect(h.order.indexOf("delete")).toBeLessThan(h.order.indexOf("upsert:hunter_io_cache"));
  });
});

describe("errors name the field and the reason, never the value", () => {
  test("an invalid email and an invalid domain leave the input out of the message", () => {
    expect(() => validateEmail("secret.person@@bad")).toThrow(/email is not a valid email address/);
    try { validateEmail("secret.person@@bad"); } catch (e) { expect((e as Error).message).not.toContain("secret"); }
    try { validateDomain("secret-co..example"); } catch (e) { expect((e as Error).message).not.toContain("secret"); expect((e as Error).message).toContain("domain"); }
  });
});
