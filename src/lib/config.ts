export const config = {
  // the org the agent removes people from, and the repo it opens approval issues in
  org: process.env.GITHUB_ORG ?? "murmurly-demo",
  approvalRepo: process.env.APPROVAL_REPO ?? "murmurly-demo/it-ops",
  // how long an approval issue can wait before the run stops without changing anything
  approvalTimeout: process.env.APPROVAL_TIMEOUT ?? "7d",
  // "-" is the tailnet the API token belongs to
  tailnet: process.env.TAILSCALE_TAILNET ?? "-",
  model: process.env.OFFBOARDING_MODEL ?? "claude-sonnet-5-5",
};

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

// tailscale keeps the capitals of a login in some places and not in others
export const sameLogin = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
