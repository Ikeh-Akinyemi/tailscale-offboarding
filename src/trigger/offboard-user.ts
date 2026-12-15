import { AbortTaskRunError, logger, metadata, schemaTask, webhooks } from "@trigger.dev/sdk";
import { z } from "zod";
import { config } from "../lib/config";
import { findPerson } from "../lib/directory";
import { closeIssue, commentOnce, findOpenIssue, openIssueOnce, orgMembership, removeFromOrg } from "../lib/github";
import {
  alsoReportedComment,
  approvedComment,
  issueBody,
  issueTitle,
  notAllowedComment,
  rejectedComment,
  restoredComment,
  timedOutComment,
} from "../lib/messages";
import { groupsContaining } from "../lib/policy";
import { devicesOwnedBy, getPolicy, removeFromPolicyGroups, userStatus } from "../lib/tailscale";
import { github } from "./github";
import { planOffboarding } from "./plan-offboarding";

const IssueComment = z.object({
  comment: z.object({ body: z.string() }),
  sender: z.object({ login: z.string() }),
});

type Decision = { status: "approved" | "rejected"; by: string } | { status: "timed-out" };

export const offboardUser = schemaTask({
  id: "offboard-user",
  schema: z.object({
    login: z.string().describe('The Tailscale login, e.g. "0xull@github"'),
    eventType: z.enum(["userSuspended", "userDeleted"]),
    actor: z.string().optional(),
    at: z.string(),
  }),
  run: async ({ login, eventType, actor, at }, { ctx }) => {
    const event = { type: eventType, actor, at };
    const key = login.toLowerCase();
    const tags = [`user:${key}`];

    // a suspension and then a deletion for the same person are two events. the second run
    // adds a note to the first run's issue instead of opening another one
    const open = await findOpenIssue(config.approvalRepo, key);
    if (open && open.runId !== ctx.run.id) {
      await commentOnce(config.approvalRepo, open.number, `${eventType}-${at}`, alsoReportedComment(event));
      return { status: "already-open" as const, issue: open.number };
    }

    metadata.set("status", "Looking up what they can still reach");
    const person = findPerson(login);
    const githubUsername = person?.githubUsername;
    const [membership, devices, policy] = await Promise.all([
      githubUsername ? orgMembership(config.org, githubUsername) : Promise.resolve(undefined),
      devicesOwnedBy(login),
      getPolicy(),
    ]);
    const groups = groupsContaining(policy.text, login);

    metadata.set("status", "Drafting the cleanup plan");
    // its own run with an idempotency key, so a retry gets the same plan back instead of asking
    // the model again. what the agent does after approval is what the reviewer read
    const plan = await planOffboarding
      .triggerAndWait({ login, event, person, membership, devices, groups, policyText: policy.text }, { idempotencyKey: "plan", tags })
      .unwrap();

    const issue = await openIssueOnce(config.approvalRepo, {
      key,
      runId: ctx.run.id,
      title: issueTitle(login, person),
      body: issueBody({
        login,
        event,
        person,
        org: config.org,
        githubUsername,
        inOrg: Boolean(membership),
        groups,
        devices,
        plan,
        runUrl: `${process.env.TRIGGER_DASHBOARD_URL}/runs/${ctx.run.id}`,
      }),
    });
    logger.info(`Opened #${issue.number}`, { url: issue.url });

    // a run waiting on a waiter uses no compute, however long the issue stays open
    metadata.set("status", `Waiting for /approve on #${issue.number}`);
    const decision = await waitForDecision(issue.number, githubUsername);

    if (decision.status === "timed-out") {
      await commentOnce(config.approvalRepo, issue.number, "timed-out", timedOutComment(config.approvalTimeout));
      return { status: "timed-out" as const, issue: issue.number };
    }
    if (decision.status === "rejected") {
      await commentOnce(config.approvalRepo, issue.number, "rejected", rejectedComment(decision.by));
      await closeIssue(config.approvalRepo, issue.number, "not_planned");
      return { status: "rejected" as const, issue: issue.number, by: decision.by };
    }

    // the suspension may have been undone while the issue waited
    if (eventType === "userSuspended") {
      const status = await userStatus(login);
      if (status === undefined) {
        logger.warn("The Tailscale token can't list users, so I couldn't check they're still suspended");
      } else if (status !== "suspended" && status !== "deleted") {
        await commentOnce(config.approvalRepo, issue.number, "restored", restoredComment(login));
        await closeIssue(config.approvalRepo, issue.number, "not_planned");
        return { status: "restored" as const, issue: issue.number };
      }
    }

    metadata.set("status", "Removing access");
    const orgResult = githubUsername && membership ? await removeFromOrg(config.org, githubUsername) : undefined;
    const removedGroups = await removeFromPolicyGroups(login);
    const left = plan.manualSteps.length + plan.policyReferences.length;

    await commentOnce(
      config.approvalRepo,
      issue.number,
      "approved",
      approvedComment({ by: decision.by, login, org: config.org, githubUsername, orgResult, groups: removedGroups, left })
    );
    if (left === 0) await closeIssue(config.approvalRepo, issue.number, "completed");
    metadata.set("status", "Done");

    return { status: "approved" as const, issue: issue.number, by: decision.by, orgResult, removedGroups, left };
  },
});

// anyone who can read the repo can comment, so each /approve or /reject is checked before it counts
async function waitForDecision(issueNumber: number, leaver?: string): Promise<Decision> {
  for (let attempt = 1; attempt <= 10; attempt++) {
    // created right after the issue, and nobody can comment on an issue in the moment before it exists
    const waiter = await webhooks.waiter.create(github, {
      match: {
        "header.x-github-event": "issue_comment",
        "event.action": "created",
        "event.repository.full_name": config.approvalRepo,
        "event.issue.number": issueNumber,
      },
      filter: "event.comment.body startsWith '/approve' || event.comment.body startsWith '/reject'",
      timeout: config.approvalTimeout,
      // a retried run gets each waiter, and the comment that resumed it, back
      idempotencyKey: `decision-${attempt}`,
    });

    const result = await webhooks.waiter.wait(waiter);
    if (!result.ok) {
      if (result.error.name !== "WaitpointTimeoutError") throw new AbortTaskRunError(result.error.message);
      return { status: "timed-out" };
    }

    const { comment, sender } = IssueComment.parse(result.output.event);
    const status = comment.body.startsWith("/approve") ? "approved" : "rejected";
    const isLeaver = leaver !== undefined && sender.login.toLowerCase() === leaver.toLowerCase();
    if (!isLeaver && (await orgMembership(config.org, sender.login))?.role === "admin") return { status, by: sender.login };

    logger.warn(`Ignored ${comment.body.split(/\s/)[0]} from ${sender.login}`);
    await commentOnce(config.approvalRepo, issueNumber, `not-allowed-${attempt}`, notAllowedComment(sender.login, config.org));
  }
  return { status: "timed-out" };
}
