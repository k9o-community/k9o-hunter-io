/**
 * The packaged sandbox function for hunter-io: one invoke server hosting the BFF routes (`k9o.bff.dispatch`).
 * `bun run build:function` bundles it to dist/function/background.js. The callback client and the route sender are built per frame
 * from the dispatch context (the plugin token rides each frame); the registry client is built from an inert boot context and does no I/O.
 *
 * Vendor calls go through the route sender under the role `hunter-api`. The API key is the operator's binding, set by the platform
 * as a header; this code never holds it.
 */
import { createExtensionClient, startInvokeServer } from "@k9o/extension-runtime";
import { registerRoutes } from "./main.ts";
import { createRouteSender } from "./route-sender.ts";

const EXTENSION_SLUG = "hunter-io";

const registry = createExtensionClient({
  context: { pluginToken: "boot-inert", baseUrl: "http://127.0.0.1:0", projectId: "boot", projectSlug: "boot" },
});

registerRoutes(
  registry.bff,
  (ctx) => createExtensionClient({ context: ctx.client }),
  (ctx) => {
    const { baseUrl, projectSlug, pluginToken, extensionSlug } = ctx.client;
    if (baseUrl === undefined || projectSlug === undefined || pluginToken === undefined) {
      throw new Error("dispatch context incomplete: the frame carries no baseUrl, projectSlug or pluginToken");
    }
    return createRouteSender({ baseUrl, projectSlug, extensionSlug: extensionSlug ?? EXTENSION_SLUG, pluginToken });
  },
);

startInvokeServer(registry.functions, { bff: registry.bff, hooks: registry.hooks, webhookIngress: registry.webhookIngress });
