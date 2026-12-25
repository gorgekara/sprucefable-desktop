import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { activityPreview } from "../src/client/lib/chatMarkup";
import { MarkdownContent } from "../src/client/lib/markdown";

function render(content: string, streaming = false) {
  const markup = renderToStaticMarkup(<MarkdownContent content={content} streaming={streaming} />);
  return parseHTML(`<html><body>${markup}</body></html>`).document.body;
}

test("rollback commands are inside a collapsed disclosure with a copyable code block", () => {
  const body = render("Checks passed.\n\n<details>\n<summary>Rollback commands</summary>\n\n```bash\ngit revert abc123\necho '</details>'\n```\n</details>\n\nAfter");
  const details = body.querySelector("details")!;
  assert.equal(details.hasAttribute("open"), false);
  assert.equal(details.querySelector("summary")?.textContent, "Rollback commands");
  assert.equal(details.querySelector("pre code")?.textContent, "git revert abc123\necho '</details>'");
  assert.equal(details.querySelector("button")?.textContent, "Copy");
  assert.equal(details.nextElementSibling?.textContent, "After");
  assert.doesNotMatch(details.textContent!, /After/);
});

test("nested disclosures, HTML formatting and XML wrappers render as safe content", () => {
  const body = render('<details open><summary><strong>Report</strong></summary><result>Done<br/>Next</result><details><summary>Notes</summary>**OK**</details></details>');
  assert.equal(body.querySelector("details[open] summary strong")?.textContent, "Report");
  assert.equal(body.querySelector("details details summary")?.textContent, "Notes");
  assert.equal(body.querySelector("details details strong")?.textContent, "OK");
  assert.match(body.textContent!, /Done\nNext/);
  assert.doesNotMatch(body.textContent!, /<[^>]+>/);
});

test("streaming hides partial tags and keeps code and comparisons literal", () => {
  for (const tail of ["<det", "<details>\n<su", "<details><summary>Help</summ", "<details><summary>Help</summary>Body</det"]) {
    assert.doesNotMatch(render(tail, true).textContent!, /</);
  }
  const body = render("Compare 2 < 3 and Array<T> with `<details>`.\n\n~~~html\n<summary>Example</summary>\n~~~");
  assert.equal(body.querySelector("summary"), null);
  assert.match(body.textContent!, /2 < 3 and Array<T> with <details>/);
  assert.equal(body.querySelector("pre")?.textContent, "<summary>Example</summary>");
});

test("untrusted elements and attributes never become executable or remote resources", () => {
  const body = render('<details onclick="bad()"><summary style="color:red">Safe</summary><script>bad()</script><iframe src="https://invalid">bad()</iframe><img src="x" onerror="bad()"><a href="javascript:bad()">label</a></details>');
  assert.equal(body.querySelector("img,script,iframe,a,[onclick],[style]"), null);
  assert.equal(body.textContent, "Safelabel");
});

test("web links, ordered lists and HTML code samples keep their purpose", () => {
  const body = render('<ol><li>Check</li><li>Build</li></ol><a href="https://example.com" onclick="bad()">Docs</a><pre><code>echo "<div>"</code></pre>');
  assert.equal(body.querySelectorAll("ol li").length, 2);
  assert.equal(body.querySelector("a")?.getAttribute("href"), "https://example.com");
  assert.equal(body.querySelector("a")?.textContent, "Docs");
  assert.equal(body.querySelector("pre code")?.textContent, 'echo "<div>"');
});

test("command placeholders, generics and literal tag mentions never swallow prose", () => {
  const body = render("Keep <script> out of body. Use List<string>.\n<details><summary>Revert</summary>Run git revert <sha> or edit <path>.</details>");
  assert.match(body.textContent!, /Keep <script> out of body. Use List<string>\./);
  assert.equal(body.querySelector("script"), null);
  assert.match(body.querySelector("details")!.textContent!, /Run git revert <sha> or edit <path>\./);
});

test("activity rows show readable labels in order and never execute metadata", () => {
  const body = render('Before\n::browser-complete{title="Located StareGlare app registration"}\n::code-comment{title="Review" body="<img src=x> Check this" file="private"}\n::future-event{}\nAfter');
  assert.deepEqual(Array.from(body.querySelectorAll('[role="status"]'), row => row.textContent),
    ["Located StareGlare app registration", "Review<img src=x> Check this", "Future event"]);
  assert.equal(body.querySelector("img"), null);
  assert.doesNotMatch(body.textContent!, /::|private/);
  assert.match(body.textContent!, /^Before.*After$/);
});

test("streaming hides unfinished directives and preserves literal examples", () => {
  const tag = '::browser-complete{title="Opened \\"Docs\\""}';
  for (let i = 2; i < tag.length; i++) {
    assert.equal(render("Ready\n" + tag.slice(0, i), true).textContent, "Ready");
  }
  assert.equal(render(tag, true).textContent, 'Opened "Docs"');
  const examples = render("Use `" + tag + "`\n~~~text\n" + tag + "\n~~~");
  assert.equal(examples.querySelectorAll('[role="status"]').length, 0);
  assert.equal(examples.querySelector("pre code")?.textContent, tag);
  assert.equal(render("::1 is localhost").textContent, "::1 is localhost");
});


test("sidebar previews use activity titles and hide pending markup", () => {
  assert.equal(activityPreview('::browser-complete{title="Checked the app"}'), "Checked the app");
  assert.equal(activityPreview('::browser-complete{title="Che', true), "");
  assert.equal(activityPreview("Normal reply"), "Normal reply");
});
