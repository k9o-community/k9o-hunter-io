// Read the cached result of one email verification with the extension client. Run it inside a function or script that holds a plugin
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
console.log(row ? [row["email"], row["cached_at"], row["expires_at"], row["result"]] : "no cached row for this key");
