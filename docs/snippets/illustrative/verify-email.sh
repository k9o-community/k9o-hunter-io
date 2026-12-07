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
