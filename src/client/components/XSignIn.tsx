import { useState, useEffect } from "react";
import type { XSchedule } from "@shared/xSchedule";
import { apiRequest } from "../lib/api";
const endpoint = "/api/spruce/x";
export function XSignIn({
  data,
  update,
  connected,
}: {
  data: XSchedule;
  update: boolean;
  connected: (next: XSchedule, message: string) => void;
}) {
  const [local, chooseLocal] = useState(update && !data.account?.cloud);
  const [link, ready] = useState<{ url: string; ticket: string }>();
  const [generation, retry] = useState(0);
  const [clientId, input] = useState(data.clientId ?? "");
  const [attempt, start] = useState<{ url: string; ticket: string }>();
  const [error, report] = useState("");
  const [busy, lock] = useState(false);
  const [copied, copy] = useState(false);
  useEffect(() => {
    if (local) return;
    let active = true;
    ready(undefined);
    report("");
    apiRequest<{ url: string; ticket: string }>(endpoint, {
      method: "POST",
      body: JSON.stringify({
        action: "cloudStart",
        accountId: data.account?.id ?? null,
        update,
      }),
    })
      .then((result) => {
        if (new URL(result.url).origin !== "https://x.com")
          throw Error("Invalid sign-in address.");
        if (active) ready(result);
      })
      .catch((e) => {
        if (active) report(e.message);
      });
    return () => {
      active = false;
    };
  }, [local, generation, data.account?.id, update]);
  useEffect(() => {
    if (!attempt) return;
    let active = true;
    let timer: number;
    const until = Date.now() + 600000;
    async function check() {
      try {
        const { result } = await apiRequest<{
          result: null | { ok: boolean; message: string };
        }>(endpoint, {
          method: "POST",
          body: JSON.stringify({
            action: "oauthStatus",
            ticket: attempt?.ticket,
          }),
        });
        if (!active) return;
        if (result?.ok) {
          const next = await apiRequest<XSchedule>(endpoint);
          if (active) connected(next, result.message);
          return;
        }
        if (result || Date.now() >= until) {
          start(undefined);
          report(result?.message ?? "Sign-in expired. Try again.");
          return;
        }
      } catch {
        if (!active) return;
        if (Date.now() >= until) {
          start(undefined);
          report("Reopen X accounts to check the connection.");
          return;
        }
      }
      timer = window.setTimeout(check, 2000);
    }
    timer = window.setTimeout(check, 1500);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [attempt]);
  if (!local)
    return (
      <div className="x-sign-in">
        <p>
          <strong>Connect through Spruce</strong>
        </p>
        <p className="muted my-2">
          Local schedules need your Mac awake. X will ask to read
          your profile and posts, publish posts and keep access for scheduling.
        </p>
        <p className="muted my-2">
          Our Cloudflare service stores encrypted X credentials and approved
          posts. Signing in won’t publish anything.{" "}
          <a
            href="https://sprucefable.com/privacy/"
            target="_blank"
            rel="noreferrer"
          >
            Privacy
          </a>
        </p>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button onClick={() => retry((n) => n + 1)}>Try again</button>
          </>
        ) : link ? (
          <a
            className="x-authorize"
            href={link.url}
            target="_blank"
            rel="noreferrer"
            onClick={() => start(link)}
          >
            {attempt ? "Reopen X" : "Continue with X"} ↗
          </a>
        ) : (
          <p role="status">Preparing sign-in…</p>
        )}
        {attempt && (
          <p role="status" className="muted my-2">
            Check your handle and approve on X. Leave this window open.
          </p>
        )}
        {!attempt && !update && (
          <button
            className="muted"
            onClick={() => {
              report("");
              chooseLocal(true);
            }}
          >
            Advanced · Use your own app for local scheduling
          </button>
        )}
      </div>
    );
  return (
    <div className="x-sign-in">
      {!update && (
        <button
          onClick={() => {
            start(undefined);
            chooseLocal(false);
          }}
        >
          Back to cloud sign-in
        </button>
      )}
      <details open={!data.clientId}>
        <summary>Set up your X app</summary>
        <ol className="list-decimal pl-5 my-2 space-y-2">
          <li>
            Open{" "}
            <a href="https://console.x.com/" target="_blank" rel="noreferrer">
              X Developer Console ↗
            </a>
            . Under Apps, create or select an app and open Authentication
            settings.
          </li>
          <li>
            Choose <strong>Native app</strong> (public client). Enter your
            public website and this exact callback URL, then save.
            <div className="x-line mt-1">
              <code className="flex-1 min-w-0">{data.callback}</code>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(data.callback);
                    copy(true);
                  } catch {
                    report("Select the URL and copy it manually.");
                  }
                }}
              >
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </li>
          <li>
            Find the OAuth 2.0 Client ID under Keys and tokens. Check your API
            credits before continuing.
          </li>
        </ol>
        <a href="/docs/x-setup.md" download="Spruce-X-setup.md">
          Download setup guide
        </a>
      </details>
      <p className="muted my-2">
        X will ask to read your profile and posts, publish posts and keep access
        for scheduling. Sign-in won’t publish anything.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          lock(true);
          report("");
          try {
            const result = await apiRequest<{ url: string; ticket: string }>(
              endpoint,
              {
                method: "POST",
                body: JSON.stringify({
                  action: "oauthStart",
                  accountId: data.account?.id ?? null,
                  update,
                  clientId,
                }),
              },
            );
            if (new URL(result.url).origin !== "https://x.com")
              throw Error("Invalid sign-in address.");
            start(result);
          } catch (e) {
            report((e as Error).message);
          } finally {
            lock(false);
          }
        }}
      >
        <label>
          OAuth 2.0 Client ID
          <input
            required
            value={clientId}
            disabled={!!attempt}
            placeholder="Public Client ID only"
            autoComplete="off"
            onChange={(e) => input(e.target.value)}
          />
        </label>
        {attempt ? (
          <>
            <a href={attempt.url} target="_blank" rel="noreferrer">
              Authorize on X ↗
            </a>
            <p role="status" className="muted mt-2">
              Open the link, check your handle and approve on X. Leave this
              window open.
            </p>
          </>
        ) : (
          <button className="modal-button primary" disabled={busy || !clientId.trim()}>
            {busy ? "Preparing…" : "Create sign-in link"}
          </button>
        )}
      </form>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
