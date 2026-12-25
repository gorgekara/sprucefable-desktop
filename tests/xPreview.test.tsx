import { createElement } from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { XPreview } from "../src/client/components/XPreview";
import { xReplyParts, xProposal } from "../src/shared/xSchedule";

test("four Orbit previews stay under their headings and preserve exact post text", () => {
  const times = ["14:00", "17:00", "20:00", "23:30"];
  const content = times.map(time => time + '\n```x-post\n' + JSON.stringify({
    text: time + "\n\nHello @world #test <script>", at: "2026-12-24T" + time + ":00+01:00",
  }) + '\n```\n').join("") + "Closing note";
  assert.equal(xProposal(content), null);
  const parts = xReplyParts(content);
  assert.equal(parts.length, 9);
  assert.equal(parts.at(-1), "\nClosing note");
  times.forEach((time, i) => {
    assert.equal(String(parts[2*i]).trim(), time);
    const draft = parts[2*i+1];
    assert.ok(typeof draft !== "string" && "text" in draft);
    assert.equal(draft.due, Date.parse("2026-12-24T" + time + ":00+01:00"));
    const html = renderToStaticMarkup(createElement(XPreview, { draft, username: "orbit", published: false, children: "Review" }));
    assert.ok(html.includes(time + "\n\nHello "));
    assert.match(html, /@orbit/);
    assert.match(html, /&lt;script&gt;/);
    assert.doesNotMatch(html, /"text":|<pre>|<script>/);
  });
});

test("broken or unfinished draft blocks do not become publishable", () => {
  for (const raw of ['```x-post\noops\n```', '```x-post\n{"text":"incomplete"}']) {
    assert.deepEqual(xReplyParts(raw), [{ invalid: true }]);
    assert.equal(xProposal(raw), null);
  }
});
