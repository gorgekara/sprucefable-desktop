import assert from "node:assert/strict";
import { test } from "node:test";
import { sidebarLimit } from "../src/client/components/SidebarSize";

test("the left sidebar reserves chat space for docked panels only", () => {
  assert.equal(sidebarLimit(960, "inspector"), 480);
  assert.equal(sidebarLimit(1024, "inspector"), 234);
  assert.equal(sidebarLimit(1024, "btw"), 224);
  assert.equal(sidebarLimit(1200, "inspector"), 410);
  assert.equal(sidebarLimit(1200, null), 480);
  assert.equal(sidebarLimit(1440, "btw"), 480);
});
