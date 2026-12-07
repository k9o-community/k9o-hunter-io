import { describe, expect, test } from "bun:test";
import { manifest } from "../manifest.ts";
import { HUNTER_API_ROLE, domainSearch, findEmail, getAccount, verifyEmail } from "../src/outbound.ts";
import { HUNTER_ORIGIN, createRouteSender } from "../src/route-sender.ts";
import { HUNTER_IO_ERROR_CODE } from "../src/errors.ts";

describe("hunter-io route sender", () => {
  const posted: { url: string; headers: Record<string, string>; body: string }[] = [];
  const fetchImpl = async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
    posted.push({ url, headers: init.headers, body: init.body });
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: { status: 200, headers: {}, body: Buffer.from(JSON.stringify({ data: { email: "a@b.co", status: "valid", emails: [], organization: "B" }, meta: {} })).toString("base64"), bodyEncoding: "base64" } }) };
  };
  const sender = createRouteSender({ baseUrl: "https://gw.example.test", projectSlug: "p", extensionSlug: "hunter-io", pluginToken: "tok-plugin" }, fetchImpl);

  test("every operation sends to the platform's route under hunter-api, to api.hunter.io, with no key in the url, a header or a body", async () => {
    await findEmail({ firstName: "A", lastName: "B", domain: "b.co" }, sender);
    await verifyEmail("a@b.co", sender);
    await domainSearch("b.co", sender);
    await getAccount(sender);
    expect(posted).toHaveLength(4);
    for (const c of posted) {
      expect(c.url).toBe(`https://gw.example.test/@p/extensions/hunter-io/credentials/${HUNTER_API_ROLE}/send`);
      expect(Object.keys(c.headers).sort()).toEqual(["authorization", "content-type"]);
      const sent = JSON.parse(c.body) as { method: string; url: string; headers?: Record<string, string>; body?: string; path?: string };
      const u = new URL(sent.url);
      expect(u.origin).toBe(HUNTER_ORIGIN);
      expect(u.host).toBe("api.hunter.io");
      expect([...u.searchParams.keys()].filter((k) => k !== "domain" && k !== "first_name" && k !== "last_name" && k !== "email")).toEqual([]);
      expect(sent.path).toBeUndefined();
      expect(Object.keys(sent.headers ?? {}).map((n) => n.toLowerCase()).filter((n) => n !== "accept")).toEqual([]);
      expect(JSON.stringify(sent).toLowerCase()).not.toContain("api_key");
      expect(JSON.stringify(sent).toLowerCase()).not.toContain("x-api-key");
    }
  });

  test("a target naming a host, a scheme or a dot segment is refused before any call", async () => {
    const before = posted.length;
    for (const bad of ["https://evil.test/v2/account", "//evil.test/v2/account", "/v2/../x", "v2/account"]) {
      await expect(sender.send(HUNTER_API_ROLE, { method: "GET", url: bad })).rejects.toMatchObject({ code: HUNTER_IO_ERROR_CODE.CREDENTIAL_BROKER_UNAVAILABLE });
    }
    expect(posted).toHaveLength(before);
  });

  test("the manifest pins the same host the sender names", () => {
    expect((manifest as { requires?: { destination_hosts: string[] }[] }).requires![0]!.destination_hosts).toEqual([new URL(HUNTER_ORIGIN).host]);
  });
});
