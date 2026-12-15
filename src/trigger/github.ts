import { webhooks } from "@trigger.dev/sdk";

// approvals arrive as issue comments from murmurly-demo/it-ops. trigger.dev checks
// x-hub-signature-256 on every delivery before a waiter sees it
export const github = webhooks.endpoint.define({
  id: "github",
  source: webhooks.github(),
});
