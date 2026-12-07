/**
 * HUNTER_IO_* extension-typed-binding error codes per spec.
 * Rule 1: extension-emitted errors in extension namespace, not the platform's own error namespace.
 * Rule 2: HUNTER_IO_* SCREAMING_SNAKE prefix.
 *
 * Platform errors (K9O_UNAUTHORIZED, K9O_FORBIDDEN, K9O_BFF_INTERNAL_ERROR,
 * K9O_VALIDATION_ERROR) are substrate-emitted and NOT redeclared here.
 */

export const HUNTER_IO_ERROR_CODE = {
  /** Hunter.io API key invalid or revoked. */
  API_KEY_INVALID: "HUNTER_IO_API_KEY_INVALID",

  /** Hunter.io monthly API quota exhausted. */
  QUOTA_EXCEEDED: "HUNTER_IO_QUOTA_EXCEEDED",

  /** Email finder returned no result for given name + domain. */
  EMAIL_NOT_FOUND: "HUNTER_IO_EMAIL_NOT_FOUND",

  /** Required enrichment fields missing (firstName + lastName + domain for finder). */
  MISSING_REQUIRED_FIELD: "HUNTER_IO_MISSING_REQUIRED_FIELD",

  /** Domain format invalid. */
  INVALID_DOMAIN: "HUNTER_IO_INVALID_DOMAIN",

  /** Email format invalid. */
  INVALID_EMAIL: "HUNTER_IO_INVALID_EMAIL",

  /** Hunter.io answered with a body that is not JSON. */
  API_ERROR: "HUNTER_IO_API_ERROR",

  /** The platform's authenticated-send verb is not extension-callable yet; no request was made. */
  CREDENTIAL_BROKER_UNAVAILABLE: "HUNTER_IO_CREDENTIAL_BROKER_UNAVAILABLE",
} as const;

export type HunterIoErrorCode = (typeof HUNTER_IO_ERROR_CODE)[keyof typeof HUNTER_IO_ERROR_CODE];

export const HUNTER_IO_ERROR_HTTP_STATUS: Record<HunterIoErrorCode, number> = {
  HUNTER_IO_API_KEY_INVALID: 403,
  HUNTER_IO_QUOTA_EXCEEDED: 429,
  HUNTER_IO_EMAIL_NOT_FOUND: 404,
  HUNTER_IO_MISSING_REQUIRED_FIELD: 400,
  HUNTER_IO_INVALID_DOMAIN: 400,
  HUNTER_IO_INVALID_EMAIL: 400,
  HUNTER_IO_API_ERROR: 502,
  HUNTER_IO_CREDENTIAL_BROKER_UNAVAILABLE: 503,
};

export class HunterIoExtensionError extends Error {
  readonly code: HunterIoErrorCode;
  readonly httpStatus: number;
  /** Non-personal diagnostics only (a platform status or code); never an input value. */
  readonly details?: Record<string, unknown>;

  constructor(code: HunterIoErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    if (details !== undefined) this.details = details;
    this.name = "HunterIoExtensionError";
    this.code = code;
    this.httpStatus = HUNTER_IO_ERROR_HTTP_STATUS[code];
  }
}
