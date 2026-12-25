(() => {
  window.demoNav = (api) => {
    const { nav, el, button, icon } = api;
    const action = (name) => () => api.open(name);
    const tool = (name, label, glyph) => button(label, action(name), glyph, "icon");
    const archived = new Map();

    function addProject() {
      const body = api.dialog("Add project");
      const form = el("form", "nav-form");
      const input = el("input");
      input.placeholder = "Project name";
      input.setAttribute("aria-label", "Project name");
      input.required = true;
      input.maxLength = 60;
      const submit = el("button", "nav-choice", "Create project");
      submit.type = "submit";
      input.oninput = () => input.setCustomValidity("");
      form.onsubmit = (event) => {
        event.preventDefault();
        const name = input.value.trim();
        if (!name || api.projects.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
          input.setCustomValidity(name ? "Choose a different project name." : "Enter a project name.");
          return input.reportValidity();
        }
        const project = { name, threads: [] };
        api.projects.unshift(project);
        api.close();
        api.selectProject(project);
      };
      form.append(input, submit);
      body.append(el("p", "", "This project lasts until you reload the page."), form);
      input.focus();
    }

    function switchProject() {
      api.flyout(picker,"Switch project",body=>{
        const input=el("input");
        input.placeholder="Search projects…";
        input.setAttribute("aria-label","Search projects");
        body.append(input);
        const choices=api.projects.map(project=>{
          const choice=button(project.name,()=>api.selectProject(project),"Globe","nav-choice");
          if(project===api.project)choice.setAttribute("aria-current","true");
          body.append(choice);
          return choice;
        });
        const empty=el("small","","No matching projects");
        empty.hidden=true;
        input.oninput=()=>{
          for(const choice of choices)choice.hidden=!choice.textContent.toLowerCase().includes(input.value.trim().toLowerCase());
          empty.hidden=choices.some(choice=>!choice.hidden);
        };
        input.onkeydown=e=>{if(e.key==="Enter"&&!e.isComposing)choices.find(c=>!c.hidden)?.click()};
        body.append(empty,button("Add project",addProject,"FolderPlus","nav-choice"));
      });
    }

    function showArchive() {
      const body = api.dialog("Archive");
      const project = api.project;
      const saved = archived.get(project) || [];
      const current = api.thread;
      body.append(
        el("p", "", saved.length ? project.name : "No archived threads in " + project.name + "."),
      );
      for (const thread of saved) {
        body.append(
          button(
            "Restore " + thread.title,
            () => {
              saved.splice(saved.indexOf(thread), 1);
              project.threads.unshift(thread);
              api.close();
              api.selectThread(thread);
            },
            "Archive",
            "nav-choice",
          ),
        );
      }
      if (project.threads.includes(current)) {
        body.append(
          button(
            "Archive “" + current.title + "”",
            () => {
              project.threads.splice(project.threads.indexOf(current), 1);
              saved.unshift(current);
              archived.set(project, saved);
              api.close();
              if (project.threads.length) api.selectThread(project.threads[0]);
              else api.newThread();
            },
            "Archive",
            "nav-choice",
          ),
        );
      }
    }

    const head = el("div", "nav-head");
    const logo = el("img");
    logo.alt = "";
    logo.src = "/assets/mark.svg";
    head.append(
      logo,
      el("strong", "", "SpruceFable"),
      button("Add", addProject, "FolderPlus", "nav-add"),
      tool("nav", "Collapse sidebar", "PanelLeftClose"),
    );

    const project = el("div", "nav-row");
    const picker = button("", switchProject, null, "nav-picker");
    picker.setAttribute("aria-expanded", "false");
    const name = el("span");
    picker.append(icon("Globe"), name, icon("ChevronsUpDown"));
    const team = button("", action("experts"), "Users", "nav-team");
    const count = el("span");
    team.append(count);
    project.append(picker, team);

    function command(label, handler, glyph, keys) {
      const row = button(label, handler, glyph, "nav-command");
      const hint = el("kbd", "", keys);
      hint.setAttribute("aria-hidden", "true");
      row.append(hint);
      return row;
    }

    const create = el("div", "nav-row nav-create");
    create.append(
      command(
        "New thread",
        () => {
          filter.value = "";
          api.newThread();
        },
        "SquarePen",
        "⌘N",
      ),
      tool("branch", "Branch thread", "GitBranch"),
    );
    const heading = el("div", "nav-row nav-label");
    const filter = el("input", "nav-filter");
    filter.type = "search";
    filter.placeholder = "Filter threads";
    filter.setAttribute("aria-label", "Filter threads");
    filter.hidden = true;
    const search = button(
      "Filter threads",
      () => {
        filter.hidden = !filter.hidden;
        search.setAttribute("aria-expanded", String(!filter.hidden));
        if (filter.hidden) {
          filter.value = "";
          listThreads();
          search.focus();
        } else filter.focus();
      },
      "Search",
      "icon",
    );
    search.setAttribute("aria-expanded", "false");
    heading.append("Threads", search);
    filter.onkeydown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        search.click();
      }
    };
    filter.oninput = listThreads;
    const list = el("div", "nav-list");
    const foot = el("div", "nav-foot");
    foot.append(
      button("Settings", action("settings"), "SlidersHorizontal", "nav-command"),
      button("Archive", showArchive, "Archive", "icon"),
      button("Provider usage",e=>api.flyout(e.currentTarget,"Provider usage",body=>{
        api.providerUsage(body);
        body.append(button("Usage & stats",()=>api.open("usage"),"ChartNoAxesColumn","nav-choice"));
      }),"Gauge","icon"),
    );
    const automations=command("Automations", action("automations"), "CalendarClock", "⌘⇧A");
    const usage=command("Usage & stats", action("usage"), "ChartNoAxesColumn", "⌘⇧U");
    nav.replaceChildren(
      head,
      project,
      create,
      automations, usage,
      heading,
      filter,
      list,
      foot,
    );

    function listThreads() {
      const focused = list.contains(api.root.activeElement);
      list.replaceChildren();
      const query = filter.value.trim().toLowerCase();
      for (const thread of api.project.threads) {
        const title = thread.title || "New thread";
        if (!title.toLowerCase().includes(query)) continue;
        const item = button(title, () => api.selectThread(thread), null, "nav-thread");
        item.title = title;
        if (api.view==="chat" && thread === api.thread) item.setAttribute("aria-current", "page");
        list.append(item);
      }
      if (!list.childElementCount)
        list.append(el("p", "", query ? "No matching threads." : "No threads yet."));
      if (focused && !nav.hidden) list.querySelector("[aria-current]")?.focus({ preventScroll: true });
    }

    return () => {
      for(const [view,item] of Object.entries({automations,usage})){
        if(api.view===view)item.setAttribute("aria-current","page");
        else item.removeAttribute("aria-current");
      }
      if (name.textContent !== api.project.name) filter.value = "";
      name.textContent = api.project.name;
      picker.title = "Switch project";
      picker.setAttribute("aria-label", "Switch project, " + api.project.name);
      count.textContent = api.experts.filter((e) => e.enabled).length;
      team.title = "Manage project team";
      team.setAttribute("aria-label", "Manage project team, " + count.textContent + " experts");
      listThreads();
    };
  };
})();
