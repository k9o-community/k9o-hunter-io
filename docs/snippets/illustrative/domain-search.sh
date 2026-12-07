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
