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

test("feature animations have local GIFs and accessible stills", () => {
  const images = pages.get("/").querySelectorAll("#details img[data-gif]");
  assert.equal(images.length, 3);
  for (const image of images) {
    const gif = image.getAttribute("data-gif");
    assert.match(gif, /^\/assets\/[a-z]+\.gif$/);
    assert.equal(image.getAttribute("src"), gif.replace(/\.gif$/, ".webp"));
    assert.ok(image.getAttribute("alt").trim());
    assert.equal(readFileSync(path.join(site, gif)).toString("ascii", 0, 3), "GIF");
  }
});

test("the app mark replaces woodland branding and demo links across the site", () => {
  for (const [route, doc] of pages) {
    assert.ok(doc.querySelector('header .brand img[src="/assets/mark.svg"]'), route);
    assert.doesNotMatch(doc.toString(), /woodland\.svg|hazel\.svg|\/crew\/|\?demo=|try the demo|browser demo/i, route);
  }
  const home = pages.get("/");
  assert.ok(home.querySelector('#workspace a[href="/assets/app-workspace.webp"] img'));
  assert.equal(home.querySelector("#interactive-app, #sandbox, .film"), null);
  assert.deepEqual(
    [...home.querySelectorAll("script[src]")].map(node => node.getAttribute("src")),
    ["/landing.js"],
  );
  assert.doesNotMatch(read("llms.txt"), /demo/i);
});

function openLanding(reduced = false) {
  const { document, window } = parseHTML(read("index.html"));
  const observers = new Map();
  const motion = new window.EventTarget();
  motion.matches = reduced;
  require("node:vm").runInNewContext(read("landing.js"), {
    document,
    matchMedia: () => motion,
    location: { hash: "" },
    addEventListener() {},
    IntersectionObserver: class {
      constructor(callback) { this.callback = callback; }
      observe(image) { observers.set(image, this.callback); }
    },
  });
  return { document, window, motion, observers };
}

test("reduced motion starts with stills and permits explicit playback", () => {
  const { document, observers } = openLanding(true);
  const image = document.querySelector("[data-gif]");
  const button = document.querySelector(".chapters button");
  const poster = image.src;
  observers.get(image)([{ isIntersecting: true }]);
  assert.equal(image.src, poster);
  assert.match(button.getAttribute("aria-label"), /Play animation/);
  button.click();
  assert.equal(image.src, image.dataset.gif);
  button.click();
  assert.equal(image.src, poster);
});

test("animations stop off screen and when the motion preference changes", () => {
  const { window, motion, observers } = openLanding();
  assert.equal(observers.size, 3);
  for (const [image, notify] of observers) {
    const poster = image.src;
    notify([{ isIntersecting: true }]);
    assert.equal(image.src, image.dataset.gif);
    notify([{ isIntersecting: false }]);
    assert.equal(image.src, poster);
    notify([{ isIntersecting: true }]);
  }
  motion.matches = true;
  motion.dispatchEvent(new window.Event("change"));
  for (const image of observers.keys()) assert.match(image.src, /\.webp$/);
});

test("the feature directory handles search, missing results and clearing", () => {
  const { document, window } = openLanding();
  const input = document.querySelector("#features input");
  function search(value) {
    input.value = value;
    input.dispatchEvent(new window.Event("input"));
    return [...document.querySelectorAll(".topics > div")].filter(row => !row.hidden);
  }
  const all = search("");
  assert.ok(all.length >= 24);
  for (const query of ["Git", "Whisper", "Developer Mode", "quota", "sort", "handoff"]) {
    const matches = search(query);
    assert.ok(matches.length > 0 && matches.length < all.length, query);
    assert.ok(matches.every(row => row.closest("details").open));
  }
  assert.equal(search("zzzmissing").length, 0);
  assert.match(document.querySelector(".results").textContent, /No matches/);
  assert.equal(search("   ").length, all.length);
});

test("every guide is indexed in the blog, guide finder and llms.txt", () => {
  const blog = pages.get("/blog/");
  const items = graph(blog).find(node => node["@type"] === "Blog").mainEntity.itemListElement;
  const routes = publicPages.filter(route => /^\/blog\/.+\/$/.test(route));
  assert.deepEqual(items.map(item => new URL(item.url).pathname).sort(), routes.sort());
  items.forEach(({ url, name, position }, index) => {
    const route = new URL(url).pathname;
    assert.equal(position, index + 1);
    assert.equal(pages.get(route).querySelector("h1").textContent.trim().replace(/\s+/g, " "), name);
    assert.ok(blog.querySelector('main a[href="' + route + '"]'), route);
    assert.ok(pages.get("/").querySelector('.directory a[href="' + route + '"]'), route);
    assert.ok(read("llms.txt").includes(url), route);
  });
});

test("the guide finder recognizes shortcut symbols and equivalent Mac key names", () => {
  const { document, window } = openLanding();
  const input = document.querySelector("#features input");
  for (const [query, target] of [
    ["⌃S", "steer-or-queue/#stash"],
    ["Ctrl+S", "steer-or-queue/#stash"],
    ["Control + R", "steer-or-queue/#history"],
    ["⌥↵", "steer-or-queue/"],
    ["Cmd+Shift+F", "find-a-thread/"],
    ["/btw", "steer-or-queue/#side"],
    ["/ship", "mac-shortcuts/#project"],
  ]) {
    input.value = query;
    input.dispatchEvent(new window.Event("input"));
    const row = document.querySelector('.topics a[href="/blog/' + target + '"]').parentElement;
    assert.ok(!row.hidden && row.closest("details").open, query);
  }
});

test("the shortcut reference covers every built-in composer command", () => {
  const source = readFileSync(path.join(__dirname, "../src/client/components/ChatCanvas.tsx"), "utf8");
  const commands = source.match(/const builtIns: SlashCommand\[\] = \[([\s\S]*?)\n\s*\];/);
  assert.ok(commands, "Cannot locate the command list in ChatCanvas");
  const expected = Array.from(commands[1].matchAll(/name: "([^"]+)"/g), match => "/" + match[1]);
  const reference = pages.get("/blog/mac-shortcuts/");
  const rows = reference.querySelectorAll('th[scope="row"] code');
  assert.deepEqual(Array.from(rows, node => node.textContent).sort(), expected.sort());
});
