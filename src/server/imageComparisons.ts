import fs from "node:fs";
import path from "node:path";
import type { Message, Project, Thread } from "../shared/types.js";
import { assertInsideProjectRoot, isBlockedSensitivePath } from "./fsService.js";

// Recover older replies that announced a saved set but only named its folder.
// Keep inferred previews out of SQLite and future prompts.
export function withImageComparison(message: Message, project: Project, thread: Thread): Message {
  if (message.role !== "assistant" || message.status !== "done") return message;
  const prose = message.content.replace(/(?:```|~~~)[\s\S]*?(?:```|~~~)/g, "");
  if (/!\[|\.(?:png|jpe?g|webp|gif|avif|svg)\b/i.test(prose)) return message;
  const folder = prose.match(/\b(?:saved|stored|exported|written)\b[^\n`]{0,100}`([^`\n]{1,512}\/)`/i)?.[1];
  if (!folder || !/\b(?:icons?|images?|variants?|variations?|concepts?|mockups?|screenshots?|designs?)\b/i.test(prose)) return message;
  const roots = thread.worktreePath ? [thread.worktreePath] : [project.path, ...project.folders];
  for (const root of new Set(roots)) {
    if (!root) continue;
    try {
      const dir = assertInsideProjectRoot(root, folder);
      if (dir === fs.realpathSync(root) || isBlockedSensitivePath(dir)) continue;
      const entries = fs.opendirSync(dir);
      const names: string[] = [];
      try {
        for (let i = 0; i <= 128; i++) {
          const entry = entries.readSync();
          if (!entry) break;
          if (i === 128) return message;
          if (entry.isFile() && /^\d+[ ._-].*\.(?:png|jpe?g|webp|gif|avif|svg)$/i.test(entry.name)) names.push(entry.name);
        }
      } finally {
        entries.closeSync();
      }
      if (names.length < 2 || names.length > 12) continue;
      const previewImages = names.sort((a,b) => a.localeCompare(b, "en", { numeric: true })).map(name => ({
        name: name.replace(/\.[^.]+$/, "").replace(/^(\d+)[ ._-]+/, "$1. ").replace(/[-_]/g, " "),
        url: `/api/media/local?path=${encodeURIComponent(path.join(dir, name))}&projectId=${encodeURIComponent(project.id)}`,
      }));
      return { ...message, previewImages };
    } catch { /* Missing or inaccessible output folders leave the reply intact. */ }
  }
  return message;
}
