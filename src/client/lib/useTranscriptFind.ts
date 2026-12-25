import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { Message } from "../../shared/types";
import { selectHits, transcriptHit, type TranscriptWindow } from "../../shared/transcriptSearch";
import { api } from "./api";

// Coalesce short prefixes and incremental typing. A complete pasted search,
// replacement, navigation or explicit retry can go straight to the server.
export function transcriptSearchDelay(previous: string, next: string) {
  if (previous === next) return 0;
  const incremental = previous && (next.startsWith(previous) || previous.startsWith(next));
  return next.length < 3 || incremental ? 65 : 0;
}

export function useTranscriptFind(
  threadId: string | undefined,
  messages: Message[],
  open: boolean,
  query: string,
  index: number,
  jump: { id: number; messageId: string } | null,
  feed: RefObject<HTMLDivElement | null>,
  nearEnd: RefObject<boolean>,
) {
  const previousNeedle = useRef("");
  const seenJump = useRef<number | null>(null);
  const [destination, setDestination] = useState<{ threadId: string; id: string } | null>(null);
  const [retry, setRetry] = useState(0);
  const [response, setResponse] = useState<{ key: string; data?: TranscriptWindow; error?: string }>();
  const saved = useRef<{ threadId: string; top: number; near: boolean } | null>(null);
  const needle = open ? query.trim().toLowerCase() : "";
  const around = !open && destination?.threadId === threadId ? destination?.id : undefined;
  const current = around && messages.some((m) => m.id === around);
  const remote = !!threadId && (around ? !current : !!needle && !!messages[0]?.historyBefore);
  const key = JSON.stringify([threadId, needle, index, around, retry]);

  useLayoutEffect(() => {
    setDestination(null);
    saved.current = null;
  }, [threadId]);
  useLayoutEffect(() => {
    if (open) setDestination(null);
  }, [open]);
  useEffect(() => {
    if (!jump || !threadId || !messages.length || jump.id === seenJump.current) return;
    seenJump.current = jump.id;
    setDestination({ threadId, id: jump.messageId });
  }, [jump, threadId, messages.length]);

  const local = useMemo(() => {
    if (remote || (!needle && !around)) return;
    if (around) return selectHits([{ id: around, excerpt: "" }], 0);
    return selectHits(
      messages.flatMap((m) => {
        const hit = transcriptHit(m, needle);
        return hit ? [hit] : [];
      }),
      index,
    );
  }, [remote, messages, needle, around, index]);

  useEffect(() => {
    if (!remote || !threadId) {
      previousNeedle.current = "";
      setResponse(undefined);
      return;
    }
    const controller = new AbortController();
    const delay = around || index ? 0 : transcriptSearchDelay(previousNeedle.current, needle);
    previousNeedle.current = needle;
    const search = async () => {
      try {
        const data = await api.findTranscript(threadId, needle, index, controller.signal, around);
        if (controller.signal.aborted) return;
        if (around && !data.target) throw new Error("This message is no longer available.");
        setResponse({ key, data });
      } catch (err) {
        if (!controller.signal.aborted)
          setResponse({ key, error: err instanceof Error ? err.message : "Search failed" });
      }
    };
    const timer = delay ? setTimeout(search, delay) : undefined;
    if (!delay) void search();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [remote, threadId, needle, index, key, around]);

  const result = remote && response?.key === key ? response : undefined;
  const matches = result?.data ?? local;
  const target = matches?.target;
  const hitRows = result?.data?.messages;
  const display = useMemo(() => {
    if (!hitRows?.length) return messages;
    const live = new Map(messages.map((m) => [m.id, m]));
    return hitRows.map((m) => live.get(m.id) ?? m);
  }, [hitRows, messages]);

  // Save the original position before replacing the live page with a window of context.
  useLayoutEffect(() => {
    const el = feed.current;
    if (!el || !threadId) return;
    if (open || around) {
      if (!saved.current) saved.current = { threadId, top: el.scrollTop, near: nearEnd.current };
      nearEnd.current = false;
    } else if (saved.current?.threadId === threadId) {
      el.scrollTop = saved.current.top;
      nearEnd.current = saved.current.near;
      saved.current = null;
    }
  }, [feed, nearEnd, open, around, threadId]);
  useLayoutEffect(() => {
    if (!target || !feed.current) return;
    const row = feed.current.querySelector<HTMLElement>('[data-message-id="' + CSS.escape(target) + '"]');
    if (row) {
      nearEnd.current = false;
      row.scrollIntoView({ behavior: "instant", block: "center" });
    }
  }, [target, index, feed, nearEnd, hitRows]);
  return {
    display,
    target,
    total: matches?.total ?? 0,
    hits: matches?.hits ?? [],
    selected: matches?.index ?? 0,
    busy: remote && !result,
    error: result?.error,
    retry: () => setRetry((n) => n + 1),
    browsing: !!around || open,
    linked: !!around,
    closeLink: () => setDestination(null),
  };
}
