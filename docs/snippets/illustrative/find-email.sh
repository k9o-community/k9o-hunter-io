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
