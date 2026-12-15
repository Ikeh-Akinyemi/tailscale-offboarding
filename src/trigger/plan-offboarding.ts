import { OpenTelemetry } from "@ai-sdk/otel";
import { task } from "@trigger.dev/sdk";
import { registerTelemetry } from "ai";
import { planCleanup, type CleanupPlan, type PlanInput } from "../lib/agent";

// ai sdk 7 only emits spans through @ai-sdk/otel. without this the trace has no llm span
registerTelemetry(new OpenTelemetry());

export const planOffboarding = task({
  id: "plan-offboarding",
  run: async (input: PlanInput): Promise<CleanupPlan> => planCleanup(input),
});
