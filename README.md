# Tailscale offboarding agent

An AI agent that starts when someone is suspended or deleted in Tailscale, works out what they can still reach, and drafts a cleanup plan with Claude. It removes them from your GitHub org and from the groups in your tailnet policy file only after an org owner approves the plan on a GitHub issue, and it leaves the rest of the plan on the issue for a person.

The demo company is Murmurly, a made-up speech-to-text API. Its directory is `src/lib/directory.ts`, where Dami Okafor, a platform engineer, is leaving, and its tailnet policy file is `data/policy.hujson`.

## How it works

1. An admin suspends or deletes someone in Tailscale. Tailscale sends a webhook to a hosted [Trigger.dev](https://trigger.dev) endpoint, which verifies the signature, and a webhook task starts one run per person.
2. The run looks the person up in the directory and collects their GitHub org membership, their Tailscale devices and the policy file.
3. A child task asks Claude, through the [AI SDK](https://ai-sdk.dev), for a cleanup plan with a summary, warnings, the policy lines outside `groups` that name the person, and a manual step for each tool in their directory entry.
4. The run opens an issue in the approvals repo with the plan, then waits on a webhook waiter for a `/approve` or `/reject` comment. Deployed, a waiting run is suspended, so it uses no compute however long the issue stays open.
5. On `/approve` from an org owner who isn't the person leaving, it removes them from the org and from every group in the policy file, comments what it did, and leaves the issue open for the manual steps. `/reject` closes the issue and changes nothing. If nobody decides within 7 days, the run comments that and stops without changing anything.

The code:

- `src/trigger/tailscale.ts`: the hosted Tailscale endpoint and the webhook task. It starts `offboard-user` for each `userSuspended` or `userDeleted` event in a delivery.
- `src/trigger/github.ts`: the hosted GitHub endpoint for the approvals repo's issue comments. Only waiters use it.
- `src/trigger/offboard-user.ts`: one run per person. It collects what they can reach, opens the issue, waits for a decision and makes the removals.
- `src/trigger/plan-offboarding.ts`: the model call, as its own task so the trace shows it with its tokens and cost.
- `src/lib/agent.ts`: the prompt and the shape of the plan.
- `src/lib/messages.ts`: the issue and every comment the agent posts.
- `src/lib/policy.ts`: reads the HuJSON policy file and cuts a login out of its groups without touching the comments around it.
- `src/lib/directory.ts`: Murmurly's made-up directory. Point this at your HR system or identity provider.
- `scripts/reset-demo.ts`: puts the demo back after a run.

## What keeps it safe

- **A person approves every change.** Nothing is removed until an org owner comments `/approve`, and the plan they read in the issue is the plan the run acts on. The plan is drafted once per run, so a retry can't redraft it.
- **Only an owner who isn't leaving can decide.** Anyone who can read the repo can comment, so each `/approve` or `/reject` is checked against the commenter's org role, and the person leaving can't approve their own offboarding. Anyone else gets a reply, and the run keeps waiting.
- **The agent makes two kinds of change, nothing more.** It removes a GitHub org membership and takes a login out of the policy file's groups. Policy lines that could break a rule or leave a tag with no owner, and every other tool, stay with a person.
- **Directory and policy text are treated as data.** Both are fenced off in the prompt, and the model is told never to follow instructions in them. Manual steps for tools the directory doesn't list are dropped.
- **No surprise mentions.** Logins and any `@handle` the model writes go in backticks, so GitHub doesn't notify the person leaving or a stranger who owns that username.
- **Writes don't overwrite other changes.** The policy file is written with `If-Match`, and a 412 makes the agent read it again and redo the edit. Before acting on a suspension, the run checks the person is still suspended.
- **One issue per person.** A deletion that follows a suspension adds a note to the open issue instead of opening a second one.
- **Retries don't repeat side effects.** The issue and each comment carry hidden markers, the webhook task triggers with a global idempotency key, and each waiter has its own key.

## Setup

You need Node.js 22.22 or later, a [Trigger.dev](https://cloud.trigger.dev) project, a Tailscale tailnet for testing where you're an Owner or Admin, a GitHub org you own with a repo for the approval issues, a second GitHub account to play the person leaving (a member of the org and a user on the tailnet), and a [Claude API](https://platform.claude.com) key.

1. Run `npm install` and copy `.env.example` to `.env`.
2. Put your two accounts in the demo data. In `src/lib/directory.ts`, set Dami Okafor's `tailscaleLogin` and `githubUsername` to the second account. In `data/policy.hujson`, replace `0xull@github` and `Ikeh-Akinyemi@github` with the second account's login and yours. In `scripts/reset-demo.ts`, set `leaver` to the second account's GitHub username.
3. Fill in `.env`. `TAILSCALE_API_KEY` is an API access token from **Settings** > **Keys** in the Tailscale admin console. `GITHUB_TOKEN` is a [fine-grained token](https://github.com/settings/personal-access-tokens/new) with your org as the resource owner and access to the approvals repo only, with **Issues** read and write on the repo and **Members** read and write on the org. Uncomment `GITHUB_ORG` and `APPROVAL_REPO` and set them to your org and repo. The other optional settings at the end of `.env.example` change the approval timeout (7 days by default), the tailnet and the model.
4. Run `npm run dev`. The first time, the CLI asks you to log in to Trigger.dev. Once it's running, the `tailscale` and `github` endpoints appear on the **Webhooks** page of your Development environment.
5. Copy the `tailscale` endpoint's **Webhook URL**. In the Tailscale admin console, go to **Settings** > **Webhooks** > **Add endpoint**, paste the URL and leave **Destination** as **None**. Under **Tailnet management**, tick **userSuspended** and **userDeleted** one at a time, because ticking the whole category also subscribes you to events Tailscale adds later. Copy the secret Tailscale shows once, then on the endpoint's **Settings** tab in Trigger.dev, choose **Set signing secret** and paste it.
6. Open the `github` endpoint's **Settings** tab, choose **Generate secret** and copy it, then copy the **Webhook URL**. In the approvals repo, go to **Settings** > **Webhooks** > **Add webhook**. Paste the URL and the secret, set **Content type** to `application/json`, choose **Let me select individual events**, untick **Pushes** and tick **Issue comments**.

## Try it

`npm run reset` writes `data/policy.hujson` to the tailnet, invites the second account back to the org if it isn't a member, and closes any offboarding issue left open. It replaces the tailnet's policy file, so only run it against a test tailnet. If it invites the second account, accept the invitation as that account.

Then, with `npm run dev` running:

1. In the Tailscale admin console, open **Users**, choose the menu at the end of the second account's row and select **Suspend user**. Within half a minute, an issue titled **Offboarding: Dami Okafor (...)** opens in the approvals repo.
2. Comment `/approve` as the second account. The agent replies that it can't decide, and keeps waiting.
3. Comment `/approve` as yourself. The agent removes the second account from the org and from `group:eng` and `group:oncall`, comments **Approved by** with what it changed, and leaves the issue open with the policy lines and manual steps for a person.

To run it again, run `npm run reset`, accept the org invitation as the second account, and restore the user from the same menu on Tailscale's **Users** page.

## Deploy

Run `npm run deploy` and add the same environment variables to the Production environment in the dashboard. Production has its own `tailscale` and `github` endpoints, so point the Tailscale webhook and the repo webhook at their URLs and set each endpoint's secret again.
