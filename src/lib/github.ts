import { Octokit } from "@octokit/rest";
import { requireEnv } from "./config";

// without this header github uses 2022-11-28, which it has marked deprecated on some endpoints since 2026-03-10
// came out (creating an issue made octokit log a warning). the only 2026-03-10 change that touches the calls here
// is the removal of the singular assignee field, which this code never uses
const API_VERSION = "2026-03-10";

let client: Octokit | undefined;

function github(): Octokit {
  if (!client) {
    client = new Octokit({ auth: requireEnv("GITHUB_TOKEN"), userAgent: "tailscale-offboarding" });
    // octokit has no option for default headers, so the version goes onto every request in a hook
    client.hook.before("request", (options) => {
      options.headers["x-github-api-version"] = API_VERSION;
    });
  }
  return client;
}

function parseRepo(fullName: string) {
  const [owner, repo] = fullName.split("/");
  if (!owner || !repo) throw new Error(`expected "owner/name", got "${fullName}"`);
  return { owner, repo };
}

const isStatus = (error: unknown, status: number) => (error as { status?: number }).status === status;

// role is "admin" for org owners and "member" for everyone else
export async function orgMembership(org: string, username: string) {
  try {
    const { data } = await github().orgs.getMembershipForUser({ org, username });
    return { role: data.role, state: data.state };
  } catch (error) {
    if (isStatus(error, 404)) return undefined;
    throw error;
  }
}

// also cancels a pending invitation, and is safe to call again after a retry
export async function removeFromOrg(org: string, username: string): Promise<"removed" | "not a member"> {
  try {
    await github().orgs.removeMembershipForUser({ org, username });
    return "removed";
  } catch (error) {
    if (isStatus(error, 404)) return "not a member";
    throw error;
  }
}

// hidden markers let a retried run find the issue and comments it already posted
const issueMarker = (key: string) => `<!-- tailscale-offboarding:${key} -->`;
const runMarker = (runId: string) => `<!-- tailscale-offboarding-run:${runId} -->`;

export type Issue = { number: number; url: string; runId?: string };

export async function findOpenIssue(fullName: string, key: string): Promise<Issue | undefined> {
  const issues = await github().paginate(github().issues.listForRepo, { ...parseRepo(fullName), state: "open", per_page: 100 });
  const issue = issues.find((candidate) => !candidate.pull_request && candidate.body?.includes(issueMarker(key)));
  if (!issue) return undefined;
  const runId = issue.body?.match(/tailscale-offboarding-run:(\S+) -->/)?.[1];
  return { number: issue.number, url: issue.html_url, runId };
}

export async function openIssueOnce(fullName: string, input: { key: string; runId: string; title: string; body: string }): Promise<Issue> {
  const existing = await findOpenIssue(fullName, input.key);
  if (existing) return existing;
  const { data } = await github().issues.create({
    ...parseRepo(fullName),
    title: input.title,
    body: `${input.body}\n\n${issueMarker(input.key)}\n${runMarker(input.runId)}`,
  });
  return { number: data.number, url: data.html_url, runId: input.runId };
}

export async function commentOnce(fullName: string, number: number, key: string, body: string) {
  const marker = `<!-- tailscale-offboarding-comment:${key} -->`;
  const repo = parseRepo(fullName);
  const comments = await github().paginate(github().issues.listComments, { ...repo, issue_number: number, per_page: 100 });
  if (comments.some((comment) => comment.body?.includes(marker))) return;
  await github().issues.createComment({ ...repo, issue_number: number, body: `${body}\n\n${marker}` });
}

export async function closeIssue(fullName: string, number: number, reason: "completed" | "not_planned") {
  await github().issues.update({ ...parseRepo(fullName), issue_number: number, state: "closed", state_reason: reason });
}
