import { TwitterApi } from "twitter-api-v2";
import { randomUUID } from "node:crypto";
import type { XAccount } from "../shared/xSchedule.js";

export const scopes: Grant["scope"] = [
  "users.read",
  "tweet.read",
  "tweet.write",
  "offline.access",
];
type Tokens = {
  clientId: string;
  accessToken: string;
  refreshToken: string;
  expires: number;
};
type Grant = Awaited<ReturnType<TwitterApi["loginWithOAuth2"]>>;
export function credentials(clientId: string, grant: Grant): Tokens {
  if (
    !grant.accessToken ||
    !grant.refreshToken ||
    !(grant.expiresIn > 0) ||
    !scopes.every((scope) => grant.scope.includes(scope))
  )
    throw Error("Incomplete X authorization");
  return {
    clientId,
    accessToken: grant.accessToken,
    refreshToken: grant.refreshToken,
    expires: Date.now() + grant.expiresIn * 1000,
  };
}
type Attempt = {
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
  accountId: string | null;
  update: boolean;
  expires: number;
  ticket: string;
};
export class XSignIn {
  private pending = new Map<string, Attempt>();
  private results = new Map<
    string,
    { expires: number; message: string; ok: boolean }
  >();
  start(
    clientId: string,
    redirectUri: string,
    accountId: string | null,
    update: boolean,
    port?: number,
  ) {
    for (const [key, v] of this.pending)
      if (v.expires <= Date.now()) this.pending.delete(key);
    for (const [key, v] of this.results)
      if (v.expires <= Date.now()) this.results.delete(key);
    if (this.pending.size >= 20) throw Error("Too many requests");
    const { url, state, codeVerifier } = new TwitterApi({
      clientId,
    }).generateOAuth2AuthLink(redirectUri, {
      scope: scopes,
      state: port ? port + "." + randomUUID() : undefined,
    });
    const ticket = randomUUID();
    this.pending.set(state, {
      clientId,
      redirectUri,
      codeVerifier,
      accountId,
      update,
      expires: Date.now() + 600000,
      ticket,
    });
    return { url, ticket };
  }
  take(state: string) {
    const attempt = this.pending.get(state);
    this.pending.delete(state);
    return attempt && attempt.expires > Date.now() ? attempt : null;
  }
  finish(ticket: string, ok: boolean, message: string) {
    this.results.set(ticket, { ok, message, expires: Date.now() + 600000 });
    return message;
  }
  result(ticket: string) {
    const result = this.results.get(ticket);
    return result && result.expires > Date.now()
      ? { ok: result.ok, message: result.message }
      : null;
  }
}
export async function exchange(attempt: Attempt, code: string) {
  const { clientId, codeVerifier, redirectUri } = attempt;
  const grant = await new TwitterApi({ clientId }).loginWithOAuth2({
    code,
    codeVerifier,
    redirectUri,
  });
  const tokens = credentials(clientId, grant);
  const { data } = await grant.client.v2.get<{ data: XAccount }>(
    "users/me",
    {},
    { timeout: 15000 },
  );
  if (!/^\d+$/.test(data.id) || !/^\w+$/.test(data.username))
    throw Error("Invalid X user");
  return { tokens, user: { id: data.id, username: data.username } };
}
