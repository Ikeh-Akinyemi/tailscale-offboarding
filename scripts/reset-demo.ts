// puts the demo back after a run: the Murmurly policy file with 0xull in its groups, 0xull
// invited back to the GitHub org, and no offboarding issue left open. run it with npm run reset
import { readFileSync } from "node:fs";

const org = process.env.GITHUB_ORG ?? "murmurly-demo";
const repo = process.env.APPROVAL_REPO ?? "murmurly-demo/it-ops";
const tailnet = process.env.TAILSCALE_TAILNET ?? "-";
const leaver = "0xull";

const tailscale = (path: string, init: RequestInit = {}) =>
  fetch(`https://api.tailscale.com/api/v2${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${process.env.TAILSCALE_API_KEY}`, ...init.headers },
  });

const github = (path: string, init: RequestInit = {}) =>
  fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2026-03-10",
      "User-Agent": "tailscale-offboarding",
      ...init.headers,
    },
  });

async function ok(res: Response, what: string): Promise<Response> {
  if (!res.ok) throw new Error(`${what} returned ${res.status}: ${await res.text()}`);
  return res;
}

// the policy file, written with the ETag we just read so a newer change isn't overwritten
const current = await ok(await tailscale(`/tailnet/${tailnet}/acl`, { headers: { Accept: "application/hujson" } }), "reading the policy file");
await ok(
  await tailscale(`/tailnet/${tailnet}/acl`, {
    method: "POST",
    headers: { "Content-Type": "application/hujson", "If-Match": current.headers.get("etag") ?? "" },
    body: readFileSync(new URL("../data/policy.hujson", import.meta.url), "utf8"),
  }),
  "writing the policy file"
);
console.log("tailscale: policy file reset to data/policy.hujson");

// the org. an invitation is the only way back in, and 0xull has to accept it
const membership = await github(`/orgs/${org}/memberships/${leaver}`);
if (membership.status === 404) {
  await ok(await github(`/orgs/${org}/memberships/${leaver}`, { method: "PUT", body: JSON.stringify({ role: "member" }) }), "inviting to the org");
  console.log(`github: invited ${leaver} back to ${org}. accept it as ${leaver} at https://github.com/orgs/${org}/invitation`);
} else {
  const { state } = (await (await ok(membership, "reading the org membership")).json()) as { state: string };
  console.log(`github: ${leaver} is already in ${org} (${state})`);
}

// open offboarding issues, so the next run opens a fresh one
const issuesRes = await ok(await github(`/repos/${repo}/issues?state=open&per_page=100`), "listing issues");
const issues = (await issuesRes.json()) as { number: number; body: string | null; pull_request?: unknown }[];
for (const issue of issues.filter((i) => !i.pull_request && i.body?.includes("<!-- tailscale-offboarding:"))) {
  await ok(
    await github(`/repos/${repo}/issues/${issue.number}`, { method: "PATCH", body: JSON.stringify({ state: "closed", state_reason: "not_planned" }) }),
    `closing #${issue.number}`
  );
  console.log(`github: closed #${issue.number}`);
}

console.log(`tailscale: if ${leaver}@github is still suspended, restore it on the Users page`);
