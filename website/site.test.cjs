const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, readdirSync, existsSync } = require("node:fs");
const path = require("node:path");
const { parseHTML } = require("linkedom");

const site = path.join(__dirname, "site");
const origin = "https://sprucefable.com";
const read = (file) => readFileSync(path.join(site, file), "utf8");
const pages = new Map(
  readdirSync(site, { recursive: true })
    .filter((file) => file.endsWith(".html"))
    .map((file) => [
      "/" + file.replace(/index\.html$/, ""),
      parseHTML(read(file)).document,
    ]),
);
const publicPages = [...pages.keys()].filter((url) => url !== "/404.html");
const graph = (doc) =>
  JSON.parse(
    doc.querySelector('script[type="application/ld+json"]').textContent,
  )["@graph"];

test("all public pages have unique metadata, a canonical and a sitemap entry", () => {
  const urls = Array.from(
    read("sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g),
    (m) => m[1],
  );
  assert.deepEqual(
    urls.sort(),
    publicPages.map((route) => origin + route).sort(),
  );
  assert.match(
    read("robots.txt"),
    /Sitemap: https:\/\/sprucefable\.com\/sitemap\.xml/,
  );
  assert.equal(
    pages.get("/404.html").querySelector("meta[name=robots]").content,
    "noindex",
  );
  const titles = new Set(),
    descriptions = new Set();
  for (const route of publicPages) {
    const doc = pages.get(route);
    assert.equal(doc.querySelectorAll("h1").length, 1, route);
    assert.equal(
      doc.querySelector("link[rel=canonical]").getAttribute("href"),
      origin + route,
    );
    assert.equal(
      doc.querySelector('meta[property="og:url"]').content,
      origin + route,
    );
    const image = new URL(
      doc.querySelector('meta[property="og:image"]').content,
    );
    assert.equal(image.origin, origin);
    assert.ok(existsSync(path.join(site, image.pathname)), route);
    const description = doc.querySelector("meta[name=description]").content;
    assert.ok(doc.title.includes("SpruceFable") && description, route);
    titles.add(doc.title);
    descriptions.add(description);
    assert.ok(
      graph(doc).some((node) => node.url === origin + route),
      route,
    );
  }
  assert.equal(titles.size, publicPages.length);
  assert.equal(descriptions.size, publicPages.length);
});

test("static navigation reaches every public page, fragment and local asset", () => {
  const visited = new Set(["/"]);
  for (const route of visited) {
    const doc = pages.get(route);
    for (const node of doc.querySelectorAll("[href], [src]")) {
      const raw = node.getAttribute("href") || node.getAttribute("src");
      const url = new URL(raw, origin + route);
      if (url.origin !== origin) continue;
      const target = pages.get(url.pathname);
      if (target) {
        visited.add(url.pathname);
        if (url.hash)
          assert.ok(
            target.getElementById(url.hash.slice(1)),
            route + " → " + raw,
          );
      } else {
        const file = path.join(site, url.pathname);
        assert.ok(existsSync(file), route + " → " + raw);
        if (url.hash)
          assert.ok(
            read(url.pathname).includes('id="' + url.hash.slice(1) + '"'),
            raw,
          );
      }
    }
  }
  assert.deepEqual([...visited].sort(), publicPages.sort());
});

test("guides and comparisons are readable and correctly attributed without scripts", () => {
  for (const route of publicPages.filter((p) =>
    /^\/(blog|compare)\/.+\/$/.test(p),
  )) {
    const doc = pages.get(route);
    const type = route.startsWith("/blog/") ? "BlogPosting" : "Article";
    const article = graph(doc).find((node) => node["@type"] === type);
    assert.equal(
      article.headline,
      doc.querySelector("h1").textContent.trim().replace(/\s+/g, " "),
    );
    assert.equal(
      article.datePublished,
      doc.querySelector("time").getAttribute("datetime"),
    );
    assert.equal(
      article.image,
      doc.querySelector('meta[property="og:image"]').content,
    );
    assert.ok(doc.querySelector("article .lead"));
    assert.ok(doc.querySelector("table caption"));
    assert.ok(doc.querySelector("th[scope=col]"));
    assert.ok(pages.get("/").querySelector('a[href="' + route + '"]'));
    if (type === "Article")
      assert.ok(doc.querySelector('article a[href^="https://"]'));
  }
});

test("the woodland parody stays outside product data and search snippets", () => {
  const home = pages.get("/");
  assert.ok(home.querySelector("#award[data-nosnippet]"));
  assert.match(home.querySelector("#award").textContent, /Hazel\s+the squirrel/);
  const product = graph(home).find(
    (node) => node["@type"] === "SoftwareApplication",
  );
  assert.equal(product.operatingSystem, "macOS");
  assert.doesNotMatch(
    JSON.stringify(graph(home)),
    /"award"|"review"|"aggregateRating"|Hazel/i,
  );
});
