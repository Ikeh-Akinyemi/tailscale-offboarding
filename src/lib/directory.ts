import { sameLogin } from "./config";

// Murmurly's company directory. The people and their accounts are made up for the demo,
// except the two logins the demo tailnet really has: 0xull@github and Ikeh-Akinyemi@github

export type Account = {
  tool: string;
  account: string;
  role: string;
  notes?: string;
};

export type Person = {
  name: string;
  title: string;
  team: string;
  manager: string;
  status: "active" | "leaving";
  lastDay?: string;
  email: string;
  tailscaleLogin: string;
  githubUsername?: string;
  // everything outside Tailscale and GitHub, which the agent can't change itself
  accounts: Account[];
};

export const directory: Person[] = [
  {
    name: "Dami Okafor",
    title: "Platform engineer",
    team: "Platform",
    manager: "Tobi Mensah",
    status: "leaving",
    lastDay: "2026-12-18",
    email: "dami@murmurly.example",
    tailscaleLogin: "0xull@github",
    githubUsername: "0xull",
    accounts: [
      { tool: "Google Workspace", account: "dami@murmurly.example", role: "user", notes: "Mail should forward to their manager for 30 days" },
      { tool: "Slack", account: "@dami", role: "member", notes: "Only owner of #platform-alerts" },
      { tool: "AWS", account: "IAM user dami.okafor", role: "PowerUserAccess", notes: "One active access key, created in March" },
      { tool: "1Password", account: "dami@murmurly.example", role: "member", notes: "In the Engineering vault, which holds the staging database password" },
      { tool: "PagerDuty", account: "Dami Okafor", role: "responder", notes: "Primary on-call for Platform until 21 December" },
      { tool: "Linear", account: "dami", role: "member", notes: "6 open issues in the PLAT team" },
      { tool: "Notion", account: "dami@murmurly.example", role: "member", notes: "Owns the Platform runbooks page" },
    ],
  },
  {
    name: "Tobi Mensah",
    title: "Engineering manager",
    team: "Platform",
    manager: "Ngozi Bello",
    status: "active",
    email: "tobi@murmurly.example",
    tailscaleLogin: "Ikeh-Akinyemi@github",
    githubUsername: "Ikeh-Akinyemi",
    accounts: [
      { tool: "Google Workspace", account: "tobi@murmurly.example", role: "admin" },
      { tool: "Slack", account: "@tobi", role: "workspace admin" },
      { tool: "AWS", account: "IAM user tobi.mensah", role: "AdministratorAccess" },
      { tool: "PagerDuty", account: "Tobi Mensah", role: "manager" },
    ],
  },
  {
    name: "Kemi Adeyemi",
    title: "Support lead",
    team: "Support",
    manager: "Ngozi Bello",
    status: "active",
    email: "kemi@murmurly.example",
    tailscaleLogin: "kemi@murmurly.example",
    accounts: [
      { tool: "Google Workspace", account: "kemi@murmurly.example", role: "user" },
      { tool: "Slack", account: "@kemi", role: "member" },
      { tool: "Zendesk", account: "kemi@murmurly.example", role: "admin", notes: "Owns the macros for refund requests" },
    ],
  },
];

export const findPerson = (login: string) => directory.find((person) => sameLogin(person.tailscaleLogin, login));
