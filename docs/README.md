# Hunter.io

Hunter.io serves three routes that find a professional email address, verify an email address and list the addresses on a company domain through the Hunter.io API, with a cache of verification results and a per-day call counter. It connects to Hunter.io only by handing a path-relative request to the platform's authenticated send; the platform attaches the API key the operator bound to the role `hunter-api`.

## Contents

1. [Quick start](#1-quick-start)
2. [What it does and does not do](#2-what-it-does-and-does-not-do)
3. [Requirements](#3-requirements)
4. [Install and configure](#4-install-and-configure)
5. [Troubleshooting](#5-troubleshooting)
6. [What it stores and where it sends data](#6-what-it-stores-and-where-it-sends-data)
7. [Limits](#7-limits)
8. [Placeholders](#8-placeholders)
9. [Where to go next](#9-where-to-go-next)

## 1. Quick start

Before you start, you need the extension installed, a Hunter.io API key bound to the role `hunter-api` and a token the gateway accepts for its routes. There is no SDK method for these routes; call them over HTTP.

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```sh
curl -i -X POST "<gateway-url>/@<project-slug>/extensions/hunter-io/api/hunter-io/verify-email" \
  -H "Authorization: Bearer $K9O_OPERATOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "email": "<contact-email>"
}'
```

The longer example is [verify-email.sh](snippets/illustrative/verify-email.sh).


The first task of the [usage guide](usage-guide.md) confirms the install and its two tables. Task 2 calls `/find-email` and reads the result.

## 2. What it does and does not do

Hunter.io:

- Serves `POST /find-email` (first name, last name and domain), `POST /verify-email` (an email address) and `POST /domain-search` (a domain). Each route validates and normalises its input, builds a `GET` request for Hunter.io and hands it to the platform's authenticated send under the role name `hunter-api`. `/verify-email` first looks in the result cache; the other two routes have no cache and send every call.
- Maps a Hunter.io answer to a short result object. It caches only `/verify-email` results, keyed on the lower-cased address, in `hunter_io_cache` for 168 hours (7 days).
- Adds 1 to the day's counter in `hunter_io_quota_usage` for every route call that returns a result from Hunter.io. A `/verify-email` cache hit adds nothing.
- Writes the audit event `extension.hunter-io.enrichment.quota_warning` when a `find-email` call reports that 80 percent or more of the Hunter.io quota is used.

Hunter.io does not:

- Hold a Hunter.io API key or accept one in a request. The manifest requires the role `hunter-api`; the operator binds the key to it at install and the platform sets it as the `x-api-key` header. No url, query or body carries the key. An `api_key` or `apiKey` in a request body is not read.
- Cache `/find-email` or `/domain-search` results. They list people and are not stored; every call that passes validation is sent to Hunter.io and counts against the Hunter.io quota.
- Complete a call when the platform's authenticated send does not complete. The call returns `503 HUNTER_IO_CREDENTIAL_BROKER_UNAVAILABLE`; no Hunter.io response was received.
- Read settings from the install or from a request. The cache lifetime is always 168 hours and the warning threshold is always 80 percent. A `cache_ttl_hours` or `quota_warning_threshold_pct` in a request body changes nothing, and no install can change them.
- Verify, or flag, catch-all addresses. `/verify-email` returns the `status` string Hunter.io sends and does not add a deliverability class of its own.
- Verify a list. Each route takes one email address, one person or one domain; there is no bulk route.
- Return seniority, department or role metadata from `/domain-search`. Each listed address carries `email`, `score`, `firstName`, `lastName` and `position`.
- Call another extension, send email, write to a CRM or start a workflow.
- Show a Console page. It declares no Console surface.
- Write an audit event for a lookup, a cache hit or an error. The one event is the quota warning.
- Delete counter rows or run a retention job. The only deletion is of expired cache rows on a cache write, described in section 6.

### Routes

The routes are served at `<gateway-url>/@<project-slug>/extensions/hunter-io/api/hunter-io<path>` and served by the sandbox function `bff`. Every route is a `POST` that takes a JSON body and `Authorization: Bearer <operator-token>`.

| Route | What it does | Result |
|---|---|---|
| `/find-email` | Finds the address of a person at a domain | The address and its score; not cached |
| `/verify-email` | Verifies one address | The status Hunter.io returns; cached for 168 hours |
| `/domain-search` | Lists the addresses on a domain | The addresses Hunter.io lists; not cached |

The full request, response and error of each route is in the [API reference](api-reference.md).

## 3. Requirements

- A project with the extension installed and consent given for the permissions in section 4.
- To call a route: a token the gateway accepts for the extension's runtime API in the project.
- A Hunter.io account and its API key, bound to the role `hunter-api` at install. The role is issued by `hunter`, has the shape `bearer` and sends only to `api.hunter.io`.

The code does not state which role or scope a route needs; the gateway applies its own rule for the runtime API.

## 4. Install and configure

Permissions the install asks you to consent to:

| Permission | Why |
|---|---|
| Read and write its own tables (`tables.read`, `tables.write` on `_self`) | The extension reads and writes the two tables in section 6. |
| Send authenticated requests under the role `hunter-api` (`egress.authenticated_send`) | The extension sends its lookups to Hunter.io through the platform, which attaches the key. |

The manifest requires one role, `hunter-api` (issuer `hunter`, shape `bearer`, destination host `api.hunter.io`), and declares no feature flag, no webhook ingress, no hook and no schedule. The two settings below are the values in force; no install or request changes them.

| Name | Type | Default | Range | Effect |
|---|---|---|---|---|
| `cache_ttl_hours` | integer | `168` | fixed | A `/verify-email` result is cached for 168 hours. A value of 0 would disable the cache; no value reaches the code. |
| `quota_warning_threshold_pct` | integer | `80` | fixed | The quota warning event is written when Hunter.io reports 80 percent or more used. |

## 5. Troubleshooting

| You see | Cause | Fix |
|---|---|---|
| `503 HUNTER_IO_CREDENTIAL_BROKER_UNAVAILABLE` | The platform's authenticated send did not complete, so no Hunter.io response was received. | Retry once the platform's send works. A `/verify-email` call for a cached address still returns 200. |
| `400 HUNTER_IO_MISSING_REQUIRED_FIELD` | `/find-email` got no `firstName`, `lastName` or `domain`, or one is not a non-empty string. | Send all three as strings. |
| `400 HUNTER_IO_INVALID_DOMAIN` | The domain, after normalising, does not match the host name pattern. A value that starts with a scheme becomes the scheme plus a colon and fails. | Send a bare host name. |
| `400 HUNTER_IO_INVALID_EMAIL` | The address does not match the email pattern, or `email` is not a string. | Send one address as a string. |
| `404 HUNTER_IO_EMAIL_NOT_FOUND` | Hunter.io's answer had no `data.email`, including an error body with no `data`. | None for a person Hunter.io does not know. Nothing is cached. |
| `403 HUNTER_IO_API_KEY_INVALID` | Hunter.io answered 401 or 403. | Check the key bound to `hunter-api`. |
| `429 HUNTER_IO_QUOTA_EXCEEDED` | Hunter.io answered 429. | Raise the Hunter.io plan or wait for the monthly reset. |
| `502 HUNTER_IO_API_ERROR` | Hunter.io's body was not JSON. | Retry. |
| `/verify-email` returns `status: "unknown"` with a 200 | Hunter.io's answer had no `data.status`, for example an error body. The extension returns it as a result and caches it for 168 hours. | Do not treat `unknown` as deliverable. Read the cached row (task 5 of the guide) to see what was stored. |
| `/domain-search` returns `emails: []` with a 200 | Hunter.io found no address, or its answer had no `data`. The empty result is not stored. | Check with a different domain; the extension cannot tell the two cases apart. |
| The quota warning event repeats | A `find-email` call at or above 80 percent writes the event on every call that reaches Hunter.io. | None; the event has no de-duplication. |

## 6. What it stores and where it sends data

Tables, in the schema `k9o_<proj_id>_ext_hunter_io`:

**`hunter_io_cache`**: one row per verified address. It holds the cache key `verifier:<lower-case email>`, the lower-case email address, the `/verify-email` result for it, the time it was cached and the time it expires. It holds personal data: the email address is in `email`, `cache_key` and `result`, all classed as contact data. `/find-email` and `/domain-search` results list people and are not stored. An expired row is never served. Expired rows are deleted when the extension writes a cache row: a `/verify-email` call that has to send and caches the result first deletes every row whose expiry is in the past, then writes its own. A row can therefore remain past 168 hours until the next cache write. There is no schedule or other retention job.

**`hunter_io_quota_usage`**: one row per UTC date with a count and the last call type. It holds no personal data.

The extension's down migration drops both tables.

Where it sends data: the extension makes no network request to Hunter.io itself and names no host. Each call that reaches Hunter.io builds a path-relative `GET` request (`/v2/email-finder`, `/v2/email-verifier` or `/v2/domain-search`, with the non-secret query) and hands it to the platform's authenticated send under the role `hunter-api`. The query holds the domain, the names or the email address you sent, percent-encoded, so Hunter.io receives them. The platform sends the request to `api.hunter.io`, the destination host the role names, and sets the API key as the `x-api-key` header. The extension sends only to the platform's own route and receives only the downstream response.

The audit event the extension writes is listed in the [API reference](api-reference.md#6-events-the-extension-writes).

## 7. Limits

| Limit | Value |
|---|---|
| Cache lifetime | 168 hours |
| First name, last name | 100 characters each after trimming, longer values are cut |
| Domain | the pattern in the API reference; a leading `www.` and everything from the first `/` are removed; stored lower case |
| Email | the pattern in the API reference; trimmed and stored lower case; no length cap |
| Quota warning threshold | 80 percent |
| Calls counted | 1 per route call that returns a result from Hunter.io; a `/verify-email` cache hit and an error add nothing |

The extension sets no rate limit, payload cap or page size of its own. A read of its tables returns what the platform's table API returns.

## 8. Placeholders

| Placeholder | Meaning |
|---|---|
| `<gateway-url>` | The base URL of the project's gateway. |
| `<project-slug>` | The project's slug. |
| `<project-id>` | The project's id. |
| `<operator-token>` | A token the gateway accepts for the extension's routes, read from the environment (`K9O_OPERATOR_TOKEN`). |
| `<first-name>`, `<last-name>` | The person's names. |
| `<company-domain>` | A company domain such as a host name with no scheme. |
| `<contact-email>` | The email address to verify. |
| `<contact-email-lower-case>` | The same address in lower case, as the cache key holds it. |
| `<utc-date>` | A date in the form `YYYY-MM-DD`, in UTC. |
| `<path>` | A route path from section 2. |

## 9. Where to go next

- [Usage guide](usage-guide.md): confirm the install, find, verify and search, read the cache and the counter, handle the errors, remove the extension.
- [API reference](api-reference.md): every route, table, setting, event and error.
