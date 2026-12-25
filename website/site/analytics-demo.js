// All numbers are illustrative. Nothing is read from connected providers.
(() => {
  window.demoAnalytics = (api) => {
    const { el, button } = api;
    const histories = new Map(
      [
        ["Trailhead", [14, 9, 22, 28, 16, 10, 19]],
        ["Field Notes", [7, 14, 10, 5, 8, 3, 6]],
        ["Studio website", [2, 5, 3, 7, 5, 1, 4]],
      ].map(([name, series]) => [api.projects.find((p) => p.name === name), series]),
    );
    const periods = { "24H": 1, "7D": 7, "30D": 30, "90D": 90, All: 120 };
    const channels = ["Cached reads", "Fresh input", "Output", "Reasoning"];
    const hours = [0, 0, 0, 0, 0, 0, 0, 1, 3, 7, 12, 8, 4, 6, 9, 11, 9, 8, 4, 7, 6, 3, 2, 0];
    const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
    const format = (n, metric) => (metric === "Value" ? "$" + n.toFixed(2) : compact.format(n));
    const box = (cls, ...nodes) => {
      const div = el("div", cls);
      div.append(...nodes);
      return div;
    };
    const label = (text) => el("span", "", text);
    const title = (text) => el("h2", "", text);
    let period = "7D",
      project = null,
      metric = "Tokens",
      chart = "Bars";

    function quotas() {
      const rows = box("an-quotas");
      for (const [provider, quota, pct] of [
        ["Codex", "5 hours", 72],
        ["Codex", "Weekly", 54],
        ["Antigravity", "Fast", 85],
        ["Antigravity", "Pro", 39],
      ]) {
        const ring = el("span", "an-ring", pct + "%");
        ring.style.setProperty("--fill", pct + "%");
        rows.append(box("an-row", ring, box("an-stack", el("b", "", provider), label(quota))));
      }
      return box("an-quota", el("div", "an-caption", "Sample quotas remaining"), rows);
    }
    api.providerUsage = (body) => body.append(box("analytics an-compact", quotas()));

    function entries(p) {
      const week = histories.get(p);
      if (!week) return [];
      const days = periods[period];
      return Array.from({ length: days }, (_, index) => {
        const ago = days - index - 1;
        const date = new Date();
        date.setDate(date.getDate() - ago);
        const tokens = week[6 - (ago % 7)] * (ago < 7 ? 1000 : 600 + ((ago * 37) % 9) * 50);
        const turns = Math.ceil(tokens / (2100 + (ago % 5) * 300));
        return {
          date: date.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
          Tokens: tokens,
          Turns: turns,
          Tools: turns * (2 + (ago % 4)),
          Value: tokens * 0.000007,
        };
      });
    }

    function render(body) {
      const page = box("analytics");
      const filters = box("an-row an-filters");
      const content = box("an-content");
      page.append(filters, content);
      body.replaceChildren(page);

      function switcher(name, values, selected, change) {
        const group = box("an-switch");
        group.setAttribute("role", "group");
        group.setAttribute("aria-label", name);
        for (const value of values) {
          const choice = button(value, () => {
            change(value);
            render(body);
            const next = body.querySelector('[aria-label="' + name + '"] [aria-pressed="true"]');
            next.focus({ preventScroll: true });
          });
          choice.setAttribute("aria-pressed", String(value === selected));
          group.append(choice);
        }
        return group;
      }

      const select = el("select");
      select.setAttribute("aria-label", "Filter analytics by project");
      for (const p of [null, ...api.projects]) {
        const option = el("option", "", p ? p.name : "All projects");
        option.selected = p === project;
        select.append(option);
      }
      select.onchange = () => {
        project = api.projects[select.selectedIndex - 1] || null;
        render(body);
        body.querySelector("select").focus({ preventScroll: true });
      };
      filters.append(
        switcher("Analytics time range", Object.keys(periods), period, (v) => (period = v)),
        select,
        el("small", "", "Sample data"),
      );

      const resetFilter = (p) => {
        project = p;
        render(body);
        body.scrollTop = 0;
        body.querySelector("select").focus({ preventScroll: true });
      };
      const reports = api.projects.map((p) => ({ p, days: entries(p) }));
      const selected = reports.filter((r) => (!project || r.p === project) && r.days.length);
      if (!selected.length) {
        const reset = button("Show all workspaces", () => resetFilter(null));
        content.append(
          box(
            "an-card",
            title("No activity recorded"),
            label("New demo projects have no usage history."),
            reset,
          ),
        );
        return;
      }

      const sum = (rows, field) => rows.reduce((acc, row) => acc + row[field], 0);
      const daily = selected[0].days.map(({ date }, i) => {
        const rows = selected.map((r) => r.days[i]);
        return {
          date,
          Tokens: sum(rows, "Tokens"),
          Turns: sum(rows, "Turns"),
          Tools: sum(rows, "Tools"),
          Value: sum(rows, "Value"),
        };
      });
      const tokens = sum(daily, "Tokens"),
        turns = sum(daily, "Turns");
      const ratios = [58, 22, 14, 6];
      const range =
        period === "All"
          ? "All time"
          : period === "24H"
            ? "Last 24 hours"
            : "Last " + daily.length + " days";
      const total = box(
        "an-row an-total",
        el("strong", "", format(tokens)),
        label("tokens"),
        el("small", "", "58% cached"),
        label("~" + format(tokens / turns) + " / turn"),
      );
      const stat = (name, value, detail) =>
        box("an-stack", label(name), el("b", "", value), label(detail));
      const stats = box(
        "an-stats",
        stat(
          "Cache Savings",
          format(tokens * 0.58 * 0.000003, "Value"),
          format(tokens * 0.58) + " hits",
        ),
        stat("Est. API Value", format(sum(daily, "Value"), "Value"), "Plan covered"),
        stat("Agent Runs", format(turns), format(sum(daily, "Tools")) + " tools"),
        stat("Cadence", daily.length + "d active", "Peak 10:00"),
      );
      const legend = box("an-row an-legend");
      const mix = box("an-stack");
      channels.forEach((name, i) => {
        const swatch = el("i", "an-color-" + i);
        legend.append(
          box("an-row", swatch, label(name), el("b", "", format((tokens * ratios[i]) / 100))),
        );
        mix.append(box("an-row", swatch.cloneNode(), label(name), el("b", "", ratios[i] + "%")));
      });
      const overview = box(
        "an-overview",
        el("div", "an-caption", "Total compute volume / " + range),
        total,
        stats,
        el("div", "an-spectrum"),
        legend,
      );
      content.append(box("an-card an-hero", overview, quotas()));

      const track = box("an-plot");
      const details = el("div", "an-detail");
      const controls = box(
        "an-row",
        title("Activity Timeline"),
        switcher("Chart style", ["Bars", "Curve"], chart, (v) => (chart = v)),
        switcher("Chart metric", ["Tokens", "Turns", "Tools", "Value"], metric, (v) => (metric = v)),
      );
      // Allocate whole units to hours while keeping each metric's daily total exact.
      let allocated = 0;
      const points =
        period === "24H"
          ? hours.map((weight, i) => {
              const scale = metric === "Value" ? 100 : 1;
              const cumulative = (pct) => Math.round((daily[0][metric] * scale * pct) / 100);
              const start = cumulative(allocated);
              allocated += weight;
              return {
                date: String(i).padStart(2, "0") + ":00",
                value: (cumulative(allocated) - start) / scale,
              };
            })
          : daily.map((row) => ({ date: row.date, value: row[metric] }));
      const maximum = Math.max(...points.map((p) => p.value));
      const describe = (p) =>
        p.date +
        " · " +
        format(p.value, metric) +
        " " +
        (metric === "Value" ? "estimated" : metric.toLowerCase());
      details.textContent = "Peak · " + describe(points.find((p) => p.value === maximum));
      if (chart === "Curve") {
        const canvas = el("canvas");
        canvas.width = 1000;
        canvas.height = 300;
        const ctx = canvas.getContext("2d");
        ctx.strokeStyle = "#818cf8";
        ctx.lineWidth = 5;
        const step = canvas.width / points.length;
        points.forEach((p, i) => {
          const x = (i + 0.5) * step;
          const y = 296 - (p.value / maximum) * 290;
          if (!i) ctx.moveTo(x, y);
          else {
            const prev = 296 - (points[i - 1].value / maximum) * 290;
            ctx.bezierCurveTo(x - step / 2, prev, x - step / 2, y, x, y);
          }
        });
        ctx.stroke();
        track.append(canvas);
      }
      const columns = points.map((p) => {
        const column = el("div", "an-column");
        const bar = el("div", "an-bar");
        bar.style.setProperty("--height", (p.value / maximum) * 100 + "%");
        if (chart === "Bars") column.append(bar);
        track.append(column);
        return column;
      });
      const scrub = el("input", "an-scrub");
      scrub.type = "range";
      scrub.min = 0;
      scrub.max = points.length - 1;
      scrub.value = points.findIndex((p) => p.value === maximum);
      scrub.setAttribute("aria-label", "Inspect " + metric.toLowerCase() + " over time");
      scrub.setAttribute("aria-valuetext", details.textContent);
      function highlight(index) {
        details.textContent = describe(points[index]);
        for (const column of columns) column.classList.toggle("active", column === columns[index]);
      }
      scrub.onpointermove = (event) => {
        const rect = scrub.getBoundingClientRect();
        const index = Math.floor(((event.clientX - rect.left) / rect.width) * points.length);
        if (points[index]) highlight(index);
      };
      scrub.onpointerleave = () => highlight(scrub.value);
      scrub.oninput = () => {
        highlight(scrub.value);
        scrub.setAttribute("aria-valuetext", details.textContent);
      };
      track.append(scrub);
      const axis = box(
        "an-axis",
        ...[0, 0.33, 0.67, 1].map((x) => label(points[Math.round(x * (points.length - 1))].date)),
      );
      const timeline = box("an-card an-timeline", controls, details, track, axis);
      const activity = box("an-activity");
      for (const weight of hours) {
        const bar = el("i");
        bar.style.setProperty("--height", Math.max((weight / 12) * 100, 5) + "%");
        activity.append(bar);
      }
      const tokenMix = box(
        "an-card an-mix",
        title("Token Mix"),
        box("an-row", el("div", "an-donut"), mix),
        label("Hourly activity · Peak 10:00"),
        activity,
      );
      content.append(box("an-charts", timeline, tokenMix));

      function breakdown(heading, total, rows) {
        const card = box("an-card", title(heading));
        let assigned = 0;
        rows.forEach(([name, pct], i) => {
          const amount =
            Math.round((total * (assigned + pct)) / 100) - Math.round((total * assigned) / 100);
          assigned += pct;
          const bar = el("i", "an-color-" + i);
          bar.style.setProperty("--share", pct + "%");
          card.append(
            box("an-row", label(name), el("b", "", format(amount)), label(pct + "%")),
            box("an-meter", bar),
          );
        });
        return card;
      }
      const models = breakdown("Models & Providers", tokens, [
        ["GPT-5.4 · Codex", 74],
        ["Antigravity", 26],
      ]);
      const tools = breakdown("Tool Execution", sum(daily, "Tools"), [
        ["Read files", 42],
        ["Terminal", 32],
        ["Edit files", 18],
        ["Browser", 8],
      ]);
      const experts = breakdown("Expert Squad & Forum", turns * 2, [
        ["Project Manager", 40],
        ["Web & Frontend", 30],
        ["UI/UX & Product Design", 18],
        ["Testing & QA", 12],
      ]);
      const workspaces = box("an-card", title("Workspaces & Footprint"));
      for (const { p, days } of reports) {
        const row = button(p.name, () => resetFilter(p === project ? null : p), null, "an-link");
        row.setAttribute("aria-pressed", String(project === p));
        row.append(el("b", "", format(sum(days, "Tokens"))));
        workspaces.append(row);
      }
      const threads = box("an-card", title("Heaviest Threads"));
      const ranked = selected.flatMap(({ p, days }) => {
        const samples = p.threads.filter((t) => t.response);
        const totalWeight = (samples.length * (samples.length + 1)) / 2;
        return samples.map((t, i) => ({
          p,
          t,
          tokens: (sum(days, "Tokens") * (samples.length - i)) / totalWeight,
        }));
      });
      for (const entry of ranked.sort((a, b) => b.tokens - a.tokens).slice(0, 6)) {
        const row = button(
          entry.t.title,
          () => {
            api.selectProject(entry.p);
            api.selectThread(entry.t);
          },
          null,
          "an-link",
        );
        row.append(el("b", "", format(entry.tokens)));
        threads.append(row);
      }
      if (!ranked.length) threads.append(label("No active threads."));
      content.append(box("an-foot", models, tools, experts, workspaces, threads));
    }
    return render;
  };
})();
