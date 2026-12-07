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
