// Page-local examples. Commands and prompts are inert text, including in run history.
(() => {
  window.demoAutomations = (api) => {
    const { el, button, icon, projects } = api;
    const templates = [
      [
        "Morning Repo Digest",
        "Summarize recent commits and open tasks in .bldy/HANDOFF.md.",
        "Weekdays",
        "09:00",
      ],
      ["Nightly Typecheck & Tests", "npm run typecheck && npm test", "Daily", "02:00"],
      [
        "Weekly Security & Dependency Check",
        "Review recent changes and outdated dependencies.",
        "Mondays",
        "09:30",
      ],
      [
        "End-of-Day Handover Summary",
        "Summarize completed work and the next steps for tomorrow.",
        "Weekdays",
        "18:00",
      ],
    ].map(([name, prompt, cadence, time], i) => ({
      name,
      prompt,
      cadence,
      time,
      enabled: true,
      kind: i === 1 ? "Command" : "Agent",
    }));
    const tasks = templates.slice(0, 3).map((item, i) => ({
      ...item,
      project: projects[i === 2 ? 1 : 0] || api.project,
      enabled: i !== 2,
    }));
    const runs = tasks.map((task, i) => ({
      ...task,
      task,
      source: "Scheduled",
      status: "Completed",
      date: new Date(Date.now() - [12, 420, 2900][i] * 60000),
    }));
    let redraw, expanded;
    let scope = null,
      history = false,
      showTemplates = false,
      filter = "All",
      query = "";
    const node = (cls, ...items) => {
      const div = el("div", cls);
      div.append(...items);
      return div;
    };
    const meta = (value) => el("span", "au-meta", value);
    function select(label, values, initial, change) {
      const input = el("select");
      input.setAttribute("aria-label", label);
      for (const value of values) {
        const option = el("option", "", value);
        option.value = value;
        if (initial === value) option.selected = true;
        input.append(option);
      }

      input.onchange = () => change(input.value);
      return input;
    }
    const projectNames = () => projects.map((p) => p.name);
    const scoped = (item) => !scope || item.project === scope;
    const running = (task) => runs.find((r) => r.task === task && r.status === "Active");
    function render(body) {
      const page = node("automations");
      body.replaceChildren(page);
      const update = () => render(body);
      const switchView = (next) => {
        history = next;
        filter = "All";
        query = "";
        update();
      };
      function run(task) {
        const result = {
          ...task,
          task,
          source: tasks.includes(task) ? "Manual" : "Background",
          date: new Date(),
          status: "Active",
        };
        runs.unshift(result);
        switchView(true);
        // Change only this demo record. No timer ever launches a job.
        window.setTimeout(() => {
          if (result.status !== "Active") return;
          result.status = "Completed";
          redraw?.();
        }, 3000);
      }
      function editor(seed = {}, background = false) {
        const editing = tasks.includes(seed);
        const title = background ? "Background task" : editing ? "Edit schedule" : "New automation";
        const form = el("form", "automations au-editor");
        api.dialog(title).append(form);
        const field = (label, control) => {
          const block = el("label", "", label);
          block.append(control);
          form.append(block);
          return control;
        };
        let project = seed.project || scope || api.project;
        field(
          "Project",
          select("Project", projectNames(), project.name, (name) => {
            project = projects.find((p) => p.name === name);
          }),
        );
        const name = field("Name", el("input"));
        name.value = seed.name || "";
        name.maxLength = 72;
        name.required = true;
        const kind = field(
          "Task type",
          select("Task type", ["Agent", "Command"], seed.kind || "Agent", () => {
            prompt.parentElement.firstChild.textContent =
              kind.value === "Command" ? "Command" : "Prompt";
          }),
        );
        const prompt = field(kind.value === "Command" ? "Command" : "Prompt", el("textarea"));
        prompt.value = seed.prompt || "";
        prompt.rows = 3;
        prompt.maxLength = 800;
        prompt.required = true;
        for (const input of [name, prompt]) input.oninput = () => input.setCustomValidity("");
        const cadence = select(
          "Repeat",
          ["Daily", "Weekdays", "Mondays", "Weekends"],
          seed.cadence || "Daily",
          () => {},
        );
        const time = el("input");
        time.type = "time";
        time.value = seed.time || "09:00";
        if (!background) {
          field("Repeat", cadence);
          field("Local time", time).required = true;
        }
        const save = el(
          "button",
          "au-primary",
          background ? "Run now" : editing ? "Save changes" : "Create schedule",
        );
        save.type = "submit";
        form.append(meta("Only a preview. Nothing runs on your computer or after you leave."), save);
        form.onsubmit = (event) => {
          event.preventDefault();
          for (const input of [name, prompt]) {
            if (!input.value.trim()) {
              input.setCustomValidity("Enter a value.");
              return input.reportValidity();
            }
          }
          const value = {
            project,
            name: name.value.trim(),
            kind: kind.value,
            prompt: prompt.value.trim(),
            cadence: cadence.value,
            time: time.value,
            enabled: seed.enabled ?? true,
          };
          api.close();
          if (scope) scope = project;
          if (background) return run(value);
          if (editing) Object.assign(seed, value);
          else tasks.unshift(value);
          switchView(false);
        };
        name.focus();
      }
      const toolbar = node(
        "au-tools",
        select(
          "Filter automations by project",
          ["All projects", ...projectNames()],
          scope?.name || "All projects",
          (name) => {
            scope = projects.find((p) => p.name === name) || null;
            switchView(history);
          },
        ),
        button("Background task", () => editor({}, true), "Play", "au-secondary"),
        button("Schedule", () => editor(), "Plus", "au-primary"),
        button(
          "Refresh schedules and run history",
          () => {
            update();
            api.notify("Demo refreshed");
          },
          "RefreshCw",
          "icon",
        ),
      );
      const schedules = tasks.filter(scoped),
        log = runs.filter(scoped);
      const tabs = node("au-tabs");
      for (const [label, glyph, count, target] of [
        ["Schedules", "CalendarClock", schedules.length, false],
        ["Run History", "History", log.length, true],
      ]) {
        const tab = button(label, () => switchView(target), glyph);
        tab.append(meta(count));
        tab.setAttribute("aria-pressed", String(history === target));
        tabs.append(tab);
      }
      const n = schedules.filter((t) => t.enabled).length;
      const info = node("au-info", meta(n + " active schedule" + (n === 1 ? "" : "s")));
      if (!history && schedules.length)
        info.append(
          button(showTemplates ? "Hide templates" : "Templates", () => {
            showTemplates = !showTemplates;
            update();
          }),
        );
      tabs.append(info);
      const input = el("input");
      input.type = "search";
      input.value = query;
      input.placeholder = history ? "Search run history" : "Filter automations...";
      input.setAttribute("aria-label", input.placeholder);
      const filters = node("au-filters");
      if (history)
        for (const status of ["All", "Active", "Completed", "Failed / Stopped"]) {
          const choice = button(status, () => {
            filter = status;
            update();
          });
          choice.setAttribute("aria-pressed", String(filter === status));
          filters.append(choice);
        }
      filters.append(node("au-search", icon("Search"), input));
      const list = node("au-list");
      page.append(toolbar, tabs, filters, list);
      const stop = (result) =>
        button(
          "Stop",
          () => {
            result.status = "Stopped";
            update();
          },
          null,
          "au-secondary",
        );
      function draw() {
        list.replaceChildren();
        for (const item of history ? log : schedules) {
          if (history && filter !== "All" && !filter.includes(item.status)) continue;
          const content = [item.name, item.prompt, item.project.name, item.kind].join(" ");
          if (!content.toLowerCase().includes(query.trim().toLowerCase())) continue;
          const heading = node(
            "au-name",
            el("strong", "", item.name),
            el("code", "", history ? item.source : item.kind),
            meta(item.project.name),
          );
          const description = el("div", "au-prompt", item.prompt);
          description.title = item.prompt;
          const details = node("au-details", heading, description);
          const actions = node("au-actions");
          const row = node("au-task", details, actions);
          if (history) {
            const open = expanded === item;
            const toggle = button(
              open ? "Hide output" : "Details",
              () => {
                expanded = open ? null : item;
                draw();
              },
              open ? "ChevronDown" : "ChevronRight",
            );
            toggle.setAttribute("aria-expanded", String(open));
            details.append(
              node("au-info", meta(item.status + " · " + item.date.toLocaleString()), toggle),
            );
            if (item.status === "Active") actions.append(stop(item));
            else
              actions.append(
                button("Run again", () => run(item.task), "RotateCcw", "icon"),
                button(
                  "Remove from history",
                  () => {
                    const modal = api.dialog("Remove from history?");
                    modal.append(
                      el("p", "", item.name),
                      button(
                        "Remove",
                        () => {
                          runs.splice(runs.indexOf(item), 1);
                          api.close();
                          update();
                        },
                        "Trash2",
                      ),
                    );
                  },
                  "Trash2",
                  "icon",
                ),
              );
            if (open) {
              const summary =
                item.status !== "Completed"
                  ? "Demo run · " + item.status
                  : item.kind === "Command"
                    ? "Simulated exit 0. No command was executed."
                    : "Sample summary · " +
                      (item.project.threads[0]?.response || "No project activity yet.");
              row.append(
                node(
                  "au-output",
                  node(
                    "au-name",
                    meta((item.kind === "Command" ? "$ " : "") + item.prompt),
                    button("Copy output", () => api.copy(summary), "Copy", "icon"),
                  ),
                  el("pre", "", summary),
                ),
              );
            }
          } else {
            const toggle = button(
              (item.enabled ? "Pause " : "Enable ") + item.name,
              () => {
                item.enabled = !item.enabled;
                update();
              },
              null,
              "icon au-toggle",
            );
            toggle.setAttribute("role", "switch");
            toggle.setAttribute("aria-checked", String(item.enabled));
            row.prepend(toggle);
            const latest = log.filter((r) => r.task === item);
            details.append(
              meta(
                [
                  item.cadence + " " + item.time,
                  !item.enabled && "Paused",
                  latest[0]?.status,
                  latest.length && latest.length + (latest.length === 1 ? " run" : " runs"),
                ]
                  .filter(Boolean)
                  .join(" · "),
              ),
            );
            const current = running(item);
            actions.append(
              current ? stop(current) : button("Run", () => run(item), "Play", "au-secondary"),
              button("Edit schedule", () => editor(item), "SquarePen", "icon"),
              button(
                "Delete automation",
                () => {
                  const modal = api.dialog("Delete automation?");
                  modal.append(
                    el("p", "", item.name + " will be removed from this demo. Its history will remain."),
                    button(
                      "Delete",
                      () => {
                        tasks.splice(tasks.indexOf(item), 1);
                        api.close();
                        update();
                      },
                      "Trash2",
                    ),
                  );
                },
                "Trash2",
                "icon",
              ),
            );
          }
          list.append(row);
        }
        if (!list.childElementCount)
          list.append(el("p", "au-empty", history ? "No matching runs." : "No matching schedules."));
      }
      redraw = () => {
        if (page.isConnected) draw();
      };
      input.oninput = () => {
        query = input.value;
        draw();
      };
      draw();
      if (!history && (showTemplates || !schedules.length)) {
        const cards = node("au-cards");
        for (const seed of templates) {
          const card = button(seed.name, () => editor(seed));
          card.append(meta(seed.cadence + " " + seed.time), el("span", "", seed.prompt));
          cards.append(card);
        }
        page.append(node("au-label", icon("Sparkles"), "Starter templates"), cards);
      }
      page.append(el("p", "au-meta", "Demo only. Schedules and runs are simulated in this tab."));
    }
    return render;
  };
})();
