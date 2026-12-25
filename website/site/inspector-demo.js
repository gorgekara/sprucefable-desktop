(() => {
  window.demoInspector = (api) => {
    const { el, button, inspector, icon } = api;
    const edits = new WeakMap();
    const rules = new WeakMap();
    const row = (...children) => {
      const node = el("div", "di-row");
      node.append(...children);
      return node;
    };
    const space = () => el("span", "di-space");
    const text = (s, cls = "") => el("span", cls, s);
    const action = (label, name, run) => button(label, run, name, "icon");
    const link = (label, run, name) => button(label, run, name, "di-link");
    const heading = (s) => text(s, "di-heading");
    const avatar = (person) => {
      const img = el("img");
      img.src = person.avatar;
      img.alt = "";
      return img;
    };
    const tab = (key) => () => api.showTab(key);
    function edit(title, value, save, handOver = false) {
      const body = api.dialog(title);
      const draft = el("textarea", "di-editor");
      draft.setAttribute("aria-label", title);
      draft.value = value;
      body.append(draft);
      const model = el("select", "di-model");
      if (handOver) {
        model.setAttribute("aria-label", "Continue with model");
        for (const name of api.models) {
          const option = el("option", "", name);
          option.value = name;
          option.selected = name !== api.thread.model;
          model.append(option);
        }
        body.append(model);
      }
      const submit = button(
        handOver ? "Hand over" : "Save",
        () => {
          if (!draft.value.trim()) return;
          save(draft.value.trim());
          if (handOver) api.thread.model = model.value;
          api.close();
          api.refresh();
          api.notify(handOver ? "Continued with " + model.value : "Saved for this demo");
        },
        null,
        "di-save",
      );
      draft.oninput = () => {
        submit.disabled = !draft.value.trim();
      };
      body.append(submit);
      draft.focus();
    }
    function render(view = "summary") {
      const { project, thread } = api;
      if (!edits.has(thread)) edits.set(thread, { message: "", expanded: true });
      const state = edits.get(thread);
      const path = thread.filename && typeof thread.code === "string" ? thread.filename : "";
      const changed = !!path && thread.code !== thread.before && !state.commit && !state.discard;
      const team = api.experts.filter((e) => e.enabled);
      const refresh = () => render(view);
      const handoff = () => state.note || [project.name, thread.title, thread.response].join("\n\n");
      const openNote = (transfer) =>
        edit(
          transfer ? "Hand over" : ".bldy/HANDOFF.md",
          handoff(),
          (value) => {
            state.note = value;
          },
          transfer,
        );
      const openRules = () =>
        edit(
          "Project rules",
          rules.get(project) || "Keep changes focused. Run tests before handing work over.",
          (value) => rules.set(project, value),
        );
      const nav = el("div", "di-nav");
      const content = el("div", "di-main");
      for (const label of ["Summary", "Files", "Changes", "Subagents"]) {
        const key = label.toLowerCase();
        const item = button(label, tab(key));
        if (key === "changes" && changed) item.append(text("1", "di-mono"));
        item.setAttribute("aria-pressed", String(view === key));
        nav.append(item);
      }
      nav.append(
        space(),
        action("Hide inspector", "PanelRightClose", () => api.open("inspector")),
      );
      inspector.replaceChildren(nav, content);
      const section = (...nodes) => {
        const block = el("div", "di-section");
        block.append(...nodes);
        content.append(block);
      };
      const file = (name, read) => button(name, read, "FileCode2", "di-file");
      const readCode = () => {
        const body = api.dialog(path);
        const code = state.discard ? thread.before : thread.code;
        body.append(
          el("pre", "di-code", code),
          link("Copy file", () => api.copy(code), "Copy"),
        );
      };
      if (view === "summary") {
        section(
          row(
            text("●  Ready", "di-good"),
            text("·"),
            text((thread.model || "GPT-5.4").toLowerCase()),
            space(),
            text("1t", "di-mono"),
          ),
          el("strong", "di-title", thread.title),
          row(
            button("Thread files " + (path ? 1 : 0), tab("files")),
            text("/", "di-divider"),
            button("Git " + (changed ? "1" : "Clean"), tab("changes")),
          ),
        );
        section(
          row(
            heading("Handoff"),
            text(".bldy/HANDOFF.md", "di-mono"),
            space(),
            action("Refresh from latest summary", "RefreshCw", () => {
              if (state.note) {
                const body = api.dialog("Replace edited handoff?");
                body.append(
                  button(
                    "Use latest summary",
                    () => {
                      delete state.note;
                      api.close();
                      refresh();
                    },
                    null,
                    "di-save",
                  ),
                );
              } else api.notify("Handoff is up to date");
            }),
            action("Copy handoff", "Copy", () => api.copy(handoff())),
          ),
          text(
            state.note ? "Edited handoff shared across models" : "Auto-synced across models",
            "di-small",
          ),
          row(
            button("View / Edit", () => openNote(false), "FilePenLine"),
            link("Hand over", () => openNote(true), "ArrowLeftRight"),
            space(),
            button("Rules", openRules, "BookOpen"),
          ),
        );
        section(
          heading("Latest summary"),
          el("p", "di-clamp", (thread.response || "No summary yet.").replace(/\*\*/g, "")),
        );
        const people = row();
        people.classList.add("di-people");
        for (const person of team) {
          const name = person.name === "Project Manager" ? person.name : person.name.split(" ")[0];
          const member = button(name, () => api.open("experts"));
          member.prepend(avatar(person));
          people.append(member);
        }
        const folder = "Projects/" + project.name;
        section(
          row(
            heading("Team (" + team.length + ")"),
            space(),
            link("Manage", () => api.open("experts")),
          ),
          people,
          row(heading("Workspace"), space(), button("Open files", tab("files"), "Folder", "di-box")),
          row(
            icon("Folder"),
            text(folder, "di-mono"),
            space(),
            button(thread.branch || "main", tab("changes"), "GitBranch"),
            action("Copy project path", "Copy", () => api.copy(folder)),
          ),
        );
      } else if (view === "files") {
        section(heading("Thread files"), path ? file(path, readCode) : text("No files in this thread."));
        section(
          heading("Project"),
          file(".bldy/HANDOFF.md", () => openNote(false)),
          file("AGENTS.md", openRules),
        );
      } else if (view === "subagents") {
        section(
          row(
            heading("Subagents"),
            space(),
            link("Manage", () => api.open("experts")),
          ),
          text("No subagents running in this thread."),
        );
        section(
          heading("Included experts"),
          ...team.map((person) =>
            row(avatar(person), text(person.name), space(), text(person.role, "di-small")),
          ),
        );
      } else {
        const history = () => {
          state.history = !state.history;
          refresh();
        };
        const branch = button(thread.branch || "main", history, "GitBranch", "di-box");
        branch.append(icon("ChevronDown"));
        const controls = row(branch, space());
        if (changed && !state.history)
          controls.append(
            link(
              "Review",
              () => {
                api.draft("Review my uncommitted git changes (1 file: " + path + ") for bugs, edge cases, and regressions.");
              },
              "Sparkles",
            ),
          );
        controls.append(
          action("Refresh changes", "RefreshCw", () => {
            refresh();
            api.notify(changed ? "1 file changed" : "Working tree clean");
          }),
        );
        const modes = row(
          ...["Working tree (" + Number(changed) + ")", "Branch & commits"].map((label, i) => {
            const item = button(label, () => {
              state.history = !!i;
              refresh();
            });
            item.setAttribute("aria-pressed", String(Boolean(state.history) === !!i));
            return item;
          }),
        );
        modes.classList.add("di-modes");
        section(controls, modes);
        if (state.history || !changed) {
          if (state.commit) section(heading("Local demo commit"), file(state.commit, readCode));
          else section(text(state.history ? "No demo commits on this branch." : "Working tree clean."));
          if (state.commit || state.discard)
            section(
              link(
                "Restore sample change",
                () => {
                  edits.set(thread, { message: "", expanded: true, note: state.note });
                  refresh();
                },
                "RotateCcw",
              ),
            );
          return;
        }
        const before = (thread.before || "").split("\n"),
          after = thread.code.split("\n");
        const lines = [
          "diff --git a/" + path + " b/" + path,
          "--- a/" + path,
          "+++ b/" + path,
          "@@ -1," + before.length + " +1," + after.length + " @@",
        ];
        while (before.length && after.length && before[0] === after[0]) {
          lines.push(" " + before.shift());
          after.shift();
        }
        const tail = [];
        while (before.length && after.length && before.at(-1) === after.at(-1)) {
          tail.unshift(" " + before.pop());
          after.pop();
        }
        lines.push(...before.map((s) => "-" + s), ...after.map((s) => "+" + s), ...tail);
        const patch = lines.join("\n");
        const stage = () => {
          state.staged = !state.staged;
          refresh();
        };
        const input = el("input", "di-input");
        input.maxLength = 150;
        input.placeholder = "Commit message";
        input.setAttribute("aria-label", "Commit message");
        input.value = state.message;
        const commit = button(
          state.staged ? "Commit" : "Stage & Commit",
          () => {
            if (!state.message.trim()) return;
            state.commit = state.message.trim();
            refresh();
            api.notify("Committed in this demo only");
          },
          "GitCommitHorizontal",
          "di-save",
        );
        input.oninput = () => {
          state.message = input.value;
          commit.disabled = !state.message.trim();
        };
        input.oninput();
        input.onkeydown = (e) => {
          if (e.key === "Enter" && !e.isComposing) commit.click();
        };
        const suggest = action("Suggest commit message", "Sparkles", () => {
          input.value = thread.title;
          input.oninput();
          input.focus();
        });
        const change = el("div", "di-change");
        const fold = button(
          path,
          () => {
            state.expanded = !state.expanded;
            refresh();
          },
          state.expanded ? "ChevronDown" : "ChevronRight",
          "di-fold",
        );
        fold.setAttribute("aria-expanded", String(state.expanded));
        change.append(
          row(
            fold,
            text("+" + after.length, "di-good"),
            text("−" + before.length, "di-red"),
            space(),
            action(state.staged ? "Unstage file" : "Stage file", state.staged ? "Minus" : "Plus", stage),
            action("Discard sample change", "RotateCcw", () => {
              state.discard = true;
              refresh();
            }),
            action("Copy diff", "Copy", () => api.copy(patch)),
          ),
        );
        if (state.expanded) {
          const diff = el("pre", "di-diff");
          lines.forEach((line, i) =>
            diff.append(
              el(
                "div",
                i < 3
                  ? "di-meta"
                  : i === 3
                    ? "di-link"
                    : line.startsWith("+")
                      ? "di-good"
                      : line.startsWith("-")
                        ? "di-red"
                        : "",
                line,
              ),
            ),
          );
          change.append(diff);
        }
        section(
          row(input, suggest, commit),
          row(
            text(
              "1 changed (" + (state.staged ? "1 staged · 0 unstaged" : "0 staged · 1 unstaged") + ")",
            ),
            space(),
            button(state.staged ? "Unstage all" : "Stage all", stage),
          ),
          change,
        );
      }
    }
    return render;
  };
})();
