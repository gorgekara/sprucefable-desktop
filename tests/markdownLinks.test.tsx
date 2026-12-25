import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { MarkdownContent } from "../src/client/lib/markdown";

function render(content: string) {
  const markup = renderToStaticMarkup(<MarkdownContent content={content} projectId="demo" />);
  return parseHTML(`<html><body>${markup}</body></html>`).document.body;
}

test("local preview links display labels and use the project media route", () => {
  const body = render("[Light mode](/Users/test/My project (copy)/light.png) · [Mobile preview](/tmp/mobile.png)");
  assert.equal(body.textContent, "Light mode · Mobile preview");
  const links = body.querySelectorAll("a");
  assert.equal(links.length, 2);
  assert.equal(links[0].getAttribute("href"), "/api/media/local?path=%2FUsers%2Ftest%2FMy%20project%20(copy)%2Flight.png&projectId=demo");
  assert.equal(links[1].getAttribute("href"), "/api/media/local?path=%2Ftmp%2Fmobile.png&projectId=demo");
  assert.equal(body.querySelectorAll("img").length, 0);
});

test("file references, web links and literal code retain their own formatting", () => {
  const body = render("[Source](/Users/test/app.ts:42) [Site](https://example.com) `[Example](/tmp/a.png)`");
  assert.equal(body.querySelector("button")?.textContent, "Source");
  assert.equal(body.querySelector("a")?.getAttribute("href"), "https://example.com");
  assert.equal(body.querySelector("code")?.textContent, "[Example](/tmp/a.png)");
  assert.equal(render("[Bad](javascript:alert(1))").querySelector("a"), null);
});

test("clicking a screenshot label opens the chat lightbox", async t => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  Object.assign(globalThis, { window, document: window.document });
  const { createRoot } = await import("react-dom/client");
  const { flushSync } = await import("react-dom");
  const root = createRoot(document.querySelector("main")!);
  t.after(async () => {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  const open = t.mock.fn();
  flushSync(() => root.render(<MarkdownContent compact content="[Light mode](/tmp/light.png)" onOpenLightbox={open} />));
  document.querySelector("a")!.click();
  assert.deepEqual(open.mock.calls[0].arguments, ["/api/media/local?path=%2Ftmp%2Flight.png", "Light mode"]);
});
