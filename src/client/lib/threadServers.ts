import type { Message, RunningServerItem } from "@shared/types";

// Discovery is project-wide. A server's source may refer to another thread's
// last refresh, so only use evidence from the conversation being displayed.
export function threadServers(
  servers: RunningServerItem[], threadId: string | undefined, messages: Message[],
): RunningServerItem[] {
  if (!threadId || !servers.length) return [];
  const ports = new Set<number>();
  function scan(text?: string | null, command = false) {
    if (!text) return;
    for (const match of text.matchAll(/(?:\blocalhost|\b127\.0\.0\.1|\b0\.0\.0\.0|\[::1\]):(\d{2,5})\b/gi)) {
      ports.add(Number(match[1]));
    }
    if (command) {
      for (const match of text.matchAll(/\b(?:python[\d.]*\s+-m\s+http\.server\s+|(?:vite|next dev|npm run dev|pnpm dev)\b[^\n;&|]*?\s--port[= ])(\d{2,5})\b/gi)) {
        ports.add(Number(match[1]));
      }
    }
  }
  for (const message of messages.slice(-24)) {
    if (message.threadId !== threadId || message.role === "system") continue;
    scan(message.content);
    for (const tool of message.toolCalls ?? []) {
      scan(tool.title, true);
      scan(tool.outputText);
      if (typeof tool.rawOutput === "string") scan(tool.rawOutput);
    }
  }
  return servers.filter(server => server.isWebApp && ports.has(server.port));
}
