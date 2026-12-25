import { selectHits, transcriptHit, type TranscriptHit, type TranscriptWindow } from "../shared/transcriptSearch.js";
import { isProjectIcon } from "../shared/projectIcons.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isProcessAlive } from "./processAlive.js";
import type {
  ArchiveSearchResult,
  ArchivedProjectSummary,
  ArchivedThreadPreview,
  ArchivedThreadSummary,
  AutomationRun,
  AutomationRunStatus,
  AutomationScheduleType,
  AutomationTask,
  AutomationTaskKind,
  AutomationThreadMode,
  AutomationTriggerSource,
  ConsultationDepth,
  ExpertConsultationItem,
  ForumConsensus,
  ForumDiscussionDepth,
  ForumParticipant,
  ForumPost,
  ForumPostKind,
  ForumTopic,
  ForumTopicStatus,
  GlobalSearchMessageHit,
  GlobalSearchResponse,
  GlobalSearchThreadHit,
  McpScope,
  McpServerRecord,
  McpTransport,
  Message,
  MessageAttachment,
  Project,
  ProjectKind,
  QueuedCommand,
  ReferenceCitation,
  TeamOrchestration,
  Thread,
  ToolCallRecord,
  TurnUsage,
} from "../shared/types.js";

export function getAppDataDir(): string {
  const override = process.env.BLDY_DATA_DIR;
  const dir = override ? path.resolve(override) : path.join(os.homedir(), ".bldy");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function getManagedWorkspacesDir(): string {
  const dir = path.join(getAppDataDir(), "workspaces");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function getManagedWorktreesDir(): string {
  const dir = path.join(getAppDataDir(), "worktrees");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function getGlobalExpertsDir(): string {
  const dir = path.join(getAppDataDir(), "global-experts");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function getAppManagedProjectExpertsDir(projectId: string): string {
  if (!/^[a-z0-9_-]{4,64}$/i.test(projectId)) {
    throw new Error("Invalid project ID.");
  }
  const dir = path.join(getAppDataDir(), "projects", projectId, "experts");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export class HarnessDb {
  public readonly db: DatabaseSync;
  private closed = false;
  private txDepth = 0;
  private txSavepointSeq = 0;

  constructor(dbPath?: string) {
    const resolved = dbPath ?? path.join(getAppDataDir(), "bldy.sqlite");
    fs.mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(resolved);
    try {
      fs.chmodSync(resolved, 0o600);
    } catch {
      // ignore chmod failures on non-POSIX filesystems
    }
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    for (const sidecar of [`${resolved}-wal`, `${resolved}-shm`]) {
      try {
        if (fs.existsSync(sidecar)) fs.chmodSync(sidecar, 0o600);
      } catch {
        // ignore chmod failures on non-POSIX filesystems
      }
    }
    // Keep trigger replacement atomic with respect to turns on another connection.
    this.transaction(() => this.migrate());
  }

  public transaction<T>(fn: () => T): T {
    const isOuter = this.txDepth === 0;
    const spName = isOuter ? null : `sp_${++this.txSavepointSeq}`;
    if (isOuter) {
      this.db.exec("BEGIN IMMEDIATE");
    } else {
      this.db.exec(`SAVEPOINT ${spName}`);
    }
    this.txDepth += 1;
    try {
      const result = fn();
      if (isOuter) {
        this.db.exec("COMMIT");
      } else {
        this.db.exec(`RELEASE SAVEPOINT ${spName}`);
      }
      return result;
    } catch (err) {
      try {
        if (isOuter) {
          this.db.exec("ROLLBACK");
        } else {
          this.db.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
          this.db.exec(`RELEASE SAVEPOINT ${spName}`);
        }
      } catch {
        // ignore rollback error
      }
      throw err;
    } finally {
      this.txDepth = Math.max(0, this.txDepth - 1);
    }
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      // ignore checkpoint failure during shutdown
    }
    try {
      this.db.close();
    } catch {
      // ignore
    }
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL,
        folders_json TEXT NOT NULL DEFAULT '[]',
        kind TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        is_git_repo INTEGER NOT NULL DEFAULT 0,
        git_branch TEXT,
        store_experts_in_repo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        provider_id TEXT NOT NULL DEFAULT 'antigravity',
        provider_session_id TEXT,
        model TEXT,
        thought_level TEXT,
        mode TEXT NOT NULL DEFAULT 'default',
        consultation_depth TEXT NOT NULL DEFAULT 'auto_fast',
        experts_only INTEGER NOT NULL DEFAULT 0,
        is_running INTEGER NOT NULL DEFAULT 0,
        run_owner_pid INTEGER,
        has_unread INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        thoughts TEXT NOT NULL DEFAULT '',
        attachments_json TEXT NOT NULL DEFAULT '[]',
        orchestration_json TEXT,
        consultations_json TEXT NOT NULL DEFAULT '[]',
        tool_calls_json TEXT NOT NULL DEFAULT '[]',
        usage_json TEXT,
        status TEXT NOT NULL DEFAULT 'done',
        error_message TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS turn_receipts (
        key TEXT PRIMARY KEY,
        fingerprint TEXT NOT NULL,
        receipt TEXT
      );

      CREATE TABLE IF NOT EXISTS thread_context (
        thread_id TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
        through_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        summary_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_threads_project ON threads(project_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS expert_chunks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id TEXT NOT NULL,
        expert_slug TEXT NOT NULL,
        source_kind TEXT NOT NULL,
        file_name TEXT NOT NULL,
        title TEXT NOT NULL,
        source_url TEXT,
        body TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_expert_chunks_lookup
        ON expert_chunks(project_id, expert_slug);

      CREATE VIRTUAL TABLE IF NOT EXISTS expert_chunks_fts USING fts5(
        title,
        body,
        content='expert_chunks',
        content_rowid='id',
        tokenize='porter unicode61'
      );

      CREATE TRIGGER IF NOT EXISTS expert_chunks_ai AFTER INSERT ON expert_chunks BEGIN
        INSERT INTO expert_chunks_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
      END;

      CREATE TRIGGER IF NOT EXISTS expert_chunks_ad AFTER DELETE ON expert_chunks BEGIN
        INSERT INTO expert_chunks_fts(expert_chunks_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
      END;

      CREATE TRIGGER IF NOT EXISTS expert_chunks_au AFTER UPDATE ON expert_chunks BEGIN
        INSERT INTO expert_chunks_fts(expert_chunks_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
        INSERT INTO expert_chunks_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
      END;

      CREATE TABLE IF NOT EXISTS forum_topics (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        source_thread_id TEXT,
        title TEXT NOT NULL,
        prompt TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        depth TEXT NOT NULL DEFAULT 'full',
        participants_json TEXT NOT NULL DEFAULT '[]',
        consensus_json TEXT,
        pinned INTEGER NOT NULL DEFAULT 0,
        is_running INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS forum_posts (
        id TEXT PRIMARY KEY,
        topic_id TEXT NOT NULL REFERENCES forum_topics(id) ON DELETE CASCADE,
        author_type TEXT NOT NULL,
        author_slug TEXT NOT NULL,
        author_name TEXT NOT NULL,
        author_role TEXT NOT NULL,
        author_field TEXT NOT NULL DEFAULT '',
        author_color TEXT NOT NULL DEFAULT '#6E73FF',
        kind TEXT NOT NULL DEFAULT 'position',
        round INTEGER NOT NULL DEFAULT 1,
        reply_to_post_id TEXT,
        mentions_json TEXT NOT NULL DEFAULT '[]',
        content TEXT NOT NULL DEFAULT '',
        citations_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_forum_topics_project
        ON forum_topics(project_id, pinned DESC, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_forum_posts_topic
        ON forum_posts(topic_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS thread_queue (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        content TEXT NOT NULL DEFAULT '',
        attachments_json TEXT NOT NULL DEFAULT '[]',
        model TEXT,
        thought_level TEXT,
        mode TEXT NOT NULL DEFAULT 'default',
        consultation_depth TEXT NOT NULL DEFAULT 'auto_fast',
        experts_only INTEGER NOT NULL DEFAULT 0,
        position INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_thread_queue_order
        ON thread_queue(thread_id, position ASC, created_at ASC);

      CREATE TABLE IF NOT EXISTS automation_tasks (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT 'agent',
        prompt TEXT NOT NULL DEFAULT '',
        command TEXT NOT NULL DEFAULT '',
        schedule_type TEXT NOT NULL DEFAULT 'daily',
        interval_minutes INTEGER,
        time_of_day TEXT,
        days_of_week_json TEXT NOT NULL DEFAULT '[]',
        cron_expression TEXT,
        run_at TEXT,
        provider_id TEXT NOT NULL DEFAULT 'antigravity',
        model TEXT,
        thought_level TEXT,
        mode TEXT NOT NULL DEFAULT 'accept-edits',
        consultation_depth TEXT NOT NULL DEFAULT 'auto_fast',
        thread_mode TEXT NOT NULL DEFAULT 'new_thread',
        dedicated_thread_id TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        notify_on_complete INTEGER NOT NULL DEFAULT 1,
        skip_if_running INTEGER NOT NULL DEFAULT 1,
        last_run_at TEXT,
        last_run_status TEXT,
        next_run_at TEXT,
        run_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_automation_tasks_project
        ON automation_tasks(project_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_automation_tasks_due
        ON automation_tasks(enabled, next_run_at);

      CREATE TABLE IF NOT EXISTS automation_runs (
        id TEXT PRIMARY KEY,
        task_id TEXT REFERENCES automation_tasks(id) ON DELETE SET NULL,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        task_name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'agent',
        trigger_source TEXT NOT NULL DEFAULT 'manual',
        status TEXT NOT NULL DEFAULT 'running',
        thread_id TEXT,
        message_id TEXT,
        terminal_run_id TEXT,
        prompt_or_command TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        error_message TEXT,
        exit_code INTEGER,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        duration_ms INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_automation_runs_project
        ON automation_runs(project_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_automation_runs_task
        ON automation_runs(task_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_automation_runs_status
        ON automation_runs(status, started_at DESC);

      CREATE TABLE IF NOT EXISTS mcp_servers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        transport TEXT NOT NULL DEFAULT 'stdio',
        command TEXT NOT NULL DEFAULT '',
        args_json TEXT NOT NULL DEFAULT '[]',
        url TEXT NOT NULL DEFAULT '',
        env_json TEXT NOT NULL DEFAULT '{}',
        headers_json TEXT NOT NULL DEFAULT '{}',
        scope TEXT NOT NULL DEFAULT 'global',
        project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
        enabled INTEGER NOT NULL DEFAULT 1,
        synced_providers_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_mcp_servers_scope
        ON mcp_servers(scope, project_id, updated_at DESC);
    `);

    // Safe additive migrations for existing local databases
    const projCols = this.db
      .prepare("PRAGMA table_info(projects)")
      .all() as Array<{ name: string }>;
    if (!projCols.some(c => c.name === "allowed_provider_ids")) {
      this.db.exec("ALTER TABLE projects ADD COLUMN allowed_provider_ids TEXT;");
    }
    if (!projCols.some((c) => c.name === "icon")) {
      this.db.exec("ALTER TABLE projects ADD COLUMN icon TEXT;");
    }
    if (!projCols.some((c) => c.name === "folders_json")) {
      this.db.exec("ALTER TABLE projects ADD COLUMN folders_json TEXT NOT NULL DEFAULT '[]';");
    }
    if (!projCols.some((c) => c.name === "archived_at")) {
      this.db.exec("ALTER TABLE projects ADD COLUMN archived_at TEXT;");
    }

    const threadCols = this.db
      .prepare("PRAGMA table_info(threads)")
      .all() as Array<{ name: string }>;
    if (!threadCols.some((c) => c.name === "run_owner_pid")) {
      this.db.exec("ALTER TABLE threads ADD COLUMN run_owner_pid INTEGER;");
    }
    if (!threadCols.some((c) => c.name === "archived_at")) {
      this.db.exec("ALTER TABLE threads ADD COLUMN archived_at TEXT;");
    }
    if (!threadCols.some((c) => c.name === "is_muted")) {
      this.db.exec("ALTER TABLE threads ADD COLUMN is_muted INTEGER NOT NULL DEFAULT 0;");
    }
    if (!threadCols.some((c) => c.name === "pinned")) {
      this.db.exec("ALTER TABLE threads ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;");
    }
    if (!threadCols.some((c) => c.name === "worktree_path")) {
      this.db.exec("ALTER TABLE threads ADD COLUMN worktree_path TEXT;");
    }
    if (!threadCols.some((c) => c.name === "worktree_project_path")) {
      this.db.exec(`ALTER TABLE threads ADD COLUMN worktree_project_path TEXT;
        UPDATE threads SET worktree_project_path = (SELECT path FROM projects WHERE id = threads.project_id)
        WHERE worktree_path IS NOT NULL;`);
    }
    if (!threadCols.some((c) => c.name === "worktree_branch")) {
      this.db.exec("ALTER TABLE threads ADD COLUMN worktree_branch TEXT;");
    }
    if (!threadCols.some((c) => c.name === "section")) {
      this.db.exec("ALTER TABLE threads ADD COLUMN section TEXT;");
    }
    if (!threadCols.some((c) => c.name === "is_subagent")) {
      this.db.exec("ALTER TABLE threads ADD COLUMN is_subagent INTEGER NOT NULL DEFAULT 0;");
    }
    if (!threadCols.some((c) => c.name === "parent_thread_id")) {
      this.db.exec("ALTER TABLE threads ADD COLUMN parent_thread_id TEXT;");
    }
    if (!threadCols.some((c) => c.name === "subagent_role")) {
      this.db.exec("ALTER TABLE threads ADD COLUMN subagent_role TEXT;");
    }

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_projects_archived ON projects(archived_at, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_threads_archived ON threads(archived_at, project_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at);
      CREATE INDEX IF NOT EXISTS idx_messages_status ON messages(status);
      CREATE INDEX IF NOT EXISTS idx_forum_topics_source_thread ON forum_topics(source_thread_id);
    `);

    const msgCols = this.db
      .prepare("PRAGMA table_info(messages)")
      .all() as Array<{ name: string }>;
    if (!msgCols.some((c) => c.name === "loop_pass_json")) {
      this.db.exec("ALTER TABLE messages ADD COLUMN loop_pass_json TEXT;");
    }
    if (!msgCols.some((c) => c.name === "turn_plan_json")) {
      this.db.exec("ALTER TABLE messages ADD COLUMN turn_plan_json TEXT;");
    }
    if (!msgCols.some((c) => c.name === "attachments_json")) {
      this.db.exec("ALTER TABLE messages ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]';");
    }
    if (!msgCols.some((c) => c.name === "orchestration_json")) {
      this.db.exec("ALTER TABLE messages ADD COLUMN orchestration_json TEXT;");
    }
    if (!msgCols.some((c) => c.name === "provider_id")) {
      this.db.exec("ALTER TABLE messages ADD COLUMN provider_id TEXT;");
    }
    if (!msgCols.some((c) => c.name === "model")) {
      this.db.exec("ALTER TABLE messages ADD COLUMN model TEXT;");
    }
    if (!msgCols.some((c) => c.name === "cloned_from_message_id")) {
      this.db.exec("ALTER TABLE messages ADD COLUMN cloned_from_message_id TEXT;");
    }
    if (!msgCols.some((c) => c.name === "checkpoint_ref")) {
      this.db.exec("ALTER TABLE messages ADD COLUMN checkpoint_ref TEXT;");
    }

    const queueCols = this.db
      .prepare("PRAGMA table_info(thread_queue)")
      .all() as Array<{ name: string }>;
    if (!queueCols.some((c) => c.name === "provider_id")) {
      this.db.exec("ALTER TABLE thread_queue ADD COLUMN provider_id TEXT;");
    }

    const autoRunCols = this.db
      .prepare("PRAGMA table_info(automation_runs)")
      .all() as Array<{ name: string }>;
    if (!autoRunCols.some((c) => c.name === "provider_id")) {
      this.db.exec("ALTER TABLE automation_runs ADD COLUMN provider_id TEXT;");
    }
    if (!autoRunCols.some((c) => c.name === "model")) {
      this.db.exec("ALTER TABLE automation_runs ADD COLUMN model TEXT;");
    }
    if (!autoRunCols.some((c) => c.name === "thought_level")) {
      this.db.exec("ALTER TABLE automation_runs ADD COLUMN thought_level TEXT;");
    }
    if (!autoRunCols.some((c) => c.name === "mode")) {
      this.db.exec("ALTER TABLE automation_runs ADD COLUMN mode TEXT;");
    }
    if (!autoRunCols.some((c) => c.name === "consultation_depth")) {
      this.db.exec("ALTER TABLE automation_runs ADD COLUMN consultation_depth TEXT;");
    }

    // Other servers may be streaming into this database. Only turn recovery
    // can decide whether a stream was interrupted, after the triggers are ready.
    this.db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
        content,
        content='messages',
        content_rowid='rowid',
        tokenize='porter unicode61'
      );

      DROP TRIGGER IF EXISTS messages_fts_ai;
      DROP TRIGGER IF EXISTS messages_fts_ad;
      DROP TRIGGER IF EXISTS messages_fts_au;
      DROP TRIGGER IF EXISTS messages_fts_au_finish;
      DROP TRIGGER IF EXISTS messages_fts_au_edit;
      DROP TRIGGER IF EXISTS messages_fts_au_unindex;
    `);

    // Gate ALL FTS5 triggers consistently on status != 'streaming' so external-content doclists
    // never desynchronize when streaming turns flush chunks or finish.
    this.db.exec(`
      CREATE TRIGGER messages_fts_ai AFTER INSERT ON messages
      WHEN new.status != 'streaming' BEGIN
        INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
      END;

      CREATE TRIGGER messages_fts_ad AFTER DELETE ON messages
      WHEN old.status != 'streaming' BEGIN
        INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
      END;

      CREATE TRIGGER messages_fts_au_finish AFTER UPDATE OF content, status ON messages
      WHEN old.status = 'streaming' AND new.status != 'streaming' BEGIN
        INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
      END;

      CREATE TRIGGER messages_fts_au_edit AFTER UPDATE OF content, status ON messages
      WHEN old.status != 'streaming' AND new.status != 'streaming' AND old.content != new.content BEGIN
        INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
        INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
      END;

      CREATE TRIGGER messages_fts_au_unindex AFTER UPDATE OF content, status ON messages
      WHEN old.status != 'streaming' AND new.status = 'streaming' BEGIN
        INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
      END;

      CREATE INDEX IF NOT EXISTS idx_threads_project_sort
        ON threads(project_id, archived_at, pinned DESC, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_threads_parent
        ON threads(parent_thread_id);
      CREATE INDEX IF NOT EXISTS idx_messages_analytics
        ON messages(cloned_from_message_id, role, created_at);
      CREATE INDEX IF NOT EXISTS idx_forum_topics_created
        ON forum_topics(created_at);
      CREATE INDEX IF NOT EXISTS idx_forum_posts_created
        ON forum_posts(created_at);
    `);

    // One-time backfill / schema-v3 rebuild for messages_fts + real content integrity check (rank = 1)
    const msgTotal = (
      this.db.prepare("SELECT COUNT(*) AS c FROM messages WHERE status != 'streaming'").get() as
        | { c?: number }
        | undefined
    )?.c ?? 0;
    const ftsIndexedDocs = (
      this.db.prepare("SELECT COUNT(*) AS c FROM messages_fts_docsize").get() as
        | { c?: number }
        | undefined
    )?.c ?? 0;
    const ftsVer = this.getSetting("messages_fts_trigger_version");
    let needsRebuild = ftsVer !== "3" || msgTotal !== ftsIndexedDocs;
    // Rank 1 checks the entire external content table, including unfinished
    // messages deliberately excluded from the search index.
    if (!needsRebuild && msgTotal > 0 &&
        !this.db.prepare("SELECT 1 FROM messages WHERE status = 'streaming' LIMIT 1").get()) {
      try {
        this.db.exec("INSERT INTO messages_fts(messages_fts, rank) VALUES ('integrity-check', 1);");
      } catch {
        needsRebuild = true;
      }
    }
    if (needsRebuild) {
      this.transaction(() => {
        this.db.exec("INSERT INTO messages_fts(messages_fts) VALUES ('delete-all');");
        this.db.exec(
          "INSERT INTO messages_fts(rowid, content) SELECT rowid, content FROM messages WHERE status != 'streaming';"
        );
        this.setSetting("messages_fts_trigger_version", "3");
      });
    }
  }

  getSetting(key: string): string | null {
    const row = this.db
      .prepare("SELECT value FROM settings WHERE key = ?")
      .get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  setSetting(key: string, value: string | null): void {
    if (value === null) {
      this.db.prepare("DELETE FROM settings WHERE key = ?").run(key);
      return;
    }
    this.db
      .prepare(
        "INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(key, value);
  }

  listProjects(includeArchived = false): Project[] {
    const sql = includeArchived
      ? "SELECT * FROM projects ORDER BY updated_at DESC"
      : "SELECT * FROM projects WHERE archived_at IS NULL ORDER BY updated_at DESC";
    const rows = this.db.prepare(sql).all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapProject(r));
  }

  getProject(id: string): Project | null {
    const row = this.db
      .prepare("SELECT * FROM projects WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapProject(row) : null;
  }

  createProject(project: Project): Project {
    const folders = Array.isArray(project.folders) ? project.folders : [];
    this.db
      .prepare(
        `INSERT INTO projects (
          id, name, path, folders_json, kind, description, is_git_repo, git_branch,
          icon, store_experts_in_repo, created_at, updated_at, allowed_provider_ids
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        project.id,
        project.name,
        project.path,
        JSON.stringify(folders),
        project.kind,
        project.description,
        project.isGitRepo ? 1 : 0,
        project.gitBranch,
        project.icon ?? null,
        project.storeExpertsInRepo ? 1 : 0,
        project.createdAt,
        project.updatedAt,
        project.allowedProviderIds == null ? null : JSON.stringify(project.allowedProviderIds)
      );
    return { ...project, folders };
  }

  updateProject(
    id: string,
    patch: Partial<
      Pick<
        Project,
        "name" | "path" | "folders" | "kind" | "description" | "isGitRepo" | "gitBranch" | "storeExpertsInRepo" | "icon" | "allowedProviderIds"
      >
    >
  ): Project | null {
    const existing = this.getProject(id);
    if (!existing) return null;
    const next: Project = {
      ...existing,
      ...stripUndefined(patch),
      updatedAt: new Date().toISOString(),
    };
    const folders = Array.isArray(next.folders) ? next.folders : existing.folders;
    next.folders = folders;
    this.db
      .prepare(
        `UPDATE projects
         SET name = ?, path = ?, folders_json = ?, kind = ?, description = ?, is_git_repo = ?, git_branch = ?,
             icon = ?, store_experts_in_repo = ?, updated_at = ?, allowed_provider_ids = ?
         WHERE id = ?`
      )
      .run(
        next.name,
        next.path,
        JSON.stringify(folders),
        next.kind,
        next.description,
        next.isGitRepo ? 1 : 0,
        next.gitBranch,
        next.icon ?? null,
        next.storeExpertsInRepo ? 1 : 0,
        next.updatedAt,
        next.allowedProviderIds == null ? null : JSON.stringify(next.allowedProviderIds),
        id
      );
    return next;
  }

  archiveProject(id: string): Project | null {
    return this.transaction(() => {
      const existing = this.getProject(id);
      if (!existing) return null;
      const now = new Date().toISOString();
      this.db
        .prepare("UPDATE threads SET is_running = 0, run_owner_pid = NULL WHERE project_id = ?")
        .run(id);
      this.db
        .prepare("UPDATE forum_topics SET is_running = 0 WHERE project_id = ?")
        .run(id);
      this.db
        .prepare("UPDATE projects SET archived_at = ?, updated_at = ? WHERE id = ?")
        .run(now, now, id);
      return this.getProject(id);
    });
  }

  restoreProject(id: string): Project | null {
    const existing = this.getProject(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE projects SET archived_at = NULL, updated_at = ? WHERE id = ?")
      .run(now, id);
    return this.getProject(id);
  }

  deleteProject(id: string): void {
    this.transaction(() => {
      this.db.prepare("DELETE FROM expert_chunks WHERE project_id = ?").run(id);
      this.db.prepare("DELETE FROM projects WHERE id = ?").run(id);
    });
  }

  listThreads(projectId?: string, includeArchived = false): Thread[] {
    const rows = projectId
      ? (this.db
          .prepare(
            includeArchived
              ? "SELECT * FROM threads WHERE project_id = ? ORDER BY pinned DESC, updated_at DESC"
              : "SELECT * FROM threads WHERE project_id = ? AND archived_at IS NULL ORDER BY pinned DESC, updated_at DESC"
          )
          .all(projectId) as Array<Record<string, unknown>>)
      : (this.db
          .prepare(
            includeArchived
              ? "SELECT * FROM threads ORDER BY pinned DESC, updated_at DESC"
              : "SELECT * FROM threads WHERE archived_at IS NULL ORDER BY pinned DESC, updated_at DESC"
          )
          .all() as Array<Record<string, unknown>>);
    return rows.map((r) => this.mapThread(r));
  }

  getThread(id: string): Thread | null {
    const row = this.db
      .prepare("SELECT * FROM threads WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapThread(row) : null;
  }

  createThread(thread: Thread): Thread {
    this.db
      .prepare(
        `INSERT INTO threads (
          id, project_id, title, provider_id, provider_session_id, model,
          thought_level, mode, consultation_depth, experts_only, is_running, run_owner_pid,
          has_unread, is_muted, pinned, section, is_subagent, parent_thread_id, subagent_role,
          worktree_path, worktree_branch, worktree_project_path, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        thread.id,
        thread.projectId,
        thread.title,
        thread.providerId,
        thread.providerSessionId,
        thread.model,
        thread.thoughtLevel,
        thread.mode,
        thread.consultationDepth,
        thread.expertsOnly ? 1 : 0,
        thread.isRunning ? 1 : 0,
        thread.isRunning ? process.pid : null,
        thread.hasUnread ? 1 : 0,
        thread.isMuted ? 1 : 0,
        thread.pinned ? 1 : 0,
        thread.section ?? null,
        thread.isSubagent ? 1 : 0,
        thread.parentThreadId ?? null,
        thread.subagentRole ?? null,
        thread.worktreePath ?? null,
        thread.worktreeBranch ?? null,
        thread.worktreeProjectPath ?? null,
        thread.createdAt,
        thread.updatedAt
      );
    return thread;
  }

  updateThread(
    id: string,
    patch: Partial<
      Pick<
        Thread,
        | "projectId"
        | "title"
        | "providerId"
        | "providerSessionId"
        | "model"
        | "thoughtLevel"
        | "mode"
        | "consultationDepth"
        | "expertsOnly"
        | "isRunning"
        | "hasUnread"
        | "isMuted"
        | "pinned"
        | "section"
        | "isSubagent"
        | "parentThreadId"
        | "subagentRole"
        | "worktreePath"
        | "worktreeBranch"
        | "worktreeProjectPath"
      >
    >,
    options?: { touchUpdatedAt?: boolean }
  ): Thread | null {
    const existing = this.getThread(id);
    if (!existing) return null;
    const cleaned = stripUndefined(patch);
    const keys = Object.keys(cleaned);
    const isMetaOnly =
      keys.length > 0 &&
      keys.every(
        (k) =>
          k === "title" ||
          k === "isMuted" ||
          k === "hasUnread" ||
          k === "isRunning" ||
          k === "pinned" ||
          k === "section" ||
          k === "isSubagent" ||
          k === "subagentRole"
      );
    const shouldTouch = options?.touchUpdatedAt ?? !isMetaOnly;
    const next: Thread = {
      ...existing,
      ...cleaned,
      updatedAt: shouldTouch ? new Date().toISOString() : existing.updatedAt,
    };
    this.transaction(() => {
      this.db
        .prepare(
          `UPDATE threads
           SET project_id = ?, title = ?, provider_id = ?, provider_session_id = ?, model = ?, thought_level = ?,
               mode = ?, consultation_depth = ?, experts_only = ?,
               is_running = COALESCE(?, is_running),
               run_owner_pid = CASE WHEN ? IS NULL THEN run_owner_pid ELSE ? END,
               has_unread = ?, is_muted = ?, pinned = ?, section = ?, is_subagent = ?,
               parent_thread_id = ?, subagent_role = ?, worktree_path = ?, worktree_branch = ?, worktree_project_path = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .run(
          next.projectId,
          next.title,
          next.providerId,
          next.providerSessionId,
          next.model,
          next.thoughtLevel,
          next.mode,
          next.consultationDepth,
          next.expertsOnly ? 1 : 0,
          cleaned.isRunning === undefined ? null : Number(cleaned.isRunning),
          cleaned.isRunning === undefined ? null : Number(cleaned.isRunning),
          cleaned.isRunning ? process.pid : null,
          next.hasUnread ? 1 : 0,
          next.isMuted ? 1 : 0,
          next.pinned ? 1 : 0,
          next.section ?? null,
          next.isSubagent ? 1 : 0,
          next.parentThreadId ?? null,
          next.subagentRole ?? null,
          next.worktreePath ?? null,
          next.worktreeBranch ?? null,
          next.worktreeProjectPath ?? null,
          next.updatedAt,
          id
        );
      if (cleaned.projectId && cleaned.projectId !== existing.projectId) {
        this.db
          .prepare("UPDATE forum_topics SET project_id = ? WHERE source_thread_id = ?")
          .run(cleaned.projectId, id);
      }
    });
    return next;
  }

  cancelStreamingMessagesForThread(threadId: string, reason = "Stopped before completion."): void {
    this.db
      .prepare(
        `UPDATE messages
         SET status = 'cancelled',
             error_message = COALESCE(error_message, ?)
         WHERE thread_id = ? AND status = 'streaming'`
      )
      .run(reason, threadId);
  }

  ownsStreamingTurn(threadId: string, messageId: string): boolean {
    return !!this.db.prepare(`
      SELECT 1 FROM threads t JOIN messages m ON m.thread_id = t.id
      WHERE t.id = ? AND t.is_running = 1 AND t.run_owner_pid = ?
      AND m.id = ? AND m.status = 'streaming'
    `).get(threadId, process.pid, messageId);
  }

  // A shared database can contain turns from several server processes.
  // Check ownership and finish both halves of an interruption in one write
  // transaction. A queued command is never claimed as part of recovery.
  recoverInterruptedTurns(scope: "exclusive" | "shared" | "shutdown", threadId?: string): number {
    return this.transaction(() => {
      const candidates = threadId !== undefined
        ? this.db.prepare("SELECT id, run_owner_pid FROM threads WHERE id = ? AND is_running = 1").all(threadId)
        : this.db.prepare(`SELECT id, run_owner_pid FROM threads
            WHERE is_running = 1 OR id IN (SELECT thread_id FROM messages WHERE status = 'streaming')`).all();
      if (!candidates.length) return 0;
      const interrupted = "Interrupted when SpruceFable server stopped.";
      const legacy = this.db.prepare(`
        SELECT 1 FROM (
          SELECT role, status, error_message FROM messages WHERE thread_id = ?
          ORDER BY created_at DESC, rowid DESC LIMIT 1
        ) WHERE role = 'assistant' AND status = 'cancelled'
          AND error_message IN (?, 'Interrupted by server restart.')
          AND NOT EXISTS (SELECT 1 FROM messages WHERE thread_id = ? AND status = 'streaming')`);
      const clear = this.db.prepare("UPDATE threads SET is_running = 0, run_owner_pid = NULL WHERE id = ?");
      let recovered = 0;
      for (const row of candidates) {
        const id = String(row.id);
        if (scope === "shutdown") {
          if (row.run_owner_pid !== process.pid) continue;
        } else if (row.run_owner_pid != null) {
          if (isProcessAlive(Number(row.run_owner_pid))) continue;
        } else if (scope === "shared" && !legacy.get(id, interrupted, id)) {
          // Older servers did not record an owner. In shared mode only repair
          // the specific interrupted state left by their startup migration.
          continue;
        }
        this.cancelStreamingMessagesForThread(id, interrupted);
        clear.run(id);
        recovered++;
      }
      return recovered;
    });
  }

  archiveThread(id: string): Thread | null {
    const existing = this.getThread(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE threads SET archived_at = ?, is_running = 0, run_owner_pid = NULL, updated_at = ? WHERE id = ?")
      .run(now, now, id);
    return this.getThread(id);
  }

  restoreThread(id: string): { thread: Thread; restoredProject: Project | null } | null {
    const existing = this.getThread(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    const parent = this.getProject(existing.projectId);
    let restoredProject: Project | null = null;
    this.transaction(() => {
      if (parent && parent.archivedAt) {
        // Keep sibling threads archived when restoring only a single thread from an archived project
        this.db
          .prepare(
            "UPDATE threads SET archived_at = COALESCE(archived_at, ?) WHERE project_id = ? AND id != ?"
          )
          .run(parent.archivedAt, parent.id, id);
        this.db
          .prepare("UPDATE projects SET archived_at = NULL, updated_at = ? WHERE id = ?")
          .run(now, parent.id);
        restoredProject = this.getProject(parent.id);
      }
      this.db
        .prepare("UPDATE threads SET archived_at = NULL, updated_at = ? WHERE id = ?")
        .run(now, id);
    });
    const thread = this.getThread(id);
    if (!thread) return null;
    return { thread, restoredProject };
  }

  getArchiveTotalCount(): number {
    const pCount = (
      this.db
        .prepare("SELECT COUNT(*) AS c FROM projects WHERE archived_at IS NOT NULL")
        .get() as { c: number }
    ).c;
    const tCount = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS c
           FROM threads t
           JOIN projects p ON p.id = t.project_id
           WHERE t.archived_at IS NOT NULL OR p.archived_at IS NOT NULL`
        )
        .get() as { c: number }
    ).c;
    return Number(pCount) + Number(tCount);
  }

  getArchivedThreadPreview(threadId: string, limit = 100, offset = 0): ArchivedThreadPreview | null {
    const row = this.db
      .prepare(
        `SELECT t.*, p.name AS project_name, p.archived_at AS project_archived_at
         FROM threads t
         JOIN projects p ON p.id = t.project_id
         WHERE t.id = ?`
      )
      .get(threadId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const thread = this.mapThread(row);
    const safeOffset = Math.max(0, Math.floor(offset));
    const msgs = this.db
      .prepare(
        `SELECT id, role, content, attachments_json, tool_calls_json, error_message, created_at
         FROM messages
         WHERE thread_id = ?
         ORDER BY created_at ASC, rowid ASC
         LIMIT ? OFFSET ?`
      )
      .all(threadId, limit, safeOffset) as Array<{
      id: string;
      role: string;
      content: string;
      attachments_json: string | null;
      tool_calls_json: string | null;
      error_message: string | null;
      created_at: string;
    }>;
    const totalRow = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM messages WHERE thread_id = ?")
      .get(threadId) as { cnt?: number } | undefined;
    const totalMessages = Number(totalRow?.cnt ?? msgs.length);
    return {
      thread,
      projectName: String(row.project_name ?? ""),
      projectArchived: Boolean(row.project_archived_at),
      totalMessages,
      messages: msgs.map((m) => {
        let attachmentsCount = 0;
        let toolCallsCount = 0;
        try {
          const parsedAtts = m.attachments_json ? JSON.parse(m.attachments_json) : [];
          if (Array.isArray(parsedAtts)) attachmentsCount = parsedAtts.length;
        } catch {
          // ignore
        }
        try {
          const parsedTools = m.tool_calls_json ? JSON.parse(m.tool_calls_json) : [];
          if (Array.isArray(parsedTools)) toolCallsCount = parsedTools.length;
        } catch {
          // ignore
        }
        return {
          id: m.id,
          role: m.role as "user" | "assistant" | "system",
          content: String(m.content ?? ""),
          attachmentsCount,
          toolCallsCount,
          errorText: m.error_message ? String(m.error_message) : null,
          createdAt: String(m.created_at),
        };
      }),
    };
  }

  listArchivedWorktreeTargets(projectId?: string): Array<{
    threadId: string;
    projectId: string;
    projectPath: string;
    worktreePath: string;
    worktreeBranch: string | null;
  }> {
    const sql = projectId
      ? `SELECT t.id AS thread_id, t.project_id, p.path AS project_path, t.worktree_path, t.worktree_branch
         FROM threads t
         JOIN projects p ON p.id = t.project_id
         WHERE t.project_id = ? AND t.worktree_path IS NOT NULL`
      : `SELECT t.id AS thread_id, t.project_id, p.path AS project_path, t.worktree_path, t.worktree_branch
         FROM threads t
         JOIN projects p ON p.id = t.project_id
         WHERE t.worktree_path IS NOT NULL AND (t.archived_at IS NOT NULL OR p.archived_at IS NOT NULL)`;
    const rows = (projectId ? this.db.prepare(sql).all(projectId) : this.db.prepare(sql).all()) as Array<{
      thread_id: string;
      project_id: string;
      project_path: string;
      worktree_path: string;
      worktree_branch: string | null;
    }>;
    return rows.map((r) => ({
      threadId: r.thread_id,
      projectId: r.project_id,
      projectPath: r.project_path,
      worktreePath: r.worktree_path,
      worktreeBranch: r.worktree_branch ?? null,
    }));
  }

  purgeAllArchived(): {
    deletedProjectIds: string[];
    deletedThreadCount: number;
    purgedProjects: number;
    purgedThreads: number;
  } {
    const archivedProjectIds = (
      this.db
        .prepare("SELECT id FROM projects WHERE archived_at IS NOT NULL")
        .all() as Array<{ id: string }>
    ).map((r) => r.id);
    const standaloneArchivedThreadIds = (
      this.db
        .prepare(
          `SELECT t.id FROM threads t
           JOIN projects p ON p.id = t.project_id
           WHERE t.archived_at IS NOT NULL AND p.archived_at IS NULL`
        )
        .all() as Array<{ id: string }>
    ).map((r) => r.id);

    const totalArchivedThreadsRow = this.db
      .prepare(
        `SELECT COUNT(*) AS c FROM threads t
         JOIN projects p ON p.id = t.project_id
         WHERE t.archived_at IS NOT NULL OR p.archived_at IS NOT NULL`
      )
      .get() as { c?: number } | undefined;
    const totalArchivedThreads = Number(totalArchivedThreadsRow?.c ?? standaloneArchivedThreadIds.length);

    this.transaction(() => {
      for (const tid of standaloneArchivedThreadIds) {
        this.deleteThread(tid);
      }
      for (const pid of archivedProjectIds) {
        this.deleteProject(pid);
      }
    });
    return {
      deletedProjectIds: archivedProjectIds,
      deletedThreadCount: totalArchivedThreads,
      purgedProjects: archivedProjectIds.length,
      purgedThreads: totalArchivedThreads,
    };
  }

  searchArchive(rawQuery = "", kind: "all" | "projects" | "threads" = "all"): ArchiveSearchResult {
    const q = rawQuery.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const totalCount = this.getArchiveTotalCount();

    const projects: ArchivedProjectSummary[] = [];
    if (kind === "all" || kind === "projects") {
      const pRows = this.db
        .prepare(
          `SELECT p.*,
            (SELECT COUNT(*) FROM threads t WHERE t.project_id = p.id) AS thread_count,
            (SELECT COUNT(*) FROM messages m JOIN threads t ON t.id = m.thread_id WHERE t.project_id = p.id) AS message_count
           FROM projects p
           WHERE p.archived_at IS NOT NULL
           ORDER BY p.archived_at DESC`
        )
        .all() as Array<Record<string, unknown>>;

      for (const row of pRows) {
        const mapped = this.mapProject(row);
        const hay = `${mapped.name} ${mapped.description} ${mapped.path} ${mapped.folders.join(" ")}`.toLowerCase();
        if (tokens.length > 0 && !tokens.every((tok) => hay.includes(tok))) {
          continue;
        }
        projects.push({
          ...mapped,
          archivedAt: String(row.archived_at),
          threadCount: Number(row.thread_count ?? 0),
          messageCount: Number(row.message_count ?? 0),
        });
      }
    }

    const threads: ArchivedThreadSummary[] = [];
    if (kind === "all" || kind === "threads") {
      // FTS5-accelerated lookup over archived messages, with LIKE fallback for punctuation/camelCase/stop-words
      const ftsMessagesByThread = new Map<string, string[]>();
      if (tokens.length > 0) {
        const ftsQ = buildSafeFtsQuery(rawQuery, true);
        if (ftsQ) {
          try {
            const ftsRows = this.db
              .prepare(
                `SELECT m.thread_id, m.content
                 FROM messages_fts
                 JOIN messages m ON m.rowid = messages_fts.rowid
                 JOIN threads t ON t.id = m.thread_id
                 JOIN projects p ON p.id = t.project_id
                 WHERE messages_fts MATCH ?
                   AND (t.archived_at IS NOT NULL OR p.archived_at IS NOT NULL)
                 ORDER BY bm25(messages_fts), m.created_at DESC
                 LIMIT 4000`
              )
              .all(ftsQ) as Array<{ thread_id: string; content: string }>;
            for (const fr of ftsRows) {
              const arr = ftsMessagesByThread.get(fr.thread_id) ?? [];
              if (arr.length < 24) {
                arr.push(fr.content || "");
                ftsMessagesByThread.set(fr.thread_id, arr);
              }
            }
          } catch {
            // Fall back cleanly if query contains unsupported FTS syntax
          }
        }
        // Fallback LIKE scan for literal substrings, punctuation, paths, CJK, or stop-words missed by FTS5 tokenization
        const hasPunctuationOrNonAscii = tokens.some((t) => /[^a-z0-9]/i.test(t));
        const bestLikeToken =
          [...tokens].sort((a, b) => {
            const aStop = STOP_WORDS.has(a) ? 0 : 1;
            const bStop = STOP_WORDS.has(b) ? 0 : 1;
            if (aStop !== bStop) return bStop - aStop;
            return b.length - a.length;
          })[0] ?? tokens[0];
        const bestIsCjk = Boolean(bestLikeToken && /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(bestLikeToken));
        if (
          (ftsMessagesByThread.size < 40 || hasPunctuationOrNonAscii) &&
          bestLikeToken &&
          (bestLikeToken.length >= 2 || bestIsCjk)
        ) {
          const escapedLike = bestLikeToken.replace(/[\\%_]/g, "\\$&");
          try {
            const likeRows = this.db
              .prepare(
                `SELECT m.thread_id, m.content
                 FROM messages m
                 JOIN threads t ON t.id = m.thread_id
                 JOIN projects p ON p.id = t.project_id
                 WHERE (t.archived_at IS NOT NULL OR p.archived_at IS NOT NULL)
                   AND LOWER(m.content) LIKE ? ESCAPE '\\'
                 ORDER BY m.created_at DESC
                 LIMIT 600`
              )
              .all(`%${escapedLike}%`) as Array<{ thread_id: string; content: string }>;
            for (const lr of likeRows) {
              const arr = ftsMessagesByThread.get(lr.thread_id) ?? [];
              if (arr.length < 32 && !arr.includes(lr.content || "")) {
                arr.push(lr.content || "");
                ftsMessagesByThread.set(lr.thread_id, arr);
              }
            }
          } catch {
            // non-fatal
          }
        }
      }

      const tRows = this.db
        .prepare(
          `SELECT t.*,
            p.name AS project_name,
            p.kind AS project_kind,
            p.icon AS project_icon,
            p.archived_at AS project_archived_at,
            (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id) AS message_count
           FROM threads t
           JOIN projects p ON p.id = t.project_id
           WHERE t.archived_at IS NOT NULL OR p.archived_at IS NOT NULL
           ORDER BY COALESCE(t.archived_at, p.archived_at) DESC`
        )
        .all() as Array<Record<string, unknown>>;

      for (const row of tRows) {
        const mapped = this.mapThread(row);
        const projectName = String(row.project_name ?? "");
        const projectArchived = Boolean(row.project_archived_at);
        const archivedAt = String(row.archived_at ?? row.project_archived_at ?? mapped.updatedAt);

        let matchedSnippet: string | null = null;
        if (tokens.length > 0) {
          const metaHay = `${mapped.title} ${projectName}`.toLowerCase();
          const msgSamples = ftsMessagesByThread.get(mapped.id) ?? [];
          const significantTokens = tokens.filter((t) => !STOP_WORDS.has(t));
          const matchTokens = significantTokens.length > 0 ? significantTokens : tokens;
          // Support cross-field and cross-message queries without dropping threads over stripped stop-words
          const combinedHay = `${metaHay} ${msgSamples.join(" ").toLowerCase()}`;
          if (!matchTokens.every((tok) => combinedHay.includes(tok))) {
            continue;
          }
          const bestSample =
            msgSamples.find((s) => matchTokens.some((tok) => s.toLowerCase().includes(tok))) ??
            msgSamples[0] ??
            "";
          if (bestSample) {
            const matchedTok =
              matchTokens.find((tok) => bestSample.toLowerCase().includes(tok)) ?? matchTokens[0];
            const firstPos = bestSample.toLowerCase().indexOf(matchedTok);
            if (firstPos >= 0) {
              const start = Math.max(0, firstPos - 48);
              const rawSlice = bestSample.slice(start, start + 150).replace(/\s+/g, " ").trim();
              matchedSnippet = `${start > 0 ? "..." : ""}${rawSlice}${start + 150 < bestSample.length ? "..." : ""}`;
            }
          }
        }

        threads.push({
          ...mapped,
          archivedAt,
          projectName,
          projectIcon: isProjectIcon(row.project_icon) ? row.project_icon : null,
          projectKind: String(row.project_kind ?? "general") as ProjectKind,
          projectArchived,
          messageCount: Number(row.message_count ?? 0),
          matchedSnippet,
        });
      }
    }

    return {
      projects,
      threads,
      totalCount,
      projectsCount: projects.length,
      threadsCount: threads.length,
    };
  }

  deleteThread(id: string): void {
    this.transaction(() => {
      this.db.prepare("DELETE FROM forum_topics WHERE source_thread_id = ? AND pinned = 0").run(id);
      this.db.prepare("UPDATE forum_topics SET source_thread_id = NULL WHERE source_thread_id = ? AND pinned = 1").run(id);
      this.db.prepare("DELETE FROM threads WHERE id = ?").run(id);
    });
  }

  listMessages(threadId: string): Message[] {
    const rows = this.db
      .prepare("SELECT * FROM messages WHERE thread_id = ? ORDER BY created_at ASC, rowid ASC")
      .all(threadId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapMessage(r));
  }

  getMessage(id: string): Message | null {
    const row = this.db
      .prepare("SELECT * FROM messages WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapMessage(row) : null;
  }

  createMessage(message: Message): Message {
    this.db
      .prepare(
        `INSERT INTO messages (
          id, thread_id, role, content, thoughts, attachments_json, orchestration_json,
          consultations_json, tool_calls_json, turn_plan_json, usage_json, provider_id, model,
          cloned_from_message_id, checkpoint_ref, status, error_message, created_at, loop_pass_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        message.id,
        message.threadId,
        message.role,
        message.content,
        message.thoughts,
        JSON.stringify(message.attachments ?? []),
        message.orchestration ? JSON.stringify(message.orchestration) : null,
        JSON.stringify(message.consultations),
        JSON.stringify(message.toolCalls),
        message.turnPlan ? JSON.stringify(message.turnPlan) : null,
        message.usage ? JSON.stringify(message.usage) : null,
        message.providerId ?? null,
        message.model ?? null,
        message.clonedFromMessageId ?? null,
        message.checkpointRef ?? null,
        message.status,
        message.errorMessage ?? null,
        message.createdAt,
        message.loopPass ? JSON.stringify(message.loopPass) : null
      );
    return message;
  }

  private contextBoundary(threadId: string) {
    const row = this.db.prepare(`
      SELECT c.summary_json, m.id, m.created_at, m.rowid AS seq FROM thread_context c
      JOIN messages m ON m.id=c.through_id AND m.thread_id=c.thread_id WHERE c.thread_id=?
    `).get(threadId);
    if (!row) return null;
    return { id: String(row.id), time: String(row.created_at), seq: Number(row.seq),
      summary: JSON.parse(String(row.summary_json)) as Message };
  }

  // Summaries are model input only. Rewinding past the boundary invalidates it via the FK.
  listContextMessages(threadId: string): Message[] {
    const boundary = this.contextBoundary(threadId);
    if (!boundary) return this.listMessages(threadId);
    const rows = this.db.prepare(`
      SELECT * FROM messages WHERE thread_id=? AND (created_at,rowid) > (?,?)
      ORDER BY created_at,rowid
    `).all(threadId, boundary.time, boundary.seq);
    return [boundary.summary, ...rows.map(r => this.mapMessage(r))];
  }

  findTranscript(threadId: string, query: string, index = 0, around?: string): TranscriptWindow {
    const hits: TranscriptHit[] = [];
    const needle = query.trim().toLowerCase();
    if (around) {
      if (this.db.prepare("SELECT 1 FROM messages WHERE thread_id=? AND id=?").get(threadId, around))
        hits.push({ id: around, excerpt: "" });
    } else if (needle) {
      // Iterate only the searchable fields. Never deserialize every attachment, usage record or plan.
      const search = this.db.prepare(`
        SELECT id,content,thoughts,tool_calls_json,consultations_json FROM messages
        WHERE thread_id=? ORDER BY created_at ASC,rowid ASC`);
      for (const row of search.iterate(threadId)) {
        const hit = transcriptHit({
          id: String(row.id), content: String(row.content), thoughts: String(row.thoughts),
          toolCalls: row.tool_calls_json === "[]" ? [] : safeJsonParse<ToolCallRecord[]>(row.tool_calls_json, []),
          consultations: row.consultations_json === "[]" ? [] : safeJsonParse<ExpertConsultationItem[]>(row.consultations_json, []),
        }, needle);
        if (hit) hits.push(hit);
      }
    }
    const result = selectHits(hits, index);
    if (!result.target) return { ...result, messages: [] };
    const next = this.db.prepare(`
      SELECT id FROM messages WHERE thread_id=? AND (created_at,rowid) >
        (SELECT created_at,rowid FROM messages WHERE id=? AND thread_id=?)
      ORDER BY created_at,rowid LIMIT 1 OFFSET 10`).get(threadId, result.target, threadId);
    return { ...result, messages: this.listTranscript(threadId, 21, next ? String(next.id) : undefined) };
  }

  listTranscript(threadId: string, limit?: number, beforeId?: string): Message[] {
    const before = beforeId ? this.db.prepare("SELECT created_at, rowid AS seq FROM messages WHERE id=? AND thread_id=?")
      .get(beforeId, threadId) : null;
    if (beforeId && !before) throw new Error("Conversation changed. Reload to see the latest history.");
    const result = this.db.prepare(`
      SELECT * FROM messages WHERE thread_id=? ${before ? "AND (created_at,rowid) < (?,?)" : ""}
      ORDER BY created_at DESC, rowid DESC LIMIT ?
    `).all(threadId, ...(before ? [before.created_at, before.seq] : []), limit ?? -1);
    const messages = result.reverse().map(row => this.mapMessage(row));
    if (!messages.length) return messages;
    const countThrough = (time: string, seq: number) => Number(this.db.prepare(
      "SELECT COUNT(*) AS n FROM messages WHERE thread_id=? AND (created_at,rowid) <= (?,?)"
    ).get(threadId, time, seq)?.n);
    if (limit && result.length === limit) {
      const first = this.db.prepare("SELECT rowid AS seq FROM messages WHERE id=?").get(messages[0].id)!;
      const earlier = countThrough(messages[0].createdAt, Number(first.seq)) - 1;
      if (earlier > 0) messages[0].historyBefore = earlier;
    }
    const boundary = this.contextBoundary(threadId);
    const anchor = boundary && messages.find(m => m.id === boundary.id);
    if (anchor && boundary) anchor.contextSummary = {
      covered: countThrough(boundary.time, boundary.seq), content: boundary.summary.content,
    };
    return messages;
  }

  compactThreadMessages(threadId: string, coveredIds: string[], summaryMessage: Message): Message[] {
    this.transaction(() => {
      const last = coveredIds.at(-1);
      if (!last || this.getMessage(last)?.threadId !== threadId || summaryMessage.threadId !== threadId) {
        throw new Error("The selected context is no longer available.");
      }
      this.db.prepare(`INSERT INTO thread_context(thread_id,through_id,summary_json) VALUES(?,?,?)
        ON CONFLICT(thread_id) DO UPDATE SET through_id=excluded.through_id,summary_json=excluded.summary_json`)
        .run(threadId, last, JSON.stringify(summaryMessage));
      this.db
        .prepare("UPDATE threads SET provider_session_id = NULL, updated_at = ? WHERE id = ?")
        .run(new Date().toISOString(), threadId);
    });
    return this.listContextMessages(threadId);
  }

  updateMessage(
    id: string,
    patch: Partial<
      Pick<
        Message,
        | "content"
        | "thoughts"
        | "attachments"
        | "orchestration"
        | "consultations"
        | "toolCalls"
        | "turnPlan"
        | "usage"
        | "status"
        | "errorMessage"
      >
    >
  ): Message | null {
    const existing = this.getMessage(id);
    if (!existing) return null;
    const next: Message = { ...existing, ...stripUndefined(patch) };
    // Avoid writing `content` when unchanged so AFTER UPDATE OF content FTS5 trigger does not refire
    if (patch.content === undefined || patch.content === existing.content) {
      this.db
        .prepare(
          `UPDATE messages
           SET thoughts = ?, attachments_json = ?, orchestration_json = ?,
               consultations_json = ?, tool_calls_json = ?, turn_plan_json = ?, usage_json = ?, status = ?, error_message = ?
           WHERE id = ?`
        )
        .run(
          next.thoughts,
          JSON.stringify(next.attachments ?? []),
          next.orchestration ? JSON.stringify(next.orchestration) : null,
          JSON.stringify(next.consultations),
          JSON.stringify(next.toolCalls),
          next.turnPlan ? JSON.stringify(next.turnPlan) : null,
          next.usage ? JSON.stringify(next.usage) : null,
          next.status,
          next.errorMessage ?? null,
          id
        );
    } else {
      this.db
        .prepare(
          `UPDATE messages
           SET content = ?, thoughts = ?, attachments_json = ?, orchestration_json = ?,
               consultations_json = ?, tool_calls_json = ?, turn_plan_json = ?, usage_json = ?, status = ?, error_message = ?
           WHERE id = ?`
        )
        .run(
          next.content,
          next.thoughts,
          JSON.stringify(next.attachments ?? []),
          next.orchestration ? JSON.stringify(next.orchestration) : null,
          JSON.stringify(next.consultations),
          JSON.stringify(next.toolCalls),
          next.turnPlan ? JSON.stringify(next.turnPlan) : null,
          next.usage ? JSON.stringify(next.usage) : null,
          next.status,
          next.errorMessage ?? null,
          id
        );
    }
    return next;
  }

  setMessageCheckpoint(id: string, checkpointRef: string | null): void {
    this.db.prepare("UPDATE messages SET checkpoint_ref = ? WHERE id = ?").run(checkpointRef, id);
  }

  deleteMessage(id: string): void {
    this.db.prepare("DELETE FROM messages WHERE id = ?").run(id);
  }

  isAttachmentReferenced(id: string): boolean {
    const pattern = `%${id}%`;
    const inMessages = this.db
      .prepare(
        `SELECT 1 FROM messages
         WHERE attachments_json LIKE ? OR tool_calls_json LIKE ? OR content LIKE ?
         LIMIT 1`
      )
      .get(pattern, pattern, pattern);
    if (inMessages) return true;
    const inQueue = this.db
      .prepare("SELECT 1 FROM thread_queue WHERE attachments_json LIKE ? LIMIT 1")
      .get(pattern);
    return Boolean(inQueue);
  }

  listAllReferencedAttachmentIds(): Set<string> {
    const ids = new Set<string>();
    const rows = this.db
      .prepare("SELECT content, attachments_json, tool_calls_json FROM messages")
      .all() as Array<{ content?: string; attachments_json?: string; tool_calls_json?: string }>;
    const uuidRx = /\/api\/attachments\/([a-f0-9-]{36})/gi;
    for (const r of rows) {
      if (r.attachments_json) {
        const atts = safeJsonParse<MessageAttachment[]>(r.attachments_json, []);
        for (const a of atts) {
          if (a.id) ids.add(a.id);
        }
        for (const m of r.attachments_json.matchAll(uuidRx)) {
          ids.add(m[1]);
        }
      }
      if (r.tool_calls_json) {
        for (const m of r.tool_calls_json.matchAll(uuidRx)) {
          ids.add(m[1]);
        }
      }
      if (r.content) {
        for (const m of r.content.matchAll(uuidRx)) {
          ids.add(m[1]);
        }
      }
    }
    const queueRows = this.db
      .prepare("SELECT attachments_json FROM thread_queue")
      .all() as Array<{ attachments_json?: string }>;
    for (const qr of queueRows) {
      if (!qr.attachments_json) continue;
      const atts = safeJsonParse<MessageAttachment[]>(qr.attachments_json, []);
      for (const a of atts) {
        if (a.id) ids.add(a.id);
      }
      for (const m of qr.attachments_json.matchAll(uuidRx)) {
        ids.add(m[1]);
      }
    }
    return ids;
  }

  listQueuedCommands(threadId: string): QueuedCommand[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM thread_queue
         WHERE thread_id = ?
         ORDER BY position ASC, created_at ASC`
      )
      .all(threadId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapQueuedCommand(r));
  }

  getQueuedCommand(id: string): QueuedCommand | null {
    const row = this.db.prepare("SELECT * FROM thread_queue WHERE id = ?").get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapQueuedCommand(row) : null;
  }

  enqueueCommand(item: QueuedCommand): QueuedCommand {
    return this.transaction(() => {
      const maxRow = this.db
        .prepare("SELECT COALESCE(MAX(position), -1) AS max_pos FROM thread_queue WHERE thread_id = ?")
        .get(item.threadId) as { max_pos?: number } | undefined;
      const nextPos = Number(maxRow?.max_pos ?? -1) + 1;
      this.db
        .prepare(
          `INSERT INTO thread_queue (
            id, thread_id, content, attachments_json, provider_id, model, thought_level, mode,
            consultation_depth, experts_only, position, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          item.id,
          item.threadId,
          item.content,
          JSON.stringify(item.attachments ?? []),
          item.providerId ?? null,
          item.model,
          item.thoughtLevel,
          item.mode,
          item.consultationDepth,
          item.expertsOnly ? 1 : 0,
          nextPos,
          item.createdAt
        );
      return item;
    });
  }

  updateQueuedCommand(
    id: string,
    patch: Partial<Pick<QueuedCommand, "content" | "attachments">>
  ): QueuedCommand | null {
    const existing = this.getQueuedCommand(id);
    if (!existing) return null;
    const next: QueuedCommand = { ...existing, ...stripUndefined(patch) };
    this.db
      .prepare(
        `UPDATE thread_queue
         SET content = ?, attachments_json = ?
         WHERE id = ?`
      )
      .run(next.content, JSON.stringify(next.attachments ?? []), id);
    return next;
  }

  deleteQueuedCommand(id: string): QueuedCommand | null {
    return this.transaction(() => {
      const existing = this.getQueuedCommand(id);
      if (!existing) return null;
      const res = this.db.prepare("DELETE FROM thread_queue WHERE id = ?").run(id);
      return Number(res.changes ?? 0) > 0 ? existing : null;
    });
  }

  popNextQueuedCommand(
    threadId: string,
    excludeIds?: ReadonlySet<string>,
    canClaim?: (command: QueuedCommand) => boolean
  ): QueuedCommand | null {
    return this.transaction(() => {
      const rows = this.db
        .prepare(
          `SELECT * FROM thread_queue
           WHERE thread_id = ?
           ORDER BY position ASC, created_at ASC`
        )
        .all(threadId) as Array<Record<string, unknown>>;
      if (rows.length === 0) return null;
      // Yield if any queued item on this thread is currently being claimed by an active /send-now request
      if (excludeIds && rows.some((r) => excludeIds.has(String(r.id)))) {
        return null;
      }
      const item = this.mapQueuedCommand(rows[0]);
      if (canClaim && !canClaim(item)) return null;
      const res = this.db.prepare("DELETE FROM thread_queue WHERE id = ?").run(item.id);
      return Number(res.changes ?? 0) > 0 ? item : null;
    });
  }

  clearThreadQueue(threadId: string): void {
    this.db.prepare("DELETE FROM thread_queue WHERE thread_id = ?").run(threadId);
  }

  private mapQueuedCommand(row: Record<string, unknown>): QueuedCommand {
    return {
      id: String(row.id),
      threadId: String(row.thread_id),
      content: String(row.content ?? ""),
      attachments: safeJsonParse<MessageAttachment[]>(String(row.attachments_json ?? "[]"), []),
      providerId: row.provider_id ? String(row.provider_id) : undefined,
      model: row.model ? String(row.model) : null,
      thoughtLevel: row.thought_level ? String(row.thought_level) : null,
      mode: String(row.mode ?? "default"),
      consultationDepth: (String(row.consultation_depth ?? "auto_fast") as ConsultationDepth),
      expertsOnly: Boolean(row.experts_only),
      createdAt: String(row.created_at),
    };
  }

  listForumTopics(projectId?: string): ForumTopic[] {
    const sql = projectId
      ? `SELECT ft.*, (SELECT COUNT(*) FROM forum_posts fp WHERE fp.topic_id = ft.id) AS post_count
         FROM forum_topics ft
         WHERE ft.project_id = ?
         ORDER BY ft.pinned DESC, ft.updated_at DESC`
      : `SELECT ft.*, (SELECT COUNT(*) FROM forum_posts fp WHERE fp.topic_id = ft.id) AS post_count
         FROM forum_topics ft
         ORDER BY ft.pinned DESC, ft.updated_at DESC`;
    const rows = (
      projectId ? this.db.prepare(sql).all(projectId) : this.db.prepare(sql).all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapForumTopic(r));
  }

  listAlignedForumTopics(
    projectId: string,
    threadId?: string | null,
    limit = 5,
    excludeTopicId?: string | null
  ): ForumTopic[] {
    if (threadId) {
      const rows = this.db
        .prepare(
          `SELECT ft.*, (SELECT COUNT(*) FROM forum_posts fp WHERE fp.topic_id = ft.id) AS post_count
           FROM forum_topics ft
           WHERE ft.project_id = ?
             AND ft.status = 'aligned'
             AND ft.consensus_json IS NOT NULL
             AND (? IS NULL OR ft.id != ?)
             AND (ft.source_thread_id = ? OR ft.pinned = 1)
           ORDER BY ft.pinned DESC, CASE WHEN ft.source_thread_id = ? THEN 0 ELSE 1 END, ft.updated_at DESC
           LIMIT ?`
        )
        .all(
          projectId,
          excludeTopicId ?? null,
          excludeTopicId ?? null,
          threadId,
          threadId,
          limit
        ) as Array<Record<string, unknown>>;
      return rows.map((r) => this.mapForumTopic(r));
    }
    const rows = this.db
      .prepare(
        `SELECT ft.*, (SELECT COUNT(*) FROM forum_posts fp WHERE fp.topic_id = ft.id) AS post_count
         FROM forum_topics ft
         WHERE ft.project_id = ?
           AND ft.status = 'aligned'
           AND ft.consensus_json IS NOT NULL
           AND (ft.pinned = 1 OR ft.source_thread_id IS NULL)
         ORDER BY ft.pinned DESC, ft.updated_at DESC
         LIMIT ?`
      )
      .all(projectId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapForumTopic(r));
  }

  getForumTopic(topicId: string): ForumTopic | null {
    const row = this.db
      .prepare(
        `SELECT ft.*, (SELECT COUNT(*) FROM forum_posts fp WHERE fp.topic_id = ft.id) AS post_count
         FROM forum_topics ft
         WHERE ft.id = ?`
      )
      .get(topicId) as Record<string, unknown> | undefined;
    return row ? this.mapForumTopic(row) : null;
  }

  createForumTopic(topic: Omit<ForumTopic, "postCount">): ForumTopic {
    this.db
      .prepare(
        `INSERT INTO forum_topics (
          id, project_id, source_thread_id, title, prompt, status, depth,
          participants_json, consensus_json, pinned, is_running, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        topic.id,
        topic.projectId,
        topic.sourceThreadId,
        topic.title,
        topic.prompt,
        topic.status,
        topic.depth,
        JSON.stringify(topic.participants),
        topic.consensus ? JSON.stringify(topic.consensus) : null,
        topic.pinned ? 1 : 0,
        topic.isRunning ? 1 : 0,
        topic.createdAt,
        topic.updatedAt
      );
    return { ...topic, postCount: 0 };
  }

  updateForumTopic(
    topicId: string,
    patch: Partial<
      Pick<
        ForumTopic,
        "title" | "status" | "depth" | "participants" | "consensus" | "pinned" | "isRunning"
      >
    >
  ): ForumTopic | null {
    const existing = this.getForumTopic(topicId);
    if (!existing) return null;
    const next: ForumTopic = {
      ...existing,
      ...stripUndefined(patch),
      updatedAt: new Date().toISOString(),
    };
    this.db
      .prepare(
        `UPDATE forum_topics
         SET title = ?, status = ?, depth = ?, participants_json = ?, consensus_json = ?,
             pinned = ?, is_running = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        next.title,
        next.status,
        next.depth,
        JSON.stringify(next.participants),
        next.consensus ? JSON.stringify(next.consensus) : null,
        next.pinned ? 1 : 0,
        next.isRunning ? 1 : 0,
        next.updatedAt,
        topicId
      );
    return this.getForumTopic(topicId);
  }

  deleteForumTopic(topicId: string): void {
    this.db.prepare("DELETE FROM forum_topics WHERE id = ?").run(topicId);
  }

  listForumPosts(topicId: string): ForumPost[] {
    const rows = this.db
      .prepare("SELECT * FROM forum_posts WHERE topic_id = ? ORDER BY created_at ASC, rowid ASC")
      .all(topicId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapForumPost(r));
  }

  createForumPost(post: ForumPost): ForumPost {
    return this.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO forum_posts (
            id, topic_id, author_type, author_slug, author_name, author_role,
            author_field, author_color, kind, round, reply_to_post_id,
            mentions_json, content, citations_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          post.id,
          post.topicId,
          post.authorType,
          post.authorSlug,
          post.authorName,
          post.authorRole,
          post.authorField,
          post.authorColor,
          post.kind,
          post.round,
          post.replyToPostId,
          JSON.stringify(post.mentions ?? []),
          post.content,
          JSON.stringify(post.citations ?? []),
          post.createdAt
        );
      this.db
        .prepare("UPDATE forum_topics SET updated_at = ? WHERE id = ?")
        .run(post.createdAt, post.topicId);
      return post;
    });
  }

  replaceExpertChunks(
    projectId: string,
    expertSlug: string,
    chunks: Array<{
      sourceKind: "playbook" | "reference" | "memory";
      fileName: string;
      title: string;
      sourceUrl: string | null;
      body: string;
    }>
  ): void {
    this.transaction(() => {
      this.db
        .prepare("DELETE FROM expert_chunks WHERE project_id = ? AND expert_slug = ?")
        .run(projectId, expertSlug);
      const stmt = this.db.prepare(
        `INSERT INTO expert_chunks (project_id, expert_slug, source_kind, file_name, title, source_url, body)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const chunk of chunks) {
        if (!chunk.body.trim()) continue;
        stmt.run(
          projectId,
          expertSlug,
          chunk.sourceKind,
          chunk.fileName,
          chunk.title,
          chunk.sourceUrl,
          chunk.body
        );
      }
    });
  }

  deleteExpertChunks(projectId: string, expertSlug: string): void {
    this.db
      .prepare("DELETE FROM expert_chunks WHERE project_id = ? AND expert_slug = ?")
      .run(projectId, expertSlug);
  }

  deleteAllProjectExpertChunks(projectId: string): void {
    this.db.prepare("DELETE FROM expert_chunks WHERE project_id = ?").run(projectId);
  }

  searchExpertChunks(
    projectId: string,
    query: string,
    options?: { expertSlug?: string; limit?: number }
  ): Array<{
    id: number;
    expertSlug: string;
    sourceKind: string;
    fileName: string;
    title: string;
    sourceUrl: string | null;
    body: string;
    excerpt: string;
    rank: number;
  }> {
    const ftsQuery = buildSafeFtsQuery(query);
    if (!ftsQuery) return [];
    const limit = options?.limit ?? 8;

    const sql = options?.expertSlug
      ? `SELECT ec.id, ec.expert_slug, ec.source_kind, ec.file_name, ec.title, ec.source_url, ec.body,
                snippet(expert_chunks_fts, 1, '', '', '...', 36) AS excerpt,
                bm25(expert_chunks_fts) AS rank
         FROM expert_chunks_fts
         JOIN expert_chunks ec ON ec.id = expert_chunks_fts.rowid
         WHERE expert_chunks_fts MATCH ? AND ec.project_id = ? AND ec.expert_slug = ?
         ORDER BY rank
         LIMIT ?`
      : `SELECT ec.id, ec.expert_slug, ec.source_kind, ec.file_name, ec.title, ec.source_url, ec.body,
                snippet(expert_chunks_fts, 1, '', '', '...', 36) AS excerpt,
                bm25(expert_chunks_fts) AS rank
         FROM expert_chunks_fts
         JOIN expert_chunks ec ON ec.id = expert_chunks_fts.rowid
         WHERE expert_chunks_fts MATCH ? AND ec.project_id = ?
         ORDER BY rank
         LIMIT ?`;

    try {
      const rows = (
        options?.expertSlug
          ? this.db.prepare(sql).all(ftsQuery, projectId, options.expertSlug, limit)
          : this.db.prepare(sql).all(ftsQuery, projectId, limit)
      ) as Array<Record<string, unknown>>;

      return rows.map((r) => ({
        id: Number(r.id),
        expertSlug: String(r.expert_slug),
        sourceKind: String(r.source_kind),
        fileName: String(r.file_name),
        title: String(r.title),
        sourceUrl: r.source_url ? String(r.source_url) : null,
        body: String(r.body),
        excerpt: String(r.excerpt ?? ""),
        rank: Number(r.rank ?? 0),
      }));
    } catch {
      return [];
    }
  }

  private mapProject(row: Record<string, unknown>): Project {
    const projectPath = String(row.path);
    const parsedFolders = safeJsonParse<string[]>(row.folders_json, []).filter(
      (f): f is string => typeof f === "string" && f.trim().length > 0
    );
    const managedRoot = path.resolve(getManagedWorkspacesDir());
    const resolvedPath = path.resolve(projectPath);
    const isManagedScratch =
      resolvedPath === managedRoot || resolvedPath.startsWith(managedRoot + path.sep);
    const folders =
      parsedFolders.length > 0 ? parsedFolders : isManagedScratch ? [] : [projectPath];

    return {
      id: String(row.id),
      name: String(row.name),
      path: projectPath,
      allowedProviderIds: row.allowed_provider_ids == null ? null : safeJsonParse<string[]>(row.allowed_provider_ids, []),
      folders,
      kind: String(row.kind) as ProjectKind,
      description: String(row.description ?? ""),
      isGitRepo: Boolean(row.is_git_repo),
      gitBranch: row.git_branch ? String(row.git_branch) : null,
      icon: isProjectIcon(row.icon) ? row.icon : null,
      storeExpertsInRepo: Boolean(row.store_experts_in_repo),
      archivedAt: row.archived_at ? String(row.archived_at) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapThread(row: Record<string, unknown>): Thread {
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      title: String(row.title),
      providerId: String(row.provider_id),
      providerSessionId: row.provider_session_id ? String(row.provider_session_id) : null,
      model: row.model ? String(row.model) : null,
      thoughtLevel: row.thought_level ? String(row.thought_level) : null,
      mode: String(row.mode ?? "default"),
      consultationDepth: String(row.consultation_depth ?? "auto_fast") as ConsultationDepth,
      expertsOnly: Boolean(row.experts_only),
      isRunning: Boolean(row.is_running),
      hasUnread: Boolean(row.has_unread),
      isMuted: Boolean(row.is_muted),
      pinned: Boolean(row.pinned),
      section: row.section ? String(row.section) : null,
      isSubagent: Boolean(row.is_subagent),
      parentThreadId: row.parent_thread_id ? String(row.parent_thread_id) : null,
      subagentRole: row.subagent_role ? String(row.subagent_role) : null,
      worktreeProjectPath: row.worktree_project_path ? String(row.worktree_project_path) : null,
      worktreePath: row.worktree_path ? String(row.worktree_path) : null,
      worktreeBranch: row.worktree_branch ? String(row.worktree_branch) : null,
      archivedAt: row.archived_at ? String(row.archived_at) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapMessage(row: Record<string, unknown>): Message {
    return {
      id: String(row.id),
      threadId: String(row.thread_id),
      role: String(row.role) as Message["role"],
      content: String(row.content ?? ""),
      thoughts: String(row.thoughts ?? ""),
      attachments: safeJsonParse<MessageAttachment[]>(row.attachments_json, []),
      orchestration: safeJsonParse<TeamOrchestration | null>(row.orchestration_json, null),
      consultations: safeJsonParse<ExpertConsultationItem[]>(row.consultations_json, []),
      loopPass: safeJsonParse<Message["loopPass"]>(row.loop_pass_json, null),
      turnPlan: safeJsonParse<Message["turnPlan"]>(row.turn_plan_json, null),
      toolCalls: safeJsonParse<ToolCallRecord[]>(row.tool_calls_json, []),
      usage: safeJsonParse<TurnUsage | null>(row.usage_json, null),
      providerId: row.provider_id ? String(row.provider_id) : null,
      model: row.model ? String(row.model) : null,
      clonedFromMessageId: row.cloned_from_message_id ? String(row.cloned_from_message_id) : null,
      checkpointRef: row.checkpoint_ref ? String(row.checkpoint_ref) : null,
      status: String(row.status ?? "done") as Message["status"],
      errorMessage: row.error_message ? String(row.error_message) : null,
      createdAt: String(row.created_at),
    };
  }

  private mapForumTopic(row: Record<string, unknown>): ForumTopic {
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      sourceThreadId: row.source_thread_id ? String(row.source_thread_id) : null,
      title: String(row.title),
      prompt: String(row.prompt ?? ""),
      status: String(row.status ?? "open") as ForumTopicStatus,
      depth: String(row.depth ?? "full") as ForumDiscussionDepth,
      participants: safeJsonParse<ForumParticipant[]>(row.participants_json, []),
      consensus: safeJsonParse<ForumConsensus | null>(row.consensus_json, null),
      pinned: Boolean(row.pinned),
      isRunning: Boolean(row.is_running),
      postCount: Number(row.post_count ?? 0),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  // -------------------- Automations & Background Runs --------------------

  public recoverInterruptedAutomationRuns(): number {
    return this.transaction(() => {
      const now = new Date().toISOString();
      const res = this.db
        .prepare(
          `UPDATE automation_runs
           SET status = 'cancelled',
               error_message = COALESCE(error_message, 'Interrupted when SpruceFable server restarted.'),
               finished_at = COALESCE(finished_at, ?)
           WHERE status IN ('running', 'queued')`
        )
        .run(now);
      this.db
        .prepare(
          `UPDATE automation_tasks
           SET last_run_status = 'cancelled',
               updated_at = ?
           WHERE last_run_status = 'running'`
        )
        .run(now);
      return Number(res.changes ?? 0);
    });
  }

  public listAutomationTasks(projectId?: string, includeArchivedProjects = false): AutomationTask[] {
    const where: string[] = [];
    const params: string[] = [];
    if (projectId) {
      where.push("t.project_id = ?");
      params.push(projectId);
    }
    if (!includeArchivedProjects) {
      where.push("p.archived_at IS NULL");
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const rows = this.db
      .prepare(
        `SELECT t.*, p.name AS project_name
         FROM automation_tasks t
         JOIN projects p ON p.id = t.project_id
         ${whereSql}
         ORDER BY t.enabled DESC, t.updated_at DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAutomationTask(r));
  }

  public listDueAutomationTasks(nowIso: string): AutomationTask[] {
    const rows = this.db
      .prepare(
        `SELECT t.*, p.name AS project_name
         FROM automation_tasks t
         JOIN projects p ON p.id = t.project_id
         WHERE t.enabled = 1
           AND p.archived_at IS NULL
           AND t.next_run_at IS NOT NULL
           AND t.next_run_at <= ?
         ORDER BY t.next_run_at ASC`
      )
      .all(nowIso) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAutomationTask(r));
  }

  public getAutomationTask(id: string): AutomationTask | null {
    const row = this.db
      .prepare(
        `SELECT t.*, p.name AS project_name
         FROM automation_tasks t
         JOIN projects p ON p.id = t.project_id
         WHERE t.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapAutomationTask(row) : null;
  }

  public createAutomationTask(task: AutomationTask): AutomationTask {
    this.db
      .prepare(
        `INSERT INTO automation_tasks (
          id, project_id, name, description, kind, prompt, command,
          schedule_type, interval_minutes, time_of_day, days_of_week_json,
          cron_expression, run_at, provider_id, model, thought_level, mode,
          consultation_depth, thread_mode, dedicated_thread_id, enabled,
          notify_on_complete, skip_if_running, last_run_at, last_run_status,
          next_run_at, run_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        task.id,
        task.projectId,
        task.name,
        task.description,
        task.kind,
        task.prompt,
        task.command,
        task.scheduleType,
        task.intervalMinutes,
        task.timeOfDay,
        JSON.stringify(task.daysOfWeek ?? []),
        task.cronExpression,
        task.runAt,
        task.providerId,
        task.model,
        task.thoughtLevel,
        task.mode,
        task.consultationDepth,
        task.threadMode,
        task.dedicatedThreadId,
        task.enabled ? 1 : 0,
        task.notifyOnComplete ? 1 : 0,
        task.skipIfRunning ? 1 : 0,
        task.lastRunAt,
        task.lastRunStatus,
        task.nextRunAt,
        task.runCount,
        task.createdAt,
        task.updatedAt
      );
    return this.getAutomationTask(task.id) ?? task;
  }

  public updateAutomationTask(
    id: string,
    patch: Partial<Omit<AutomationTask, "id" | "createdAt" | "projectName" | "scheduleLabel" | "isRunning" | "activeRunId">>,
    opts?: { touchUpdatedAt?: boolean }
  ): AutomationTask | null {
    const existing = this.getAutomationTask(id);
    if (!existing) return null;
    const merged: AutomationTask = {
      ...existing,
      ...stripUndefined(patch),
      updatedAt: opts?.touchUpdatedAt === false ? existing.updatedAt : new Date().toISOString(),
    };
    this.db
      .prepare(
        `UPDATE automation_tasks
         SET project_id = ?, name = ?, description = ?, kind = ?, prompt = ?, command = ?,
             schedule_type = ?, interval_minutes = ?, time_of_day = ?, days_of_week_json = ?,
             cron_expression = ?, run_at = ?, provider_id = ?, model = ?, thought_level = ?,
             mode = ?, consultation_depth = ?, thread_mode = ?, dedicated_thread_id = ?,
             enabled = ?, notify_on_complete = ?, skip_if_running = ?,
             last_run_at = ?, last_run_status = ?, next_run_at = ?, run_count = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        merged.projectId,
        merged.name,
        merged.description,
        merged.kind,
        merged.prompt,
        merged.command,
        merged.scheduleType,
        merged.intervalMinutes,
        merged.timeOfDay,
        JSON.stringify(merged.daysOfWeek ?? []),
        merged.cronExpression,
        merged.runAt,
        merged.providerId,
        merged.model,
        merged.thoughtLevel,
        merged.mode,
        merged.consultationDepth,
        merged.threadMode,
        merged.dedicatedThreadId,
        merged.enabled ? 1 : 0,
        merged.notifyOnComplete ? 1 : 0,
        merged.skipIfRunning ? 1 : 0,
        merged.lastRunAt,
        merged.lastRunStatus,
        merged.nextRunAt,
        merged.runCount,
        merged.updatedAt,
        id
      );
    return this.getAutomationTask(id);
  }

  public deleteAutomationTask(id: string): boolean {
    const res = this.db.prepare("DELETE FROM automation_tasks WHERE id = ?").run(id);
    return Number(res.changes ?? 0) > 0;
  }

  public listAutomationRuns(opts?: {
    projectId?: string;
    taskId?: string;
    limit?: number;
  }): AutomationRun[] {
    const where: string[] = ["p.archived_at IS NULL"];
    const params: Array<string | number> = [];
    if (opts?.projectId) {
      where.push("r.project_id = ?");
      params.push(opts.projectId);
    }
    if (opts?.taskId) {
      where.push("r.task_id = ?");
      params.push(opts.taskId);
    }
    const limit = Math.max(1, Math.min(200, Number(opts?.limit ?? 80)));
    params.push(limit);
    const rows = this.db
      .prepare(
        `SELECT r.*, p.name AS project_name
         FROM automation_runs r
         JOIN projects p ON p.id = r.project_id
         WHERE ${where.join(" AND ")}
         ORDER BY r.started_at DESC
         LIMIT ?`
      )
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAutomationRun(r));
  }

  public getAutomationRun(id: string): AutomationRun | null {
    const row = this.db
      .prepare(
        `SELECT r.*, p.name AS project_name
         FROM automation_runs r
         JOIN projects p ON p.id = r.project_id
         WHERE r.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapAutomationRun(row) : null;
  }

  public createAutomationRun(run: AutomationRun): AutomationRun {
    this.db
      .prepare(
        `INSERT INTO automation_runs (
          id, task_id, project_id, task_name, kind, trigger_source, status,
          thread_id, message_id, terminal_run_id, prompt_or_command,
          provider_id, model, thought_level, mode, consultation_depth,
          summary, error_message, exit_code, started_at, finished_at, duration_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        run.id,
        run.taskId,
        run.projectId,
        run.taskName,
        run.kind,
        run.triggerSource,
        run.status,
        run.threadId,
        run.messageId,
        run.terminalRunId,
        run.promptOrCommand,
        run.providerId ?? null,
        run.model ?? null,
        run.thoughtLevel ?? null,
        run.mode ?? null,
        run.consultationDepth ?? null,
        run.summary,
        run.errorMessage,
        run.exitCode,
        run.startedAt,
        run.finishedAt,
        run.durationMs
      );
    return this.getAutomationRun(run.id) ?? run;
  }

  public updateAutomationRun(
    id: string,
    patch: Partial<Omit<AutomationRun, "id" | "startedAt" | "projectName">>
  ): AutomationRun | null {
    const existing = this.getAutomationRun(id);
    if (!existing) return null;
    const merged: AutomationRun = {
      ...existing,
      ...stripUndefined(patch),
    };
    this.db
      .prepare(
        `UPDATE automation_runs
         SET task_id = ?, project_id = ?, task_name = ?, kind = ?, trigger_source = ?,
             status = ?, thread_id = ?, message_id = ?, terminal_run_id = ?,
             prompt_or_command = ?, summary = ?, error_message = ?, exit_code = ?,
             finished_at = ?, duration_ms = ?
         WHERE id = ?`
      )
      .run(
        merged.taskId,
        merged.projectId,
        merged.taskName,
        merged.kind,
        merged.triggerSource,
        merged.status,
        merged.threadId,
        merged.messageId,
        merged.terminalRunId,
        merged.promptOrCommand,
        merged.summary,
        merged.errorMessage,
        merged.exitCode,
        merged.finishedAt,
        merged.durationMs,
        id
      );
    return this.getAutomationRun(id);
  }

  public deleteAutomationRun(id: string): boolean {
    const res = this.db.prepare("DELETE FROM automation_runs WHERE id = ?").run(id);
    return Number(res.changes ?? 0) > 0;
  }

  private mapAutomationTask(row: Record<string, unknown>): AutomationTask {
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      projectName: row.project_name ? String(row.project_name) : undefined,
      name: String(row.name),
      description: String(row.description ?? ""),
      kind: String(row.kind ?? "agent") as AutomationTaskKind,
      prompt: String(row.prompt ?? ""),
      command: String(row.command ?? ""),
      scheduleType: String(row.schedule_type ?? "daily") as AutomationScheduleType,
      intervalMinutes:
        row.interval_minutes !== null && row.interval_minutes !== undefined
          ? Number(row.interval_minutes)
          : null,
      timeOfDay: row.time_of_day ? String(row.time_of_day) : null,
      daysOfWeek: safeJsonParse<number[]>(row.days_of_week_json, []),
      cronExpression: row.cron_expression ? String(row.cron_expression) : null,
      runAt: row.run_at ? String(row.run_at) : null,
      providerId: String(row.provider_id ?? "antigravity"),
      model: row.model ? String(row.model) : null,
      thoughtLevel: row.thought_level ? String(row.thought_level) : null,
      mode: String(row.mode ?? "accept-edits"),
      consultationDepth: String(row.consultation_depth ?? "auto_fast") as ConsultationDepth,
      threadMode: String(row.thread_mode ?? "new_thread") as AutomationThreadMode,
      dedicatedThreadId: row.dedicated_thread_id ? String(row.dedicated_thread_id) : null,
      enabled: Boolean(row.enabled),
      notifyOnComplete: Boolean(row.notify_on_complete),
      skipIfRunning: Boolean(row.skip_if_running),
      lastRunAt: row.last_run_at ? String(row.last_run_at) : null,
      lastRunStatus: row.last_run_status
        ? (String(row.last_run_status) as AutomationRunStatus)
        : null,
      nextRunAt: row.next_run_at ? String(row.next_run_at) : null,
      runCount: Number(row.run_count ?? 0),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapAutomationRun(row: Record<string, unknown>): AutomationRun {
    return {
      id: String(row.id),
      taskId: row.task_id ? String(row.task_id) : null,
      projectId: String(row.project_id),
      projectName: row.project_name ? String(row.project_name) : undefined,
      taskName: String(row.task_name),
      kind: String(row.kind ?? "agent") as AutomationTaskKind,
      triggerSource: String(row.trigger_source ?? "manual") as AutomationTriggerSource,
      status: String(row.status ?? "running") as AutomationRunStatus,
      threadId: row.thread_id ? String(row.thread_id) : null,
      messageId: row.message_id ? String(row.message_id) : null,
      terminalRunId: row.terminal_run_id ? String(row.terminal_run_id) : null,
      promptOrCommand: String(row.prompt_or_command ?? ""),
      providerId: row.provider_id ? String(row.provider_id) : null,
      model: row.model ? String(row.model) : null,
      thoughtLevel: row.thought_level ? String(row.thought_level) : null,
      mode: row.mode ? String(row.mode) : null,
      consultationDepth: row.consultation_depth
        ? (String(row.consultation_depth) as ConsultationDepth)
        : null,
      summary: String(row.summary ?? ""),
      errorMessage: row.error_message ? String(row.error_message) : null,
      exitCode:
        row.exit_code !== null && row.exit_code !== undefined ? Number(row.exit_code) : null,
      startedAt: String(row.started_at),
      finishedAt: row.finished_at ? String(row.finished_at) : null,
      durationMs:
        row.duration_ms !== null && row.duration_ms !== undefined ? Number(row.duration_ms) : null,
    };
  }

  // -------------------- Cross-Project Global Workspace Search (FTS5) --------------------

  public searchGlobalWorkspace(query: string, limit = 20): GlobalSearchResponse {
    const cleanQ = query.trim();
    const safeLimit = Math.max(1, Math.min(40, Math.floor(limit)));
    if (!cleanQ) {
      return { query: "", threads: [], messages: [] };
    }
    const tokens = cleanQ
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length > 0)
      .slice(0, 6);

    const titleWhere = tokens
      .map(
        () =>
          "(LOWER(t.title) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(t.worktree_branch, '')) LIKE ? ESCAPE '\\' OR LOWER(p.name) LIKE ? ESCAPE '\\')"
      )
      .join(" AND ");
    const titleParams: Array<string | number> = [];
    for (const tok of tokens) {
      const escaped = `%${tok.replace(/[\\%_]/g, "\\$&")}%`;
      titleParams.push(escaped, escaped, escaped);
    }
    titleParams.push(safeLimit);

    const threadRows = this.db
      .prepare(
        `SELECT t.id, t.project_id, p.name AS project_name, t.title, t.model, t.provider_id,
                t.worktree_branch, t.is_running, t.updated_at
         FROM threads t
         JOIN projects p ON p.id = t.project_id
         WHERE t.archived_at IS NULL AND p.archived_at IS NULL AND COALESCE(t.is_subagent, 0) = 0
           AND (${titleWhere})
         ORDER BY t.pinned DESC, t.updated_at DESC
         LIMIT ?`
      )
      .all(...titleParams) as Array<Record<string, unknown>>;

    const threads: GlobalSearchThreadHit[] = threadRows.map((r) => ({
      threadId: String(r.id),
      projectId: String(r.project_id),
      projectName: String(r.project_name),
      title: String(r.title || "Untitled thread"),
      model: r.model ? String(r.model) : null,
      providerId: String(r.provider_id ?? "antigravity"),
      worktreeBranch: r.worktree_branch ? String(r.worktree_branch) : null,
      isRunning: Boolean(r.is_running),
      updatedAt: String(r.updated_at),
    }));

    const ftsTokens = cleanQ
      .replace(/["'()*^:]/g, " ")
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2)
      .slice(0, 6);

    let msgRows: Array<Record<string, unknown>> = [];
    const fetchLimit = Math.min(120, safeLimit * 4);
    if (ftsTokens.length > 0) {
      const ftsMatch = ftsTokens.map((t) => `"${t.replace(/"/g, '""')}"*`).join(" AND ");
      try {
        msgRows = this.db
          .prepare(
            `SELECT m.id, m.thread_id, t.title AS thread_title, t.project_id, p.name AS project_name,
                    m.role, m.content, m.created_at
             FROM messages_fts
             JOIN messages m ON m.rowid = messages_fts.rowid
             JOIN threads t ON t.id = m.thread_id
             JOIN projects p ON p.id = t.project_id
             WHERE messages_fts MATCH ?
               AND t.archived_at IS NULL AND p.archived_at IS NULL
               AND COALESCE(t.is_subagent, 0) = 0
               AND m.status != 'streaming'
             ORDER BY bm25(messages_fts), m.created_at DESC
             LIMIT ?`
          )
          .all(ftsMatch, fetchLimit) as Array<Record<string, unknown>>;
      } catch {
        msgRows = [];
      }
    }

    if (msgRows.length === 0 && cleanQ.length >= 2) {
      const likeWhere = tokens
        .map(() => "LOWER(m.content) LIKE ? ESCAPE '\\'")
        .join(" AND ");
      const likeParams: Array<string | number> = tokens.map(
        (tok) => `%${tok.replace(/[\\%_]/g, "\\$&")}%`
      );
      likeParams.push(fetchLimit);
      msgRows = this.db
        .prepare(
          `SELECT m.id, m.thread_id, t.title AS thread_title, t.project_id, p.name AS project_name,
                  m.role, m.content, m.created_at
           FROM messages m
           JOIN threads t ON t.id = m.thread_id
           JOIN projects p ON p.id = t.project_id
           WHERE t.archived_at IS NULL AND p.archived_at IS NULL
             AND COALESCE(t.is_subagent, 0) = 0
             AND m.status != 'streaming'
             AND (${likeWhere})
           ORDER BY m.created_at DESC
           LIMIT ?`
        )
        .all(...likeParams) as Array<Record<string, unknown>>;
    }

    const seenMsgThreads = new Set<string>();
    const snippetNeedles = tokens.flatMap((t) =>
      t.length >= 5 ? [t, t.slice(0, Math.max(3, t.length - 3))] : [t]
    );
    const messages: GlobalSearchMessageHit[] = [];
    for (const r of msgRows) {
      if (messages.length >= safeLimit) break;
      const tid = String(r.thread_id);
      if (seenMsgThreads.has(tid)) continue;
      seenMsgThreads.add(tid);
      const full = String(r.content ?? "").replace(/\s+/g, " ").trim();
      const lowerFull = full.toLowerCase();
      let idx = -1;
      for (const needle of snippetNeedles) {
        idx = lowerFull.indexOf(needle);
        if (idx >= 0) break;
      }
      let snippet = full.slice(0, 140);
      if (idx > 36) {
        snippet = "..." + full.slice(Math.max(0, idx - 32), idx + 108);
      }
      if (full.length > snippet.length && !snippet.endsWith("...")) {
        snippet = `${snippet.trimEnd()}...`;
      }
      messages.push({
        messageId: String(r.id),
        threadId: tid,
        threadTitle: String(r.thread_title || "Untitled thread"),
        projectId: String(r.project_id),
        projectName: String(r.project_name),
        role: String(r.role ?? "assistant") as "user" | "assistant" | "system",
        snippet,
        createdAt: String(r.created_at),
      });
    }

    return { query: cleanQ, threads, messages };
  }

  // -------------------- MCP Servers --------------------

  public listMcpServers(opts?: {
    projectId?: string;
    includeSecrets?: false;
  }): McpServerRecord[];
  public listMcpServers(opts: {
    projectId?: string;
    includeSecrets: true;
  }): Array<McpServerRecord & { env: Record<string, string>; headers: Record<string, string> }>;
  public listMcpServers(opts?: {
    projectId?: string;
    includeSecrets?: boolean;
  }): Array<McpServerRecord & { env?: Record<string, string>; headers?: Record<string, string> }> {
    const where: string[] = [];
    const params: string[] = [];
    if (opts?.projectId) {
      where.push("(m.scope = 'global' OR m.project_id = ?)");
      params.push(opts.projectId);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const rows = this.db
      .prepare(
        `SELECT m.*, p.name AS project_name
         FROM mcp_servers m
         LEFT JOIN projects p ON p.id = m.project_id
         ${whereSql}
         ORDER BY m.enabled DESC, m.scope ASC, m.name ASC`
      )
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapMcpServer(r, Boolean(opts?.includeSecrets)));
  }

  public getMcpServer(
    id: string,
    includeSecrets = false
  ): (McpServerRecord & { env?: Record<string, string>; headers?: Record<string, string> }) | null {
    const row = this.db
      .prepare(
        `SELECT m.*, p.name AS project_name
         FROM mcp_servers m
         LEFT JOIN projects p ON p.id = m.project_id
         WHERE m.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapMcpServer(row, includeSecrets) : null;
  }

  public findMcpServerByName(
    name: string,
    projectId: string | null = null,
    includeSecrets = false,
    strictScope?: "global" | "project"
  ): (McpServerRecord & { env?: Record<string, string>; headers?: Record<string, string> }) | null {
    let row: Record<string, unknown> | undefined;
    if (strictScope === "global") {
      row = this.db
        .prepare(
          `SELECT m.*, p.name AS project_name
           FROM mcp_servers m
           LEFT JOIN projects p ON p.id = m.project_id
           WHERE LOWER(m.name) = LOWER(?) AND m.scope = 'global'
           LIMIT 1`
        )
        .get(name) as Record<string, unknown> | undefined;
    } else if (strictScope === "project" && projectId) {
      row = this.db
        .prepare(
          `SELECT m.*, p.name AS project_name
           FROM mcp_servers m
           LEFT JOIN projects p ON p.id = m.project_id
           WHERE LOWER(m.name) = LOWER(?) AND m.scope = 'project' AND m.project_id = ?
           LIMIT 1`
        )
        .get(name, projectId) as Record<string, unknown> | undefined;
    } else {
      row = (
        projectId
          ? this.db
              .prepare(
                `SELECT m.*, p.name AS project_name
                 FROM mcp_servers m
                 LEFT JOIN projects p ON p.id = m.project_id
                 WHERE LOWER(m.name) = LOWER(?) AND (m.project_id = ? OR m.scope = 'global')
                 ORDER BY CASE WHEN m.project_id = ? THEN 0 ELSE 1 END
                 LIMIT 1`
              )
              .get(name, projectId, projectId)
          : this.db
              .prepare(
                `SELECT m.*, p.name AS project_name
                 FROM mcp_servers m
                 LEFT JOIN projects p ON p.id = m.project_id
                 WHERE LOWER(m.name) = LOWER(?)
                 ORDER BY CASE WHEN m.scope = 'global' THEN 0 ELSE 1 END
                 LIMIT 1`
              )
              .get(name)
      ) as Record<string, unknown> | undefined;
    }
    return row ? this.mapMcpServer(row, includeSecrets) : null;
  }

  public upsertMcpServer(record: {
    id: string;
    name: string;
    transport: McpTransport;
    command: string;
    args: string[];
    url: string;
    env: Record<string, string>;
    headers: Record<string, string>;
    scope: McpScope;
    projectId: string | null;
    enabled: boolean;
    syncedProviders: string[];
    createdAt: string;
    updatedAt: string;
  }): McpServerRecord {
    this.db
      .prepare(
        `INSERT INTO mcp_servers (
          id, name, transport, command, args_json, url, env_json, headers_json,
          scope, project_id, enabled, synced_providers_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          transport = excluded.transport,
          command = excluded.command,
          args_json = excluded.args_json,
          url = excluded.url,
          env_json = excluded.env_json,
          headers_json = excluded.headers_json,
          scope = excluded.scope,
          project_id = excluded.project_id,
          enabled = excluded.enabled,
          synced_providers_json = excluded.synced_providers_json,
          updated_at = excluded.updated_at`
      )
      .run(
        record.id,
        record.name,
        record.transport,
        record.command,
        JSON.stringify(record.args),
        record.url,
        JSON.stringify(record.env),
        JSON.stringify(record.headers),
        record.scope,
        record.projectId,
        record.enabled ? 1 : 0,
        JSON.stringify(record.syncedProviders),
        record.createdAt,
        record.updatedAt
      );
    return this.getMcpServer(record.id, false)!;
  }

  public deleteMcpServer(id: string): boolean {
    const res = this.db.prepare("DELETE FROM mcp_servers WHERE id = ?").run(id);
    return Number(res.changes ?? 0) > 0;
  }

  private mapMcpServer(
    row: Record<string, unknown>,
    includeSecrets: boolean
  ): McpServerRecord & { env?: Record<string, string>; headers?: Record<string, string> } {
    const envObj = safeJsonParse<Record<string, string>>(row.env_json, {});
    const headersObj = safeJsonParse<Record<string, string>>(row.headers_json, {});
    const base: McpServerRecord = {
      id: String(row.id),
      name: String(row.name),
      transport: String(row.transport ?? "stdio") === "http" ? "http" : "stdio",
      command: String(row.command ?? ""),
      args: safeJsonParse<string[]>(row.args_json, []),
      url: String(row.url ?? ""),
      envKeys: Object.keys(envObj),
      headerKeys: Object.keys(headersObj),
      scope: String(row.scope ?? "global") === "project" ? "project" : "global",
      projectId: row.project_id ? String(row.project_id) : null,
      projectName: row.project_name ? String(row.project_name) : undefined,
      enabled: Boolean(row.enabled),
      syncedProviders: safeJsonParse<string[]>(row.synced_providers_json, []),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
    if (includeSecrets) {
      return { ...base, env: envObj, headers: headersObj };
    }
    return base;
  }

  private mapForumPost(row: Record<string, unknown>): ForumPost {
    return {
      id: String(row.id),
      topicId: String(row.topic_id),
      authorType: String(row.author_type ?? "expert") as ForumPost["authorType"],
      authorSlug: String(row.author_slug),
      authorName: String(row.author_name),
      authorRole: String(row.author_role ?? "specialist") as ForumPost["authorRole"],
      authorField: String(row.author_field ?? ""),
      authorColor: String(row.author_color ?? "#6E73FF"),
      kind: String(row.kind ?? "position") as ForumPostKind,
      round: Number(row.round ?? 1),
      replyToPostId: row.reply_to_post_id ? String(row.reply_to_post_id) : null,
      mentions: safeJsonParse<string[]>(row.mentions_json, []),
      content: String(row.content ?? ""),
      citations: safeJsonParse<ReferenceCitation[]>(row.citations_json, []),
      createdAt: String(row.created_at),
    };
  }
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      (out as Record<string, unknown>)[k] = v;
    }
  }
  return out;
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const STOP_WORDS = new Set([
  "to",
  "in",
  "on",
  "of",
  "is",
  "my",
  "it",
  "be",
  "at",
  "by",
  "as",
  "or",
  "an",
  "we",
  "do",
  "if",
  "no",
  "so",
  "up",
  "he",
  "me",
  "us",
  "am",
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "into",
  "your",
  "have",
  "will",
  "what",
  "when",
  "where",
  "which",
  "should",
  "would",
  "could",
  "about",
  "there",
  "their",
  "please",
  "help",
  "make",
  "need",
  "want",
  "just",
  "like",
  "using",
  "used",
  "more",
  "some",
  "also",
  "how",
  "can",
  "our",
  "are",
  "was",
  "were",
  "been",
  "does",
  "did",
]);

export function buildSafeFtsQuery(input: string, prefixMatch = false): string {
  const rawTokens = input
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_+#.-]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

  const tokens: string[] = [];
  for (const raw of rawTokens) {
    // Preserve technical symbols like c++, c#, .net, f# alongside stripped tokens
    if (/^(?:c\+\+|c#|f#|\.net)$/i.test(raw)) {
      tokens.push(raw);
      const alphaOnly = raw.replace(/[^a-z0-9]/g, "");
      if (alphaOnly.length >= 2) tokens.push(alphaOnly);
      continue;
    }
    const cleaned = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (!cleaned || STOP_WORDS.has(cleaned)) continue;
    // Allow single CJK characters since they carry full word meaning; require >= 2 chars for Latin/Cyrillic
    const isCjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(cleaned);
    if (cleaned.length >= 2 || isCjk) {
      tokens.push(cleaned);
    }
  }

  const unique = Array.from(new Set(tokens)).slice(0, 12);
  if (unique.length === 0) return "";
  return unique
    .map((t) => {
      const safe = t.replace(/"/g, "");
      return prefixMatch && /^[\p{L}\p{N}_]+$/u.test(safe) && safe.length >= 2
        ? `"${safe}"*`
        : `"${safe}"`;
    })
    .join(" OR ");
}
