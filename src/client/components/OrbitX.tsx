import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { orbitToday, type OrbitQueue } from "@shared/orbitX";
import { apiRequest } from "../lib/api";
import { XPostText } from "./XPostText";

export function orbit<T>(action: string, fields: object = {}) {
  return apiRequest<T>("/api/spruce/x/orbit", {
    method: "POST",
    body: JSON.stringify({ action, ...fields }),
  });
}

export function OrbitX({
  draft,
  preferred,
  onSelect,
  lock,
  saved,
}: {
  draft?: { text: string; due: number; valid: boolean };
  preferred?: string;
  onSelect: (handle?: string) => void;
  lock: (value: boolean) => void;
  saved: (handle: string) => void;
}) {
  const [data, set] = useState<OrbitQueue>();
  const [error, report] = useState("");
  const [link, authorize] = useState("");
  const [busy, working] = useState(false);
  const [waiting, wait] = useState(false);
  const version = useRef(0);
  const [confirm, ask] = useState(false);
  async function load(handle?: string, poll = false) {
    const id = ++version.current;
    if (!poll) working(true);
    report("");
    try {
      const result = await orbit<OrbitQueue>("list", { handle });
      if (id !== version.current) return;
      set(result);
      if (result.connected) {
        wait(false);
        authorize("");
      }
    } catch (e) {
      if (id === version.current) {
        report((e as Error).message);
        wait(false);
        set(undefined);
      }
    } finally {
      if (id === version.current) working(false);
    }
  }
  useEffect(() => {
    void load(preferred);
    return () => {
      version.current++;
    };
  }, [preferred]);
  useEffect(() => {
    if (!waiting) return;
    let stopped = false;
    async function poll() {
      await load(preferred, true);
      if (!stopped) timer = setTimeout(poll, 3000);
    }
    let timer = setTimeout(poll, 2000);
    const end = setTimeout(() => {
      wait(false);
      report("Sign-in timed out. Refresh to check your connection.");
    }, 600000);
    return () => {
      clearTimeout(end);
      stopped = true;
      clearTimeout(timer);
    };
  }, [waiting, preferred]);
  async function act(action: "connect" | "disconnect" | "schedule") {
    if (busy) return;
    const id = ++version.current;
    working(true);
    lock(true);
    report("");
    wait(false);
    try {
      if (action === "connect") {
        const { url } = await orbit<{ url: string }>("connect");
        if (new URL(url).origin !== "https://getorbitx.app")
          throw Error("Invalid Orbit X address.");
        authorize(url);
      } else if (action === "disconnect") {
        set(await orbit<OrbitQueue>("disconnect"));
        onSelect(undefined);
        ask(false);
        authorize("");
      } else if (data?.handle && draft?.valid) {
        const result = await orbit<OrbitQueue>("schedule", {
          handle: data.handle,
          text: draft.text,
          due: draft.due,
          confirmed: true,
        });
        set(result);
        saved(data.handle);
      }
    } catch (e) {
      report(
        action === "schedule" && (e as Error).message.includes("timed out")
          ? "Check the Orbit X queue before retrying. " + (e as Error).message
          : (e as Error).message,
      );
    } finally {
      if (version.current === id) working(false);
      lock(false);
    }
  }
  const todayTimes = orbitToday(data?.posts ?? [])
    .map(post => new Date(post.due).toLocaleTimeString(undefined, { timeStyle: "short" }));
  const outdated = error === "API route not found.";
  const selected = data?.accounts.find((a) => a.handle === data.handle);
  return (
    <div className="orbit-panel">
      <div className="x-line">
        <strong>Orbit X · Paid plan</strong>
        <button
          type="button"
          disabled={busy}
          className="ml-auto accent"
          onClick={() => void load(data?.handle ?? preferred)}
        >
          <RefreshCw size={13} />
          Refresh
        </button>
      </div>
      {error && (
        <p role="alert">
          {outdated
            ? "The running Spruce server doesn’t include Orbit X. Restart it with the latest build, then select Refresh."
            : error}
        </p>
      )}
      {busy && !data && <p role="status">Checking Orbit X…</p>}
      {!outdated && !data?.connected && !busy && (
        <>
          <p className="muted">
            Connect through MCP to see your queue and schedule while your Mac is
            asleep. Requires an active Orbit X plan. Connecting won’t start a
            subscription.
          </p>
          {!link ? (
            <button
              type="button"
              className="accent"
              onClick={() => act("connect")}
            >
              Connect Orbit X
            </button>
          ) : (
            <a
              className="x-authorize"
              target="_blank"
              rel="noreferrer"
              href={link}
              onClick={() => wait(true)}
            >
              Continue to Orbit X ↗
            </a>
          )}
          {waiting && (
            <p role="status">Approve in your browser, then return here.</p>
          )}
        </>
      )}
      {data?.connected && (
        <>
          {!data.paid ? (
            <p>Activate a paid plan in Orbit X to see and schedule posts.</p>
          ) : !data.accounts.length ? (
            <p>Connect an X account in Orbit X first.</p>
          ) : (
            <>
              <div className="x-line">
                {data.accounts.length > 1 && (
                  <span className="muted">Choose an account</span>
                )}
                {data.accounts.map((a) => (
                  <button
                    type="button"
                    disabled={busy}
                    key={a.handle}
                    aria-pressed={a.handle === data.handle}
                    onClick={() => {
                      onSelect(a.handle);
                      void load(a.handle);
                    }}
                  >
                    @{a.handle}
                  </button>
                ))}
              </div>
              {selected && !selected.canPost && (
                <p role="alert">
                  Reconnect @{selected.handle} in Orbit X to publish.
                </p>
              )}
              {selected &&
                (draft ? (
                  <button
                    className="modal-button primary"
                    type="button"
                    disabled={!draft.valid || !selected.canPost || busy}
                    onClick={() => act("schedule")}
                  >
                    Schedule with Orbit X · @{selected.handle}
                  </button>
                ) : (
                  <>
                    <p className="muted">
                      {data.total
                        ? (data.total > data.posts.length
                            ? "Showing the next " +
                              data.posts.length +
                              " of " +
                              data.total
                            : data.total + " scheduled") +
                          " · " +
                          Intl.DateTimeFormat().resolvedOptions().timeZone
                        : "No scheduled posts for @" + selected.handle}
                    </p>
                    {todayTimes && todayTimes.length > 0 && (
                      <p className="text-sm tabular-nums">
                        <strong>Today ({todayTimes.length})</strong> · {todayTimes.join(" · ")}
                      </p>
                    )}
                    {data.posts.map((post) => (
                      <article key={post.id} className="x-card">
                        <time dateTime={new Date(post.due).toISOString()}>
                          {new Date(post.due).toLocaleString(undefined, {
                            dateStyle: "medium",
                            timeStyle: "short",
                          })}
                        </time>
                        <XPostText text={post.text} />
                      </article>
                    ))}
                  </>
                ))}
            </>
          )}
          {!draft && (
            <div className="x-line">
              <a
                className="accent"
                href="https://getorbitx.app/app/posts"
                target="_blank"
                rel="noreferrer"
              >
                Manage in Orbit X ↗
              </a>
              {confirm ? (
                <>
                  <span>Queued posts will still publish.</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => act("disconnect")}
                  >
                    Confirm disconnect
                  </button>
                  <button type="button" onClick={() => ask(false)}>
                    Keep
                  </button>
                </>
              ) : (
                <button
                  className="ml-auto muted"
                  type="button"
                  disabled={busy}
                  onClick={() => ask(true)}
                >
                  Disconnect
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
