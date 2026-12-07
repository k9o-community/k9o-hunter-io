import { describe, expect, test } from "bun:test";
import {
  validateFindEmailInput,
  validateEmail,
  validateDomain,
  verifierCacheKey,
  normalisedEmail,
  normalisedDomain,
} from "../src/validate.ts";
import { HunterIoExtensionError, HUNTER_IO_ERROR_CODE } from "../src/errors.ts";

describe("validateFindEmailInput", () => {
  test("accepts valid firstName + lastName + domain", () => {
    const result = validateFindEmailInput({ firstName: "Alex", lastName: "Chen", domain: "acme.com" });
    expect(result.firstName).toBe("Alex");
    expect(result.lastName).toBe("Chen");
    expect(result.domain).toBe("acme.com");
  });

  test("normalises domain (strips www)", () => {
    const result = validateFindEmailInput({ firstName: "A", lastName: "B", domain: "www.acme.com" });
    expect(result.domain).toBe("acme.com");
  });

  test("trims whitespace from names", () => {
    const result = validateFindEmailInput({ firstName: "  Alex  ", lastName: "  Chen  ", domain: "acme.com" });
    expect(result.firstName).toBe("Alex");
    expect(result.lastName).toBe("Chen");
  });

  test("throws MISSING_REQUIRED_FIELD when firstName absent", () => {
    let err: HunterIoExtensionError | null = null;
    try { validateFindEmailInput({ lastName: "Chen", domain: "acme.com" }); } catch (e) { err = e as HunterIoExtensionError; }
    expect(err?.code).toBe(HUNTER_IO_ERROR_CODE.MISSING_REQUIRED_FIELD);
  });

  test("throws MISSING_REQUIRED_FIELD when lastName absent", () => {
    let err: HunterIoExtensionError | null = null;
    try { validateFindEmailInput({ firstName: "Alex", domain: "acme.com" }); } catch (e) { err = e as HunterIoExtensionError; }
    expect(err?.code).toBe(HUNTER_IO_ERROR_CODE.MISSING_REQUIRED_FIELD);
  });

  test("throws MISSING_REQUIRED_FIELD when domain absent", () => {
    let err: HunterIoExtensionError | null = null;
    try { validateFindEmailInput({ firstName: "Alex", lastName: "Chen" }); } catch (e) { err = e as HunterIoExtensionError; }
    expect(err?.code).toBe(HUNTER_IO_ERROR_CODE.MISSING_REQUIRED_FIELD);
  });
});

describe("validateEmail", () => {
  test("accepts valid email and normalises", () => {
    expect(validateEmail("ALEX@ACME.COM")).toBe("alex@acme.com");
  });

  test("trims whitespace", () => {
    expect(validateEmail("  user@example.com  ")).toBe("user@example.com");
  });

  test("throws INVALID_EMAIL for missing @", () => {
    let err: HunterIoExtensionError | null = null;
    try { validateEmail("notanemail"); } catch (e) { err = e as HunterIoExtensionError; }
    expect(err?.code).toBe(HUNTER_IO_ERROR_CODE.INVALID_EMAIL);
  });

  test("throws INVALID_EMAIL for injection attempt", () => {
    let err: HunterIoExtensionError | null = null;
    try { validateEmail("a@b.com&api_key=stolen"); } catch (e) { err = e as HunterIoExtensionError; }
    expect(err?.code).toBe(HUNTER_IO_ERROR_CODE.INVALID_EMAIL);
  });
});

describe("validateDomain", () => {
  test("strips www and lowercases", () => {
    expect(validateDomain("WWW.ACME.COM")).toBe("acme.com");
  });

  test("strips path suffix", () => {
    expect(validateDomain("acme.com/about")).toBe("acme.com");
  });

  test("throws INVALID_DOMAIN for empty string", () => {
    let err: HunterIoExtensionError | null = null;
    try { validateDomain(""); } catch (e) { err = e as HunterIoExtensionError; }
    expect(err?.code).toBe(HUNTER_IO_ERROR_CODE.INVALID_DOMAIN);
  });

  test("throws INVALID_DOMAIN for injection attempt", () => {
    let err: HunterIoExtensionError | null = null;
    try { validateDomain("acme.com?domain=evil"); } catch (e) { err = e as HunterIoExtensionError; }
    expect(err?.code).toBe(HUNTER_IO_ERROR_CODE.INVALID_DOMAIN);
  });
});

describe("cache keys", () => {
  test("verifierCacheKey includes email", () => {
    expect(verifierCacheKey("alex@acme.com")).toBe("verifier:alex@acme.com");
  });
});

describe("normalisedEmail", () => {
  test("lowercases and trims", () => {
    expect(normalisedEmail("  ALEX@ACME.COM  ")).toBe("alex@acme.com");
  });
});

describe("normalisedDomain", () => {
  test("strips www and lowercases", () => {
    expect(normalisedDomain("WWW.ACME.COM")).toBe("acme.com");
  });

  test("leaves non-www domain unchanged modulo case", () => {
    expect(normalisedDomain("ACME.COM")).toBe("acme.com");
  });
});

describe("error codes", () => {
  test("HUNTER_IO_* prefix on all error codes", () => {
    for (const code of Object.values(HUNTER_IO_ERROR_CODE)) {
      expect(code).toMatch(/^HUNTER_IO_/);
    }
  });

  test("API_KEY_INVALID maps to 403", () => {
    const err = new HunterIoExtensionError(HUNTER_IO_ERROR_CODE.API_KEY_INVALID, "test");
    expect(err.httpStatus).toBe(403);
  });

  test("QUOTA_EXCEEDED maps to 429", () => {
    const err = new HunterIoExtensionError(HUNTER_IO_ERROR_CODE.QUOTA_EXCEEDED, "test");
    expect(err.httpStatus).toBe(429);
  });

  test("EMAIL_NOT_FOUND maps to 404", () => {
    const err = new HunterIoExtensionError(HUNTER_IO_ERROR_CODE.EMAIL_NOT_FOUND, "test");
    expect(err.httpStatus).toBe(404);
  });
});
