// Generate the static sprite with the project's existing Lucide icon set.
const { readFileSync, writeFileSync } = require("node:fs");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const icons = require("lucide-react");
const page = readFileSync(__dirname + "/site/index.html", "utf8");
const names = new Set(Array.from(page.matchAll(/tools\.svg#(\w+)/g), (match) => match[1]));
function writeSprite(names, filename) {
  const symbols = Array.from(names, (name) =>
    renderToStaticMarkup(createElement(icons[name], { strokeWidth: 1.75 }))
      .replace(/^<svg .*?viewBox/, '<symbol id="' + name + '" viewBox')
      .replace("</svg>", "</symbol>"),
  );
  writeFileSync(
    __dirname + "/site/assets/" + filename,
    '<svg xmlns="http://www.w3.org/2000/svg">\n' + symbols.join("\n") + "\n</svg>",
  );
}
writeSprite(names, "tools.svg");
const modules = ["workspace", "nav-demo", "inspector-demo", "analytics-demo", "automations-demo"]
  .map((name) => readFileSync(__dirname + "/site/" + name + ".js", "utf8"))
  .join("\n");
const glyphs = new Set(
  Array.from(modules.matchAll(/"([A-Z][a-zA-Z0-9]*)"/g), (m) => m[1]).filter((name) =>
    Object.hasOwn(icons, name),
  ),
);
writeSprite(glyphs, "workspace-icons.svg");
