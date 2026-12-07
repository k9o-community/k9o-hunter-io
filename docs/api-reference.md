# Hunter.io API reference

Every function, route, table, setting, event and error of Hunter.io. For orientation, see the [README](README.md).

URL of every route: `<gateway-url>/@<project-slug>/extensions/hunter-io/api/hunter-io<path>`. Every route is a `POST` that takes a JSON body and `Authorization: Bearer <operator-token>`.

## Contents

1. [Functions](#1-functions)
2. [Routes and webhooks](#2-routes-and-webhooks)
3. [Tables](#3-tables)
4. [Schedules](#4-schedules)
5. [Settings](#5-settings)
6. [Events the extension writes](#6-events-the-extension-writes)
7. [Errors](#7-errors)

## 1. Functions

The extension runs one sandbox function, `bff` (runtime `bun`, tier `sandbox`, entry point `src/background.ts`). It serves the three routes below. It has no schedule, no hook and no event subscription, and the extension declares no webhook.

The extension holds no credential. The manifest requires one role, `hunter-api` (issuer `hunter`, shape `bearer`, destination host `api.hunter.io`); the operator binds the Hunter.io API key to it at install and the platform sets it as the `x-api-key` header. The permissions it declares are `tables.read` and `tables.write` on its own tables (`_self`) and `egress.authenticated_send` for the role `hunter-api`.

## 2. Routes and webhooks

The three routes share one path to Hunter.io: the extension hands a `GET` request with the header `Accept: application/json` to the platform's authenticated send under the role `hunter-api` (through the route `/@<project-slug>/extensions/hunter-io/credentials/hunter-api/send`, with the plugin token of the call). The platform sends it to `api.hunter.io` with the key as the `x-api-key` header and returns Hunter.io's response, which the extension reads as follows.

| Hunter.io status | Result |
|---|---|
| 401 or 403 | `403 HUNTER_IO_API_KEY_INVALID` |
| 429 | `429 HUNTER_IO_QUOTA_EXCEEDED` |
| any other, body parses as JSON | the route maps the body (below); the status itself is not checked |
| any other, body is not JSON | `502 HUNTER_IO_API_ERROR` |

When the platform's send does not complete (the platform answers with an error, its reply is unreadable or the target is refused), the call ends in `503 HUNTER_IO_CREDENTIAL_BROKER_UNAVAILABLE`, no Hunter.io response was received and the table above is not reached. Every route validates its input first; an input error never reaches the cache or the platform. Only `/verify-email` reads and writes the cache.

### `POST /find-email`

Finds the most likely address of a person at a company domain through the platform's authenticated send. The route has no cache.

| | |
|---|---|
| Called by | any caller the gateway admits to the runtime API |
| Needs | a token the gateway accepts for the project of the URL, and a Hunter.io key bound to the role `hunter-api` |
| Idempotent | no: each call adds 1 to `hunter_io_quota_usage` and counts against the Hunter.io quota |
| Limits | name lengths below; no rate limit in the extension |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `firstName` | string | yes | | Trimmed, cut at 100 characters. A non-string or blank value is `HUNTER_IO_MISSING_REQUIRED_FIELD`. |
| `lastName` | string | yes | | Trimmed, cut at 100 characters. Same rule. |
| `domain` | string | yes | | Trimmed, lower-cased, a leading `www.` removed, everything from the first `/` removed, then matched against `^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$` (case-insensitive). |

The extension checks the fields in the order `firstName`, `lastName`, `domain` and returns the first failure. Other fields are ignored.

No cache key: the result lists a person and is not stored.

The request the extension builds: `GET /v2/email-finder?domain=<domain>&first_name=<first name>&last_name=<last name>`, each value percent-encoded, with no credential in the query. The platform sets the key as the `x-api-key` header.

**Output**

| Field | Type | Notes |
|---|---|---|
| `email` | string | Hunter.io's `data.email`. |
| `score` | number | Hunter.io's `data.score`. Absent when Hunter.io sends none. |
| `sources` | array | Hunter.io's `data.sources`; `[]` when absent. |
| `position` | string | Hunter.io's `data.position`. Absent when none. |
| `company` | string | Hunter.io's `data.company`. Absent when none. |

The extension reads `meta.used` and `meta.limit` from the answer; when both are numbers and `limit` is above 0, it computes `round(used / limit * 100)` for the quota warning (section 6). The percentage is not returned.

**Errors**

| Code | Status | When | What to do |
|---|---|---|---|
| `HUNTER_IO_MISSING_REQUIRED_FIELD` | 400 | `firstName`, `lastName` or `domain` is missing, not a string or blank. | Send all three. |
| `HUNTER_IO_INVALID_DOMAIN` | 400 | The normalised domain fails the pattern. | Send a bare host name. |
| `HUNTER_IO_CREDENTIAL_BROKER_UNAVAILABLE` | 503 | The platform's authenticated send did not complete. No Hunter.io response was received. Nothing is counted. | Retry once the platform's send works. |
| `HUNTER_IO_API_KEY_INVALID` | 403 | Hunter.io answered 401 or 403. | Check the key bound to `hunter-api`. |
| `HUNTER_IO_QUOTA_EXCEEDED` | 429 | Hunter.io answered 429. | Raise the Hunter.io plan or wait for the monthly reset. |
| `HUNTER_IO_EMAIL_NOT_FOUND` | 404 | The answer has no `data.email`. Nothing is cached and no counter moves. | None; Hunter.io has no match. |
| `HUNTER_IO_API_ERROR` | 502 | Hunter.io's body is not JSON. | Retry. |

**Example**: `snippets/illustrative/find-email.sh`

### `POST /verify-email`

Verifies one address: from the cache when a row is live, otherwise through the platform's authenticated send.

| | |
|---|---|
| Called by | any caller the gateway admits to the runtime API |
| Needs | a token the gateway accepts for the project of the URL, and a Hunter.io key bound to the role `hunter-api` |
| Idempotent | no: a miss adds 1 to `hunter_io_quota_usage` and replaces the cache row; a hit changes nothing |
| Limits | cache lifetime 168 hours; no rate limit in the extension |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `email` | string | yes | | Trimmed, lower-cased, then matched against `^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$`. A non-string is treated as an empty string and fails. |

Cache key: `verifier:<email>`, with the address lower-cased. Request: `GET /v2/email-verifier?email=<email>`, percent-encoded, with no credential in the query.

**Output**

| Field | Type | Notes |
|---|---|---|
| `status` | string | Hunter.io's `data.status`, passed through unchanged; `unknown` when the answer has none. The extension defines no set of values. |
| `score` | number | Hunter.io's `data.score`. Absent when none. |
| `email` | string | Hunter.io's `data.email`, or the normalised input when absent. |
| `mxRecord` | any | Hunter.io's `data.mx_records` unchanged; `null` when absent. |

A caller must not read `status: "unknown"` as deliverable. The extension returns it when Hunter.io's answer has no `data.status`, including an error body, and it caches that result for 168 hours. The extension raises no error for such an answer, adds 1 to the counter and writes no quota warning for this route.

**Errors**

| Code | Status | When | What to do |
|---|---|---|---|
| `HUNTER_IO_INVALID_EMAIL` | 400 | The address fails the pattern, or `email` is not a string. | Send one address. |
| `HUNTER_IO_CREDENTIAL_BROKER_UNAVAILABLE` | 503 | No live cache row, and the platform's authenticated send did not complete. No Hunter.io response was received. | Retry once the platform's send works. |
| `HUNTER_IO_API_KEY_INVALID` | 403 | Hunter.io answered 401 or 403. | Check the key bound to `hunter-api`. |
| `HUNTER_IO_QUOTA_EXCEEDED` | 429 | Hunter.io answered 429. | Raise the Hunter.io plan or wait for the monthly reset. |
| `HUNTER_IO_API_ERROR` | 502 | Hunter.io's body is not JSON. | Retry. |

**Example**: `snippets/illustrative/verify-email.sh`

### `POST /domain-search`

Lists the addresses Hunter.io holds for a domain through the platform's authenticated send. The route has no cache.

| | |
|---|---|
| Called by | any caller the gateway admits to the runtime API |
| Needs | a token the gateway accepts for the project of the URL, and a Hunter.io key bound to the role `hunter-api` |
| Idempotent | no: each call adds 1 to `hunter_io_quota_usage` and counts against the Hunter.io quota |
| Limits | no rate limit in the extension |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `domain` | string | yes | | Normalised and matched as for `/find-email`. A non-string is treated as an empty string and fails. |

No cache key: the result lists people and is not stored. Request: `GET /v2/domain-search?domain=<domain>`, percent-encoded, with no credential in the query. The extension sends no limit, offset or filter, so the page Hunter.io returns by default is the one the route maps.

**Output**

| Field | Type | Notes |
|---|---|---|
| `company` | string | Hunter.io's `data.organization`, else `data.name`. Absent when neither is sent. |
| `domain` | string | Hunter.io's `data.domain`, else the normalised input. |
| `emails` | array | One entry per element of Hunter.io's `data.emails`; `[]` when it is absent or not an array. |
| `emails[].email` | string | Hunter.io's `value`. |
| `emails[].score` | number | Hunter.io's `confidence`. |
| `emails[].firstName` | string | Hunter.io's `first_name`. |
| `emails[].lastName` | string | Hunter.io's `last_name`. |
| `emails[].position` | string | Hunter.io's `position`. |

An entry field Hunter.io does not send is absent. An answer with no `data` returns `emails: []` with status 200 and adds 1 to the counter. Nothing is cached. The route writes no quota warning.

**Errors**

| Code | Status | When | What to do |
|---|---|---|---|
| `HUNTER_IO_INVALID_DOMAIN` | 400 | The normalised domain fails the pattern, or `domain` is not a string. | Send a bare host name. |
| `HUNTER_IO_CREDENTIAL_BROKER_UNAVAILABLE` | 503 | The platform's authenticated send did not complete. No Hunter.io response was received. | Retry once the platform's send works. |
| `HUNTER_IO_API_KEY_INVALID` | 403 | Hunter.io answered 401 or 403. | Check the key bound to `hunter-api`. |
| `HUNTER_IO_QUOTA_EXCEEDED` | 429 | Hunter.io answered 429. | Raise the Hunter.io plan or wait for the monthly reset. |
| `HUNTER_IO_API_ERROR` | 502 | Hunter.io's body is not JSON. | Retry. |

**Example**: `snippets/illustrative/domain-search.sh`

### Library exports that are not routes

The package also exports `findEmail`, `verifyEmail`, `domainSearch` and `getAccount` (`GET /v2/account`, which returns `requests.searches.used` and `requests.searches.available` when Hunter.io reports them). No route calls `getAccount`, and the extension has no route for account or quota. The exports `install` and `configure` always throw `HUNTER_IO_CREDENTIAL_BROKER_UNAVAILABLE` and `uninstall` does nothing; none is a route and none is called by the platform through the manifest.

## 3. Tables

Both are created by migration `001_init` in the schema `k9o_<proj_id>_ext_hunter_io`. The extension's function reads and writes them; an operator with table access can read them. Neither table has a schedule or retention job; expired `hunter_io_cache` rows are removed on a cache write, as the `expires_at` column describes. The down migration `001_init.down` drops both. The extension sets no read page size; the platform's table API sets it.

### `hunter_io_cache`

One row per verified address; only `/verify-email` writes it.

| Column | Type | Null | Default | Meaning |
|---|---|---|---|---|
| `cache_key` | text | no | | Primary key; `verifier:<email>` with the address lower-cased. Holds the address, so it is personal data (contact). |
| `email` | text | no | | The verified address, lower-cased. Personal data (contact). |
| `result` | jsonb | no | | The result object `/verify-email` returned, stored as a JSON string. Holds the address, so it is personal data (contact). |
| `cached_at` | timestamptz | no | `now()` | Time of the write. |
| `expires_at` | timestamptz | no | | `cached_at` plus 168 hours. A row past it is never served. Each cache write first deletes every row whose `expires_at` is in the past, then writes its own, so an expired row can remain until the next cache write. |

Index: `idx_hunter_io_cache_expires` on `expires_at`.

### `hunter_io_quota_usage`

One row per UTC date.

| Column | Type | Null | Default | Meaning |
|---|---|---|---|---|
| `date` | date | no | | Primary key; the UTC date of the call. |
| `calls_used` | bigint | no | `0` | The count after adding 1 per route call that returns a result from Hunter.io. The extension reads the row, then writes the sum, so two calls at the same moment can count once. |
| `last_call_type` | text | yes | | `find-email`, `verify-email` or `domain-search`. |

A cache hit, a validation error and any other error add nothing. The counter is the extension's own count of calls; it is not Hunter.io's quota.

## 4. Schedules

None.

## 5. Settings

The manifest declares no feature flag. The extension holds two values in code and reads no install setting and no request field for them. `cache_ttl_hours` applies to `/verify-email` results only.

| Name | Type | Default | Range | Takes effect | Who changes it |
|---|---|---|---|---|---|
| `cache_ttl_hours` | integer | `168` | fixed | The default is in force; no value is read. | nobody |
| `quota_warning_threshold_pct` | integer | `80` | fixed | The default is in force; no value is read. | nobody |

A `cache_ttl_hours` or `quota_warning_threshold_pct` in a request body changes neither the stored expiry nor the threshold.

## 6. Events the extension writes

| Event | When | Payload |
|---|---|---|
| `extension.hunter-io.enrichment.quota_warning` | A `find-email` call returns from Hunter.io with `meta.used` and `meta.limit` giving a percentage of 80 or more. Written on every such call, after the counter write. | `{ "used_pct": integer, "threshold": 80 }` |

No other call writes an event.

## 7. Errors

The extension raises the codes below with the status shown. The platform raises its own errors (for example `K9O_VALIDATION_ERROR`, `K9O_UNAUTHORIZED`, `K9O_FORBIDDEN`, `K9O_BFF_INTERNAL_ERROR`); the extension does not redeclare them.

| Code | Status | Where | Retry can succeed |
|---|---|---|---|
| `HUNTER_IO_MISSING_REQUIRED_FIELD` | 400 | `/find-email`: a name or the domain is missing | after correction |
| `HUNTER_IO_INVALID_DOMAIN` | 400 | `/find-email`, `/domain-search`: the domain fails the pattern | after correction |
| `HUNTER_IO_INVALID_EMAIL` | 400 | `/verify-email`: the address fails the pattern | after correction |
| `HUNTER_IO_API_KEY_INVALID` | 403 | Hunter.io answered 401 or 403 | after the key bound to `hunter-api` is replaced |
| `HUNTER_IO_EMAIL_NOT_FOUND` | 404 | `/find-email`: no `data.email` in the answer | no |
| `HUNTER_IO_QUOTA_EXCEEDED` | 429 | Hunter.io answered 429 | after the quota resets or is raised |
| `HUNTER_IO_API_ERROR` | 502 | Hunter.io's body is not JSON | yes |
| `HUNTER_IO_CREDENTIAL_BROKER_UNAVAILABLE` | 503 | any route, when the platform's authenticated send does not complete; for `/verify-email`, only on a cache miss | after the platform's send works |

The message of `HUNTER_IO_INVALID_EMAIL` is "email is not a valid email address." and that of `HUNTER_IO_INVALID_DOMAIN` is "domain is not a valid domain name."; neither repeats the input. An error carries no `reason` field. The error body shape on the wire is the gateway's; the snippets read `code` and `message` from it.
