import { idempotencyKeys, webhook, webhooks } from "@trigger.dev/sdk";
import { z } from "zod";
import { offboardUser } from "./offboard-user";

// trigger.dev checks the tailscale-webhook-signature header before any task sees a delivery
export const tailscale = webhooks.endpoint.define({
  id: "tailscale",
  source: webhooks.tailscale(),
});

// tailscale's webhook docs don't list these two yet, but the console offers them
const UserEvent = z.object({
  type: z.enum(["userSuspended", "userDeleted"]),
  timestamp: z.string(),
  data: z.object({ user: z.string(), actor: z.string().optional() }),
});

export const onUserOffboarded = webhook({
  id: "on-user-offboarded",
  endpoint: tailscale,
  // every delivery is an array that can hold several events, so match the type anywhere in it.
  // any ( ... ) takes a single comparison, and `type in [...]` inside it typechecks but fails when
  // the worker registers, so it's two quantifiers joined with ||
  filter: "event any ( type == 'userSuspended' ) || event any ( type == 'userDeleted' )",
  onEvent: async ({ event }) => {
    const batch: unknown[] = Array.isArray(event) ? event : [event];

    // one run per person, even if a batch holds both a suspension and a deletion for them
    const byUser = new Map<string, z.infer<typeof UserEvent>>();
    for (const item of batch) {
      const parsed = UserEvent.safeParse(item);
      if (!parsed.success) continue; // other event types in the same batch
      const key = parsed.data.data.user.toLowerCase();
      if (!byUser.has(key)) byUser.set(key, parsed.data);
    }

    for (const [key, { type, timestamp, data }] of byUser) {
      await offboardUser.trigger(
        { login: data.user, eventType: type, actor: data.actor, at: timestamp },
        {
          // global, so a retried delivery of the same event doesn't start a second run
          idempotencyKey: await idempotencyKeys.create(`${type}:${key}:${timestamp}`, { scope: "global" }),
          tags: [`user:${key}`],
        }
      );
    }
  },
});
