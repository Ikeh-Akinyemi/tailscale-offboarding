import type { CleanupPlan } from "./agent";
import type { Person } from "./directory";
import type { Device } from "./tailscale";

// logins go in backticks rather than as @mentions, so the person leaving isn't notified

// the model's text can hold handles like @dami (a Slack handle from the directory), and github turns any @word into
// a mention of whoever owns that username, so handles outside code spans get backticks too
const quiet = (text: string) =>
  text
    .split(/(`[^`]*`)/)
    .map((part, i) => (i % 2 ? part : part.replace(/(^|[^\w`])@([a-z\d](?:[a-z\d-]*[a-z\d])?(?:\/[a-z\d][\w-]*)?)/gi, "$1`@$2`")))
    .join("");

const time = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

export const issueTitle = (login: string, person?: Person) => `Offboarding: ${person?.name ?? login} (${login})`;

export type IssueInput = {
  login: string;
  event: { type: string; actor?: string; at: string };
  person?: Person;
  org: string;
  githubUsername?: string;
  inOrg: boolean;
  groups: string[];
  devices: Device[];
  plan: CleanupPlan;
  runUrl: string;
};

export function automaticSteps(input: Pick<IssueInput, "login" | "org" | "githubUsername" | "inOrg" | "groups">): string[] {
  const steps: string[] = [];
  if (input.githubUsername && input.inOrg) steps.push(`Remove \`${input.githubUsername}\` from the ${input.org} GitHub org`);
  if (input.groups.length) {
    steps.push(`Remove \`${input.login}\` from ${input.groups.map((g) => `\`${g}\``).join(" and ")} in the tailnet policy file`);
  }
  return steps;
}

export function issueBody(input: IssueInput): string {
  const who = input.person ? `**${input.person.name}** (${input.person.title}, ${input.person.team})` : `\`${input.login}\``;
  const what = input.event.type === "userDeleted" ? "deleted" : "suspended";
  const lines = [`${who} was ${what} in Tailscale by \`${input.event.actor ?? "an unknown admin"}\` at ${time(input.event.at)}.`, "", quiet(input.plan.summary)];

  if (input.plan.warnings.length) {
    lines.push("", "> [!WARNING]", ...input.plan.warnings.map((warning) => `> - ${quiet(warning)}`));
  }

  const automatic = automaticSteps(input);
  lines.push("", "### What I'll do once you approve", "");
  lines.push(...(automatic.length ? automatic.map((step) => `- ${step}`) : ["- Nothing, because they're not in the org or in any policy group."]));

  if (input.plan.policyReferences.length) {
    lines.push(
      "",
      "### Policy file lines for a person to change",
      "",
      "I leave these alone, because taking a login out of them can break a rule or leave a tag with no owner.",
      ""
    );
    lines.push(...input.plan.policyReferences.map((ref) => `- **Line ${ref.line}**, ${quiet(ref.where)}. ${quiet(ref.change)} ${quiet(ref.why)}`));
  }

  if (input.plan.manualSteps.length) {
    lines.push("", "### Manual steps", "");
    lines.push(
      ...input.plan.manualSteps.map((step) => `- [ ] **${quiet(step.tool)}**${step.urgent ? " (urgent)" : ""}: ${quiet(step.step)} ${quiet(step.why)}`)
    );
  }

  lines.push("", "### Tailscale devices they still own", "");
  lines.push(
    ...(input.devices.length
      ? input.devices.map((d) => `- \`${d.hostname}\` (${d.os}), last seen ${d.lastSeen ? time(d.lastSeen) : "never"}`)
      : ["- None."])
  );

  lines.push(
    "",
    "---",
    "",
    `Comment \`/approve\` to let me make the changes above, or \`/reject\` to leave everything as it is. Only an owner of ${input.org} who isn't the person leaving can decide.`,
    "",
    `Drafted by the offboarding agent in [this run](${input.runUrl}).`
  );
  return lines.join("\n");
}

export function approvedComment(input: {
  by: string;
  login: string;
  org: string;
  githubUsername?: string;
  orgResult?: "removed" | "not a member";
  groups: string[];
  left: number;
}): string {
  const done: string[] = [];
  if (input.githubUsername && input.orgResult === "removed") done.push(`Removed \`${input.githubUsername}\` from the ${input.org} GitHub org.`);
  if (input.githubUsername && input.orgResult === "not a member") done.push(`\`${input.githubUsername}\` had already left the ${input.org} GitHub org.`);
  if (input.groups.length) done.push(`Removed \`${input.login}\` from ${input.groups.map((g) => `\`${g}\``).join(" and ")} in the tailnet policy file.`);
  if (!done.length) done.push("There was nothing for me to remove.");

  const after = input.left
    ? `${input.left === 1 ? "One item is" : `${input.left} items are`} left above for a person, so I'm leaving this issue open.`
    : "Nothing is left for a person, so I'm closing this issue.";
  return [`Approved by \`${input.by}\`.`, "", ...done.map((line) => `- ${line}`), "", after].join("\n");
}

export const rejectedComment = (by: string) => `Rejected by \`${by}\`, so I didn't change anything.`;

export const notAllowedComment = (by: string, org: string) =>
  `\`${by}\` can't decide this one. It needs an owner of ${org} who isn't the person leaving, so I'm still waiting.`;

export const timedOutComment = (timeout: string) => `Nobody approved this within ${timeout}, so I didn't change anything.`;

export const restoredComment = (login: string) =>
  `\`${login}\` was restored in Tailscale while this issue was waiting, so I didn't change anything.`;

export const alsoReportedComment = (event: { type: string; actor?: string; at: string }) =>
  `Tailscale also reported \`${event.type}\` for this person, done by \`${event.actor ?? "an unknown admin"}\` at ${time(event.at)}. This issue already covers it.`;
