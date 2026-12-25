import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Message } from "../../shared/types";

export type HistoryLoader = (before: string, all: boolean) => Promise<void>;

export function prependHistory(existing: Message[], earlier: Message[], before: string) {
  if (existing[0]?.id !== before) return existing;
  const { historyBefore: _, ...first } = existing[0];
  return [...earlier, first, ...existing.slice(1)];
}

// Reconnects refresh the newest page. Retain already loaded rows only when
// the server confirms the same boundary and the number of earlier rows.
export function refreshLatestPage(current: Message[], page: Message[]) {
  const boundary = page[0];
  if (!boundary?.historyBefore || current[0]?.threadId !== boundary.threadId) return page;
  const start = current.findIndex((m) => m.id === boundary.id);
  if (start <= 0 || start + (current[0].historyBefore ?? 0) !== boundary.historyBefore) return page;
  const { historyBefore: _, ...first } = boundary;
  const earlier = current.slice(0, start);
  if (page.some((m) => m.contextSummary)) {
    for (const [index, message] of earlier.entries()) {
      if (message.contextSummary) earlier[index] = { ...message, contextSummary: undefined };
    }
  }
  return [...earlier, first, ...page.slice(1)];
}

// Anchor by element instead of scrollHeight so streamed output below the viewport
// cannot move the line being read. Search requests intentionally jump afterwards.
export function useTranscriptHistory(
  first: Message | undefined,
  load: HistoryLoader | undefined,
  feed: RefObject<HTMLDivElement | null>,
  nearEnd: RefObject<boolean>,
  needsAll: boolean
) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const anchor = useRef<{ row: HTMLElement; top: number } | null>(null);
  const serial = useRef(0);
  const id = first?.id;
  const count = first?.historyBefore ?? 0;
  useLayoutEffect(() => {
    const saved = anchor.current;
    anchor.current = null;
    if (saved?.row.isConnected && feed.current) {
      feed.current.scrollTop += saved.row.getBoundingClientRect().top - saved.top;
    }
    serial.current++;
    setBusy(false);
    setError("");
  }, [id, feed]);
  const request = useCallback(
    async (all: boolean) => {
      if (!id || !count || !load || busy) return;
      const token = ++serial.current;
      const row = feed.current?.querySelector<HTMLElement>("[data-message-id]");
      if (row) anchor.current = { row, top: row.getBoundingClientRect().top };
      nearEnd.current = false;
      setBusy(true);
      setError("");
      try {
        await load(id, all);
      } catch (err) {
        if (token === serial.current) {
          anchor.current = null;
          setError(err instanceof Error ? err.message : "Couldn’t load history.");
        }
      } finally {
        if (token === serial.current) setBusy(false);
      }
    },
    [id, count, load, busy, feed, nearEnd]
  );
  useEffect(() => {
    if (needsAll && !error) void request(true);
  }, [needsAll, error, request]);
  return { count, busy, error, request };
}
