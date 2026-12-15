import { config, requireEnv, sameLogin } from "./config";
import { removeFromGroups } from "./policy";

const API = `https://api.tailscale.com/api/v2`;

export class TailscaleError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${requireEnv("TAILSCALE_API_KEY")}`, ...init.headers },
  });
  if (!res.ok) {
    throw new TailscaleError(res.status, `Tailscale ${init.method ?? "GET"} ${path} returned ${res.status}: ${await res.text()}`);
  }
  return res;
}

export type Device = { hostname: string; os: string; lastSeen?: string; address?: string };

export async function devicesOwnedBy(login: string): Promise<Device[]> {
  const res = await call(`/tailnet/${config.tailnet}/devices`);
  const { devices } = (await res.json()) as {
    devices: { hostname: string; os: string; lastSeen?: string; user: string; addresses: string[] }[];
  };
  return devices
    .filter((device) => sameLogin(device.user, login))
    .map(({ hostname, os, lastSeen, addresses }) => ({ hostname, os, lastSeen, address: addresses[0] }));
}

// "suspended", "active", "idle" and so on, "deleted" when the login is gone, or undefined
// when the token isn't allowed to list users
export async function userStatus(login: string): Promise<string | undefined> {
  try {
    const res = await call(`/tailnet/${config.tailnet}/users`);
    const { users } = (await res.json()) as { users: { loginName: string; status: string }[] };
    return users.find((user) => sameLogin(user.loginName, login))?.status ?? "deleted";
  } catch (error) {
    if (error instanceof TailscaleError && (error.status === 403 || error.status === 404)) return undefined;
    throw error;
  }
}

export async function getPolicy(): Promise<{ text: string; etag: string }> {
  const res = await call(`/tailnet/${config.tailnet}/acl`, { headers: { Accept: "application/hujson" } });
  const etag = res.headers.get("etag");
  if (!etag) throw new Error("Tailscale sent the policy file without an ETag");
  return { text: await res.text(), etag };
}

// If-Match makes Tailscale refuse the write with a 412 if someone saved the file after we read it
async function setPolicy(text: string, etag: string) {
  await call(`/tailnet/${config.tailnet}/acl`, {
    method: "POST",
    headers: { "Content-Type": "application/hujson", "If-Match": etag },
    body: text,
  });
}

export async function removeFromPolicyGroups(login: string): Promise<string[]> {
  for (let attempt = 1; ; attempt++) {
    const policy = await getPolicy();
    const edit = removeFromGroups(policy.text, login);
    if (edit.groups.length === 0) return [];
    try {
      await setPolicy(edit.text, policy.etag);
      return edit.groups;
    } catch (error) {
      // someone saved the file between our read and our write, so read it again and redo the edit
      if (error instanceof TailscaleError && error.status === 412 && attempt < 3) continue;
      throw error;
    }
  }
}
