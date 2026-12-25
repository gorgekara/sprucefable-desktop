// Generate the static sprite with the project's existing Lucide icon set.
const { readFileSync, readdirSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const icons = require("lucide-react");

const siteDir = path.join(__dirname, "site");
const names = new Set();
for (const file of readdirSync(siteDir, { recursive: true })) {
  if (!file.endsWith(".html")) continue;
  const html = readFileSync(path.join(siteDir, file), "utf8");
  for (const match of html.matchAll(/tools\.svg(?:\?[^#"]*)?#(\w+)/g)) {
    names.add(match[1]);
  }
}

const symbols = Array.from(names, (name) =>
  renderToStaticMarkup(createElement(icons[name], { strokeWidth: 1.75 }))
    .replace(/^<svg .*?viewBox/, '<symbol id="' + name + '" viewBox')
    .replace("</svg>", "</symbol>"),
);
writeFileSync(
  path.join(siteDir, "assets", "tools.svg"),
  '<svg xmlns="http://www.w3.org/2000/svg">\n' + symbols.join("\n") + "\n</svg>\n",
);
