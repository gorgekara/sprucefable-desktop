import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { ImageComparison, MarkdownContent, extractPreviewableMediaFromMarkdown } from "../src/client/lib/markdown";
import { withImageComparison } from "../src/server/imageComparisons";
import type { Message, Project, Thread } from "../src/shared/types";

function render(element: React.ReactElement) {
  return parseHTML('<html><body>' + renderToStaticMarkup(element) + '</body></html>').document.body;
}

test("five consecutive icons share one uncropped gallery and lightbox order", () => {
  const paths = Array.from({ length: 5 }, (_, i) => "research/icons/" + (i+1) + ".png");
  for (const content of [paths.map((p,i) => `![Option ${i+1}](${p})`).join("\n"),
    paths.map((p,i) => `- [Option ${i+1}](${p})`).join("\n"),
    paths.map(p => "`" + p + "`").join(", ")]) {
    const body = render(<MarkdownContent projectId="demo" content={content} />);
    const images = [...body.querySelectorAll('[data-image-gallery="grid"] img')];
    assert.equal(images.length, 5);
    for (const image of images) {
      const preview = image.closest("button")!;
      assert.ok(preview.classList.contains("h-[148px]"));
      assert.equal(preview.children.length, 1);
      assert.ok(preview.nextElementSibling?.hasAttribute("data-image-caption"));
    }
    assert.ok(images.every(img => img.classList.contains("object-contain") && img.classList.contains("h-full") && img.classList.contains("w-auto")));
    assert.deepEqual(images.map(img => img.getAttribute("src")), extractPreviewableMediaFromMarkdown(content,"demo").map(item => item.src));
  }
});

test("saved numbered sets recover without including the source, symlinks or other folders", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, "ideas");
  fs.mkdirSync(dir);
  for (const name of ["current.png","10-Blue.png","2-Green.png","1-Ice.png","4-text.md"]) fs.writeFileSync(path.join(dir,name), "");
  fs.symlinkSync(path.join(dir,"current.png"),path.join(dir,"3-link.png"));
  const recover = (folder: string, extra = "") => withImageComparison({
    role: "assistant", status: "done", content: "All concepts are saved in `" + folder + "/`." + extra,
  } as Message, {id: "demo", path: root, folders: []} as Project, {} as Thread).previewImages;
  const images = recover("ideas")!;
  assert.deepEqual(images.map(item => item.name), ["1. Ice", "2. Green", "10. Blue"]);
  const body = render(<ImageComparison images={images} onOpenLightbox={() => {}}/>);
  assert.equal(body.querySelectorAll(".comparison-grid img").length, 3);
  assert.equal(recover("../"), undefined);
  assert.equal(recover("ideas", " ![One](ideas/1-Ice.png)"), undefined);
});

test("single image overlays controls at the bottom without a frame", () => {
  const body = render(<MarkdownContent projectId="demo" content="![Updated search](ideas/search.png)" onOpenLightbox={() => {}} />);
  const preview = body.querySelector("img")!.closest("button")!;
  const caption = preview.nextElementSibling!;
  assert.equal(preview.children.length, 1);
  assert.ok(caption.hasAttribute("data-image-caption"));
  assert.ok(preview.parentElement!.classList.contains("image-preview"));
  assert.ok(caption.classList.contains("absolute"));
  assert.ok(caption.classList.contains("bottom-0"));
  assert.ok(caption.querySelector('[title="Inspect full size"]'));
  assert.ok(caption.querySelector("a[download]"));
  for (const node of [preview.parentElement!, preview, caption]) {
    assert.doesNotMatch(node.className, /(?:^|\s)(?:border|bg-|shadow)/);
  }
});
