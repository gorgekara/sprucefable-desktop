import { createHash } from "node:crypto";
import type { RequestHandler } from "express";
import type { HarnessDb } from "./db.js";

type Receipt = {
  thread: string;
  user?: string;
  assistant?: string;
  steered?: boolean;
  queued?: boolean;
  item?: string;
};

// One key per logical submission. Thread creation and the first turn can use
// the same key. Persist IDs only, and replay current state rather than stale
// streaming content. An interrupted reservation must never redispatch work.
export function oncePerTurn(db: HarnessDb, operation: "create" | "send"): RequestHandler {
  const pending = new Map<string, Promise<void>>();
  return async (req, res, next) => {
    const id = req.body?.clientTurnId;
    if (id === undefined) return next();
    if (typeof id !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) {
      res.status(400).json({ error: "Invalid turn ID." });
      return;
    }
    const key = operation + "/" + id;
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([req.params, req.body]))
      .digest("hex");
    while (pending.has(key)) await pending.get(key);
    const row = db.db.prepare("SELECT fingerprint, receipt FROM turn_receipts WHERE key=?").get(key);
    if (row) {
      if (row.fingerprint !== fingerprint || !row.receipt) {
        res
          .status(409)
          .json({ error: "This turn ID is already in use. Check the conversation before sending again." });
        return;
      }
      const saved = JSON.parse(String(row.receipt)) as Receipt;
      const thread = db.getThread(saved.thread);
      if (!thread || (operation === "create" && thread.projectId !== req.params.projectId)) {
        res.status(409).json({ error: "The original conversation has moved or been removed." });
        return;
      }
      if (operation === "create") {
        res.status(201).json(thread);
        return;
      }
      const queue = saved.queued ? db.listQueuedCommands(thread.id) : undefined;
      res.status(202).json({
        thread,
        queue,
        queued: saved.queued,
        steered: saved.steered,
        queuedCommand: queue?.find((item) => item.id === saved.item),
        userMessage: saved.user ? db.getMessage(saved.user) : undefined,
        assistantMessage: saved.assistant ? db.getMessage(saved.assistant) : undefined,
      });
      return;
    }
    if (operation === "send" && db.getMessage(id)) {
      res.status(409).json({ error: "Message already exists." });
      return;
    }
    db.db.prepare("INSERT INTO turn_receipts(key, fingerprint) VALUES(?, ?)").run(key, fingerprint);
    let finish!: () => void;
    pending.set(
      key,
      new Promise<void>((resolve) => {
        finish = resolve;
      })
    );
    const release = () => {
      pending.delete(key);
      finish();
    };
    // A disconnected client can retry even while the handler is still running.
    // Keep the durable reservation if the server never produces a response.
    res.once("close", release);
    const json = res.json.bind(res);
    res.json = (body) => {
      try {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          const receipt: Receipt =
            operation === "create"
              ? { thread: body.id }
              : {
                  thread: body.thread.id,
                  user: body.userMessage?.id,
                  assistant: body.assistantMessage?.id,
                  queued: body.queued,
                  steered: body.steered,
                  item: body.queuedCommand?.id,
                };
          db.db.prepare("UPDATE turn_receipts SET receipt=? WHERE key=?").run(JSON.stringify(receipt), key);
        } else if (res.statusCode < 500) {
          db.db.prepare("DELETE FROM turn_receipts WHERE key=?").run(key);
        }
        return json(body);
      } finally {
        res.off("close", release);
        release();
      }
    };
    next();
  };
}
