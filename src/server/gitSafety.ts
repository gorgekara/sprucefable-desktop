import fs from "node:fs";
import path from "node:path";
import type { Project, Thread } from "../shared/types.js";

export function requireDirectory(folder: string): string {
  if (!folder || !fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Workspace unavailable at ${folder}. Reconnect the folder before continuing.`);
  }
  return fs.realpathSync(folder);
}

function findRoot(cwd: string): string {
  let cursor = cwd;
  while (!fs.existsSync(path.join(cursor, ".git"))) {
    const parent = path.dirname(cursor);
    if (cursor === parent) return cwd;
    cursor = parent;
  }
  return cursor;
}

function gitDirectory(root: string) {
  const dotGit = path.join(root, ".git");
  if (fs.lstatSync(dotGit).isDirectory()) return dotGit;
  const pointer = fs.readFileSync(dotGit, "utf8").trim();
  if (!pointer.startsWith("gitdir: ")) throw new Error("Invalid .git link.");
  return fs.realpathSync(path.resolve(root, pointer.slice(8)));
}

function commonDirectory(dir: string) {
  const file = path.join(dir, "commondir");
  return fs.existsSync(file) ? fs.realpathSync(path.resolve(dir, fs.readFileSync(file, "utf8").trim())) : dir;
}

type Workspace = Pick<Thread, "worktreePath" | "worktreeBranch" | "worktreeProjectPath">;

// Git worktrees have a separate HEAD and index, plus a shared object store.
// Check both links before trusting a directory that may have been replaced.
export function resolveThreadWorkspace(
  thread: Workspace,
  project: Pick<Project, "path">,
  movedFrom?: string
): string {
  if (!thread.worktreePath && !thread.worktreeBranch) return requireDirectory(project.path);
  try {
    const cwd = requireDirectory(thread.worktreePath ?? "");
    const source = requireDirectory(thread.worktreeProjectPath ?? project.path);
    const root = findRoot(cwd);
    const origin = findRoot(source);
    const dir = gitDirectory(root);
    const common = commonDirectory(gitDirectory(origin));
    const link = fs.readFileSync(path.join(dir, "gitdir"), "utf8").trim();
    const head = fs.readFileSync(path.join(dir, "HEAD"), "utf8").trim();
    const registered = path.resolve(dir, link);
    const matchesOriginal =
      movedFrom &&
      !fs.existsSync(registered) &&
      path.resolve(movedFrom) === path.join(path.dirname(registered), path.relative(origin, source));
    if (
      !thread.worktreeBranch ||
      head !== `ref: refs/heads/${thread.worktreeBranch}` ||
      origin === root ||
      commonDirectory(dir) !== common ||
      (!matchesOriginal && fs.realpathSync(registered) !== path.join(root, ".git")) ||
      path.relative(origin, source) !== path.relative(root, cwd)
    ) {
      throw new Error("Wrong worktree, project subfolder or branch.");
    }
    return cwd;
  } catch {
    throw new Error(
      `Expected worktree ${thread.worktreeBranch ?? ""} is unavailable at ${thread.worktreePath}. Open the branch menu to locate or recreate it, or cancel.`
    );
  }
}

// Locks cover every subfolder of a checkout, across all threads in this server.
// Reject concurrent writes so an old confirmation cannot run later against new data.
class CheckoutBusyError extends Error {}
const held = new Set<string>();
const waitingTurns = new Set<() => void>();
export function acquireCheckout(...folders: string[]): () => void {
  const roots = new Set(folders.map((folder) => findRoot(requireDirectory(folder))));
  for (const root of roots) {
    if (held.has(root))
      throw new CheckoutBusyError("This checkout is busy in another operation. Wait for it to finish and try again.");
  }
  for (const root of roots) held.add(root);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const root of roots) held.delete(root);
    for (const retry of waitingTurns) retry();
  };
}

// Only conversational turns can wait. Confirmed Git actions must still fail fast.
// Retry in insertion order, claiming all roots together or none of them.
export function acquireTurnCheckout(
  folders: string[],
  signal: AbortSignal,
  onWaiting: () => void
): Promise<() => void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      waitingTurns.delete(attempt);
      signal.removeEventListener("abort", cancel);
    };
    const cancel = () => {
      cleanup();
      reject(signal.reason);
    };
    const attempt = () => {
      try {
        signal.throwIfAborted();
        const release = acquireCheckout(...folders);
        cleanup();
        resolve(release);
      } catch (error) {
        if (!(error instanceof CheckoutBusyError)) {
          cleanup();
          reject(error);
          return;
        }
        if (waitingTurns.has(attempt)) return;
        onWaiting();
        if (signal.aborted) return cancel();
        signal.addEventListener("abort", cancel, { once: true });
        waitingTurns.add(attempt);
      }
    };
    attempt();
  });
}

export async function withCheckout<T>(folder: string, action: () => Promise<T>): Promise<T> {
  const release = acquireCheckout(folder);
  try {
    return await action();
  } finally {
    release();
  }
}
