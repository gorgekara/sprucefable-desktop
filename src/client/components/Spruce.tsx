import { orbit } from "./OrbitX";
import { scheduleDrafts, scheduleIntent, wantsOrbitSchedule } from "../lib/scheduleDrafts";
import { ModalHeader } from "./ModalHeader";
import { OrbitVoiceCard } from "./OrbitVoiceCard";
import { OrbitTimeline } from "./OrbitTimeline";
import type { Post } from "@shared/spruce";
import { scheduleDestination, voiceCommand } from "@shared/orbitX";
import { XPreview } from "./XPreview";
import { CalendarClock, ChevronDown } from "lucide-react";
import { lazy, Suspense } from "react";
import { isPostNow, xProposal, xReplyParts, type XSchedule } from "@shared/xSchedule";
import type { XDraft } from "./XSchedule";
import "./xSchedule.css";
const XSchedulePanel = lazy(() =>
  import("./XSchedule").then((module) => ({ default: module.XSchedulePanel })),
);
import { ReactionControls, EmojiPicker } from "./SpruceReactions";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUp,
  SlidersHorizontal,
  Paperclip,
  Smile,
  Hash,
  PanelLeftOpen,
  Plus,
  Store,
  UserPlus,
  Check,
  Search,
} from "lucide-react";
import { StagedFile, SentFile } from "./SpruceFiles";
import {
  spruceFileLimit,
  spruceFileBytes,
  spruceExtensions,
} from "@shared/spruce";
import type { ProviderStatus } from "@shared/types";
import { SpruceModelsDialog, modelName } from "./SpruceModelsDialog";
import type { Workspace } from "@shared/spruce";
import { apiRequest } from "../lib/api";
import { tryAutoReplaceCompletedShortcode } from "../lib/emojiShortcodes";
import { MarkdownContent } from "../lib/markdown";
import { ExpertCharacter } from "./ExpertCharacter";
import "./spruce.css";

export function Spruce({
  providers,
  nav,
  expand,
}: {
  providers: ProviderStatus[];
  nav: HTMLDivElement | null;
  expand: () => void;
}) {
  const [id, select] = useState(
    () => localStorage.getItem("spruce-room") || "dm:project-manager",
  );
  const [state, set] = useState<Workspace & { loaded: string }>();
  const [schedule, setSchedule] = useState<
    XDraft | "accounts" | "orbit" | null | undefined
  >(undefined);
  const [timelineHandle, chooseTimelineHandle] = useState<string>();
  const [exchanges, setExchanges] = useState<{
    after: number;
    question: Post;
    answer: Post & { card: "timeline" | "voice" | "receipt"; handle?: string };
  }[]>([]);
  const [pickerPost, setPickerPost] = useState<number | "compose" | null>(null);
  const [version, refresh] = useState(0);
  const [error, report] = useState("");
  const [busy, lock] = useState(false);
  const [publishing, setPublishing] = useState<number>();
  const [mode, modal] = useState<
    "models" | "store" | "create" | "invite" | null
  >(null);
  const [query, search] = useState("");
  const [name, rename] = useState("");
  const [members, pick] = useState<string[]>([]);
  const [drafts, edit] = useState<Record<string, string>>({});
  const picker = useRef<HTMLInputElement>(null);
  const [attachments, stage] = useState<Record<string, File[]>>({});
  const [dragging, drag] = useState(false);

  function add(list: FileList) {
    if (busy || !list.length || !room) return;
    const next = [...files, ...Array.from(list)];
    if (next.length > spruceFileLimit)
      return report("Attach up to four files per message.");
    for (const f of next) {
      if (!f.size || f.size > spruceFileBytes)
        return report(f.name + " must be nonempty and no larger than 8 MB.");
      if (
        !spruceExtensions.includes(f.name.split(".").pop()?.toLowerCase() ?? "")
      )
        return report(
          "Unsupported format. Choose a PNG, JPEG, WebP, GIF, PDF or text file.",
        );
    }
    report("");
    stage((old) => ({ ...old, [id]: next }));
    input.current?.focus();
  }
  const dialog = useRef<HTMLDialogElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const rooms = state?.rooms ?? [],
    experts = state?.experts ?? [];
  const room = rooms.find((r) => r.id === id);
  const channel = id.startsWith("channel:");
  const who = (slug: string) => experts.find((e) => e.slug === slug);
  const label = (s: string) => who(s)?.name ?? s;
  const title = channel ? room?.name : label(id.slice(3));
  const avatar = (slug: string, size = 24, working = false) => (
    <ExpertCharacter
      key={slug}
      mood={working ? "working" : "idle"}
      title={label(slug)}
      slug={slug}
      color={who(slug)?.color}
      avatar={who(slug)?.avatar}
      size={size}
    />
  );
  const isX = id === "dm:x-growth";
  const files = attachments[id] ?? [];
  const draft = drafts[id] ?? "";
  function updateDraft(value: string, caret?: number) {
    edit((old) => ({ ...old, [id]: value }));
    if (caret !== undefined) {
      const area = input.current;
      requestAnimationFrame(() => {
        if (area && area === input.current && area.value === value) {
          area.focus();
          area.setSelectionRange(caret, caret);
        }
      });
    }
  }
  function insertEmoji(emoji: string) {
    const area = input.current;
    if (!area) return;
    const start = area.selectionStart;
    const value =
      draft.slice(0, start) + emoji + draft.slice(area.selectionEnd);
    setPickerPost(null);
    if (value.length > area.maxLength) {
      report("Shorten your message before inserting an emoji.");
      return;
    }
    updateDraft(value, start + emoji.length);
  }
  useLayoutEffect(() => {
    const area = input.current;
    if (!area) return;
    area.style.height = "auto";
    area.style.height = Math.min(180, area.scrollHeight) + "px";
  }, [draft, id, room?.id]);
  const savedPosts = room && state?.loaded === id ? state.posts : [];
  // Keep private Orbit lookups out of model context and persisted chat history.
  useEffect(() => {
    if (!isX) setExchanges([]);
  }, [isX]);
  const posts: (Post & { card?: "timeline" | "voice" | "receipt"; handle?: string })[] = [...savedPosts];
  if (isX && state?.loaded === id) {
    for (const turn of exchanges.slice().reverse()) {
      const index = savedPosts.findIndex(p => p.id === turn.after);
      posts.splice(index + 1, 0, turn.question, turn.answer);
    }
  }
  useEffect(() => {
    let stale = false,
      timer: number | undefined;
    let retries = 0;
    async function load() {
      try {
        const data = await apiRequest<Workspace>(
          "/api/spruce?room=" + encodeURIComponent(id),
        );
        if (stale) return;
        if (retries) report("");
        retries = 0;
        set({ ...data, loaded: id });
        if (data.rooms.length && !data.rooms.some((r) => r.id === id))
          select(data.rooms[0].id);
        else localStorage.setItem("spruce-room", id);
        if (data.rooms.some((r) => r.typing))
          timer = window.setTimeout(load, 1250);
      } catch (e) {
        if (stale) return;
        report(
          e instanceof Error && e.message === "API route not found."
            ? "The running server needs an update. Restart the local server to load Spruce."
            : "Couldn’t load Spruce. Check the local server connection.",
        );
        if (++retries <= 5) timer = window.setTimeout(load, retries * 1500);
      }
    }
    void load();
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [id, version]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [
    id,
    posts.length,
    room?.typing,
  ]);
  useEffect(() => {
    if (mode) dialog.current?.showModal();
  }, [mode]);
  function open(next: typeof mode, initial: string[] = []) {
    search("");
    rename("");
    pick(initial);
    report("");
    modal(next);
  }
  async function act(action: string, args: Record<string, unknown> = {}) {
    if (busy) return;
    lock(true);
    if (
      (action === "postNow" || action === "send") &&
      typeof args.postId === "number"
    )
      setPublishing(args.postId);
    report("");
    try {
      const form = action === "send" && files.length ? new FormData() : null;
      if (form) {
        form.append("action", action);
        form.append("id", id);
        form.append("text", draft);
        if (isX && timelineHandle) form.append("orbitHandle", timelineHandle);
        files.forEach((file) => form.append("files", file));
      }
      const result = await apiRequest<{ id?: string }>("/api/spruce", {
        method: "POST",
        body: form ?? JSON.stringify({ action, id, ...args }),
      });
      if (action === "send") {
        stage((old) => ({ ...old, [id]: [] }));
        edit((old) => (old[id] === draft ? { ...old, [id]: "" } : old));
        input.current?.focus();
      } else if (action !== "show" && action !== "reaction") {
        modal(null);
        if (result.id) select(result.id);
      }
      refresh((v) => v + 1);
    } catch (e) {
      report(String(e));
    } finally {
      setPublishing(undefined);
      lock(false);
    }
  }
  const reactTo = (postId: number, emoji: string, active: boolean) => {
    setPickerPost(null);
    void act("reaction", { postId, emoji, active });
  };
  const reactionTarget = posts.find((p) => p.id === pickerPost);
  const send = () => {
    if ((!draft.trim() && !files.length) || room?.typing || busy) return;
    const intent = isX && scheduleIntent(draft);
    if (intent) {
      if (files.length) return report("Remove attachments to schedule the displayed text drafts.");
      const target = savedPosts.at(-1);
      const handle = timelineHandle ?? state?.xAccount?.username;
      const time = Date.now();
      updateDraft("");
      report("");
      lock(true);
      setExchanges(previous => [...previous, {
        after: target?.id ?? 0,
        question: { id: -2 * previous.length - 1, author: null, content: draft, time, invite: null },
        answer: { id: -2 * previous.length - 2, author: "x-growth", content: "Checking drafts and schedules…", time, invite: null, card: "receipt" },
      }]);
      const preferOrbit = wantsOrbitSchedule(draft);
      void scheduleDrafts(
        intent,
        target,
        handle,
        {
          spruce: () => apiRequest<XSchedule>("/api/spruce/x"),
          saveLocal: (accountId, post) =>
            apiRequest<XSchedule>("/api/spruce/x", {
              method: "POST",
              body: JSON.stringify({
                action: "schedule",
                accountId,
                destination: "local",
                text: post.text,
                due: post.due,
              }),
            }),
          list: (handle) => orbit("list", { handle }),
          save: (handle, post) =>
            orbit("schedule", { handle, ...post, confirmed: true }),
        },
        { preferOrbit },
      ).catch(() => "I couldn’t check the schedules. Nothing was submitted. Check your X connections.")
        .then(content => setExchanges(previous => previous.map(turn =>
          turn.answer.card === "receipt" && turn.answer.time === time
            ? { ...turn, answer: { ...turn.answer, content } } : turn)))
        .finally(() => lock(false));
      return;
    }
    const destination = isX && !files.length &&
      (voiceCommand(draft) ? "voice" : scheduleDestination(draft, sessionStorage.getItem("spruce.x.lastQueue")));
    if (destination) {
      updateDraft("");
      if (destination !== "timeline" && destination !== "voice")
        return setSchedule(destination === "orbit" ? "orbit" : null);
      if (destination === "timeline") sessionStorage.setItem("spruce.x.lastQueue", "orbit");
      const time = Date.now();
      const after = savedPosts.at(-1)?.id ?? 0;
      const handle = destination === "voice" ? timelineHandle : timelineHandle ?? state?.xAccount?.username;
      setExchanges(previous => {
        const key = -2 * previous.length - 1;
        return [...previous, {
          after,
          question: { id: key, author: null, content: draft, time, invite: null },
          answer: { id: key - 1, author: "x-growth", content: "", time, invite: null, card: destination, handle },
        }];
      });
      input.current?.focus();
      return;
    }
    if (isX && isPostNow(draft)) {
      if (files.length)
        return report("Remove attachments to publish the text draft.");
      const target = posts.findLast(
        (p) => p.author === "x-growth" && xReplyParts(p.content).some(part => typeof part !== "string"),
      );
      if (!target) return report("Ask the X expert for a draft first.");
      if (!xProposal(target.content)) return report("Choose Review and schedule under the draft you want, or ask for a single draft to post now.");
      if (!state?.xAccount) return setSchedule("accounts");
      return void act("send", {
        text: draft,
        postId: target.id,
        accountId: state.xAccount.id,
      });
    }
    void act("send", { text: draft, orbitHandle: isX ? timelineHandle : undefined });
  };
  const warning = error && (
    <div role="alert" className="p-3 text-[var(--ink-secondary)]">
      {error}{" "}
      <button
        onClick={() => {
          report("");
          refresh((v) => v + 1);
        }}
      >
        Refresh
      </button>
    </div>
  );
  return (
    <main
      className="spruce flex-1 min-w-0 flex flex-col relative"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          if (room && !mode) drag(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          drag(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        drag(false);
        if (!mode) add(e.dataTransfer.files);
      }}
    >
      {dragging && (
        <div className="spruce-drop">Drop files to attach to {title}</div>
      )}
      {nav &&
        createPortal(
          <div className="spruce p-2">
            <h3>
              Channels{" "}
              <button
                aria-label="Create channel"
                onClick={() => open("create")}
              >
                <Plus size={16} />
              </button>
            </h3>
            {rooms
              .filter((r) => r.id.startsWith("channel:"))
              .map((r) => (
                <button
                  key={r.id}
                  aria-current={r.id === id}
                  onClick={() => select(r.id)}
                >
                  {r.typing ? avatar(r.typing, 20, true) : <Hash size={16} />}
                  <span className="truncate">{r.name}</span>
                  {r.typing && <TypingDots />}
                </button>
              ))}
            <button className="muted" onClick={() => open("create")}>
              <Plus size={16} /> New channel
            </button>
            <h3>Direct messages</h3>
            {!state &&
              (warning || (
                <p role="status" className="muted px-2 py-1">
                  Loading experts…
                </p>
              ))}
            {state && !experts.some((e) => e.visible) && (
              <p className="muted px-2 py-1">
                Add an expert from the store to start a chat.
              </p>
            )}
            {experts
              .filter((e) => e.visible)
              .map((e) => (
                <button
                  key={e.slug}
                  aria-current={id === "dm:" + e.slug}
                  onClick={() => select("dm:" + e.slug)}
                >
                  {avatar(e.slug, 24, room?.typing === e.slug)}
                  <span className="truncate">{e.name}</span>
                  {rooms.find((r) => r.id === "dm:" + e.slug)?.typing && (
                    <TypingDots />
                  )}
                </button>
              ))}
            <button
              disabled={!state}
              className="muted"
              onClick={() => open("store")}
            >
              <Store size={16} /> Expert store
            </button>
            <button
              disabled={!state}
              className="muted"
              onClick={() => open("models")}
            >
              <SlidersHorizontal size={16} /> Expert models
            </button>
          </div>,
          nav,
        )}
      <header className="flex items-center gap-2 px-4 py-2 border-b border-[var(--border)]">
        {!nav && (
          <button aria-label="Show sidebar" onClick={expand}>
            <PanelLeftOpen size={17} />
          </button>
        )}
        {room ? (
          <>
            <div className="spruce-cast" key={id}>
              {(channel ? room.members.slice(0, 3) : room.members).map(
                (slug) => (
                  <span
                    key={slug}
                    className={room.typing === slug ? "speaking" : ""}
                  >
                    {avatar(slug, channel ? 24 : 30, room.typing === slug)}
                  </span>
                ),
              )}
              {room.typing &&
                !room.members.slice(0, 3).includes(room.typing) && (
                  <span className="speaking">
                    {avatar(room.typing, 28, true)}
                  </span>
                )}
            </div>
            <div className="flex-1 min-w-0">
              <strong className="block truncate text-[13px]">
                {channel ? "# " : ""}
                {title}
              </strong>
              {room.members.includes("x-growth") && state?.loaded === id ? (
                <button
                  className="x-account-trigger"
                  aria-haspopup="dialog"
                  title="Manage X accounts"
                  onClick={() => setSchedule("accounts")}
                >
                  <span className="truncate">
                    {state.xAccount
                      ? "@" + state.xAccount.username
                      : "Connect X"}
                  </span>
                  <ChevronDown size={13} className="shrink-0" />
                </button>
              ) : (
                <div
                  className="muted truncate"
                  title={room.members.map((s) => "@" + s).join(", ")}
                >
                  {channel
                    ? room.members.map(label).join(", ")
                    : who(room.members[0])?.field}
                </div>
              )}
            </div>

            <button
              aria-label={channel ? "Invite" : "Start channel"}
              onClick={() =>
                channel ? open("invite") : open("create", room.members)
              }
            >
              <UserPlus size={16} />
              <span className="hidden md:inline">
                {channel ? "Invite" : "Start channel"}
              </span>
            </button>
          </>
        ) : state ? (
          <button onClick={() => open("store")}>Expert store</button>
        ) : (
          <strong>Spruce</strong>
        )}
      </header>
      {id === "dm:x-growth" && schedule === undefined && (
        <NextPosts open={() => setSchedule(null)} />
      )}
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-5" ref={log}>
        <div className="max-w-[680px] mx-auto" role="log">
          {room && !posts.length && state?.loaded === id && (
            <div className="pt-4 pb-2">
              <div
                className="spruce-welcome flex flex-wrap gap-3"
                key={room.id}
              >
                {room.members.map((s, index) => (
                  <span
                    key={s}
                    style={{ animationDelay: Math.min(index, 6) * 90 + "ms" }}
                  >
                    {avatar(s, channel ? 42 : 52)}
                  </span>
                ))}
              </div>
              <h2 className="text-xl font-semibold mt-4 mb-2">
                {channel ? "# " : ""}
                {title}
              </h2>
              <p className="muted">
                {channel
                  ? "Ask everyone or select a member below to mention them."
                  : "Start a direct conversation. History stays in this chat when you hide it."}
              </p>
            </div>
          )}
          {posts.map((p, i) => {
            const parts = p.author === "x-growth" ? xReplyParts(p.content) : [p.content];
            const draftCount = parts.filter(part => typeof part !== "string").length;
            const single = draftCount === 1;
            const date = new Date(p.time);
            const day = date.toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
              year: "numeric",
            });
            return (
              <div key={p.id}>
                {(!i ||
                  date.toDateString() !==
                    new Date(posts[i - 1].time).toDateString()) && (
                  <div className="spruce-day muted">{day}</div>
                )}
                <article
                  className={
                    p.author === null ? "spruce-own" : "flex items-start gap-2"
                  }
                >
                  {p.author ? (
                    <span
                      className={
                        i === posts.length - 1
                          ? "spruce-latest"
                          : "spruce-history"
                      }
                    >
                      {avatar(p.author, 26)}
                    </span>
                  ) : null}
                  <div className="min-w-0 flex-1 break-words">
                    {p.author !== null && (
                      <div className="mb-0.5">
                        <strong>{p.author ? label(p.author) : "Spruce"}</strong>
                        <time className="muted ml-2">
                          {date.toLocaleTimeString([], {
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </time>
                      </div>
                    )}
                    {p.card === "receipt" ? (
                      <p role="status">{p.content}</p>
                    ) : p.card === "voice" ? (
                      <OrbitVoiceCard
                        initialHandle={p.handle}
                        select={chooseTimelineHandle}
                        connect={() => setSchedule("orbit")}
                      />
                    ) : p.card === "timeline" ? (
                      <OrbitTimeline
                        initialHandle={p.handle}
                        open={handle => {
                          chooseTimelineHandle(handle);
                          setSchedule("orbit");
                        }}
                      />
                    ) : p.author ? (
                      <div className="spruce-copy">
                        {parts.map((proposal, index) => typeof proposal === "string" ? (
                          <MarkdownContent key={index} content={proposal} />
                        ) : "invalid" in proposal ? (
                          <p key={index} className="muted">Incomplete X draft. Ask Orbit to regenerate it.</p>
                        ) : (
                          <XPreview key={index} draft={proposal} username={state?.xAccount?.username ?? (isX ? timelineHandle : undefined)}
                            published={single && !!p.publishedUrl}>
                            <div className="x-line x-post-actions">
                              {single && (p.publishedUrl ? (
                                <a
                                  className="accent underline"
                                  href={p.publishedUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  View on X ↗
                                </a>
                              ) : (
                                <button
                                  className="primary"
                                  disabled={busy || !!room?.typing}
                                  onClick={() =>
                                    state?.xAccount
                                      ? void act("postNow", {
                                          postId: p.id,
                                          accountId: state.xAccount.id,
                                        })
                                      : setSchedule("accounts")
                                  }
                                >
                                  {publishing === p.id
                                    ? "Posting…"
                                    : state?.xAccount
                                      ? "Post now · @" + state.xAccount.username
                                      : "Connect X to post"}
                                </button>
                              ))}
                              <button
                                className="accent"
                                disabled={busy}
                                onClick={() => setSchedule(proposal)}
                              >
                                <CalendarClock size={13} />
                                Review and schedule
                              </button>
                            </div>
                          </XPreview>
                        ))}
                        {isX && draftCount > 0 && p.id === savedPosts.at(-1)?.id && !p.publishedUrl &&
                          parts.every(part => typeof part === "string" || ("due" in part && part.due !== undefined)) && (
                            <p className="x-schedule-hint muted">
                              Type “{single ? "schedule it" : "schedule the rest"}” to queue {single ? "this draft" : "unscheduled drafts"} on this Mac at the suggested {single ? "time" : "times"} (or add “on Orbit X”).
                            </p>
                          )}
                      </div>
                    ) : (
                      p.content && (
                        <div
                          title={date.toLocaleString()}
                          className="message-bubble max-w-full px-4 py-2.5 rounded-xl bg-[var(--bg-surface)] text-[14.5px] leading-snug whitespace-pre-wrap break-words"
                        >
                          {p.content}
                        </div>
                      )
                    )}
                    {!!p.files?.length && (
                      <div className="spruce-files">
                        {p.files.map((f) => (
                          <SentFile file={f} room={id} key={f.id} />
                        ))}
                      </div>
                    )}
                    {p.invite && room && !room.members.includes(p.invite) && (
                      <button
                        className="accent"
                        onClick={() =>
                          channel
                            ? open("invite", [p.invite!])
                            : open("create", [...room.members, p.invite!])
                        }
                      >
                        {channel ? "Invite" : "Create channel with"}{" "}
                        {label(p.invite)}
                      </button>
                    )}
                    {p.id > 0 && <div className="spruce-actions">
                      <ReactionControls
                        post={p}
                        disabled={busy}
                        reactTo={reactTo}
                        open={() => setPickerPost(p.id)}
                      />
                      {p.author === "x-growth" &&
                        draftCount === 0 &&
                        !/^(Posted on X|X rejected|Delivery unconfirmed)/.test(
                          p.content,
                        ) && (
                          <button
                            className="muted"
                            onClick={() => setSchedule({ text: p.content })}
                          >
                            <CalendarClock size={13} />
                            Schedule on X
                          </button>
                        )}
                    </div>}
                  </div>
                </article>
              </div>
            );
          })}
          {room?.typing && (
            <div
              key={room.typing}
              role="status"
              className="spruce-typing flex gap-2 items-center muted"
            >
              {avatar(room.typing, 34, true)} <TypingDots />{" "}
              {label(room.typing)} is typing
            </div>
          )}
        </div>
      </div>
      {publishing !== undefined && (
        <div role="status" className="muted px-5 py-2">
          Publishing on X…
        </div>
      )}
      {!mode && (state || !nav) && warning}
      {room && (
        <div className="w-full max-w-[712px] mx-auto px-4 pb-3 pt-1.5">
          {channel && (
            <div className="flex flex-wrap mb-1">
              {room.members.map((s) => (
                <button
                  className="muted"
                  key={s}
                  onClick={() => {
                    edit({ ...drafts, [id]: draft + " @" + s + " " });
                    input.current?.focus();
                  }}
                >
                  @{s}
                </button>
              ))}
            </div>
          )}
          <div className="composer-shell rounded-xl relative">
            {!!files.length && (
              <div className="spruce-files">
                {files.map((file, i) => (
                  <StagedFile
                    key={file.name + file.lastModified + i}
                    file={file}
                    disabled={busy}
                    remove={() => {
                      stage((old) => ({
                        ...old,
                        [id]: files.filter((_, j) => i !== j),
                      }));
                      report("");
                    }}
                  />
                ))}
              </div>
            )}
            <textarea
              ref={input}
              onPaste={(e) => {
                if (e.clipboardData.files.length) {
                  e.preventDefault();
                  add(e.clipboardData.files);
                }
              }}
              aria-label="Message"
              rows={1}
              dir="auto"
              maxLength={16000}
              className="block w-full min-h-[42px] px-3.5 pt-2.5 pb-1 bg-transparent text-[14.5px] leading-snug text-[var(--ink)] placeholder:text-[var(--ink-muted)] resize-none focus:outline-none"
              placeholder={"Message " + (channel ? "#" : "") + title}
              value={draft}
              onChange={(e) => {
                const { value, selectionStart } = e.currentTarget;
                const replacement =
                  e.nativeEvent instanceof InputEvent &&
                  e.nativeEvent.isComposing
                    ? null
                    : tryAutoReplaceCompletedShortcode(value, selectionStart);
                updateDraft(
                  replacement?.nextValue ?? value,
                  replacement?.nextCursor,
                );
              }}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  e.keyCode !== 229 &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            <div className="spruce-tools flex items-center gap-1 px-2 pb-1.5">
              <input
                ref={picker}
                hidden
                type="file"
                multiple
                accept={spruceExtensions.map((s) => "." + s).join(",")}
                onChange={(e) => {
                  if (e.target.files) add(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                aria-label="Attach files"
                title="Attach images, PDFs or text · 4 files, 8 MB each"
                disabled={busy || files.length >= spruceFileLimit}
                onClick={() => picker.current?.click()}
              >
                <Paperclip size={13} />
              </button>
              <button
                aria-label="Insert emoji"
                title="Insert emoji"
                aria-haspopup="dialog"
                onClick={() => setPickerPost("compose")}
              >
                <Smile size={14} />
              </button>
              <button
                className="spruce-model-action"
                title="Configure expert models"
                aria-label="Configure expert models"
                onClick={() => open("models")}
              >
                <SlidersHorizontal size={13} className="shrink-0" />
                <span className="truncate">
                  {channel
                    ? "Models"
                    : modelName(
                        providers,
                        state?.models?.[room.members[0]] ||
                          state?.models?.$default,
                      )}
                </span>
              </button>
              <div className="flex-1" />{" "}
              <button
                aria-label="Send message"
                className="spruce-send"
                disabled={
                  busy || !!room.typing || (!draft.trim() && !files.length)
                }
                onClick={send}
              >
                <ArrowUp size={13} strokeWidth={2.25} />
              </button>
            </div>
            {!!files.length && (
              <div role="status" className="muted px-2 pt-1">
                {busy ? "Sending…" : files.length + " of 4 files · 8 MB each"}
              </div>
            )}
          </div>
        </div>
      )}
      {schedule !== undefined && (
        <Suspense fallback={<span role="status">Loading schedule…</span>}>
          <XSchedulePanel
            initialOrbitHandle={timelineHandle}
            onOrbitSelect={chooseTimelineHandle}
            orbitOpen={schedule === "orbit"}
            accountsOpen={schedule === "accounts"}
            draft={typeof schedule === "string" ? null : schedule}
            close={() => {
              setSchedule(undefined);
              refresh((v) => v + 1);
            }}
          />
        </Suspense>
      )}
      {(reactionTarget || pickerPost === "compose") && (
        <EmojiPicker
          post={reactionTarget}
          close={() => setPickerPost(null)}
          choose={(emoji) =>
            reactionTarget
              ? reactTo(
                  reactionTarget.id,
                  emoji,
                  !reactionTarget.reactions?.includes(emoji),
                )
              : insertEmoji(emoji)
          }
        />
      )}
      {mode === "models" && state && (
        <SpruceModelsDialog
          providers={providers}
          experts={experts}
          initial={state.models ?? {}}
          priority={room?.members ?? []}
          busy={busy}
          error={error}
          close={() => modal(null)}
          save={(models) => act("models", { models })}
        />
      )}
      {mode && mode !== "models" && (
        <dialog
          ref={dialog}
          className="studio-modal"
          aria-labelledby="spruce-experts-title"
          onCancel={(event) => {
            event.preventDefault();
            if (!busy) modal(null);
          }}
        >
          <ModalHeader
            id="spruce-experts-title"
            title={
              mode === "store"
                ? "Expert store"
                : mode === "invite"
                  ? "Invite an expert"
                  : "Create channel"
            }
            onClose={() => modal(null)}
            disabled={busy}
          />
          <p className="muted my-3">
            {mode === "store"
              ? "Show or hide direct messages. Hiding keeps your history."
              : mode === "create"
                ? "Choose at least two experts. Your direct messages stay separate."
                : "New members can read this channel’s history."}
          </p>
          {mode === "create" && (
            <input
              autoFocus
              maxLength={60}
              aria-label="Channel name"
              placeholder="Channel name"
              value={name}
              onChange={(e) => rename(e.target.value)}
            />
          )}
          <div className="relative">
            <Search size={15} className="absolute left-3 top-3" />
            <input
              style={{ paddingLeft: 34 }}
              aria-label="Search experts"
              placeholder="Search by name or specialty"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 gap-2 overflow-y-auto max-h-[42vh] py-0.5">
            {experts
              .filter(
                (e) =>
                  (mode !== "invite" || !room?.members.includes(e.slug)) &&
                  (e.name + " " + e.field + " " + e.slug)
                    .toLowerCase()
                    .includes(query.toLowerCase()),
              )
              .map((e) => {
                const checked =
                  mode === "store" ? e.visible : members.includes(e.slug);
                return (
                  <button
                    key={e.slug}
                    aria-pressed={checked}
                    disabled={busy}
                    onClick={() =>
                      mode === "store"
                        ? act("show", { slug: e.slug, visible: !checked })
                        : pick(
                            checked
                              ? members.filter((s) => s !== e.slug)
                              : mode === "invite"
                                ? [e.slug]
                                : [...members, e.slug],
                          )
                    }
                  >
                    {avatar(e.slug, 32)}
                    <span className="min-w-0 flex-1 text-left wrap-anywhere">
                      {e.name}
                      <small className="muted mt-0.5 block">{e.field}</small>
                    </span>
                    {mode === "store" ? (
                      checked ? (
                        "Hide"
                      ) : (
                        "Add"
                      )
                    ) : checked ? (
                      <Check size={17} />
                    ) : (
                      <Plus size={17} />
                    )}
                  </button>
                );
              })}
            <p className="only:block hidden muted p-3">No matching experts</p>
          </div>
          {warning}
          <footer className="modal-footer justify-end">
            <button
              className={mode === "store" ? "modal-button primary" : "modal-button"}
              disabled={busy}
              onClick={() => modal(null)}
            >
              {mode === "store" ? "Done" : "Cancel"}
            </button>
            {mode !== "store" && (
              <button
                className="modal-button primary"
                disabled={
                  busy ||
                  (mode === "create"
                    ? !name.trim() || members.length < 2
                    : !members.length || !!room?.typing)
                }
                onClick={() =>
                  mode === "create"
                    ? act("create", { name, members })
                    : act("invite", { slug: members[0] })
                }
              >
                {mode === "create"
                  ? "Create channel · " + members.length
                  : "Invite expert"}
              </button>
            )}
          </footer>
        </dialog>
      )}
    </main>
  );
}

function TypingDots() {
  return (
    <span className="spruce-dots" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

function NextPosts({ open }: { open: () => void }) {
  const [queue, update] = useState<XSchedule>();
  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    async function load() {
      try {
        const result = await apiRequest<XSchedule>("/api/spruce/x");
        if (active) update(result);
      } catch {
        /* Full schedule handles connection errors. */
      }
      if (active) timer = window.setTimeout(load, 20000);
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);
  const next =
    queue?.posts.filter(
      (p) => p.status === "scheduled" || p.status === "publishing",
    ) ?? [];
  const attention =
    queue?.posts.filter((p) =>
      ["missed", "uncertain", "failed"].includes(p.status),
    ).length ?? 0;
  if (!next.length && !attention) return null;
  return (
    <div className="px-4 py-2 border-b border-[var(--border)]">
      <button className="x-next" onClick={open}>
        <CalendarClock
          size={15}
          className="shrink-0 text-[var(--accent-ink)]"
        />
        <strong>{next.length} queued</strong>
        {next.length > 0 && (
          <>
            <time>
              {new Date(next[0].due).toLocaleString(undefined, {
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
              })}
            </time>
            <span className="truncate muted">{next[0].text}</span>
          </>
        )}
        {attention > 0 && <strong>{attention} need review</strong>}
      </button>
    </div>
  );
}
