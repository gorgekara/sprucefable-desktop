import { ModalHeader } from "./ModalHeader";
import { OrbitX } from "./OrbitX";
import { XPostText } from "./XPostText";
import { XSignIn } from "./XSignIn";
import { useEffect, useRef, useState } from "react";
import {
  CalendarClock,
  ChevronRight,
  Plus,
  ExternalLink,
  Clock3,
} from "lucide-react";
import twitterText from "twitter-text";
import {
  EMPTY_X_LOCAL_PROFILE,
  type XLocalProfile,
  type XSchedule,
  type XPost,
} from "@shared/xSchedule";
import { apiRequest } from "../lib/api";

export type XDraft = { text: string; due?: number; id?: string };
const endpoint = "/api/spruce/x";
function localTime(ms: number) {
  const date = new Date(ms);
  return new Date(ms - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
export function XSchedulePanel({
  draft,
  accountsOpen = false,
  orbitOpen = false,
  initialOrbitHandle,
  onOrbitSelect,
  close,
}: {
  draft: XDraft | null;
  accountsOpen?: boolean;
  orbitOpen?: boolean;
  initialOrbitHandle?: string;
  onOrbitSelect: (handle?: string) => void;
  close: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [data, set] = useState<XSchedule>();
  const [editing, edit] = useState<XDraft | null>(draft);
  const [time, date] = useState(draft?.due ? localTime(draft.due) : "");
  const [busy, lock] = useState(false);
  const [notice, notify] = useState("");
  const [error, report] = useState("");
  const [manage, showAccounts] = useState(accountsOpen);
  const [setup, configure] = useState<boolean | "update">(false);
  const [source, choose] = useState<"local" | "orbit" | "cloud" | "profile" | null>(
    orbitOpen ? "orbit" : draft ? "local" : null,
  );
  const [profileDraft, setProfileDraft] = useState<XLocalProfile>({
    ...EMPTY_X_LOCAL_PROFILE,
  });
  const [profileDirty, setProfileDirty] = useState(false);
  const [orbitHandle, selectOrbit] = useState(initialOrbitHandle);
  const [history, past] = useState(false);
  const [confirm, ask] = useState("");
  const sequence = useRef(0);
  useEffect(() => {
    modal.current?.showModal();
    modal.current?.querySelector<HTMLElement>("#x-dialog-title")?.focus();
  }, []);
  useEffect(() => {
    if (data?.profile && !profileDirty) {
      setProfileDraft(data.profile);
    }
  }, [data?.profile, profileDirty]);
  useEffect(() => {
    if (busy || (data && (manage || setup || editing || source === "orbit" || source === "profile")))
      return;
    const load = async () => {
      const id = ++sequence.current;
      try {
        const result = await apiRequest<XSchedule>(
          source === "orbit" ? endpoint + "?snapshot=1" : endpoint,
        );
        if (id === sequence.current) set(result);
      } catch {
        if (id === sequence.current)
          report("Could not load the X schedule. Check the local server.");
      }
    };
    void load();
    const timer = setInterval(load, 15000);
    return () => {
      clearInterval(timer);
      sequence.current++;
    };
  }, [busy, manage, setup, !!editing, !!data, source]);
  async function act(action: string, fields: Record<string, unknown> = {}) {
    if (busy) return;
    lock(true);
    notify("");
    report("");
    try {
      const result = await apiRequest<XSchedule>(endpoint, {
        method: "POST",
        body: JSON.stringify({
          action,
          accountId: data?.account?.id,
          ...fields,
        }),
      });
      set(result);
      if (action === "saveProfile") {
        setProfileDirty(false);
        notify("Saved local X profile.");
      } else if (action === "updateCredentials")
        notify("Credentials updated for @" + result.account?.username + ".");
      else if (action === "disconnect")
        notify("@" + data?.account?.username + " disconnected.");
      else if (
        action === "switch" ||
        action === "connect" ||
        action === "addAccount"
      )
        notify("@" + result.account?.username + " is now active.");
      ask("");
      configure(false);
      if (action === "connect" && !editing) showAccounts(true);
      if (action === "schedule") {
        edit(null);
        past(false);
      }
    } catch (e) {
      report(e instanceof Error ? e.message : "Unable to save changes.");
    } finally {
      lock(false);
    }
  }
  function start(post?: XPost) {
    choose(post ? (post.cloud ? "cloud" : "local") : "local");
    notify("");
    edit(post ? { id: post.id, text: post.text } : { text: "" });
    date(post ? localTime(post.due) : "");
    report("");
    ask("");
  }
  const stats = twitterText.parseTweet(editing?.text ?? "");
  const upcoming = data?.posts.filter((p) => p.status !== "published") ?? [];
  const published =
    data?.posts.filter((p) => p.status === "published").reverse() ?? [];
  const rows = history ? published : upcoming;
  const account = data?.account;
  const orbit = source === "orbit";
  const profileOpen = source === "profile";
  useEffect(() => {
    // Remember the view only. Every new post still requires an explicit choice.
    if (!editing && !manage && !setup)
      sessionStorage.setItem("spruce.x.lastQueue", orbit ? "orbit" : "spruce");
  }, [orbit, !!editing, manage, setup]);
  const due = new Date(time).getTime();
  const valid =
    !!editing?.text.trim() &&
    stats.valid &&
    due > Date.now() &&
    localTime(due) === time;
  function saved(handle: string) {
    selectOrbit(handle);
    edit(null);
    notify("Scheduled with Orbit X for @" + handle + ".");
  }
  const connecting = setup || (manage && data && !account);
  const pending = upcoming.filter(
    (p) => p.status === "scheduled" || p.status === "publishing",
  ).length;
  const next = data?.accounts?.find((a) => a.id !== account?.id);
  function navigateAccounts(open: boolean) {
    notify("");
    showAccounts(open);
    configure(false);
    ask("");
    report("");
  }
  return (
    <dialog
      ref={modal}
      className="x-queue studio-modal"
      aria-labelledby="x-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <ModalHeader
        id="x-dialog-title"
        onClose={close}
        disabled={busy}
        title={
          connecting
            ? account
              ? setup === "update"
                ? "Update credentials for @" + account.username
                : "Add X account"
              : "Connect X"
            : manage
              ? "X accounts"
              : editing
                ? editing.id
                  ? "Edit scheduled post"
                  : "Schedule an X post"
                : "X post schedule"
        }
      />
      {data?.cloudError && !orbit && (
        <p role="alert">{data.cloudError} Showing the last saved schedule.</p>
      )}
      {notice && (
        <p role="status" className="my-2">
          {notice}
        </p>
      )}
      {!data && !error && <p role="status">Loading…</p>}
      {data && (
        <fieldset disabled={busy} className="min-w-0">
          {connecting ? (
            <>
              <XSignIn
                data={data}
                update={setup === "update"}
                connected={(next, message) => {
                  set(next);
                  notify(message);
                  report("");
                  configure(false);
                  if (!editing) showAccounts(true);
                }}
              />
              {!(account?.cloud && setup === "update") && (
                <details className="x-legacy">
                  <summary>Existing OAuth 1.0a app</summary>
                  <form
                    autoComplete="off"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void act(
                        setup === "update"
                          ? "updateCredentials"
                          : account
                            ? "addAccount"
                            : "connect",
                        Object.fromEntries(new FormData(e.currentTarget)),
                      );
                    }}
                  >
                    <p className="muted my-3">
                      Use your own X developer app with read and write access.
                      Enter its OAuth 1.0a credentials for the account you want
                      to post from. Spruce stores them in your system keychain.
                      The verified account becomes active.
                    </p>
                    {Object.entries({
                      appKey: "API key",
                      appSecret: "API key secret",
                      accessToken: "Access token",
                      accessSecret: "Access token secret",
                    }).map(([name, label]) => (
                      <label key={name}>
                        {label}
                        <input
                          required
                          name={name}
                          type="password"
                          autoComplete="new-password"
                        />
                      </label>
                    ))}
                    <div className="x-line justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          if (manage && !account) return close();
                          configure(false);
                          report("");
                        }}
                      >
                        {manage && !account ? "Cancel" : "Back"}
                      </button>
                      <button className="modal-button primary">
                        {busy
                          ? "Verifying…"
                          : setup === "update"
                            ? "Verify and update"
                            : "Verify and connect"}
                      </button>
                    </div>
                  </form>
                </details>
              )}
              {setup && (
                <button
                  onClick={() => {
                    configure(false);
                    report("");
                  }}
                >
                  Back
                </button>
              )}
            </>
          ) : manage && account ? (
            <div className="x-accounts">
              <div className="x-account-summary">
                <div className="x-account-identity">
                  <span className="x-account-avatar" aria-hidden="true">
                    {account.username.charAt(0).toUpperCase()}
                  </span>
                  <div className="min-w-0">
                    <div className="x-line">
                      <strong>@{account.username}</strong>
                      <span className="x-account-active">Active</span>
                    </div>
                    <p className="muted">
                      {account.cloud ? "Spruce sign-in" : "Local sign-in · Mac keychain"}
                    </p>
                  </div>
                  <button className="accent ml-auto" onClick={() => navigateAccounts(false)}>
                    <CalendarClock size={15} />
                    View schedule{pending ? " (" + pending + ")" : ""}
                  </button>
                </div>
                {upcoming.some(
                  (p) => p.status === "failed" && p.error?.includes("(403)"),
                ) && (
                  <p className="muted my-2">
                    X rejected a post (403). Check app permissions and post
                    content in Schedule. Updating credentials won’t retry it.
                  </p>
                )}
                {confirm !== "disconnect" && (
                  <div className="x-account-actions">
                    <button
                      className="modal-button"
                      onClick={() => {
                        ask("");
                        notify("");
                        report("");
                        configure("update");
                      }}
                    >
                      {account.cloud ? "Reconnect X" : "Update credentials"}
                    </button>
                    {!pending && (
                      <button className="modal-button danger" onClick={() => ask("disconnect")}>
                        Disconnect
                      </button>
                    )}
                  </div>
                )}
                {pending ? (
                  <p className="muted">
                    To disconnect, cancel scheduled posts and wait for
                    publishing to finish.
                  </p>
                ) : confirm === "disconnect" && (
                  <div className="x-account-confirm">
                    <p>
                      {account.cloud
                        ? "Remove @" +
                          account.username +
                          " and delete its cloud credentials and schedule history? Your local chats will remain."
                        : "Remove @" +
                          account.username +
                          " and its saved credentials? Post history stays on this device."}{" "}
                      {next && "@" + next.username + " will become active."}
                    </p>
                    <div className="x-account-actions">
                      <button className="modal-button" onClick={() => ask("")}>Keep connected</button>
                      <button className="modal-button danger" onClick={() => act("disconnect")}>
                        Confirm disconnect
                      </button>
                    </div>
                  </div>
                )}
              </div>
              {next && <h3 className="x-account-heading">Switch account</h3>}
              {data.accounts
                .filter((a) => a.id !== account.id)
                .map((a) => (
                  <div key={a.id} className="x-line x-account-option">
                    <strong className="flex-1">@{a.username}</strong>
                    <button
                      className="accent"
                      aria-label={"Switch to @" + a.username}
                      onClick={() => act("switch", { id: a.id })}
                    >
                      Switch
                    </button>
                  </div>
                ))}
              <p className="muted x-account-note">
                Accounts share chat history. Scheduled posts stay with the account
                you chose. Configure your local voice, project, bio, and topics in
                Profile (or optionally connect Orbit X).
              </p>
            </div>
          ) : (
            <>
              {!editing && (
                <div className="x-line my-3">
                  <button
                    aria-pressed={!orbit && !profileOpen}
                    onClick={() => {
                      choose(null);
                      notify("");
                      past(false);
                    }}
                  >
                    Spruce
                  </button>
                  <button
                    aria-pressed={profileOpen}
                    onClick={() => {
                      choose("profile");
                      notify("");
                    }}
                  >
                    Profile
                  </button>
                  <button
                    aria-pressed={orbit}
                    onClick={() => {
                      choose("orbit");
                      notify("");
                    }}
                  >
                    Orbit X · Paid
                  </button>
                  {orbit && (
                    <button className="modal-button primary ml-auto" onClick={() => start()}>
                      <Plus size={14} />
                      New post
                    </button>
                  )}
                </div>
              )}
              {((!editing && !orbit && !profileOpen) || (editing && source === "local")) && (
                <div className="x-line muted my-3">
                  {account ? (
                    <>
                      <strong className="flex-1">
                        @{account.username} ·{" "}
                        {account.cloud ? "Spruce sign-in" : "Local sign-in"}
                      </strong>
                      {!editing && (
                        <button
                          className="accent"
                          onClick={() => navigateAccounts(true)}
                        >
                          Manage accounts <ChevronRight size={14} />
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="flex-1">
                        Connect your account to publish.
                      </span>
                      <button
                        className="accent"
                        onClick={() => {
                          configure(true);
                          report("");
                        }}
                      >
                        Connect X <ChevronRight size={14} />
                      </button>
                    </>
                  )}
                </div>
              )}
              {editing ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!source || orbit || busy) return;
                    if (!due || due <= Date.now() || localTime(due) !== time) {
                      report("Choose a valid future time in " + zone + ".");
                      return;
                    }
                    void act("schedule", {
                      id: editing.id,
                      destination: source,
                      text: editing.text,
                      due,
                    });
                  }}
                >
                  <label>
                    Post text
                    <textarea
                      autoFocus
                      required
                      rows={6}
                      maxLength={5000}
                      value={editing.text}
                      placeholder="What would you like to share?"
                      onChange={(e) =>
                        edit({ ...editing, text: e.target.value })
                      }
                    />
                  </label>
                  <div className="muted text-right mb-3" aria-live="polite">
                    {stats.weightedLength} / 280
                  </div>
                  <label>
                    Publish at · {zone}
                    <input
                      required
                      type="datetime-local"
                      value={time}
                      min={localTime(Date.now())}
                      onChange={(e) => date(e.target.value)}
                    />
                  </label>
                  {!editing.id && (
                    <fieldset className="x-destination">
                      <legend>Where should this post be scheduled?</legend>
                      <div className="x-line">
                        <button
                          type="button"
                          aria-pressed={source === "local"}
                          onClick={() => {
                            choose("local");
                            report("");
                          }}
                        >
                          On this Mac
                        </button>
                        <button
                          type="button"
                          aria-pressed={orbit}
                          onClick={() => {
                            choose("orbit");
                            report("");
                          }}
                        >
                          Orbit X · Paid
                        </button>
                      </div>
                    </fieldset>
                  )}
                  {source === "local" && (
                    <p className="muted my-3">
                      Keep Spruce open and your Mac awake. Posts over 10 minutes
                      late are missed.{" "}
                      {account?.cloud
                        ? "The queue stays on this Mac. At publish time Spruce sends the post through its X cloud connection."
                        : ""}
                    </p>
                  )}
                  {source === "cloud" && (
                    <p className="muted my-3">
                      This existing post stays on Spruce’s cloud schedule.
                    </p>
                  )}
                  {orbit && (
                    <OrbitX
                      draft={{ text: editing.text, due, valid }}
                      onSelect={onOrbitSelect}
                      preferred={orbitHandle ?? account?.username}
                      lock={lock}
                      saved={saved}
                    />
                  )}
                  <div className="x-line justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        edit(null);
                        report("");
                        if (!orbit) choose(null);
                      }}
                    >
                      Back to queue
                    </button>
                    {source && !orbit && (
                      <button
                        type="submit"
                        className="modal-button primary"
                        disabled={!!data.cloudError || !account || !valid}
                      >
                        {busy
                          ? "Saving…"
                          : editing.id
                            ? "Save changes"
                            : "Schedule on this Mac"}
                      </button>
                    )}
                  </div>
                </form>
              ) : profileOpen ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (busy) return;
                    void act("saveProfile", { profile: profileDraft });
                  }}
                >
                  <p className="muted mb-3">
                    Stored locally on this Mac. The X expert uses this voice,
                    project, bio, topics, and local knowledge by default.
                  </p>
                  <label>
                    Voice & style
                    <textarea
                      rows={3}
                      maxLength={6000}
                      value={profileDraft.voice}
                      placeholder="Tone, cadence, writing rules, phrases to avoid..."
                      onChange={(e) => {
                        setProfileDirty(true);
                        setProfileDraft((p) => ({ ...p, voice: e.target.value }));
                      }}
                    />
                  </label>
                  <label>
                    Project
                    <textarea
                      rows={2}
                      maxLength={6000}
                      value={profileDraft.project}
                      placeholder="What you're building, product details, current milestones..."
                      onChange={(e) => {
                        setProfileDirty(true);
                        setProfileDraft((p) => ({ ...p, project: e.target.value }));
                      }}
                    />
                  </label>
                  <label>
                    Bio
                    <input
                      type="text"
                      maxLength={6000}
                      value={profileDraft.bio}
                      placeholder="Your X bio and positioning..."
                      onChange={(e) => {
                        setProfileDirty(true);
                        setProfileDraft((p) => ({ ...p, bio: e.target.value }));
                      }}
                    />
                  </label>
                  <label>
                    Topics
                    <input
                      type="text"
                      maxLength={6000}
                      value={profileDraft.topics}
                      placeholder="Core topics and niches you post about..."
                      onChange={(e) => {
                        setProfileDirty(true);
                        setProfileDraft((p) => ({ ...p, topics: e.target.value }));
                      }}
                    />
                  </label>
                  <label>
                    Local knowledge
                    <textarea
                      rows={3}
                      maxLength={6000}
                      value={profileDraft.knowledge}
                      placeholder="Proof points, numbers, lessons, or extra notes for drafts..."
                      onChange={(e) => {
                        setProfileDirty(true);
                        setProfileDraft((p) => ({ ...p, knowledge: e.target.value }));
                      }}
                    />
                  </label>
                  <div className="x-line justify-end mt-3">
                    <button
                      type="submit"
                      className="modal-button primary"
                      disabled={busy}
                    >
                      {busy ? "Saving…" : "Save local profile"}
                    </button>
                  </div>
                </form>
              ) : orbit ? (
                <OrbitX
                  onSelect={onOrbitSelect}
                  preferred={orbitHandle ?? account?.username}
                  lock={lock}
                  saved={saved}
                />
              ) : (
                <>
                  <div className="x-line border-b border-[var(--border)] pb-2">
                    <button aria-pressed={!history} onClick={() => past(false)}>
                      Queue · {upcoming.length}
                    </button>
                    <button aria-pressed={history} onClick={() => past(true)}>
                      Published · {published.length}
                    </button>
                    <button className="modal-button primary ml-auto" onClick={() => start()}>
                      <Plus size={14} />
                      New post
                    </button>
                  </div>
                  {!rows.length && (
                    <div className="text-center py-8">
                      <Clock3
                        size={25}
                        className="mx-auto mb-3 text-[var(--ink-muted)]"
                      />
                      <strong>
                        {history
                          ? "No published posts yet"
                          : "Your queue is empty"}
                      </strong>
                      {!history && (
                        <p className="muted mt-1">
                          Ask the X expert for a draft or write your own.
                        </p>
                      )}
                    </div>
                  )}
                  {rows.map((p, i) => {
                    const day = new Date(p.due).toDateString();
                    const editable = ["scheduled", "failed", "missed"].includes(
                      p.status,
                    );
                    return (
                      <div key={p.id}>
                        {(!i ||
                          day !== new Date(rows[i - 1].due).toDateString()) && (
                          <h4 className="font-semibold mt-4 mb-2">{day}</h4>
                        )}
                        <article className="x-card">
                          <div className="x-line">
                            <time>
                              {new Date(p.due).toLocaleTimeString([], {
                                hour: "numeric",
                                minute: "2-digit",
                              })}
                            </time>
                            <span className="muted">
                              @{p.username} ·{" "}
                              {p.cloud ? "Spruce cloud" : "This Mac"}
                            </span>
                            <span className="x-status" data-status={p.status}>
                              {p.status}
                            </span>
                          </div>
                          <XPostText text={p.text} />
                          {p.error && <p className="muted">{p.error}</p>}
                          {p.remote && (
                            <a
                              className="x-line text-[var(--accent-ink)]"
                              href={"https://x.com/i/status/" + p.remote}
                              target="_blank"
                              rel="noreferrer"
                            >
                              View on X <ExternalLink size={13} />
                            </a>
                          )}
                          {editable && (
                            <div className="x-line x-post-actions justify-end">
                              <button
                                onClick={() =>
                                  confirm === p.id
                                    ? act("cancel", { id: p.id })
                                    : ask(p.id)
                                }
                              >
                                {confirm === p.id
                                  ? "Confirm removal"
                                  : p.status === "scheduled"
                                    ? "Cancel post"
                                    : "Dismiss"}
                              </button>
                              <button
                                className="accent"
                                disabled={p.account !== account?.id}
                                onClick={() => start(p)}
                              >
                                {p.status === "scheduled"
                                  ? "Edit"
                                  : "Reschedule"}
                              </button>
                            </div>
                          )}
                        </article>
                      </div>
                    );
                  })}
                  <p className="muted mt-2">All times in {zone}</p>
                </>
              )}
            </>
          )}
        </fieldset>
      )}
      {error && (
        <p className="mt-3" role="alert">
          {error}
        </p>
      )}
      {manage && account && !connecting && (
        <div className="modal-footer">
          <button
            className="modal-button"
            disabled={busy}
            onClick={() => {
              ask("");
              report("");
              notify("");
              configure(true);
            }}
          >
            <Plus size={15} />
            Add account
          </button>
          <button className="modal-button primary ml-auto" disabled={busy} onClick={close}>
            Done
          </button>
        </div>
      )}
    </dialog>
  );
}
