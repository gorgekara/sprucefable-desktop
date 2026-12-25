import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { HarnessDb } from "../src/server/db.js";
import { createThreadsRouter } from "../src/server/routes/threads.js";

test("sidebar lists only active top-level threads and omits private session data", async (t) => {
  const db = new HarnessDb(":memory:");
  db.db.exec(`
    INSERT INTO projects(id,name,path,kind,created_at,updated_at,archived_at)
    VALUES ('a','First','/a','web','1','1',NULL),
      ('b','Second','/b','web','1','1',NULL),
      ('c','Archived','/c','web','1','1','2');
    INSERT INTO threads(id,project_id,title,created_at,updated_at,pinned,is_subagent,archived_at,provider_session_id)
    VALUES ('1','a','Regular','1','3',0,0,NULL,'private'),
      ('2','b','Pinned','1','1',1,0,NULL,'private'),
      ('3','a','Hidden','1','1',0,0,'2',NULL),
      ('4','c','Archived project','1','1',0,0,NULL,NULL),
      ('5','a','Agent','1','1',0,1,NULL,NULL);
  `);
  const server = express()
    .use(createThreadsRouter({ db } as Parameters<typeof createThreadsRouter>[0]))
    .listen(0, "127.0.0.1");
  t.after(() => { server.close(); db.close(); });
  await new Promise(resolve => server.once("listening", resolve));
  const address = server.address();
  assert(address && typeof address === "object");
  const response = await fetch(`http://127.0.0.1:${address.port}/sidebar/threads`);
  assert.equal(response.status, 200);
  const rows = await response.json() as Record<string, unknown>[];
  assert.deepEqual(rows.map(row => [row.id, row.projectId, row.pinned]), [["2", "b", true], ["1", "a", false]]);
  assert(!JSON.stringify(rows).includes("private"));
});
