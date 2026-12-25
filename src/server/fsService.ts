import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  GitFileChange,
  OpenInAppTarget,
  ProjectFileEntry,
  ProjectKind,
  SuggestedExpertTeam,
} from "../shared/types.js";
import { resolveThreadWorkspace } from "./gitSafety.js";
import { getManagedWorktreesDir } from "./db.js";

const execFileAsync = promisify(execFile);

export function expandHomePath(raw: string): string {
  return raw.trim().replace(/^~(?=$|[\\/])/, os.homedir());
}

export function normalizeCanonicalPath(targetPath: string): string {
  const resolved = path.resolve(expandHomePath(targetPath));
  let real = resolved;
  try {
    real = fs.realpathSync(resolved);
  } catch {
    real = resolved;
  }
  return process.platform === "darwin" || process.platform === "win32"
    ? real.toLowerCase()
    : real;
}

export function readBoundedFileBytes(filePath: string, maxBytes: number): {
  buffer: Buffer;
  truncated: boolean;
  totalSize: number;
} {
  const stat = fs.statSync(filePath);
  const toRead = Math.min(stat.size, maxBytes);
  const buffer = Buffer.allocUnsafe(toRead);
  const fd = fs.openSync(filePath, "r");
  try {
    let offset = 0;
    while (offset < toRead) {
      const n = fs.readSync(fd, buffer, offset, toRead - offset, offset);
      if (n <= 0) break;
      offset += n;
    }
    return {
      buffer: offset < toRead ? buffer.subarray(0, offset) : buffer,
      truncated: stat.size > maxBytes,
      totalSize: stat.size,
    };
  } finally {
    fs.closeSync(fd);
  }
}

export async function pickNativeFolders(
  initialDir?: string,
  dialogPrompt = "Choose folder(s) for SpruceFable project"
): Promise<string[]> {
  const platform = process.platform;
  const startDir =
    initialDir && fs.existsSync(initialDir) ? initialDir : os.homedir();

  if (platform === "darwin") {
    const escaped = startDir.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const escapedPrompt = dialogPrompt
      .replace(/[\r\n]/g, " ")
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"');
    const script = `try
      set chosenFolders to choose folder with prompt "${escapedPrompt}" default location POSIX file "${escaped}" with multiple selections allowed
      set outText to ""
      repeat with f in chosenFolders
        set outText to outText & POSIX path of f & linefeed
      end repeat
      return outText
    on error number -128
      return ""
    end try`;
    const { stdout } = await execFileAsync("osascript", ["-e", script], {
      timeout: 120000,
    });
    return stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((p) => p.replace(/\/+$/, "") || "/");
  }

  if (platform === "win32") {
    const ps = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.SelectedPath = '${startDir.replace(/'/g, "''")}'
if ($d.ShowDialog($owner) -eq 'OK') { Write-Output $d.SelectedPath }
$owner.Dispose()`;
    const { stdout } = await execFileAsync(
      "powershell",
      ["-NoProfile", "-STA", "-Command", ps],
      { timeout: 120000 }
    );
    const result = stdout.trim();
    return result ? [result] : [];
  }

  // Linux: try zenity, then kdialog (exit code 1 means user clicked Cancel)
  let foundAnyBinary = false;
  for (const [cmd, args] of [
    ["zenity", ["--file-selection", "--directory", "--multiple", "--separator=\n", `--filename=${startDir}/`]],
    ["kdialog", ["--getexistingdirectory", startDir]],
  ] as const) {
    try {
      const { stdout } = await execFileAsync(cmd, [...args], { timeout: 120000 });
      foundAnyBinary = true;
      return stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    } catch (err) {
      const errObj = err as { code?: string | number };
      if (errObj.code === "ENOENT") {
        continue;
      }
      if (errObj.code === 1 || errObj.code === 5) {
        return [];
      }
      foundAnyBinary = true;
    }
  }

  if (!foundAnyBinary) {
    throw new Error(
      "Native folder dialog is unavailable on this OS. Use Paste path or Browse folders instead."
    );
  }
  return [];
}

export async function pickNativeFolder(initialDir?: string): Promise<string | null> {
  const paths = await pickNativeFolders(initialDir);
  return paths[0] ?? null;
}

export function isBlockedSensitivePath(targetPath: string): boolean {
  const canonical = normalizeCanonicalPath(targetPath);
  const home = normalizeCanonicalPath(os.homedir());
  // Allow individual Bldy-managed scratch workspaces (~/.bldy/workspaces/<projectId> and children)
  // while keeping ~/.bldy root, sqlite DB, uploads, and workspaces root blocked.
  const bldyDataRoot = normalizeCanonicalPath(process.env.BLDY_DATA_DIR || path.join(home, ".bldy"));
  const managedWorkspacesRoot = path.join(bldyDataRoot, "workspaces");
  const managedWorktreesRoot = path.join(bldyDataRoot, "worktrees");
  if (
    canonical.startsWith(managedWorkspacesRoot + path.sep) ||
    canonical.startsWith(managedWorktreesRoot + path.sep)
  ) {
    return false;
  }
  const blockedRaw = [
    "/",
    "/etc",
    "/private/etc",
    "/var/root",
    "/private/var/root",
    "/System",
    "/Library/Keychains",
    path.join(home, ".ssh"),
    path.join(home, ".aws"),
    path.join(home, ".gnupg"),
    path.join(home, ".kube"),
    path.join(home, ".netrc"),
    bldyDataRoot,
    path.join(home, ".bldy"),
    path.join(home, ".codex"),
    path.join(home, ".claude"),
    path.join(home, ".gemini"),
    path.join(home, ".config"),
    path.join(home, ".docker"),
    path.join(home, ".azure"),
    path.join(home, "Library", "Keychains"),
    path.join(home, "Library", "Application Support"),
  ];
  for (const raw of blockedRaw) {
    const b = normalizeCanonicalPath(raw);
    if (b === "/") {
      if (canonical === "/") return true;
      continue;
    }
    if (canonical === b || canonical.startsWith(b + path.sep)) return true;
  }
  return false;
}

/**
 * Stricter guard for attaching a folder as a project root or chat folder:
 * blocks everything in isBlockedSensitivePath PLUS the entire home directory root (~).
 */
export function isBlockedAttachPath(targetPath: string): boolean {
  if (isBlockedSensitivePath(targetPath)) return true;
  const canonical = normalizeCanonicalPath(targetPath);
  const home = normalizeCanonicalPath(os.homedir());
  return canonical === home;
}

export function listDirectoryEntries(
  targetPath?: string,
  options?: { includeHidden?: boolean }
): {
  currentPath: string;
  parentPath: string | null;
  entries: ProjectFileEntry[];
} {
  const resolved =
    targetPath && targetPath.trim() ? path.resolve(expandHomePath(targetPath)) : os.homedir();

  if (isBlockedSensitivePath(resolved)) {
    throw new Error("Access to sensitive system or credential directories is blocked.");
  }

  if (!fs.existsSync(resolved)) {
    throw new Error(`Path does not exist: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    throw new Error(`Path is not a directory: ${resolved}`);
  }

  let dirents: fs.Dirent[];
  try {
    dirents = fs.readdirSync(resolved, { withFileTypes: true });
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "EACCES" || code === "EPERM") {
      throw new Error(`Permission denied reading folder: ${resolved}`);
    }
    throw err;
  }

  const includeHidden = Boolean(options?.includeHidden);
  const entries: ProjectFileEntry[] = [];
  for (const d of dirents) {
    if (!includeHidden && d.name.startsWith(".")) continue;
    const full = path.join(resolved, d.name);
    if (isBlockedSensitivePath(full)) continue;
    if (d.name === ".DS_Store" || d.name === "node_modules" || d.name === ".git") {
      continue;
    }
    let isDirectory = d.isDirectory();
    let size = 0;
    try {
      // Follow symlinks cleanly so symlinked directories appear in folder browser
      const st = d.isSymbolicLink() ? fs.statSync(full) : null;
      if (st) {
        isDirectory = st.isDirectory();
        size = isDirectory ? 0 : st.size;
      } else if (!isDirectory) {
        size = fs.statSync(full).size;
      }
    } catch {
      // Skip broken symlinks or unreadable entries
      continue;
    }
    entries.push({
      name: d.name,
      path: full,
      isDirectory,
      size,
    });
  }

  entries.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  const parent = path.dirname(resolved);
  return {
    currentPath: resolved,
    parentPath: parent !== resolved ? parent : null,
    entries,
  };
}

const IGNORED_SEARCH_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".turbo",
  "target",
  ".venv",
  "__pycache__",
  ".cache",
  "coverage",
]);

export function searchProjectFiles(
  projectRoot: string,
  query: string,
  limit = 12
): Array<{ relativePath: string; name: string; size: number; kind: "file" | "folder" }> {
  const root = path.resolve(projectRoot);
  if (!fs.existsSync(root)) return [];

  const q = query.trim().toLowerCase().replace(/\/+$/, "");
  const results: Array<{
    relativePath: string;
    name: string;
    size: number;
    kind: "file" | "folder";
    score: number;
  }> = [];
  const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
  let qHead = 0;
  let scanned = 0;
  const ALLOWED_DOT_DIRS = new Set([".github", ".bldy"]);

  while (qHead < queue.length && scanned < 4000) {
    const { dir, depth } = queue[qHead++];
    if (depth > 6) continue;
    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const d of dirents) {
      if (d.name === ".DS_Store") continue;
      if (d.isSymbolicLink()) continue;
      const full = path.join(dir, d.name);
      const rel = path.relative(root, full).replace(/\\/g, "/");
      const lowerRel = rel.toLowerCase();
      const lowerName = d.name.toLowerCase();

      if (d.isDirectory()) {
        if (!IGNORED_SEARCH_DIRS.has(d.name) && (!d.name.startsWith(".") || ALLOWED_DOT_DIRS.has(d.name))) {
          scanned++;
          queue.push({ dir: full, depth: depth + 1 });
          if (!q) {
            if (depth <= 1) {
              results.push({
                relativePath: rel,
                name: d.name,
                size: 0,
                kind: "folder",
                score: depth + 0.25,
              });
            }
          } else if (lowerName.includes(q) || lowerRel.includes(q)) {
            const score =
              lowerName === q
                ? -0.2
                : lowerName.startsWith(q)
                  ? 0.05
                  : lowerName.includes(q)
                    ? 1.05
                    : 2.05 + depth * 0.1;
            results.push({ relativePath: rel, name: d.name, size: 0, kind: "folder", score });
          }
        }
        continue;
      }

      if (!d.isFile()) continue;

      scanned++;
      if (!q) {
        let size = 0;
        try {
          size = fs.statSync(full).size;
        } catch {
          size = 0;
        }
        results.push({ relativePath: rel, name: d.name, size, kind: "file", score: depth + 0.5 });
        continue;
      }

      if (lowerName.includes(q) || lowerRel.includes(q)) {
        let size = 0;
        try {
          size = fs.statSync(full).size;
        } catch {
          size = 0;
        }
        const score = lowerName.startsWith(q)
          ? 0
          : lowerName.includes(q)
            ? 1
            : 2 + depth * 0.1;
        results.push({ relativePath: rel, name: d.name, size, kind: "file", score });
      }
    }
  }

  results.sort((a, b) => a.score - b.score || a.relativePath.localeCompare(b.relativePath));
  return results.slice(0, limit).map(({ relativePath, name, size, kind }) => ({
    relativePath,
    name,
    size,
    kind,
  }));
}

export function assertInsideProjectRoot(projectRoot: string, candidatePath: string): string {
  const realRoot = fs.realpathSync(path.resolve(projectRoot));
  const resolvedTarget = path.resolve(realRoot, candidatePath);
  const caseInsensitive = process.platform === "darwin" || process.platform === "win32";
  const norm = (p: string) => (caseInsensitive ? p.toLowerCase() : p);
  const rootCmp = norm(realRoot);
  const resolvedCmp = norm(resolvedTarget);
  if (resolvedCmp !== rootCmp && !resolvedCmp.startsWith(rootCmp + path.sep)) {
    throw new Error("Requested path is outside the project directory.");
  }
  const realTarget = fs.realpathSync(resolvedTarget);
  const realCmp = norm(realTarget);
  if (realCmp !== rootCmp && !realCmp.startsWith(rootCmp + path.sep)) {
    throw new Error("Requested path resolves outside the project directory.");
  }
  return realTarget;
}

export function readProjectFilePreview(
  projectRoot: string,
  relOrAbsPath: string
): {
  path: string;
  relativePath: string;
  content: string;
  truncated: boolean;
  isBinary?: boolean;
  size: number;
} {
  const realRoot = fs.realpathSync(path.resolve(projectRoot));
  const realTarget = assertInsideProjectRoot(projectRoot, relOrAbsPath);
  if (isBlockedSensitivePath(realTarget)) {
    throw new Error("Access to sensitive system or credential directories is blocked.");
  }
  const stat = fs.statSync(realTarget);
  if (!stat.isFile()) {
    throw new Error(stat.isDirectory() ? "Path is a directory." : "Path is not a regular file.");
  }
  const maxBytes = 160 * 1024;
  const { buffer, truncated, totalSize } = readBoundedFileBytes(realTarget, maxBytes);
  const sample = buffer.subarray(0, Math.min(buffer.byteLength, 2048));
  if (sample.includes(0)) {
    const kb = totalSize >= 1024 ? `${Math.round(totalSize / 1024)} KB` : `${totalSize} B`;
    return {
      path: realTarget,
      relativePath: path.relative(realRoot, realTarget),
      content: `Binary file (${kb}). Cannot render raw text preview.`,
      truncated: false,
      isBinary: true,
      size: totalSize,
    };
  }
  return {
    path: realTarget,
    relativePath: path.relative(realRoot, realTarget),
    content: buffer.toString("utf8"),
    truncated,
    isBinary: false,
    size: totalSize,
  };
}

export async function inspectGitState(
  folderPath: string
): Promise<{ isGitRepo: boolean; gitBranch: string | null }> {
  try {
    const { stdout: top } = await execFileAsync(
      "git",
      ["rev-parse", "--is-inside-work-tree"],
      { cwd: folderPath, timeout: 4000 }
    );
    if (top.trim() !== "true") {
      return { isGitRepo: false, gitBranch: null };
    }
    let branch: string | null = null;
    try {
      const { stdout: br } = await execFileAsync(
        "git",
        ["rev-parse", "--abbrev-ref", "HEAD"],
        { cwd: folderPath, timeout: 4000 }
      );
      branch = br.trim() || null;
    } catch {
      branch = "HEAD";
    }
    return { isGitRepo: true, gitBranch: branch };
  } catch {
    return { isGitRepo: false, gitBranch: null };
  }
}

export function listProjectFolderEntries(
  projectRoot: string,
  relDir = ""
): {
  rootPath: string;
  relativePath: string;
  parentRelativePath: string | null;
  entries: Array<{ name: string; relativePath: string; isDirectory: boolean; size: number }>;
} {
  const realRoot = fs.realpathSync(path.resolve(projectRoot));
  const cleanRel = relDir.trim().replace(/^\/+/, "");
  const targetDir = cleanRel ? assertInsideProjectRoot(realRoot, cleanRel) : realRoot;
  const stat = fs.statSync(targetDir);
  if (!stat.isDirectory()) {
    throw new Error("Path is not a directory.");
  }
  const dirents = fs.readdirSync(targetDir, { withFileTypes: true });
  const entries: Array<{ name: string; relativePath: string; isDirectory: boolean; size: number }> = [];
  for (const d of dirents) {
    if (d.name === ".DS_Store" || d.name === ".git" || d.name === "node_modules") continue;
    if (d.isSymbolicLink()) continue;
    const full = path.join(targetDir, d.name);
    let size = 0;
    const isDirectory = d.isDirectory();
    if (!isDirectory) {
      try {
        size = fs.statSync(full).size;
      } catch {
        continue;
      }
    }
    entries.push({
      name: d.name,
      relativePath: path.relative(realRoot, full).replace(/\\/g, "/"),
      isDirectory,
      size,
    });
  }
  entries.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  const currentRel = path.relative(realRoot, targetDir).replace(/\\/g, "/");
  const parentRel = currentRel ? path.posix.dirname(currentRel) : null;
  return {
    rootPath: realRoot,
    relativePath: currentRel,
    parentRelativePath: parentRel === "." ? "" : parentRel,
    entries,
  };
}

async function resolveGitTopLevel(folderPath: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("git", ["rev-parse", "--show-toplevel"], {
      cwd: folderPath,
      timeout: 4000,
    });
    const top = stdout.trim();
    return top ? fs.realpathSync(top) : null;
  } catch {
    return null;
  }
}

export async function ensureBldyGitExclude(folderPath: string): Promise<void> {
  try {
    const { stdout } = await execFileAsync("git", ["rev-parse", "--git-dir"], {
      cwd: folderPath,
      timeout: 3000,
    });
    const rawGitDir = stdout.trim();
    if (!rawGitDir) return;
    const gitDir = path.isAbsolute(rawGitDir) ? rawGitDir : path.resolve(folderPath, rawGitDir);
    const excludePath = path.join(gitDir, "info", "exclude");
    fs.mkdirSync(path.dirname(excludePath), { recursive: true });
    const existing = fs.existsSync(excludePath) ? fs.readFileSync(excludePath, "utf8") : "";
    const lines = existing.split(/\r?\n/).map((l) => l.trim());
    if (lines.includes(".bldy/") || lines.includes(".bldy") || lines.includes(".bldy/HANDOFF.md")) {
      return;
    }
    const prefix = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
    fs.appendFileSync(excludePath, `${prefix}# Bldy local handoff file\n.bldy/\n`, "utf8");
  } catch {
    // Non-fatal on non-git or read-only repos
  }
}

export async function getGitChanges(folderPath: string): Promise<{
  isGitRepo: boolean;
  branch: string | null;
  changes: GitFileChange[];
  truncated?: boolean;
}> {
  const gitState = await inspectGitState(folderPath);
  if (!gitState.isGitRepo) {
    return { isGitRepo: false, branch: null, changes: [] };
  }

  const gitRoot = (await resolveGitTopLevel(folderPath)) ?? path.resolve(folderPath);
  const realFolder = fs.realpathSync(path.resolve(folderPath));
  const folderPrefixPosix = path.relative(gitRoot, realFolder).replace(/\\/g, "/");

  // Scope status to this folder (`-- .`) so monorepo subdirectories don't pull unrelated sibling packages
  const { stdout: statusOut } = await execFileAsync(
    "git",
    ["-c", "core.quotepath=false", "status", "--porcelain=v1", "-uall", "--", "."],
    { cwd: realFolder, timeout: 8000, maxBuffer: 4 * 1024 * 1024 }
  );

  // Collect lightweight line counts via --numstat (disable diff.relative so paths stay repo-root relative)
  const statsByPath = new Map<string, { additions: number; deletions: number }>();
  for (const args of [
    ["-c", "core.quotepath=false", "-c", "diff.relative=false", "diff", "--numstat", "HEAD", "--", "."],
    ["-c", "core.quotepath=false", "-c", "diff.relative=false", "diff", "--numstat", "--cached", "--", "."],
  ]) {
    try {
      const { stdout: numOut } = await execFileAsync("git", args, {
        cwd: realFolder,
        timeout: 4000,
        maxBuffer: 2 * 1024 * 1024,
      });
      for (const l of numOut.split(/\r?\n/)) {
        const parts = l.split("\t");
        if (parts.length >= 3) {
          const statPath = parts[2].includes(" => ")
            ? parts[2].replace(/\{[^}]* => ([^}]*)\}/g, "$1").split(" => ").pop()!.trim()
            : parts[2];
          if (!statsByPath.has(statPath)) {
            const add = Number(parts[0]);
            const del = Number(parts[1]);
            if (Number.isFinite(add) && Number.isFinite(del)) {
              statsByPath.set(statPath, { additions: add, deletions: del });
            }
          }
        }
      }
    } catch {
      // ignore on repos without HEAD
    }
  }

  const unquoteGitPath = (p: string): string => {
    const trimmed = p.trim();
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
      return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    }
    return trimmed;
  };
  const UNMERGED_CODES = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);

  const lines = statusOut.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const changes: GitFileChange[] = [];

  for (const line of lines.slice(0, 120)) {
    const x = line[0] ?? " ";
    const y = line[1] ?? " ";
    const rawSegment = line.slice(3).trim();
    let oldPath: string | undefined;
    let repoRelPath: string;
    const isRenameOrCopy = x === "R" || x === "C" || y === "R" || y === "C";
    if (isRenameOrCopy && rawSegment.includes(" -> ")) {
      const arrowIdx = rawSegment.lastIndexOf(" -> ");
      oldPath = unquoteGitPath(rawSegment.slice(0, arrowIdx));
      repoRelPath = unquoteGitPath(rawSegment.slice(arrowIdx + 4));
    } else {
      repoRelPath = unquoteGitPath(rawSegment);
    }
    if (/(?:^|\/)\.bldy(?:\/|$)/.test(repoRelPath)) continue;
    const displayPath =
      folderPrefixPosix && repoRelPath.startsWith(`${folderPrefixPosix}/`)
        ? repoRelPath.slice(folderPrefixPosix.length + 1)
        : repoRelPath;
    const status = `${x}${y}`.trim() || "M";
    const conflicted = UNMERGED_CODES.has(`${x}${y}`);
    const staged = !conflicted && x !== " " && x !== "?" && x !== "!";
    const unstaged = conflicted || (y !== " " && y !== "!");

    let diff = "";
    let additions = statsByPath.get(repoRelPath)?.additions;
    let deletions = statsByPath.get(repoRelPath)?.deletions;
    try {
      if (status === "??") {
        const realFull = assertInsideProjectRoot(gitRoot, repoRelPath);
        if (fs.statSync(realFull).isFile()) {
          const { buffer, truncated } = readBoundedFileBytes(realFull, 32 * 1024);
          const sample = buffer.subarray(0, 2048);
          if (sample.includes(0)) {
            diff = `Binary untracked file (${Math.round(fs.statSync(realFull).size / 1024)} KB)`;
          } else {
            const textLines = buffer.toString("utf8").split("\n");
            additions = textLines.length;
            deletions = 0;
            diff = textLines.map((l) => `+${l}`).join("\n") + (truncated ? "\n... (truncated)" : "");
          }
        }
      } else {
        try {
          const { stdout: dOut } = await execFileAsync(
            "git",
            ["-c", "core.quotepath=false", "diff", "HEAD", "--", repoRelPath],
            { cwd: gitRoot, timeout: 5000, maxBuffer: 2 * 1024 * 1024 }
          );
          diff = dOut.trim();
        } catch {
          // Repo may have no HEAD commit yet; fall through to --cached
        }
        if (!diff) {
          const { stdout: cachedOut } = await execFileAsync(
            "git",
            ["-c", "core.quotepath=false", "diff", "--cached", "--", repoRelPath],
            { cwd: gitRoot, timeout: 5000, maxBuffer: 2 * 1024 * 1024 }
          );
          diff = cachedOut.trim();
        }
      }
    } catch {
      diff = "";
    }

    changes.push({
      path: displayPath,
      repoPath: repoRelPath,
      oldPath,
      status,
      staged,
      unstaged,
      conflicted,
      additions,
      deletions,
      diff,
    });
  }

  return {
    isGitRepo: true,
    branch: gitState.gitBranch,
    changes,
    truncated: lines.length > 120,
  };
}

async function hasGitHead(gitRoot: string): Promise<boolean> {
  try {
    await execFileAsync("git", ["rev-parse", "--verify", "HEAD"], { cwd: gitRoot, timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

function validateScopedGitPaths(gitRoot: string, realFolder: string, paths: string[]): string[] {
  const realGitRoot = fs.realpathSync(gitRoot);
  const folderRel = path.relative(realGitRoot, realFolder).replace(/\\/g, "/");
  const safe: string[] = [];
  for (const raw of paths) {
    const clean = raw.trim().replace(/\\/g, "/");
    if (!clean || clean.startsWith("-") || path.isAbsolute(clean)) continue;
    const normalized = path.posix.normalize(clean);
    if (normalized === ".." || normalized.startsWith("../")) continue;
    if (folderRel && normalized !== folderRel && !normalized.startsWith(`${folderRel}/`)) {
      continue;
    }
    safe.push(normalized);
  }
  return safe;
}

function formatGitCommandError(err: unknown): Error {
  const e = err as { message?: string; stderr?: string; stdout?: string };
  const details = [e?.stderr?.trim(), e?.stdout?.trim()].filter(Boolean).join("\n");
  if (details) return new Error(details.slice(0, 1200));
  return err instanceof Error ? err : new Error(String(err));
}

export async function stageGitFiles(folderPath: string, paths?: string[]): Promise<void> {
  const gitRoot = (await resolveGitTopLevel(folderPath)) ?? path.resolve(folderPath);
  const realFolder = fs.realpathSync(path.resolve(folderPath));
  try {
    if (!paths || paths.length === 0) {
      await execFileAsync("git", ["add", "-A", "--", "."], { cwd: realFolder, timeout: 10000 });
      return;
    }
    const safePaths = validateScopedGitPaths(gitRoot, realFolder, paths);
    if (safePaths.length === 0) return;
    await execFileAsync("git", ["add", "--", ...safePaths], { cwd: gitRoot, timeout: 10000 });
  } catch (err) {
    throw formatGitCommandError(err);
  }
}

export async function unstageGitFiles(folderPath: string, paths?: string[]): Promise<void> {
  const gitRoot = (await resolveGitTopLevel(folderPath)) ?? path.resolve(folderPath);
  const realFolder = fs.realpathSync(path.resolve(folderPath));
  const safePaths = paths && paths.length > 0 ? validateScopedGitPaths(gitRoot, realFolder, paths) : [];
  if (paths && paths.length > 0 && safePaths.length === 0) return;
  const targetArgs = safePaths.length > 0 ? safePaths : ["."];
  const cwd = safePaths.length > 0 ? gitRoot : realFolder;
  const headExists = await hasGitHead(gitRoot);
  try {
    if (!headExists) {
      // Unborn repository (no HEAD yet): safely remove from index only
      await execFileAsync("git", ["rm", "--cached", "-r", "--quiet", "--", ...targetArgs], {
        cwd,
        timeout: 10000,
      });
      return;
    }
    await execFileAsync("git", ["restore", "--staged", "--", ...targetArgs], { cwd, timeout: 10000 });
  } catch (err) {
    throw formatGitCommandError(err);
  }
}

function safeRemovePathInsideRoot(realFolder: string, targetPath: string): void {
  const resolvedTarget = path.resolve(targetPath);
  const parentDir = path.dirname(resolvedTarget);
  const verifiedParent = assertInsideProjectRoot(realFolder, parentDir);
  const verifiedPath = path.join(verifiedParent, path.basename(resolvedTarget));
  let lstat: fs.Stats;
  try {
    lstat = fs.lstatSync(verifiedPath);
  } catch {
    return;
  }
  if (lstat.isSymbolicLink()) {
    // Unlink symlink itself without following it into its target file/directory
    fs.unlinkSync(verifiedPath);
    return;
  }
  // For real files/directories, verify realpath containment before recursive removal
  const verifiedReal = assertInsideProjectRoot(realFolder, verifiedPath);
  fs.rmSync(verifiedReal, { force: true, recursive: true });
}

export async function discardGitFile(
  folderPath: string,
  repoRelPath: string,
  isUntracked = false,
  oldPath?: string
): Promise<void> {
  const gitRoot = (await resolveGitTopLevel(folderPath)) ?? path.resolve(folderPath);
  const realFolder = fs.realpathSync(path.resolve(folderPath));
  const scoped = validateScopedGitPaths(gitRoot, realFolder, [repoRelPath]);
  const clean = scoped[0];
  if (!clean) {
    throw new Error("Invalid or out-of-scope file path for discard.");
  }
  const fullTarget = path.resolve(gitRoot, clean);
  if (isUntracked) {
    safeRemovePathInsideRoot(realFolder, fullTarget);
    return;
  }
  const headExists = await hasGitHead(gitRoot);
  let existsInHead = false;
  if (headExists) {
    try {
      await execFileAsync("git", ["cat-file", "-e", `HEAD:${clean}`], { cwd: gitRoot, timeout: 4000 });
      existsInHead = true;
    } catch {
      existsInHead = false;
    }
  }
  try {
    if (!existsInHead) {
      // Newly staged file (status A) or renamed destination: unstage and remove from working tree safely
      await execFileAsync("git", ["rm", "--cached", "-f", "--quiet", "--", clean], {
        cwd: gitRoot,
        timeout: 10000,
      }).catch(() => undefined);
      safeRemovePathInsideRoot(realFolder, fullTarget);
      if (oldPath) {
        const scopedOld = validateScopedGitPaths(gitRoot, realFolder, [oldPath])[0];
        if (scopedOld) {
          await execFileAsync("git", ["restore", "--staged", "--worktree", "--", scopedOld], {
            cwd: gitRoot,
            timeout: 10000,
          }).catch(() => undefined);
        }
      }
      return;
    }
    try {
      await execFileAsync("git", ["restore", "--staged", "--worktree", "--", clean], {
        cwd: gitRoot,
        timeout: 10000,
      });
    } catch {
      await execFileAsync("git", ["checkout", "--", clean], { cwd: gitRoot, timeout: 10000 });
    }
    // Also restore oldPath when a rename overwrote a path that already existed in HEAD
    if (oldPath && oldPath !== clean) {
      const scopedOld = validateScopedGitPaths(gitRoot, realFolder, [oldPath])[0];
      if (scopedOld) {
        await execFileAsync("git", ["restore", "--staged", "--worktree", "--", scopedOld], {
          cwd: gitRoot,
          timeout: 10000,
        }).catch(() => undefined);
      }
    }
  } catch (err) {
    throw formatGitCommandError(err);
  }
}

export async function commitGitChanges(
  folderPath: string,
  message: string
): Promise<{ hash: string; summary: string }> {
  const cleanMsg = message.trim();
  if (!cleanMsg) {
    throw new Error("Commit message is required.");
  }
  const gitRoot = (await resolveGitTopLevel(folderPath)) ?? path.resolve(folderPath);
  const realGitRoot = fs.realpathSync(gitRoot);
  const realFolder = fs.realpathSync(path.resolve(folderPath));
  const isMonorepoSubdir = normalizeCanonicalPath(realFolder) !== normalizeCanonicalPath(realGitRoot);
  if (isMonorepoSubdir) {
    // Never pass `-- .` to `git commit` (which implies `--only` and silently commits unstaged working-tree edits).
    // Instead verify staged files exist in this subfolder and guard against accidentally committing out-of-scope staged files.
    const { stdout: stagedInFolder } = await execFileAsync(
      "git",
      ["diff", "--cached", "--name-only", "--", "."],
      { cwd: realFolder, timeout: 10000 }
    );
    const folderStagedList = stagedInFolder
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (folderStagedList.length === 0) {
      throw new Error("No staged changes in this folder to commit. Stage at least one file first.");
    }
    const { stdout: allStagedOut } = await execFileAsync(
      "git",
      ["diff", "--cached", "--name-only"],
      { cwd: realGitRoot, timeout: 10000 }
    );
    const folderRelPosix = path.relative(realGitRoot, realFolder).replace(/\\/g, "/").replace(/\/+$/, "");
    const outOfScope = allStagedOut
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((p) => p && p !== folderRelPosix && !p.startsWith(`${folderRelPosix}/`));
    if (outOfScope.length > 0) {
      const preview = outOfScope.slice(0, 3).join(", ");
      const more = outOfScope.length > 3 ? ` (+${outOfScope.length - 3} more)` : "";
      throw new Error(
        `Staged changes exist outside "${folderRelPosix}" (${preview}${more}). Unstage them or commit from the repository root.`
      );
    }
  }
  let stdout = "";
  try {
    const res = await execFileAsync("git", ["commit", "-m", cleanMsg], {
      cwd: realGitRoot,
      timeout: 60000,
      maxBuffer: 4 * 1024 * 1024,
    });
    stdout = res.stdout;
  } catch (err) {
    throw formatGitCommandError(err);
  }
  let hash = "";
  try {
    const { stdout: h } = await execFileAsync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: realGitRoot,
      timeout: 4000,
    });
    hash = h.trim();
  } catch {
    hash = "";
  }
  return { hash, summary: stdout.trim() };
}

export async function listGitBranches(folderPath: string): Promise<{
  current: string | null;
  branches: string[];
}> {
  const gitState = await inspectGitState(folderPath);
  if (!gitState.isGitRepo) return { current: null, branches: [] };
  const { stdout } = await execFileAsync(
    "git",
    ["for-each-ref", "--format=%(refname:short)", "refs/heads"],
    { cwd: folderPath, timeout: 5000 }
  );
  const branches = stdout
    .split(/\r?\n/)
    .map((b) => b.trim())
    .filter(Boolean);
  return { current: gitState.gitBranch, branches };
}

export async function checkoutGitBranch(
  folderPath: string,
  branchName: string,
  create = false
): Promise<{ branch: string }> {
  const clean = branchName.trim();
  if (!clean || clean.startsWith("-") || /[\s~^:?*[\]\\]/.test(clean)) {
    throw new Error("Invalid branch name.");
  }
  const args = create ? ["checkout", "-b", clean] : ["checkout", clean];
  await execFileAsync("git", args, { cwd: folderPath, timeout: 10000 });
  return { branch: clean };
}

export async function detectProjectAndSuggestExperts(
  folderPath: string,
  description = ""
): Promise<SuggestedExpertTeam> {
  const signals: string[] = [];
  let hasWeb = false;
  let hasMobile = false;
  let hasDesktop = false;
  let hasBackend = false;
  let hasDevOps = false;
  let hasAi = false;
  let hasPayments = false;
  let hasX = false;

  const gitState = fs.existsSync(folderPath)
    ? await inspectGitState(folderPath)
    : { isGitRepo: false, gitBranch: null };

  const exists = (rel: string) => fs.existsSync(path.join(folderPath, rel));

  if (fs.existsSync(folderPath)) {
    let topFiles: string[] = [];
    try {
      topFiles = fs.readdirSync(folderPath);
    } catch {
      topFiles = [];
    }

    if (exists("package.json")) {
      try {
        const pkg = JSON.parse(
          fs.readFileSync(path.join(folderPath, "package.json"), "utf8")
        ) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
        const deps = { ...pkg.dependencies, ...pkg.devDependencies };
        const hasDep = (name: string) => Boolean(deps[name]);

        if (
          hasDep("react") ||
          hasDep("next") ||
          hasDep("vite") ||
          hasDep("vue") ||
          hasDep("svelte") ||
          hasDep("astro") ||
          hasDep("tailwindcss")
        ) {
          hasWeb = true;
          signals.push("Web frontend dependencies in package.json");
        }
        if (hasDep("react-native") || hasDep("expo") || hasDep("@capacitor/core")) {
          hasMobile = true;
          signals.push("Mobile framework in package.json");
        }
        if (hasDep("electron") || hasDep("@tauri-apps/api") || hasDep("@tauri-apps/cli")) {
          hasDesktop = true;
          signals.push("Desktop runtime in package.json");
        }
        if (
          hasDep("express") ||
          hasDep("fastify") ||
          hasDep("hono") ||
          hasDep("prisma") ||
          hasDep("drizzle-orm") ||
          hasDep("pg") ||
          hasDep("@supabase/supabase-js") ||
          hasDep("wrangler")
        ) {
          hasBackend = true;
          signals.push("Backend or database packages in package.json");
        }
        if (
          hasDep("@anthropic-ai/sdk") ||
          hasDep("openai") ||
          hasDep("@google/genai") ||
          hasDep("@google/generative-ai") ||
          hasDep("@huggingface/transformers") ||
          hasDep("@modelcontextprotocol/sdk") ||
          hasDep("ai") ||
          hasDep("@langchain/core")
        ) {
          hasAi = true;
          signals.push("AI, LLM, or MCP SDK packages in package.json");
        }
        if (
          hasDep("stripe") ||
          hasDep("@stripe/stripe-js") ||
          hasDep("react-native-purchases")
        ) {
          hasPayments = true;
          signals.push("Payments or subscription billing SDK in package.json");
        }
        if (hasDep("wrangler")) {
          hasDevOps = true;
        }
      } catch {
        // Ignore malformed package.json
      }
    }

    if (
      exists("src-tauri") ||
      exists("electron-builder.yml") ||
      exists("electron.vite.config.ts")
    ) {
      hasDesktop = true;
      signals.push("Desktop packaging config detected");
    }

    if (
      exists("ios") ||
      exists("android") ||
      exists("pubspec.yaml") ||
      exists("app.json") ||
      topFiles.some((f) => f.endsWith(".xcodeproj") || f.endsWith(".xcworkspace"))
    ) {
      hasMobile = true;
      signals.push("Mobile or Apple workspace files detected");
    }

    if (exists("Package.swift")) {
      try {
        const swiftPkg = fs.readFileSync(path.join(folderPath, "Package.swift"), "utf8");
        if (/macOS/i.test(swiftPkg)) {
          hasDesktop = true;
          signals.push("Swift macOS target in Package.swift");
        }
        if (/iOS/i.test(swiftPkg)) {
          hasMobile = true;
          signals.push("Swift iOS target in Package.swift");
        }
        if (!hasDesktop && !hasMobile) {
          hasDesktop = true;
          signals.push("Swift package detected");
        }
      } catch {
        hasDesktop = true;
      }
    }

    if (exists("Cargo.toml") && !hasDesktop) {
      hasBackend = true;
      signals.push("Rust Cargo.toml detected");
    }

    if (exists("pyproject.toml") || exists("requirements.txt") || exists("go.mod")) {
      hasBackend = true;
      signals.push("Server/application runtime detected");
    }

    if (exists("index.html") && !hasWeb) {
      hasWeb = true;
      signals.push("index.html detected");
    }

    if (
      exists("Dockerfile") ||
      exists("docker-compose.yml") ||
      exists("docker-compose.yaml") ||
      exists(".github/workflows") ||
      exists("wrangler.toml") ||
      exists("wrangler.jsonc") ||
      exists("fly.toml") ||
      exists("vercel.json") ||
      exists("netlify.toml")
    ) {
      hasDevOps = true;
      signals.push("Deployment or CI/CD config detected");
    }
  }

  const desc = description.toLowerCase();
  if (/\b(web|react|next|saas|site|landing|browser|frontend)\b/.test(desc)) hasWeb = true;
  if (/\b(ios|android|mobile|swiftui|flutter|expo|react native|app store)\b/.test(desc)) {
    hasMobile = true;
  }
  if (/\b(desktop|macos|windows|electron|tauri|menubar|native app)\b/.test(desc)) {
    hasDesktop = true;
  }
  if (/\b(api|backend|database|postgres|sqlite|server|stripe|auth)\b/.test(desc)) {
    hasBackend = true;
  }
  if (/\b(docker|ci\/cd|github actions|cloudflare workers|deploy|kubernetes|terraform|devops)\b/.test(desc)) {
    hasDevOps = true;
  }
  if (/\b(llm|rag|agent|mcp|ai|prompt|whisper|embeddings|openai|anthropic|gemini)\b/.test(desc)) {
    hasAi = true;
  }
  if (/\b(stripe|billing|subscription|checkout|payments|monetiz)\b/.test(desc)) {
    hasPayments = true;
  }
  const folderNameLower = path.basename(folderPath || "").toLowerCase();
  if (
    /\b(orbit-?x|replir|twitter|x-api|tweets?|x-growth|build in public)\b/.test(
      `${desc} ${folderNameLower}`
    )
  ) {
    hasX = true;
    signals.push("X / Twitter social growth or API workflow detected");
  }

  const platformCount = [hasWeb, hasMobile, hasDesktop].filter(Boolean).length;
  let detectedKind: ProjectKind = "general";
  if (platformCount >= 2) {
    detectedKind = "multi";
  } else if (hasMobile) {
    detectedKind = "mobile";
  } else if (hasDesktop) {
    detectedKind = "desktop";
  } else if (hasWeb) {
    detectedKind = "web";
  }

  const suggested = new Set<string>();
  if (hasWeb) suggested.add("web-frontend");
  if (hasMobile) suggested.add("mobile-engineering");
  if (hasDesktop) suggested.add("desktop-engineering");
  if (hasBackend || hasWeb || hasMobile) suggested.add("backend-data");
  if (hasAi) suggested.add("ai-agent-engineering");
  if (hasPayments) suggested.add("payments-billing");
  if (hasX) suggested.add("x-growth");
  if (hasWeb || hasMobile || hasDesktop) {
    suggested.add("ui-ux-design");
    suggested.add("security-privacy");
  } else if (hasBackend) {
    suggested.add("security-privacy");
    if (hasDevOps) suggested.add("devops-infra");
    suggested.add("testing-qa");
    suggested.add("product-strategy");
  } else if (detectedKind === "general") {
    signals.push("General or non-code project workspace");
    suggested.add("product-strategy");
    suggested.add("ui-ux-design");
    suggested.add("testing-qa");
  }
  if (hasDevOps && suggested.size < 5) {
    suggested.add("release-deploy");
    if (suggested.size < 5) {
      suggested.add("devops-infra");
    }
  }

  // Keep default recommendation focused (3 to 5 experts)
  const suggestedSlugs = Array.from(suggested).slice(0, 5);
  if (suggestedSlugs.length < 3) {
    for (const fallback of ["ui-ux-design", "testing-qa", "product-strategy"]) {
      if (suggestedSlugs.length < 3 && !suggestedSlugs.includes(fallback)) {
        suggestedSlugs.push(fallback);
      }
    }
  }

  return {
    detectedKind,
    detectedSignals: signals,
    suggestedSlugs,
    isGitRepo: gitState.isGitRepo,
    gitBranch: gitState.gitBranch,
  };
}

// -------------------- Git Worktrees (Isolated Parallel Branches) --------------------

function sanitizeWorktreeBranch(raw?: string): string {
  const base = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9/_-]+/g, "-")
    .replace(/\/+/g, "/")
    .replace(/^[-/]+|[-/]+$/g, "")
    .slice(0, 60);
  if (base && !base.startsWith("-") && !base.includes("..")) {
    return base;
  }
  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(4, 12);
  const rand = Math.random().toString(36).slice(2, 6);
  return `bldy/wt-${stamp}-${rand}`;
}

export async function createGitWorktree(
  repoFolder: string,
  projectId: string,
  requestedBranch?: string,
  fromBranch?: string
): Promise<{ worktreePath: string; branch: string }> {
  const gitState = await inspectGitState(repoFolder);
  if (!gitState.isGitRepo) {
    throw new Error("Project folder is not a Git repository. Initialize Git first to use worktrees.");
  }
  const { stdout: topOut } = await execFileAsync("git", ["rev-parse", "--show-toplevel"], {
    cwd: repoFolder,
    timeout: 6000,
  });
  const gitRoot = topOut.trim();
  const relSubdir = path.relative(fs.realpathSync(gitRoot), fs.realpathSync(repoFolder));
  const safeSubdir =
    relSubdir && !relSubdir.startsWith("..") && !path.isAbsolute(relSubdir) ? relSubdir : "";
  try {
    await execFileAsync("git", ["rev-parse", "--verify", "HEAD"], {
      cwd: gitRoot,
      timeout: 5000,
    });
  } catch {
    throw new Error("Repository needs at least one commit before creating an isolated worktree.");
  }

  let branch = sanitizeWorktreeBranch(requestedBranch);
  const dirSlug = `${branch.replace(/\//g, "-")}-${Date.now().toString(36).slice(-4)}`;
  const projectWorktreesRoot = path.join(getManagedWorktreesDir(), projectId);
  fs.mkdirSync(projectWorktreesRoot, { recursive: true, mode: 0o700 });
  const worktreeRootPath = path.join(projectWorktreesRoot, dirSlug);

  // Check if branch already exists
  let branchExists = false;
  try {
    await execFileAsync("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], {
      cwd: gitRoot,
      timeout: 4000,
    });
    branchExists = true;
  } catch {
    branchExists = false;
  }

  try {
    if (fromBranch) {
      await execFileAsync("git", ["worktree", "add", "-b", branch, worktreeRootPath, `refs/heads/${fromBranch}`], {
        cwd: gitRoot, timeout: 20000,
      });
    } else if (branchExists) {
      // If user explicitly asked for an existing local branch, try attaching it directly if not already checked out
      let attached = false;
      if (requestedBranch && requestedBranch.trim()) {
        try {
          await execFileAsync("git", ["worktree", "add", worktreeRootPath, branch], {
            cwd: gitRoot,
            timeout: 20000,
          });
          attached = true;
        } catch {
          attached = false;
        }
      }
      if (!attached) {
        const altBranch = `${branch}-${Math.random().toString(36).slice(2, 5)}`;
        await execFileAsync("git", ["worktree", "add", "-b", altBranch, worktreeRootPath], {
          cwd: gitRoot,
          timeout: 20000,
        });
        branch = altBranch;
      }
    } else {
      await execFileAsync("git", ["worktree", "add", "-b", branch, worktreeRootPath], {
        cwd: gitRoot,
        timeout: 20000,
      });
    }
  } catch (err) {
    throw formatGitCommandError(err);
  }

  const worktreePath = path.join(worktreeRootPath, safeSubdir);
  if (!fs.existsSync(worktreePath)) {
    throw new Error(`The project subfolder is missing from branch ${branch}. Worktree left at ${worktreeRootPath}.`);
  }
  resolveThreadWorkspace({ worktreePath, worktreeBranch: branch }, { path: repoFolder });
  return { worktreePath, branch };
}

export async function locateGitWorktree(source: string, previous: string, folder: string, branch: string) {
  const candidate = { worktreePath: folder, worktreeBranch: branch };
  const cwd = resolveThreadWorkspace(candidate, { path: source }, previous);
  const root = await resolveGitTopLevel(cwd);
  if (!root) throw new Error("Unable to identify the selected worktree.");
  await execFileAsync("git", ["worktree", "repair", root], { cwd: source, timeout: 8000 });
  return resolveThreadWorkspace(candidate, { path: source });
}

export async function removeGitWorktree(
  repoFolder: string,
  worktreePath: string,
  branchToDelete?: string | null,
  forceBranchDelete = false
): Promise<{ branchDeleted: boolean; branchDeleteError: string | null }> {
  const liveBranch = await getGitCurrentBranch(worktreePath);
  const cwd = resolveThreadWorkspace({ worktreePath, worktreeBranch: liveBranch }, { path: repoFolder });
  const managed = fs.realpathSync(getManagedWorktreesDir());
  const root = fs.realpathSync((await execFileAsync("git", ["rev-parse", "--show-toplevel"], { cwd })).stdout.trim());
  const relative = path.relative(managed, root);
  if (relative.startsWith("..") || path.isAbsolute(relative) || relative.split(path.sep).length !== 2) {
    throw new Error("Only managed worktrees can be deleted. Detach the folder to keep its files.");
  }
  if (branchToDelete && branchToDelete !== liveBranch) throw new Error("Worktree branch changed.");
  if (await countDirtyGitWorktreeEntries(root, true)) {
    throw new Error("The worktree contains uncommitted or ignored files. Commit, stash or move them before removing it.");
  }
  // Never force, recursively delete the directory, or prune unrelated worktrees.
  await execFileAsync("git", ["worktree", "remove", root], { cwd: repoFolder, timeout: 15000 });
  let branchDeleted = false;
  let branchDeleteError: string | null = null;
  if (branchToDelete) {
    try {
      await execFileAsync("git", ["branch", forceBranchDelete ? "-D" : "-d", "--", branchToDelete], {
        cwd: repoFolder, timeout: 6000,
      });
      branchDeleted = true;
    } catch (err) {
      branchDeleteError = formatGitCommandError(err).message;
    }
  }
  return { branchDeleted, branchDeleteError };
}

export async function initGitRepo(repoFolder: string): Promise<{ isGitRepo: boolean; gitBranch: string | null }> {
  if (!repoFolder || !fs.existsSync(repoFolder)) {
    throw new Error("Workspace folder does not exist on disk.");
  }
  const existing = await inspectGitState(repoFolder);
  if (existing.isGitRepo) {
    return existing;
  }
  try {
    await execFileAsync("git", ["init", "-b", "main"], { cwd: repoFolder, timeout: 8000 });
  } catch {
    await execFileAsync("git", ["init"], { cwd: repoFolder, timeout: 8000 });
  }
  return inspectGitState(repoFolder);
}

export async function countDirtyGitWorktreeEntries(worktreePath: string, ignored = false): Promise<number> {
  const { stdout } = await execFileAsync("git", [
    "--no-optional-locks", "status", "--porcelain", "-z", "--untracked-files=normal",
    "--ignore-submodules=none", ...(ignored ? ["--ignored"] : []),
  ], { cwd: worktreePath, timeout: 10000, maxBuffer: 8 * 1024 * 1024 });
  return stdout.split("\0").filter(Boolean).length;
}

export async function getGitCurrentBranch(cwd: string): Promise<string | null> {
  if (!cwd || !fs.existsSync(cwd)) return null;
  try {
    const { stdout } = await execFileAsync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd,
      timeout: 4000,
    });
    const b = stdout.trim();
    return b && b !== "HEAD" ? b : null;
  } catch {
    return null;
  }
}

export async function getGitBranchDiff(
  repoFolder: string,
  requestedBase?: string
): Promise<{
  isGitRepo: boolean;
  currentBranch: string | null;
  baseBranch: string | null;
  aheadCount: number;
  behindCount: number;
  commits: Array<{
    hash: string;
    shortHash: string;
    subject: string;
    author: string;
    relativeTime: string;
  }>;
  files: Array<{
    path: string;
    status: string;
    additions: number;
    deletions: number;
    diff: string;
  }>;
  truncated?: boolean;
}> {
  if (!repoFolder || !fs.existsSync(repoFolder)) {
    return {
      isGitRepo: false,
      currentBranch: null,
      baseBranch: null,
      aheadCount: 0,
      behindCount: 0,
      commits: [],
      files: [],
    };
  }
  let gitRoot = "";
  try {
    const { stdout } = await execFileAsync("git", ["rev-parse", "--show-toplevel"], {
      cwd: repoFolder,
      timeout: 5000,
    });
    gitRoot = stdout.trim();
  } catch {
    return {
      isGitRepo: false,
      currentBranch: null,
      baseBranch: null,
      aheadCount: 0,
      behindCount: 0,
      commits: [],
      files: [],
    };
  }

  const currentBranch = await getGitCurrentBranch(gitRoot);
  // Resolve base branch: explicit request -> origin/HEAD -> main -> master -> develop
  let baseBranch: string | null = null;
  const candidates: string[] = [];
  if (requestedBase && requestedBase.trim() && !requestedBase.trim().startsWith("-")) {
    candidates.push(requestedBase.trim());
  }
  // Only auto-pick a base branch when not already on main/master (unless explicitly requested)
  if (!requestedBase && (currentBranch === "main" || currentBranch === "master")) {
    // Stay on base branch so we show recent commits cleanly without falsely diffing against a stale branch
  } else {
    try {
      const { stdout } = await execFileAsync(
        "git",
        ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"],
        { cwd: gitRoot, timeout: 3000 }
      );
      const rawOrigin = stdout.trim();
      const strippedOrigin = rawOrigin.replace(/^origin\//, "");
      if (strippedOrigin) candidates.push(strippedOrigin);
      if (rawOrigin && rawOrigin !== strippedOrigin) candidates.push(rawOrigin);
    } catch {
      // ignore
    }
    candidates.push("main", "master");
    if (currentBranch !== "main" && currentBranch !== "master") {
      candidates.push("develop");
    }
  }

  for (const cand of candidates) {
    if (cand === currentBranch) continue;
    try {
      await execFileAsync("git", ["rev-parse", "--verify", "--quiet", cand], {
        cwd: gitRoot,
        timeout: 3000,
      });
      baseBranch = cand;
      break;
    } catch {
      // try next
    }
  }

  // Recent commits (branch-exclusive if baseBranch exists, otherwise last 15 commits on HEAD)
  const commits: Array<{
    hash: string;
    shortHash: string;
    subject: string;
    author: string;
    relativeTime: string;
  }> = [];
  let aheadCount = 0;
  let behindCount = 0;

  if (baseBranch) {
    try {
      const { stdout: lr } = await execFileAsync(
        "git",
        ["rev-list", "--left-right", "--count", `${baseBranch}...HEAD`],
        { cwd: gitRoot, timeout: 5000 }
      );
      const parts = lr.trim().split(/\s+/);
      behindCount = Number(parts[0] ?? 0) || 0;
      aheadCount = Number(parts[1] ?? 0) || 0;
    } catch {
      // ignore
    }
  }

  try {
    const logRange = baseBranch ? `${baseBranch}..HEAD` : "HEAD";
    const { stdout: logOut } = await execFileAsync(
      "git",
      ["log", logRange, "-n", "25", "--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%cr"],
      { cwd: gitRoot, timeout: 6000 }
    );
    for (const line of logOut.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [hash, shortHash, subject, author, relativeTime] = line.split("\x1f");
      if (hash && shortHash) {
        commits.push({
          hash,
          shortHash,
          subject: subject ?? "",
          author: author ?? "",
          relativeTime: relativeTime ?? "",
        });
      }
    }
  } catch {
    // ignore
  }

  if (!baseBranch || aheadCount === 0) {
    return {
      isGitRepo: true,
      currentBranch,
      baseBranch,
      aheadCount,
      behindCount,
      commits,
      files: [],
    };
  }

  // Fetch file list + numstat in 2 fast git calls instead of N+1
  const files: Array<{
    path: string;
    status: string;
    additions: number;
    deletions: number;
    diff: string;
  }> = [];
  let truncated = false;

  try {
    const realGitRoot = fs.realpathSync(gitRoot);
    const realRepoFolder = fs.realpathSync(repoFolder);
    const relSubdir = path.relative(realGitRoot, realRepoFolder);
    const scopeArgs =
      relSubdir && !relSubdir.startsWith("..") && !path.isAbsolute(relSubdir)
        ? ["--", relSubdir.split(path.sep).join("/")]
        : [];
    const { stdout: nameStatus } = await execFileAsync(
      "git",
      ["-c", "core.quotepath=false", "diff", "-M", "--name-status", `${baseBranch}...HEAD`, ...scopeArgs],
      { cwd: gitRoot, timeout: 8000, maxBuffer: 4 * 1024 * 1024 }
    );
    const { stdout: numstat } = await execFileAsync(
      "git",
      ["-c", "core.quotepath=false", "diff", "-M", "--numstat", `${baseBranch}...HEAD`, ...scopeArgs],
      { cwd: gitRoot, timeout: 8000, maxBuffer: 4 * 1024 * 1024 }
    );
    const statMap = new Map<string, { additions: number; deletions: number }>();
    for (const line of numstat.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parts = line.split("\t");
      if (parts.length >= 3) {
        const rawPath = parts[parts.length - 1];
        const destPath = rawPath.includes(" => ")
          ? rawPath
              .replace(/\{[^{}]* => ([^{}]*)\}/g, "$1")
              .replace(/^.* => /, "")
              .replace(/\/+/g, "/")
          : rawPath;
        const st = {
          additions: Number(parts[0]) || 0,
          deletions: Number(parts[1]) || 0,
        };
        statMap.set(rawPath, st);
        statMap.set(destPath, st);
      }
    }

    const entries = nameStatus
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0)
      .map((line) => {
        const parts = line.split("\t");
        const status = (parts[0] ?? "M").slice(0, 1);
        const filePath = parts[parts.length - 1] ?? "";
        const oldPath = parts.length >= 3 ? parts[1] ?? "" : "";
        return { status, filePath, oldPath };
      })
      .filter((e) => Boolean(e.filePath) && !/(?:^|\/)\.bldy(?:\/|$)/.test(e.filePath));

    if (entries.length > 60) {
      truncated = true;
    }
    const capped = entries.slice(0, 60);
    const cappedPathSet = new Set<string>();
    for (const entry of capped) {
      cappedPathSet.add(entry.filePath);
      if (entry.oldPath) cappedPathSet.add(entry.oldPath);
    }
    const cappedPathArgs = cappedPathSet.size > 0 ? ["--", ...Array.from(cappedPathSet)] : scopeArgs;

    // Single bulk git diff scoped strictly to capped files so huge lockfiles elsewhere cannot truncate diffs
    const { stdout: bulkDiff } =
      capped.length > 0
        ? await execFileAsync(
            "git",
            [
              "-c",
              "core.quotepath=false",
              "-c",
              "diff.noprefix=false",
              "-c",
              "diff.mnemonicPrefix=false",
              "diff",
              "-M",
              "--no-ext-diff",
              "--no-color",
              "-U3",
              `${baseBranch}...HEAD`,
              ...cappedPathArgs,
            ],
            { cwd: gitRoot, timeout: 12000, maxBuffer: 12 * 1024 * 1024 }
          ).catch(() => ({ stdout: "" }))
        : { stdout: "" };
    const diffByPath = new Map<string, string>();
    const unquoteDiffPath = (raw: string) => {
      const trimmed = raw.trim();
      if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
        return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
      }
      return trimmed;
    };
    if (bulkDiff) {
      const sections = bulkDiff.split(/(?=^diff --git )/m);
      for (const sec of sections) {
        if (!sec.startsWith("diff --git ")) continue;
        // Prefer rename-to / +++ b/ header for exact path resolution even when filenames contain spaces or " b/"
        let resolvedPath = "";
        const renameTo = sec.match(/^rename to (.+)$/m);
        const plusLine = sec.match(/^\+\+\+ (?:"b\/(.+?)"|b\/(.+?))$/m);
        const minusLine = sec.match(/^--- (?:"a\/(.+?)"|a\/(.+?))$/m);
        if (renameTo?.[1]) {
          resolvedPath = unquoteDiffPath(renameTo[1]);
        } else if (plusLine && (plusLine[1] || plusLine[2])) {
          resolvedPath = unquoteDiffPath(plusLine[1] ?? plusLine[2]);
        } else if (minusLine && (minusLine[1] || minusLine[2])) {
          resolvedPath = unquoteDiffPath(minusLine[1] ?? minusLine[2]);
        } else {
          const headerLine = sec.split(/\r?\n/, 1)[0] ?? "";
          const quotedMatch = headerLine.match(/^diff --git (?:"a\/.+?"|a\/.+?) "b\/(.+)"$/);
          const plainMatch = headerLine.match(/^diff --git a\/(.+?) b\/(.+)$/);
          resolvedPath = unquoteDiffPath(quotedMatch?.[1] ?? plainMatch?.[2] ?? "");
        }
        if (resolvedPath) {
          diffByPath.set(resolvedPath, sec.slice(0, 32_000));
        }
      }
    }
    for (const entry of capped) {
      const st = statMap.get(entry.filePath) ?? { additions: 0, deletions: 0 };
      files.push({
        path: entry.filePath,
        status: entry.status,
        additions: st.additions,
        deletions: st.deletions,
        diff: diffByPath.get(entry.filePath) ?? "",
      });
    }
  } catch {
    // ignore
  }

  return {
    isGitRepo: true,
    currentBranch,
    baseBranch,
    aheadCount,
    behindCount,
    commits,
    files,
    truncated,
  };
}

export async function mergeGitWorktreeBranch(
  repoFolder: string,
  branch: string,
  worktreePath?: string | null
): Promise<{ summary: string; commitHash: string; targetBranch: string }> {
  const cleanBranch = branch.trim();
  if (!cleanBranch || cleanBranch.startsWith("-")) {
    throw new Error("Invalid worktree branch name.");
  }
  if (worktreePath) {
    resolveThreadWorkspace({ worktreePath, worktreeBranch: branch }, { path: repoFolder });
    const dirtyCount = await countDirtyGitWorktreeEntries(worktreePath);
    if (dirtyCount > 0) {
      throw new Error(
        `This worktree has ${dirtyCount} uncommitted ${dirtyCount === 1 ? "change" : "changes"}. Commit or stash them in the Changes tab before merging so your edits are not lost.`
      );
    }
  }
  const { stdout: topOut } = await execFileAsync("git", ["rev-parse", "--show-toplevel"], {
    cwd: repoFolder,
    timeout: 6000,
  });
  const gitRoot = topOut.trim();
  const { stdout: statusOut } = await execFileAsync(
    "git",
    ["status", "--porcelain"],
    {
      cwd: gitRoot,
      timeout: 6000,
    }
  );
  const nonBldyDirty = statusOut
    .split(/\r?\n/)
    .filter((line) => {
      if (line.trim().length === 0) return false;
      const rel = line.slice(3).trim().replace(/^"(.*)"$/, "$1");
      return !/(?:^|\/)\.bldy(?:\/|$)/.test(rel);
    });
  if (nonBldyDirty.length > 0) {
    throw new Error(
      "Your main workspace has uncommitted or untracked changes. Commit or stash them before merging the worktree branch."
    );
  }
  const { stdout: branchOut } = await execFileAsync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: gitRoot,
    timeout: 4000,
  }).catch(() => ({ stdout: "main" }));
  const targetBranch = branchOut.trim() || "main";
  try {
    const { stdout } = await execFileAsync("git", ["merge", "--no-edit", cleanBranch], {
      cwd: gitRoot,
      timeout: 30000,
    });
    const { stdout: hashOut } = await execFileAsync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: gitRoot,
      timeout: 4000,
    });
    return {
      summary: stdout.trim() || `Merged ${cleanBranch} into ${targetBranch} cleanly.`,
      commitHash: hashOut.trim(),
      targetBranch,
    };
  } catch (mergeErr) {
    let conflictedList: string[] = [];
    try {
      const { stdout: unmerged } = await execFileAsync(
        "git",
        ["diff", "--name-only", "--diff-filter=U"],
        { cwd: gitRoot, timeout: 4000 }
      );
      conflictedList = unmerged
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 6);
    } catch {
      // ignore
    }
    // Abort conflicted merge cleanly so main workspace isn't left wedged
    await execFileAsync("git", ["merge", "--abort"], { cwd: gitRoot, timeout: 6000 }).catch(() => undefined);
    if (conflictedList.length > 0) {
      throw new Error(
        `Merge conflict merging "${cleanBranch}" into "${targetBranch}" (aborted cleanly). Conflicting files: ${conflictedList.join(", ")}. Rebase or resolve inside the worktree first.`
      );
    }
    throw formatGitCommandError(mergeErr);
  }
}

// -------------------- Git Turn Checkpoints (Non-Intrusive Snapshots) --------------------

export { captureGitCheckpoint, restoreGitCheckpoint } from "./gitCheckpoints.js";

export async function getGitDiffSummaryForCommit(folderPath: string): Promise<{
  statusText: string;
  diffText: string;
  stagedOnly: boolean;
}> {
  const { stdout: topOut } = await execFileAsync("git", ["rev-parse", "--show-toplevel"], {
    cwd: folderPath,
    timeout: 5000,
  });
  const gitRoot = topOut.trim();
  const { stdout: statusOut } = await execFileAsync("git", ["status", "--short"], {
    cwd: gitRoot,
    timeout: 6000,
  });
  const { stdout: stagedDiff } = await execFileAsync("git", ["diff", "--cached"], {
    cwd: gitRoot,
    timeout: 10000,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (stagedDiff.trim()) {
    return {
      statusText: statusOut.trim().slice(0, 2500),
      diffText: stagedDiff.trim().slice(0, 10000),
      stagedOnly: true,
    };
  }
  const { stdout: workDiff } = await execFileAsync("git", ["diff"], {
    cwd: gitRoot,
    timeout: 10000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return {
    statusText: statusOut.trim().slice(0, 2500),
    diffText: workDiff.trim().slice(0, 10000),
    stagedOnly: false,
  };
}

// -------------------- "Open In..." Local App Launcher --------------------

const MAC_OPEN_TARGETS: Array<OpenInAppTarget & { appName: string; bundlePaths: string[] }> = [
  {
    id: "cursor",
    name: "Cursor",
    kind: "editor",
    appName: "Cursor",
    bundlePaths: ["/Applications/Cursor.app", path.join(os.homedir(), "Applications/Cursor.app")],
  },
  {
    id: "vscode",
    name: "VS Code",
    kind: "editor",
    appName: "Visual Studio Code",
    bundlePaths: [
      "/Applications/Visual Studio Code.app",
      path.join(os.homedir(), "Applications/Visual Studio Code.app"),
    ],
  },
  {
    id: "zed",
    name: "Zed",
    kind: "editor",
    appName: "Zed",
    bundlePaths: ["/Applications/Zed.app", path.join(os.homedir(), "Applications/Zed.app")],
  },
  {
    id: "ghostty",
    name: "Ghostty",
    kind: "terminal",
    appName: "Ghostty",
    bundlePaths: ["/Applications/Ghostty.app", path.join(os.homedir(), "Applications/Ghostty.app")],
  },
  {
    id: "iterm",
    name: "iTerm",
    kind: "terminal",
    appName: "iTerm",
    bundlePaths: ["/Applications/iTerm.app", path.join(os.homedir(), "Applications/iTerm.app")],
  },
  {
    id: "terminal",
    name: "Terminal",
    kind: "terminal",
    appName: "Terminal",
    bundlePaths: ["/System/Applications/Utilities/Terminal.app"],
  },
  {
    id: "finder",
    name: "Finder",
    kind: "finder",
    appName: "Finder",
    bundlePaths: ["/System/Library/CoreServices/Finder.app"],
  },
];

export function listOpenInTargets(): OpenInAppTarget[] {
  if (process.platform === "darwin") {
    return MAC_OPEN_TARGETS.filter(
      (t) =>
        t.id === "finder" ||
        t.id === "terminal" ||
        t.bundlePaths.some((p) => fs.existsSync(p))
    ).map(({ id, name, kind }) => ({ id, name, kind }));
  }
  return [
    { id: "vscode", name: "VS Code", kind: "editor" },
    { id: "finder", name: "File Explorer", kind: "finder" },
  ];
}

export async function openPathInApp(targetPath: string, appId: string): Promise<void> {
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error("Target folder does not exist on disk.");
  }
  if (process.platform === "darwin") {
    const match = MAC_OPEN_TARGETS.find((t) => t.id === appId);
    if (!match) {
      throw new Error(`Unsupported target application "${appId}".`);
    }
    if (match.id === "finder") {
      await execFileAsync("open", [resolved], { timeout: 6000 });
    } else {
      await execFileAsync("open", ["-a", match.appName, resolved], { timeout: 8000 });
    }
    return;
  }
  if (process.platform === "win32") {
    if (appId === "vscode") {
      await execFileAsync("code", [resolved], { timeout: 6000 });
    } else {
      await execFileAsync("explorer", [resolved], { timeout: 6000 });
    }
    return;
  }
  if (appId === "vscode") {
    await execFileAsync("code", [resolved], { timeout: 6000 });
  } else {
    await execFileAsync("xdg-open", [resolved], { timeout: 6000 });
  }
}
