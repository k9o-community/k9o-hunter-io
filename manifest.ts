/**
 * k9o-hunter-io — email finder + verifier + domain intelligence connector.
 *
 * Outbound-only. Primary composition: Sales Lead Qualification Agent
 * (enrichment_provider: "hunter-io").
 *
 * This package holds NO vendor credential.
 * Outbound calls (src/outbound.ts) build a canonical request (path +
 * non-secret query only) and hand it to an injected AuthenticatedSender; they
 * go through the platform's authenticated send. Install/configure handling is retired.
 *
 * CONNECTION: one role, `hunter-api` (vendor issuer `hunter`, shape bearer, host api.hunter.io). The operator binds the API key; the platform
 * sets it as the `x-api-key` header inside its own boundary, so no request carries it in a url, a query value or a body. Operations
 * findEmail (GET /v2/email-finder), verifyEmail (GET /v2/email-verifier), domainSearch (GET /v2/domain-search) and getAccount
 * (GET /v2/account) all send under that role.
 *
 * No `hooks` declared. The routes are served by the sandbox function `bff` (src/background.ts), named as runtime_api.function.
 *
 * Schema (k9o_<proj_id>_ext_hunter_io):
 *   - hunter_io_cache:       email-verifier results per verified email + TTL (finder and domain-search are not cached)
 *   - hunter_io_quota_usage: per-day API call counters
 */

import type { Manifest, Permission, FeatureFlagDeclaration } from "@k9o/extension-manifest";
import { MANIFEST_VERSION_V2_LAUNCH } from "@k9o/extension-manifest";

type SecretsPermission = {
  readonly resource: "secrets";
  readonly action: "read";
  readonly qualifier: string;
};

type ExtendedPermission = Permission | SecretsPermission;

type NumericFeatureFlag = {
  readonly key: string;
  readonly default: number;
  readonly description: string;
  readonly scope: "project" | "extension" | "runtime";
};

type AnyFeatureFlag = FeatureFlagDeclaration | NumericFeatureFlag;

type HunterIoManifest = Omit<Manifest, "permissions" | "feature_flags"> & {
  readonly permissions: readonly ExtendedPermission[];
  readonly feature_flags?: readonly AnyFeatureFlag[];
};

export const manifest: HunterIoManifest = {
  manifest_version: MANIFEST_VERSION_V2_LAUNCH,
  slug: "hunter-io",
  name: "Hunter.io",
  version: "1.2.1",

  publisher: {
    name: "Kilimanjaro",
    url: "https://kilimanjaro.dev"
  },

  description:
    "Hunter.io: find and verify professional email addresses — email finder, email verifier, and domain intelligence for B2B lead enrichment.",

  permissions: [
    { domain: "tables", action: "read", qualifier: "_self" },
    { domain: "tables", action: "write", qualifier: "_self" },
    { domain: "egress", action: "authenticated_send", qualifier: ["hunter-api"] },
  ],

  requires: [
    { role: "hunter-api", issuer: "hunter", shape: "bearer", destination_hosts: ["api.hunter.io"] },
  ],

  surfaces: {
    console: null,
    runtime_api: { function: "bff" },
    background_logic: {
      runtime_tier: "wasm",
      functions: [
        {
          name: "bff",
          runtime: "bun",
          tier: "sandbox",
          entry_point: "src/background.ts",
          description: "Serves the find-email, verify-email and domain-search routes and their cache and quota tables.",
        },
      ],
    },
  },

  schema: {
    tables: ["hunter_io_cache", "hunter_io_quota_usage"],
    migrations: "./migrations/",
  },

  // Non-boolean settings are install configuration, not feature flags (boolean defaults only).
  // They are read from the request body by the handlers, which carry the defaults:
  //   cache_ttl_hours = 168
  //   quota_warning_threshold_pct = 80
  feature_flags: [
  ] satisfies readonly AnyFeatureFlag[],

  // Caches keyed by email are contact on the email. Only verifier results are cached; finder and domain-search results list people and are not stored.
  personal_data: [
    {
      table: "hunter_io_cache",
      subject_kind: "contact",
      subject_column: "email",
      columns: [
        { name: "email", class: "contact" },
        // cache_key is `verifier:<email>` and result repeats the email: both hold the contact's address.
        { name: "cache_key", class: "contact" },
        { name: "result", class: "contact" },
      ],
    },
    { table: "hunter_io_quota_usage", no_personal_data: true },
  ],
  attribution: {
    built_by: "kilimanjaro",
    function_category: "data-enrichment",
  },

};
