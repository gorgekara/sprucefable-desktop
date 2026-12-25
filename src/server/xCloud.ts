import type { XAccount, XPost } from "../shared/xSchedule.js";
const service = "https://x.sprucefable.com";
export const cloudCallback = service + "/callback";
async function request<T>(
  path: string,
  payload?: object,
  key?: string,
): Promise<T> {
  const response = await fetch(service + path, {
    method: payload ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(40000),
    headers: {
      "Content-Type": "application/json",
      ...(key ? { Authorization: "Bearer " + key } : {}),
    },
    body: payload ? JSON.stringify(payload) : undefined,
  }).catch(() => null);
  if (!response)
    throw Error("Cloud connection lost. Check the schedule before retrying.");
  const result = (await response.json().catch(() => null)) as
    (T & { error?: string }) | null;
  if (!response.ok || !result)
    throw Error(
      result?.error || "Cannot reach the X scheduler. Refresh before retrying.",
    );
  return result;
}
export async function cloudId() {
  const { clientId } = await request<{ clientId?: string }>("/health");
  if (!clientId) throw Error("Shared sign-in is unavailable. Try again later.");
  return clientId;
}
async function device(id: string) {
  const { AsyncEntry } = await import("@napi-rs/keyring");
  return new AsyncEntry("SpruceFable X Cloud", id);
}
export async function connectCloud(
  code: string,
  verifier: string,
  local: string[],
  expected?: string,
) {
  const { user, key } = await request<{ user: XAccount; key: string }>(
    "/exchange",
    { code, verifier, local, expected },
  );
  if (
    !user.cloud ||
    !/^\d+$/.test(user.id) ||
    !/^\w+$/.test(user.username) ||
    !key ||
    (expected && user.id !== expected)
  )
    throw Error("Account mismatch.");
  await (await device(user.id)).setPassword(key);
  return user;
}
export async function cloudRequest<T = { posts: XPost[]; post?: XPost }>(
  account: string,
  action: string,
  fields: object = {},
) {
  const entry = await device(account);
  const key = await entry.getPassword();
  if (!key) throw Error("Reconnect X to access the cloud schedule.");
  const result = await request<T>(
    "/queue",
    { ...fields, account, action },
    key,
  );
  if (action === "disconnect") await entry.deleteCredential();
  return result;
}
