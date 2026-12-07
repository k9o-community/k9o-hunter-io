/**
 * Input validation and sanitisation — anti-injection.
 * All user-supplied strings validated before interpolation into API query strings.
 */

import { HunterIoExtensionError, HUNTER_IO_ERROR_CODE } from "./errors.ts";

// Tightened regex: no injection chars (&, ?, =, etc.)
const EMAIL_RE = /^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/;
const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export function normalisedDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/^www\./, "").replace(/\/.*$/, "");
}

export function normalisedEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validateDomain(domain: string): string {
  const norm = normalisedDomain(domain);
  if (!norm || !DOMAIN_RE.test(norm)) {
    throw new HunterIoExtensionError(HUNTER_IO_ERROR_CODE.INVALID_DOMAIN, "domain is not a valid domain name.");
  }
  return norm;
}

export function validateEmail(email: string): string {
  const norm = normalisedEmail(email);
  if (!EMAIL_RE.test(norm)) {
    throw new HunterIoExtensionError(HUNTER_IO_ERROR_CODE.INVALID_EMAIL, "email is not a valid email address.");
  }
  return norm;
}

export type FindEmailInput = {
  firstName: string;
  lastName: string;
  domain: string;
};

export function validateFindEmailInput(raw: {
  firstName?: unknown;
  lastName?: unknown;
  domain?: unknown;
}): FindEmailInput {
  if (typeof raw.firstName !== "string" || !raw.firstName.trim()) {
    throw new HunterIoExtensionError(HUNTER_IO_ERROR_CODE.MISSING_REQUIRED_FIELD, "firstName is required for email finder.");
  }
  if (typeof raw.lastName !== "string" || !raw.lastName.trim()) {
    throw new HunterIoExtensionError(HUNTER_IO_ERROR_CODE.MISSING_REQUIRED_FIELD, "lastName is required for email finder.");
  }
  if (typeof raw.domain !== "string" || !raw.domain.trim()) {
    throw new HunterIoExtensionError(HUNTER_IO_ERROR_CODE.MISSING_REQUIRED_FIELD, "domain is required for email finder.");
  }
  return {
    firstName: (raw.firstName as string).trim().slice(0, 100),
    lastName: (raw.lastName as string).trim().slice(0, 100),
    domain: validateDomain(raw.domain as string),
  };
}

/** Cache key for email verifier. */
export function verifierCacheKey(email: string): string {
  return `verifier:${email}`;
}
