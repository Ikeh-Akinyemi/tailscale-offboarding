import { logger, webhook, webhooks } from "@trigger.dev/sdk";

// trigger.dev checks the tailscale-webhook-signature header before any task sees a delivery
export const tailscale = webhooks.endpoint.define({
  id: "tailscale",
  source: webhooks.tailscale(),
});

type TailscaleEvent = { type?: string; message?: string; data?: unknown };

// tailscale sends every delivery as an array, and can put several events in one
function eventsIn(body: unknown): TailscaleEvent[] {
  return (Array.isArray(body) ? body : [body]) as TailscaleEvent[];
}

// day-one probe: logs every event in each delivery, to see how tailscale batches them
export const logTailscaleEvents = webhook({
  id: "log-tailscale-events",
  endpoint: tailscale,
  onEvent: async ({ event }) => {
    const events = eventsIn(event);
    logger.info(`delivery with ${events.length} event(s)`, { types: events.map((e) => e.type), events });
  },
});

// checks that `event any (...)` matches a nodeDeleted anywhere in the batch
export const onNodeDeleted = webhook({
  id: "on-node-deleted",
  endpoint: tailscale,
  filter: "event any ( type == 'nodeDeleted' )",
  onEvent: async ({ event }) => {
    const deleted = eventsIn(event).filter((e) => e.type === "nodeDeleted");
    logger.info(`nodeDeleted for ${deleted.length} device(s)`, { deleted });
  },
});
