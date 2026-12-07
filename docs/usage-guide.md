# Hunter.io usage guide

Tasks in the order you do them. For orientation, see the [README](README.md); for every field and error, see the [API reference](api-reference.md). Placeholders are listed in the README.

For: integrators and operators.

## Contents

1. [Confirm the install and its tables](#1-confirm-the-install-and-its-tables)
2. [Find the address of a person](#2-find-the-address-of-a-person)
3. [Verify an address](#3-verify-an-address)
4. [Search a domain](#4-search-a-domain)
5. [Read the cache and the call counter](#5-read-the-cache-and-the-call-counter)
6. [Handle the errors](#6-handle-the-errors)
7. [Stop it and remove its data](#7-stop-it-and-remove-its-data)
8. [Follow the data end to end](#8-follow-the-data-end-to-end)

## 1. Confirm the install and its tables

**Goal**: Know that the extension is installed in the project, that its two tables exist and that a Hunter.io key is bound to its role.

**Before you start**: You can see the project's tables and you have a Hunter.io API key. No snippet belongs to this task.

1. Install the extension in the project and consent to the permissions listed in the README, section 4. Bind your Hunter.io API key to the role `hunter-api` when the install asks for it.
2. Look at the project's tables. The schema `k9o_<proj_id>_ext_hunter_io` holds `hunter_io_cache` and `hunter_io_quota_usage`, both empty.
3. Have a token the gateway accepts for the extension's routes. The routes are under `<gateway-url>/@<project-slug>/extensions/hunter-io/api/hunter-io`.

**Check**: Both tables exist and hold no row. The extension writes nothing until a route call returns a result from Hunter.io.

**When it goes wrong**:

- A table is missing: the migration `001_init` did not run for the project. Check the install.
- You look for a settings page: the extension declares no Console surface and no setting you can change.
- You look for a place to enter the key in the extension: there is none. The key is bound to the role `hunter-api` and the platform attaches it; the extension never holds it.

**Next**: find an address (task 2).

## 2. Find the address of a person

**Goal**: Send a `find-email` request and read the answer or the error.

**Before you start**: Task 1 is done, with a Hunter.io key bound to `hunter-api`. This route is not cached: every call that passes validation is sent to Hunter.io.

1. Send the request with a first name, a last name and a domain. The extension trims the names (cut at 100 characters), normalises the domain and sends the lookup to Hunter.io through the platform's authenticated send. The platform sets the key as the `x-api-key` header.

`snippets/illustrative/find-email.sh`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```sh
# Illustrative: shows the shape of the call. Replace the placeholders for your project.
# Find the email address of one person at a company domain. Reads the access token from K9O_OPERATOR_TOKEN.
curl -i -X POST "<gateway-url>/@<project-slug>/extensions/hunter-io/api/hunter-io/find-email" \
  -H "Authorization: Bearer $K9O_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "firstName": "<first-name>",
  "lastName": "<last-name>",
  "domain": "<company-domain>"
}'

# Status 200: email, score, sources, position and company; a field Hunter.io does not send is absent.
# Code HUNTER_IO_API_KEY_INVALID: Hunter.io rejected the key bound to the role hunter-api; the operator replaces the binding.
# Code HUNTER_IO_QUOTA_EXCEEDED: The Hunter.io quota is exhausted.
# Code HUNTER_IO_CREDENTIAL_BROKER_UNAVAILABLE: The platform's authenticated send did not complete; no Hunter.io response was received.
# Code HUNTER_IO_EMAIL_NOT_FOUND: Hunter.io has no address for this name and domain.
```

**Check**: The call returns the object (`email`, and `score`, `sources`, `position` and `company` when Hunter.io sent them) with status 200 and adds 1 to `hunter_io_quota_usage`. An error returns the code and status in the API reference and writes no row.

**When it goes wrong**:

- `404 HUNTER_IO_EMAIL_NOT_FOUND`: Hunter.io has no address for this name and domain. Nothing is stored.
- `403 HUNTER_IO_API_KEY_INVALID`: Hunter.io rejected the key bound to `hunter-api`. The operator replaces the binding.
- `429 HUNTER_IO_QUOTA_EXCEEDED`: the Hunter.io quota is exhausted.
- `503 HUNTER_IO_CREDENTIAL_BROKER_UNAVAILABLE`: the platform's authenticated send did not complete and no Hunter.io response was received. Nothing is counted.
- `400 HUNTER_IO_MISSING_REQUIRED_FIELD`: one of the three fields is missing or not a string.
- `400 HUNTER_IO_INVALID_DOMAIN`: the domain is not a bare host name; a value that starts with a scheme fails.

**Next**: verify an address (task 3).

## 3. Verify an address

**Goal**: Send a `verify-email` request and read `status` without taking `unknown` for deliverable.

**Before you start**: As for task 2. This route is cached: a live row for the same lower-cased address is returned without a call to Hunter.io.

1. Send one address. The extension trims and lower-cases it, checks its format, builds the cache key `verifier:<email>` and reads the cache. On a miss it sends the lookup to Hunter.io and stores the result.

`snippets/illustrative/verify-email.sh`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```sh
# Illustrative: shows the shape of the call. Replace the placeholders for your project.
# Verify one email address. Reads the access token from K9O_OPERATOR_TOKEN.
curl -i -X POST "<gateway-url>/@<project-slug>/extensions/hunter-io/api/hunter-io/verify-email" \
  -H "Authorization: Bearer $K9O_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "email": "<contact-email>"
}'

# Status 200: status is the string Hunter.io returned, or "unknown" when Hunter.io sent none.
# Code HUNTER_IO_API_KEY_INVALID: Hunter.io rejected the key bound to the role hunter-api; the operator replaces the binding.
# Code HUNTER_IO_QUOTA_EXCEEDED: The Hunter.io quota is exhausted.
# Code HUNTER_IO_CREDENTIAL_BROKER_UNAVAILABLE: The platform's authenticated send did not complete; no Hunter.io response was received.
# Code HUNTER_IO_INVALID_EMAIL: The address failed the extension's format check; nothing was sent.
```

2. Read `status`. It is the string Hunter.io sent. When Hunter.io's answer has no status, the route returns `unknown` with 200 and caches it for 168 hours. Treat `unknown` as not verified.

**Check**: The body has `status`, `email` and `mxRecord`, and `score` when Hunter.io sent one. A miss adds 1 to the counter and writes a row to `hunter_io_cache`; a hit adds nothing.

**When it goes wrong**:

- `400 HUNTER_IO_INVALID_EMAIL`: the address fails the format check. Nothing was sent.
- `status` is `unknown` for an address you expect to be known: the cached answer may come from an error body. Read the row (task 5); a new answer is possible after the row expires in 168 hours.

**Next**: search a domain (task 4).

## 4. Search a domain

**Goal**: List the addresses Hunter.io holds for a company domain.

**Before you start**: As for task 2. This route is not cached: every call that passes validation is sent to Hunter.io.

1. Send the domain. The extension normalises it and sends the lookup to Hunter.io through the platform's authenticated send. It sends no limit or filter.

`snippets/illustrative/domain-search.sh`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```sh
# Illustrative: shows the shape of the call. Replace the placeholders for your project.
# List the addresses Hunter.io knows on one company domain. Reads the access token from K9O_OPERATOR_TOKEN.
curl -i -X POST "<gateway-url>/@<project-slug>/extensions/hunter-io/api/hunter-io/domain-search" \
  -H "Authorization: Bearer $K9O_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "domain": "<company-domain>"
}'

# Status 200: company, domain and emails; each entry has email, score, firstName, lastName and position.
# Code HUNTER_IO_API_KEY_INVALID: Hunter.io rejected the key bound to the role hunter-api; the operator replaces the binding.
# Code HUNTER_IO_QUOTA_EXCEEDED: The Hunter.io quota is exhausted.
# Code HUNTER_IO_CREDENTIAL_BROKER_UNAVAILABLE: The platform's authenticated send did not complete; no Hunter.io response was received.
# Code HUNTER_IO_INVALID_DOMAIN: The domain failed the extension's host name check; nothing was sent.
```

**Check**: The body has `company`, `domain` and `emails`; each entry has `email`, `score`, `firstName`, `lastName` and `position` when Hunter.io sent them. The route returns no seniority or department. The call adds 1 to the counter and stores nothing else.

**When it goes wrong**:

- `emails` is empty with 200: Hunter.io found no address or sent no `data`. The extension cannot tell which. The empty result is not stored.
- `400 HUNTER_IO_INVALID_DOMAIN`: send a bare host name.

**Next**: read the cache and the counter (task 5).

## 5. Read the cache and the call counter

**Goal**: See what the extension stored and how many calls it counted on a UTC date.

**Before you start**: A route call has returned a result from Hunter.io, so a counter row exists; a `verify-email` call that missed the cache has also written a cache row. You have a plugin token for the project with the extension's own tables granted.

1. Read the counter for a date.

`snippets/illustrative/read-quota-usage.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Read the day's call counter with the extension client. Run it inside a function or script that holds a plugin token
// for the project, with the extension's own tables granted to it.

import { createExtensionClient } from "@k9o/extension-runtime";

const k9o = createExtensionClient({
  context: {
    pluginToken: process.env["K9O_PLUGIN_TOKEN"] ?? "",
    baseUrl: "<gateway-url>",
    projectId: "<project-id>",
    projectSlug: "<project-slug>",
  },
});

const { rows } = await k9o.tables.query("hunter_io_quota_usage", { date: "<utc-date>" }, { limit: 1 });
const row = rows[0];
console.log(row ? [row["calls_used"], row["last_call_type"]] : "no call returned on that UTC date");
```

2. Read the cached result of a verified address. Only `/verify-email` writes cache rows.

`snippets/illustrative/read-cache-row.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Read the cached result of one verification with the extension client. Run it inside a function or script that holds a plugin
// token for the project, with the extension's own tables granted to it.

import { createExtensionClient } from "@k9o/extension-runtime";

const k9o = createExtensionClient({
  context: {
    pluginToken: process.env["K9O_PLUGIN_TOKEN"] ?? "",
    baseUrl: "<gateway-url>",
    projectId: "<project-id>",
    projectSlug: "<project-slug>",
  },
});

const { rows } = await k9o.tables.query("hunter_io_cache", { cache_key: "verifier:<contact-email-lower-case>" }, { limit: 1 });
const row = rows[0];
console.log(row ? [row["cached_at"], row["expires_at"], row["result"]] : "no cached row for this key");
```

**Check**: `calls_used` is the number of calls that returned a result from Hunter.io on that date. The cache row has the lower-cased address in `email` and `expires_at` 168 hours after `cached_at`.

**When it goes wrong**:

- No rows: no call has returned a result from Hunter.io. Errors and cache hits write nothing. No cache row for an address means `/verify-email` has not been called for it, or the call ended in an error.
- A table access error: the token does not hold read access to the extension's tables.
- `calls_used` is lower than the real count: two calls at the same moment can count once.

**Next**: handle the errors (task 6).

## 6. Handle the errors

**Goal**: Write a caller that treats each code correctly.

**Before you start**: You have read the error list in the API reference.

1. Branch on `body.code`, as the snippets in tasks 2 to 4 do.
2. Do not retry a 400 until you change the input.
3. Retry `HUNTER_IO_API_ERROR` (502). Retry `HUNTER_IO_CREDENTIAL_BROKER_UNAVAILABLE` (503) only after the platform's authenticated send works again; it means the send did not complete and no Hunter.io response was received.
4. Stop on `HUNTER_IO_API_KEY_INVALID` (403) until the operator replaces the key bound to `hunter-api`, and on `HUNTER_IO_QUOTA_EXCEEDED` (429) until the Hunter.io quota resets or is raised.
5. Treat `status: "unknown"` from `/verify-email` and an empty `emails` from `/domain-search` as no answer, not as a negative one.

**Check**: Your caller makes one call per input and does not loop on a 403 or a 429.

**When it goes wrong**: A loop retries a 403 or a 429 without end. Each call that reaches Hunter.io counts against its quota; stop on those codes.

**Next**: remove the extension (task 7).

## 7. Stop it and remove its data

**Goal**: Stop the extension and remove the stored data.

**Before you start**: You know whether you need the rows: removal drops them. They hold email addresses and names.

1. Stop calling the three routes.
2. Uninstall the extension. The extension's down migration drops `hunter_io_cache` and `hunter_io_quota_usage`.

**Check**: Both tables are absent after uninstall.

**When it goes wrong**: You look for a purge route: the extension has none. The down migration is the removal.

**Next**: none.

## 8. Follow the data end to end

**Goal**: Know what arrives, where it is stored and what leaves.

**Arrives**: A request on `/find-email`, `/verify-email` or `/domain-search`. The extension has no webhook and no schedule.

**Stored**:

- `hunter_io_cache`: the `/verify-email` result per lower-cased address, written only after a call returns a result from Hunter.io. The other two routes store no result.
- `hunter_io_quota_usage`: a per-day count, written only after a call returns a result from Hunter.io.

**Leaves**:

- To Hunter.io, through the platform: the extension hands a path-relative `GET` request (`/v2/email-finder`, `/v2/email-verifier` or `/v2/domain-search`, with the domain, names or address percent-encoded in the query) to the platform's authenticated send under the role `hunter-api`. The platform sends it to `api.hunter.io` with the key set as the `x-api-key` header. No url, query or body carries the key, and the extension never holds it.
- One audit event type, `extension.hunter-io.enrichment.quota_warning`, as listed in the API reference.

**Check**: After a `/find-email` or `/domain-search` call, the counter row changes and no result is stored. After a `/verify-email` miss, the counter row and a cache row change. A call that ends in an error changes no table.
