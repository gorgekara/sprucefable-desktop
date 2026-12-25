// Sample projects live only for the lifetime of this page.
const get = (id) => document.getElementById(id);
const write = (id, value) => {
  get(id).textContent = value;
};
const announce = (value) => write("notice", value);
const projects = {
  trail: {
    title: "Trailhead",
    next: "Check search with accented trail names.",
    prompt: "Ask the team to match “pena” to “Peña”",
    revision: {
      request: "Can “pena” find Peña Ridge without typing the accent?",
      response: "Yes. Search ignores accents and keeps the original spelling in the results. Try “pena” in the preview.",
      edit: "Normalized names and queries",
      check: "Matched “pena” to Peña Ridge",
      next: "Check search with hyphenated names.",
      patch: [
        "- const key = s => s.toLowerCase()",
        "+ const key = s => s.toLowerCase()",
        '+   .normalize("NFD")',
        String.raw`+   .replace(/\p{M}/gu, "")`,
      ],
    },
    usage: [14, 9, 22, 28, 16, 10, 19],
  },
  notes: {
    title: "Field Notes",
    next: "Review the exported text in a second editor.",
    thread: "Export to Markdown",
    request: "Let me export a note as Markdown, with its title and tags.",
    response:
      "The export now includes the title and tags. I checked the output with a note that has no tags, too.",
    edit: "Added Markdown export",
    check: "Checked empty tags",
    branch: "feat/markdown",
    filename: "export.ts",
    patch: [
      "- return note.body",
      "+ const title = heading(note)",
      "+ const tags = tagList(note)",
      "+ return join(title,tags,note.body)",
    ],
    prompt: "Ask the team to include the note date",
    revision: {
      request: "Add the date I wrote the note just below the title.",
      response: "The export uses the note’s creation date. It stays the same when you edit the title or tags.",
      edit: "Added the creation date",
      check: "Checked date in Markdown",
      next: "Review exports of imported notes without dates.",
      patch: [
        "- return join(title,tags,note.body)",
        "+ const date = note.createdAt",
        '+   .slice(0, 10)',
        "+ return join(title, date,",
        "+   tags, note.body)",
      ],
    },
    usage: [7, 14, 10, 5, 8, 3, 6],
  },
};
const fields = [
  "thread",
  "request",
  "response",
  "edit",
  "check",
  "branch",
  "filename",
];
// Use the initial HTML as the first project. It doubles as a static preview.
for (const field of fields)
  projects.trail[field] = get(field).textContent.trim().replace(/\s+/g, " ");
projects.trail.patch = Array.from(get("patch").children, (line) =>
  line.textContent.trim(),
);
let current = "trail";
let tool = "preview";
document.querySelector('[data-tool="preview"]').hidden = false;
const version = (project) => project.revised ? { ...project, ...project.revision } : project;
const trails = [
  { name: "Peña Ridge", distance: "6.4 km" },
  { name: "Cedar Loop", distance: "3.2 km" },
  { name: "Lake Lookout", distance: "8.1 km" },
];

function search(query, fold) {
  const key = (s) => {
    const lower = s.toLowerCase();
    return fold ? lower.normalize("NFD").replace(/\p{M}/gu, "") : lower;
  };
  return trails.filter((t) => key(t.name).includes(key(query)));
}

function markdown(title, tags, dated) {
  const labels = tags.split(",").map((s) => s.trim()).filter(Boolean)
    .map((s) => "#" + s.replace(/\s+/g, "-")).join(" ");
  return ["# " + (title.trim() || "Untitled"), dated && "2026-05-17",
    labels, "Take the west path at the fork."].filter(Boolean).join("\n\n");
}

function preview() {
  const trail = current === "trail";
  const revised = projects[current].revised;
  get("trail-preview").hidden = !trail;
  get("notes-preview").hidden = trail;
  if (trail) {
    const rows = search(get("query").value.trim(), revised).map((item) => {
      const row = document.createElement("p");
      const distance = document.createElement("small");
      distance.textContent = item.distance;
      row.append(item.name, distance);
      return row;
    });
    if (!rows.length) {
      const empty = document.createElement("p");
      empty.textContent = "No matches. Try “ridge” or clear the search.";
      rows.push(empty);
    }
    get("results").replaceChildren(...rows);
  } else {
    write("markdown", markdown(get("note-title").value, get("tags").value, revised));
  }
  write("follow-up", revised ? "Restore original version" : projects[current].prompt);
}

function runChecks() {
  const { revised, filename } = projects[current];
  const checks = current === "trail" ? [
    ["Lists saved trails", search("", revised).length === 3],
    ["Finds partial names", search("ced", revised)[0]?.name === "Cedar Loop"],
    ["Handles no matches", !search("desert", revised).length],
    ["Finds Peña with pena", search("pena", revised)[0]?.name === "Peña Ridge"],
  ] : [
    ["Includes title", markdown("Walk", "", revised).startsWith("# Walk\n")],
    ["Lists tags", markdown("Walk", "a, b", revised).includes("#a #b")],
    ["Omits empty tags", !markdown("Walk", "", revised).includes("\n#")],
    ["Includes note date", markdown("Walk", "", revised).includes("2026-05-17")],
  ];
  if (!revised) checks.pop();
  const passed = checks.filter(([, ok]) => ok).length;
  const summary = passed + " tests passed" +
    (passed < checks.length ? ", " + (checks.length - passed) + " failed" : "");
  const output = checks.map(([name, ok]) => (ok ? "✓ " : "✗ ") + name);
  write("test-output", ["$ npm test", "", filename.replace(".ts", ".test.ts"),
    ...output, "", summary].join("\n"));
  return summary;
}

for (const id of ["query", "note-title", "tags"])
  get(id).addEventListener("input", preview);
get("rerun").addEventListener("click", () => {
  announce("Tests rerun. " + runChecks());
  write("rerun", "Run again · Run " + ++projects[current].runs);
});
get("follow-up").addEventListener("click", () => {
  const data = projects[current];
  data.revised = !data.revised;
  data.handed = false;
  if (current === "trail") {
    if (data.revised) data.previousQuery = get("query").value;
    get("query").value = data.revised ? "pena" : data.previousQuery;
  }
  const summary = renderProject();
  announce(get("response").textContent + " " + summary);
});

const providers = { trail: "Codex", notes: "Antigravity" };
const other = () => (providers[current] === "Codex" ? "Antigravity" : "Codex");
function select(selector, active) {
  for (const button of document.querySelectorAll(selector)) {
    button.setAttribute("aria-pressed", String(button === active));
  }
}
function showScreen(name) {
  const demo = name === "sandbox";
  get("sandbox").hidden = !demo;
  get("app-tour").hidden = demo;
  select("[data-screen]", document.querySelector('[data-screen="' + name + '"]'));
  if (demo) return;
  if (window.openWorkspace) return window.openWorkspace(name);
  const src = "/assets/app-" + name + ".webp";
  get("full-screen").href = src;
  get("app-screen").src = src;
  get("app-screen").alt = {
    workspace: "SpruceFable project thread, four experts, completed tasks and a handoff summary",
    experts: "Project Experts window with a project manager and three specialists",
    changes: "Changes inspector showing the diff for offline trail search",
  }[name];
}
for (const button of document.querySelectorAll("[data-screen]"))
  button.addEventListener("click", () => showScreen(button.dataset.screen));
document.querySelector(".window-bar").hidden = false;
for (const link of document.querySelectorAll("[data-try]"))
  link.addEventListener("click", () => showScreen(window.openWorkspace ? "workspace" : "sandbox"));

function setTool(name) {
  tool = name;
  for (const id of ["terminal", "changes", "preview"]) get(id).hidden = id !== name;
  select(
    ".inspector .switch button",
    document.querySelector('.switch [data-tool="' + name + '"]'),
  );
}
function renderProject() {
  const data = version(projects[current]);
  preview();
  for (const field of fields) write(field, data[field]);
  write("provider", providers[current]);
  if (data.handed) {
    write("speaker", providers[current]);
    write(
      "response",
      "I’ve read the handoff for " +
        data.filename +
        ". Next up — “" +
        data.next +
        "”",
    );
  } else write("speaker", "Project Manager");
  get("patch").replaceChildren(
    ...data.patch.map((line, i) => {
      const el = document.createElement(i ? "ins" : "del");
      el.textContent = line;
      return el;
    }),
  );
  document.querySelector(".diff b").textContent = "+" + (data.patch.length - 1);
  projects[current].runs = 1;
  write("rerun", "Run tests again");
  const summary = runChecks();
  setTool(tool);
  return summary;
}
function report(id) {
  const data = projects[id];
  select("[data-report]", document.querySelector('[data-report="' + id + '"]'));
  const figure = document.createElement("strong");
  figure.textContent =
    data.usage.reduce((sum, n) => sum + n, 0).toLocaleString() + "k tokens";
  const bars = document.createElement("div");
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  data.usage.forEach((value, i) => {
    const day = document.createElement("div");
    const bar = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    bar.setAttribute("height", String(value * 4));
    bar.setAttribute("aria-hidden", "true");
    day.append(value + "k", bar, days[i]);
    bars.append(day);
  });
  get("chart").replaceChildren(figure, bars);
  announce(data.title + ", " + figure.textContent + " in the last seven days");
}
function show(id) {
  const viewingProject = Object.hasOwn(projects, id);
  const pane = viewingProject ? "project" : id;
  const rail = document.querySelector('.rail [data-go="' + id + '"]');
  select(".rail button", rail);
  for (const view of document.querySelectorAll(".pane"))
    view.hidden = view.id !== pane;
  if (viewingProject) {
    current = id;
    renderProject();
    announce(
      projects[current].title +
        " · " +
        get("thread").textContent +
        " · " +
        providers[current],
    );
  } else if (id === "handoff") {
    const data = version(projects[current]);
    write("summary", data.title + " · " + data.branch + "\n" + data.response);
    get("todo").value = data.next;
    get("transfer").disabled = false;
    write("from", "From " + providers[current]);
    write("transfer", "Continue in " + other());
    announce(
      "Review " +
        data.title +
        " handoff from " +
        providers[current] +
        " to " +
        other(),
    );
  } else if (id === "usage") report(current);
  else announce("Sample automations");
}
function focusView() {
  const active = document.querySelector(".rail [aria-pressed=true]");
  active.focus({ preventScroll: true });
  if (active.getBoundingClientRect().top < 0) get("workspace").scrollIntoView();
}
for (const link of document.querySelectorAll("[data-go]")) {
  link.addEventListener("click", () => {
    if (link.closest("#features") && window.openWorkspace && ["usage","schedule"].includes(link.dataset.go)) {
      showScreen(link.dataset.go === "usage" ? "usage" : "automations");
      return;
    }
    if (link.closest("#features")) showScreen("sandbox");
    if (Object.hasOwn(projects, link.dataset.go)) tool = "preview";
    if (link.closest("#features") && link.dataset.go === "trail")
      tool = link.hasAttribute("data-terminal") ? "terminal" : "changes";
    show(link.dataset.go);
    if (link.closest(".pane")) focusView();
  });
}
get("todo").addEventListener("input", () => {
  get("transfer").disabled = !get("todo").value.trim();
});
get("transfer").addEventListener("click", () => {
  const project = projects[current];
  const target = project.revised ? project.revision : project;
  target.next = get("todo").value.trim();
  providers[current] = other();
  projects[current].handed = true;
  show(current);
  focusView();
  announce(
    "Handoff complete. " + providers[current] + " has the project brief.",
  );
});
for (const button of document.querySelectorAll("[data-tool]")) {
  button.addEventListener("click", () => {
    setTool(button.dataset.tool);
    if (button.classList.contains("quiet"))
      document
        .querySelector(".inspector [aria-pressed=true]")
        .focus({ preventScroll: true });
    announce(
      tool === "terminal"
        ? "Terminal · " + runChecks()
        : tool === "preview" ? projects[current].title + " preview"
        : "Changes · " + projects[current].filename,
    );
  });
}
for (const button of document.querySelectorAll("[data-report]"))
  button.addEventListener("click", () => report(button.dataset.report));
for (const button of document.querySelectorAll("[data-job]")) {
  const title = button.closest(".job").querySelector("strong").textContent;
  const update = (enabled) => {
    button.textContent = enabled ? "Pause" : "Enable";
    button.setAttribute("aria-label", button.textContent + " " + title);
    button.dataset.enabled = String(enabled);
  };
  update(button.dataset.enabled === "true");
  button.addEventListener("click", () => {
    const enabled = button.dataset.enabled === "false";
    update(enabled);
    announce(title + (enabled ? " enabled" : " paused") + " in the demo.");
  });
}
const quotes = {
  captain:
    "Let’s start with saved trails. We can add online results after we know search works without a signal.",
  muse: get("advice").textContent.trim().slice(1, -1).replace(/\s+/g, " "),
  pixel:
    "The saved trails are already on the device. I can search those names without making a network request.",
  scout:
    "I’d switch to airplane mode, restart the app and search for a saved trail with an accent in its name.",
};
for (const button of document.querySelectorAll("[data-expert]")) {
  button.addEventListener("click", () => {
    select("[data-expert]", button);
    write("role", button.querySelector("img").alt);
    write("advice", "“" + quotes[button.dataset.expert] + "”");
  });
}
function openSchedule() {
  if (location.hash === "#scheduling") get("scheduling").open = true;
}
window.addEventListener("hashchange", openSchedule);
openSchedule();
renderProject();

// Keep the article walkthroughs on the same sample data and controls as the tour.
if (location.search) {
  const example = new URLSearchParams(location.search).get("demo");
  if (["handoff", "trail", "notes"].includes(example)) {
    showScreen("sandbox");
    show(example);
  }
}

// All entries remain readable without JavaScript.
const searchFeatures = get("find-feature");
const categories = [...document.querySelectorAll(".feature-list button")];
const groups = [...get("feature-results").querySelectorAll("article")];
let category = 0;
function filterFeatures() {
  const query = searchFeatures.value.trim().toLowerCase();
  const terms = query
    .split(/\s+/)
    .map((term) => (term === "twitter" ? "x publishing" : term));
  let count = 0;
  groups.forEach((group, index) => {
    const active = !query && index === category;
    categories[index].setAttribute("aria-pressed", String(active));
    const name = group.querySelector("h3");
    name.classList.toggle("sr", !query);
    let matches = 0;
    for (const item of group.querySelectorAll("div")) {
      const text = (
        name.textContent +
        " " +
        Array.from(item.children, (child) => child.textContent).join(" ")
      ).toLowerCase();
      item.hidden =
        !active && !(query && terms.every((term) => text.includes(term)));
      if (!item.hidden) matches++;
    }
    group.hidden = !matches;
    count += matches;
  });
  get("no-features").hidden = !!count;
  write(
    "feature-count",
    query
      ? count + (count === 1 ? " match" : " matches")
      : "Showing " + groups[category].querySelector("h3").textContent,
  );
}
categories.forEach((button, index) =>
  button.addEventListener("click", () => {
    category = index;
    searchFeatures.value = "";
    filterFeatures();
  }),
);
get("no-features")
  .querySelector("button")
  .addEventListener("click", () => {
    searchFeatures.value = "";
    filterFeatures();
    searchFeatures.focus();
  });
searchFeatures.addEventListener("input", filterFeatures);
filterFeatures();
document.querySelector(".feature-list").hidden = false;
searchFeatures.parentElement.hidden = false;

const skySwitch = document.querySelector(".sky-switch");
skySwitch.hidden = false;
skySwitch.addEventListener("click", () => {
  const night = document.body.classList.toggle("night");
  skySwitch.setAttribute("aria-pressed", String(night));
  skySwitch.title = night ? "Switch to sunset" : "Switch to night";
  document.querySelector('meta[name="theme-color"]').content = night ? "#030622" : "#dfa4d1";
});
