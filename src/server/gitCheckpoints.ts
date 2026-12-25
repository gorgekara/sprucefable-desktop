import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { RestoreHistoryEntry, RestorePreview, RestoreSelection } from "../shared/types.js";
import { requireDirectory, withCheckout } from "./gitSafety.js";

const run = promisify(execFile);
const digest = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const shaPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const refPrefix = "refs/sprucefable";
const objectEnv = () => ({
  ...process.env,
  GIT_LITERAL_PATHSPECS: "1",
  GIT_OPTIONAL_LOCKS: "0",
  GIT_AUTHOR_NAME: "SpruceFable Checkpoint",
  GIT_AUTHOR_EMAIL: "checkpoint@sprucefable.local",
  GIT_COMMITTER_NAME: "SpruceFable Checkpoint",
  GIT_COMMITTER_EMAIL: "checkpoint@sprucefable.local",
});

async function git(cwd: string, args: string[], index?: string) {
  const { stdout } = await run("git", args, {
    cwd,
    env: index ? { ...objectEnv(), GIT_INDEX_FILE: index } : objectEnv(),
    timeout: 20000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout.replace(/\n$/, "");
}

async function identify(folder: string) {
  const cwd = requireDirectory(folder);
  const [root, gitDir, revision, branch] = await Promise.all([
    git(cwd, ["rev-parse", "--show-toplevel"]),
    git(cwd, ["rev-parse", "--absolute-git-dir"]),
    git(cwd, ["rev-parse", "--verify", "HEAD"]),
    git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]),
  ]);
  const prefix = path.relative(fs.realpathSync(root), cwd).split(path.sep).join("/");
  const scope = digest(JSON.stringify([fs.realpathSync(gitDir), prefix, branch]));
  return { cwd, gitDir, prefix, scope, revision };
}
type Checkout = Awaited<ReturnType<typeof identify>>;
const historyPrefix = (ctx: Checkout, threadId: string) =>
  `${refPrefix}/restores/${ctx.scope}/${digest(threadId)}`;

async function withIndex<T>(action: (index: string) => Promise<T>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spruce-checkpoint-"));
  try {
    return await action(path.join(dir, "index"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function workingTree(ctx: Checkout) {
  return withIndex(async (index) => {
    const realIndex = path.join(ctx.gitDir, "index");
    if (fs.existsSync(realIndex)) fs.copyFileSync(realIndex, index);
    else await git(ctx.cwd, ["read-tree", "HEAD"], index);
    await git(ctx.cwd, ["add", "-A", "--", "."], index);
    return git(ctx.cwd, ["write-tree"], index);
  });
}

async function pin(ctx: Checkout, tree: string, prefix: string, paths?: string[]) {
  const details = { scope: ctx.scope, createdAt: new Date().toISOString(), paths, nonce: randomUUID() };
  const sha = await git(ctx.cwd, ["commit-tree", tree, "-p", ctx.revision, "-m", JSON.stringify(details)]);
  if (!shaPattern.test(sha)) throw new Error("Could not create Git checkpoint.");
  // A loose commit alone can be garbage collected even while a message still refers to it.
  await git(ctx.cwd, ["update-ref", `${prefix}/${sha}`, sha]);
  return sha;
}

export async function captureGitCheckpoint(cwd: string): Promise<string | null> {
  // Plain directories and repositories with no commit support chat without rewind.
  const ctx = await identify(cwd).catch(() => null);
  if (!ctx) return null;
  const sha = await workingTree(ctx)
    .then((tree) => pin(ctx, tree, `${refPrefix}/turns`))
    .catch(() => null);
  // An external checkout or commit during capture invalidates the pending turn.
  const current = await identify(cwd);
  if (current.scope !== ctx.scope || current.revision !== ctx.revision) {
    throw new Error(
      "Checkout or revision changed during checkpoint capture. Review the workspace and retry."
    );
  }
  return sha;
}

export async function listRestoreHistory(folder: string, threadId: string): Promise<RestoreHistoryEntry[]> {
  const ctx = await identify(folder);
  const rows = await git(ctx.cwd, [
    "for-each-ref",
    "--sort=-creatordate",
    "--format=%(objectname)%00%(subject)",
    historyPrefix(ctx, threadId),
  ]);
  return rows
    .split("\n")
    .filter(Boolean)
    .map((row) => {
      const [checkpointRef, subject] = row.split("\0");
      const { createdAt, paths } = JSON.parse(subject);
      return { checkpointRef, createdAt, paths };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// Reject directories, symlinks (including ancestors), metadata and pathspec tricks.
// An absent file is a valid state, recorded explicitly in the safety checkpoint.
function readFile(cwd: string, relative: string) {
  const parts = relative.split("/");
  if (parts.some((p) => !p || p === "." || p === ".." || /^\.(git|bldy)$/i.test(p) || p.includes("\\"))) {
    throw new Error("Invalid restore path.");
  }
  let file = cwd;
  for (const part of parts) {
    file = path.join(file, part);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) throw new Error(`Cannot restore through a symlink at ${relative}.`);
  }
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return { file, mode: 0, hash: null };
  if (!stat.isFile()) throw new Error(`Only regular files can be restored. Check ${relative}.`);
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(Math.min(65536, stat.size));
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    let count: number;
    while ((count = fs.readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, count));
  } finally {
    fs.closeSync(fd);
  }
  return { file, mode: stat.mode & 0o777, hash: hash.digest("hex") };
}

async function preview(ctx: Checkout, sha: string, threadId: string, undo: boolean) {
  if (!shaPattern.test(sha)) throw new Error("Invalid checkpoint.");
  const ref = `${undo ? historyPrefix(ctx, threadId) : refPrefix + "/turns"}/${sha}`;
  if ((await git(ctx.cwd, ["rev-parse", "--verify", ref]).catch(() => null)) !== sha) {
    throw new Error(
      "No verified snapshot is available for this checkout and thread. Older checkpoints without workspace information cannot be restored safely."
    );
  }
  const [parent, subject] = (await git(ctx.cwd, ["show", "-s", "--format=%P%n%s", sha])).split("\n");
  const meta = JSON.parse(subject);
  if (ctx.scope !== meta.scope || parent !== ctx.revision) {
    throw new Error(
      "The checkout or revision changed since this checkpoint. Return to the original branch and commit before restoring."
    );
  }
  const tree = await workingTree(ctx);
  const diffArgs = ["diff", "--relative", "--no-renames", "--name-only", "-z"];
  const [changed, staged, targets] = await Promise.all([
    git(ctx.cwd, [...diffArgs, sha, tree, "--", "."]),
    git(ctx.cwd, [...diffArgs, "--cached", "HEAD", "--", "."]),
    git(ctx.cwd, ["ls-tree", "-r", "-z", sha, "--", "."]),
  ]);
  const stagedSet = new Set(staged.split("\0"));
  const modes = new Map(
    targets
      .split("\0")
      .filter(Boolean)
      .map((row) => [row.slice(row.indexOf("\t") + 1), row.slice(0, 6)])
  );
  const files: RestorePreview["files"] = [];
  const states = new Map<string, ReturnType<typeof readFile>>();
  for (const relative of changed.split("\0").filter(Boolean)) {
    if (undo && !meta.paths.includes(relative)) continue;
    if (relative.split("/").some((p) => /^\.(git|bldy)$/i.test(p))) continue;
    const mode = modes.get(relative);
    if (mode && !["100644", "100755"].includes(mode)) continue;
    const current = readFile(ctx.cwd, relative);
    states.set(relative, current);
    files.push({
      path: relative,
      staged: stagedSet.has(relative),
      action: mode ? (current.hash ? "replace" : "create") : "remove",
    });
  }
  const index = path.join(ctx.gitDir, "index");
  const indexHash = fs.existsSync(index) ? digest(fs.readFileSync(index)) : null;
  const previewToken = digest(JSON.stringify([sha, threadId, ctx, indexHash, files, [...states]]));
  return {
    result: { checkout: ctx.cwd, revision: ctx.revision, previewToken, files },
    tree,
    states,
    modes,
    indexHash,
  };
}

export async function previewGitCheckpoint(
  folder: string,
  sha: string,
  threadId: string,
  undo = false
): Promise<RestorePreview> {
  return withCheckout(folder, async () => {
    const ctx = await identify(folder);
    const { result, tree } = await preview(ctx, sha, threadId, undo);
    // Bound both Git subprocesses and the amount of diff text sent to the renderer.
    await Promise.all(
      result.files.slice(0, 12).map(async (file) => {
        try {
          const { stdout } = await run(
            "git",
            [
              "diff",
              "--relative",
              "--no-renames",
              "--no-textconv",
              "--no-ext-diff",
              "--no-color",
              tree,
              sha,
              "--",
              file.path,
            ],
            { cwd: ctx.cwd, env: objectEnv(), maxBuffer: 128 * 1024, timeout: 5000 }
          );
          file.diff = stdout.length > 16000 ? stdout.slice(0, 16000) + "\n… Preview truncated" : stdout;
        } catch {
          // Large diffs are still listed by path and action.
        }
      })
    );
    return result;
  });
}

function objectPath(ctx: Checkout, relative: string) {
  return ctx.prefix ? `${ctx.prefix}/${relative}` : relative;
}

export async function restoreGitCheckpoint(
  folder: string,
  sha: string,
  threadId: string,
  selection: RestoreSelection,
  undo = false
): Promise<{ restored: true; safetyCheckpoint: string }> {
  return withCheckout(folder, async () => {
    if (
      !selection?.previewToken ||
      !Array.isArray(selection.paths) ||
      !selection.paths.length ||
      selection.paths.length > 100
    ) {
      throw new Error("Preview the checkpoint and select 1–100 files first.");
    }
    const ctx = await identify(folder);
    const { result, states, modes, indexHash } = await preview(ctx, sha, threadId, undo);
    if (selection.previewToken !== result.previewToken)
      throw new Error("Workspace changed. Review a fresh preview before restoring.");
    const paths = [...new Set(selection.paths)];
    if (paths.some((p) => !states.has(p))) throw new Error("Selection includes a file outside the preview.");
    const pending: Array<ReturnType<typeof readFile> & { relative: string; bytes: Buffer | null }> = [];
    let remaining = 64 * 1024 * 1024;
    for (const relative of paths) {
      const mode = modes.get(relative);
      const name = objectPath(ctx, relative);
      const args = undo
        ? ["cat-file", "blob", `${sha}:${name}`]
        : ["cat-file", "--filters", `--path=${name}`, `${sha}:${name}`];
      const bytes = mode
        ? (
            await run("git", args, {
              cwd: ctx.cwd,
              env: objectEnv(),
              encoding: "buffer",
              maxBuffer: remaining,
              timeout: 15000,
            })
          ).stdout
        : null;
      remaining -= bytes?.length ?? 0;
      pending.push({ relative, bytes, ...states.get(relative)! });
    }
    // Store exact pre-write bytes, bypassing Git clean/smudge filters. Keep a
    // path manifest so undo can remove just the files this restore created.
    const safetyCheckpoint = await withIndex(async (index) => {
      await git(ctx.cwd, ["read-tree", "--empty"], index);
      for (const item of pending) {
        if (!item.hash) continue;
        const blob = await git(ctx.cwd, ["hash-object", "-w", "--no-filters", "--", item.file]);
        const mode = item.mode & 0o111 ? "100755" : "100644";
        await git(
          ctx.cwd,
          ["update-index", "--add", "--cacheinfo", mode, blob, objectPath(ctx, item.relative)],
          index
        );
      }
      return pin(ctx, await git(ctx.cwd, ["write-tree"], index), historyPrefix(ctx, threadId), paths);
    });
    const latest = await identify(folder);
    const index = path.join(ctx.gitDir, "index");
    if (
      latest.scope !== ctx.scope ||
      latest.revision !== ctx.revision ||
      indexHash !== (fs.existsSync(index) ? digest(fs.readFileSync(index)) : null) ||
      pending.some((item) => {
        const now = readFile(ctx.cwd, item.relative);
        return now.hash !== item.hash || now.mode !== item.mode;
      })
    )
      throw new Error("Workspace changed during backup. Review the files again.");
    try {
      for (const item of pending) {
        if (item.bytes === null) {
          if (item.hash) fs.unlinkSync(item.file);
          continue;
        }
        fs.mkdirSync(path.dirname(item.file), { recursive: true });
        const temp = path.join(path.dirname(item.file), `.spruce-${randomUUID()}`);
        try {
          fs.writeFileSync(temp, item.bytes, { flag: "wx", mode: item.mode || 0o644 });
          const permissions = (item.mode || 0o644) & ~0o111;
          const execute = modes.get(item.relative) === "100755" ? (permissions & 0o444) >> 2 : 0;
          fs.chmodSync(temp, permissions | execute);
          fs.renameSync(temp, item.file);
        } finally {
          fs.rmSync(temp, { force: true });
        }
      }
    } catch (err) {
      throw new Error(
        `Restore interrupted. Open Restore history to recover the selected files. ${String(err)}`
      );
    }
    return { restored: true, safetyCheckpoint };
  });
}
