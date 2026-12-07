import { describe, expect, test } from "bun:test";
import {
  findEmail,
  verifyEmail,
  domainSearch,
  getAccount,
  refusingSender,
  HUNTER_API_ROLE,
  type AuthenticatedSender,
  type SenderRequest,
  type SenderResponse,
} from "../src/outbound.ts";
import { HUNTER_IO_ERROR_CODE } from "../src/errors.ts";

type Call = { role: string; request: SenderRequest };

function fake(reply: Partial<SenderResponse> = {}): { sender: AuthenticatedSender; calls: Call[] } {
  const calls: Call[] = [];
  const sender: AuthenticatedSender = {
    async send(role, request) {
      calls.push({ role, request });
      return { status: 200, headers: {}, body: JSON.stringify({ data: {}, meta: {} }), ...reply };
    },
  };
  return { sender, calls };
}

const json = (v: unknown): Partial<SenderResponse> => ({ body: JSON.stringify(v) });

function parts(url: string): { path: string; q: URLSearchParams } {
  const i = url.indexOf("?");
  return { path: i < 0 ? url : url.slice(0, i), q: new URLSearchParams(i < 0 ? "" : url.slice(i + 1)) };
}

function noSecretShape(call: Call): void {
  expect(call.role).toBe(HUNTER_API_ROLE);
  expect(call.request.method).toBe("GET");
  expect(call.request.body).toBeUndefined();
  expect(call.request.url.startsWith("/")).toBe(true);
  expect(call.request.url).not.toMatch(/^[a-z]+:\/\//i);
  expect(call.request.url).not.toContain("api_key");
  expect(parts(call.request.url).q.has("api_key")).toBe(false);
  for (const k of Object.keys(call.request.headers ?? {})) {
    expect(k.toLowerCase()).not.toMatch(/authorization|api-key|signature/);
  }
}

describe("request shape (fake sender)", () => {
  test("role is the pinned literal", () => {
    expect(HUNTER_API_ROLE).toBe("hunter-api");
  });

  test("findEmail: GET /v2/email-finder with domain, first_name, last_name only", async () => {
    const { sender, calls } = fake(json({ data: { email: "a@acme.com" } }));
    await findEmail({ firstName: " Alex ", lastName: "O'Neil", domain: "WWW.Acme.com" }, sender);
    expect(calls).toHaveLength(1);
    const { path, q } = parts(calls[0]!.request.url);
    expect(path).toBe("/v2/email-finder");
    expect(q.get("domain")).toBe("acme.com");
    expect(q.get("first_name")).toBe("Alex");
    expect(q.get("last_name")).toBe("O'Neil");
    expect([...q.keys()].sort()).toEqual(["domain", "first_name", "last_name"]);
    noSecretShape(calls[0]!);
  });

  test("findEmail: query values are percent-encoded", async () => {
    const { sender, calls } = fake(json({ data: { email: "a@acme.com" } }));
    await findEmail({ firstName: "A&b=c", lastName: "D", domain: "acme.com" }, sender);
    expect(calls[0]!.request.url).toContain("first_name=A%26b%3Dc");
  });

  test("verifyEmail: GET /v2/email-verifier?email=", async () => {
    const { sender, calls } = fake(json({ data: { status: "valid" } }));
    await verifyEmail("  Alex@Acme.com ", sender);
    expect(calls[0]!.request.url).toBe("/v2/email-verifier?email=alex%40acme.com");
    noSecretShape(calls[0]!);
  });

  test("domainSearch: GET /v2/domain-search?domain=", async () => {
    const { sender, calls } = fake(json({ data: {} }));
    await domainSearch("https-less.example.com", sender);
    expect(calls[0]!.request.url).toBe("/v2/domain-search?domain=https-less.example.com");
    noSecretShape(calls[0]!);
  });

  test("getAccount: GET /v2/account with no query", async () => {
    const { sender, calls } = fake(json({ data: {} }));
    await getAccount(sender);
    expect(calls[0]!.request.url).toBe("/v2/account");
    noSecretShape(calls[0]!);
  });
});

describe("response mapping", () => {
  test("findEmail normalises and computes usedPct", async () => {
    const { sender } = fake(
      json({
        data: { email: "a@acme.com", score: 91, sources: [{ uri: "x" }], position: "CTO", company: "Acme", extra: 1 },
        meta: { used: 25, limit: 50 },
      }),
    );
    const r = await findEmail({ firstName: "A", lastName: "B", domain: "acme.com" }, sender);
    expect(r.result).toEqual({
      email: "a@acme.com",
      score: 91,
      sources: [{ uri: "x" }],
      position: "CTO",
      company: "Acme",
    });
    expect(r.usedPct).toBe(25 / 50 * 100);
  });

  test("findEmail: sources default to []; usedPct undefined without meta", async () => {
    const { sender } = fake(json({ data: { email: "a@acme.com" } }));
    const r = await findEmail({ firstName: "A", lastName: "B", domain: "acme.com" }, sender);
    expect(r.result["sources"]).toEqual([]);
    expect(r.usedPct).toBeUndefined();
  });

  test("findEmail: limit 0 yields no usedPct (no division by zero)", async () => {
    const { sender } = fake(json({ data: { email: "a@acme.com" }, meta: { used: 5, limit: 0 } }));
    const r = await findEmail({ firstName: "A", lastName: "B", domain: "acme.com" }, sender);
    expect(r.usedPct).toBeUndefined();
  });

  test("findEmail: no email -> EMAIL_NOT_FOUND", async () => {
    const { sender } = fake(json({ data: {} }));
    await expect(findEmail({ firstName: "A", lastName: "B", domain: "acme.com" }, sender)).rejects.toMatchObject({
      code: HUNTER_IO_ERROR_CODE.EMAIL_NOT_FOUND,
    });
  });

  test("findEmail: Hunter error body without data on 400 -> EMAIL_NOT_FOUND (unchanged)", async () => {
    const { sender } = fake({ status: 400, body: JSON.stringify({ errors: [{ id: "wrong_params" }] }) });
    await expect(findEmail({ firstName: "A", lastName: "B", domain: "acme.com" }, sender)).rejects.toMatchObject({
      code: HUNTER_IO_ERROR_CODE.EMAIL_NOT_FOUND,
    });
  });

  test("verifyEmail normalisation and defaults", async () => {
    const a = fake(json({ data: { status: "valid", score: 80, email: "x@y.co", mx_records: true } }));
    expect((await verifyEmail("x@y.co", a.sender)).result).toEqual({
      status: "valid",
      score: 80,
      email: "x@y.co",
      mxRecord: true,
    });
    const b = fake(json({ data: {} }));
    expect((await verifyEmail("x@y.co", b.sender)).result).toEqual({
      status: "unknown",
      score: undefined,
      email: "x@y.co",
      mxRecord: null,
    });
  });

  test("domainSearch normalisation", async () => {
    const { sender } = fake(
      json({
        data: {
          organization: "Acme",
          domain: "acme.com",
          emails: [{ value: "a@acme.com", confidence: 90, first_name: "A", last_name: "B", position: "CEO", noise: 1 }],
        },
      }),
    );
    const r = await domainSearch("acme.com", sender);
    expect(r.result).toEqual({
      company: "Acme",
      domain: "acme.com",
      emails: [{ email: "a@acme.com", score: 90, firstName: "A", lastName: "B", position: "CEO" }],
    });
  });

  test("domainSearch: missing data -> empty emails, domain falls back to input", async () => {
    const { sender } = fake(json({}));
    const r = await domainSearch("acme.com", sender);
    expect(r.result["emails"]).toEqual([]);
    expect(r.result["domain"]).toBe("acme.com");
  });

  test("getAccount reads searches used/available", async () => {
    const { sender } = fake(json({ data: { requests: { searches: { used: 7, available: 93 } } } }));
    expect(await getAccount(sender)).toEqual({ used: 7, available: 93 });
  });

  test("401 and 403 -> API_KEY_INVALID", async () => {
    for (const status of [401, 403]) {
      const { sender } = fake({ status });
      await expect(getAccount(sender)).rejects.toMatchObject({ code: HUNTER_IO_ERROR_CODE.API_KEY_INVALID });
      await expect(verifyEmail("x@y.co", sender)).rejects.toMatchObject({ code: HUNTER_IO_ERROR_CODE.API_KEY_INVALID });
    }
  });

  test("429 -> QUOTA_EXCEEDED", async () => {
    const { sender } = fake({ status: 429 });
    await expect(domainSearch("acme.com", sender)).rejects.toMatchObject({ code: HUNTER_IO_ERROR_CODE.QUOTA_EXCEEDED });
  });

  test("non-JSON body -> API_ERROR", async () => {
    const { sender } = fake({ status: 502, body: "<html>" });
    await expect(domainSearch("acme.com", sender)).rejects.toMatchObject({ code: HUNTER_IO_ERROR_CODE.API_ERROR });
  });
});

describe("validation rejections happen before any send", () => {
  test("bad input never reaches the sender", async () => {
    const { sender, calls } = fake();
    await expect(findEmail({ firstName: "", lastName: "B", domain: "acme.com" }, sender)).rejects.toMatchObject({
      code: HUNTER_IO_ERROR_CODE.MISSING_REQUIRED_FIELD,
    });
    await expect(findEmail({ firstName: "A", lastName: "B", domain: "not a domain" }, sender)).rejects.toMatchObject({
      code: HUNTER_IO_ERROR_CODE.INVALID_DOMAIN,
    });
    await expect(verifyEmail("a@b.co&api_key=evil", sender)).rejects.toMatchObject({
      code: HUNTER_IO_ERROR_CODE.INVALID_EMAIL,
    });
    await expect(domainSearch("acme.com/../x?y=1", sender)).resolves.toBeDefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.request.url).toBe("/v2/domain-search?domain=acme.com");
  });
});

describe("refusingSender", () => {
  test("rejects with the typed code and performs no fetch", async () => {
    const realFetch = globalThis.fetch;
    let fetched = 0;
    globalThis.fetch = (async () => {
      fetched++;
      return new Response("{}");
    }) as unknown as typeof fetch;
    try {
      const want = { code: "HUNTER_IO_CREDENTIAL_BROKER_UNAVAILABLE" };
      await expect(refusingSender.send(HUNTER_API_ROLE, { method: "GET", url: "/v2/account" })).rejects.toMatchObject(want);
      await expect(findEmail({ firstName: "A", lastName: "B", domain: "acme.com" })).rejects.toMatchObject(want);
      await expect(verifyEmail("a@b.co")).rejects.toMatchObject(want);
      await expect(domainSearch("acme.com")).rejects.toMatchObject(want);
      await expect(getAccount()).rejects.toMatchObject(want);
      expect(fetched).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
