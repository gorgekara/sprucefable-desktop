// A page-local workspace. No backend, model SDK, storage or desktop bridge.
(() => {
  const host = document.getElementById("interactive-app");
  if (!host || !window.matchMedia) return;
  if (!host.attachShadow || !window.demoNav || !window.demoInspector || !window.demoAnalytics || !window.demoAutomations) return;
  const root = host.attachShadow({ mode: "open" });
  function el(tag, cls = "", text) {
    const item = document.createElement(tag);
    if (cls) item.className = cls;
    if (text != null) item.textContent = text;
    return item;
  }
  function icon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const use = document.createElementNS(svg.namespaceURI, "use");
    use.setAttribute("href", "/assets/workspace-icons.svg#" + name);
    svg.setAttribute("aria-hidden", "true");
    svg.append(use);
    return svg;
  }
  function button(label, handler, name, cls = "") {
    const b = el("button", cls);
    b.type = "button";
    b.title = label;
    if (name) b.append(icon(name));
    if (b.classList.contains("icon")) b.setAttribute("aria-label", label);
    else b.append(label);
    b.addEventListener("click", handler);
    return b;
  }
  const ib = (label, name, fn) => button(label, fn, name, "icon");
  const row = (...nodes) => {
    const r = el("div", "row");
    r.append(...nodes);
    return r;
  };
  const models = ["GPT-5.4", "Antigravity"];
  function sample(title, request, response, filename, before, code, steps) {
    return { title, request, response, filename, before, code, steps, model: models[0] };
  }
  const projects = [
    {
      name: "Trailhead",
      threads: [
        sample(
          "Search saved trails",
          "Can hikers search their saved trails without a signal? Make sure typing “pena” finds Peña Ridge, too.",
          "Search now runs on the device. Typing **pena** finds **Peña Ridge** and keeps the original spelling in the results.\n\nI checked partial names, accents and empty results with the network disabled. All four tests passed.",
          "src/search.ts",
          "return fetchTrails(query)",
          String.raw`const key = (s: string) => s.toLowerCase()
  .normalize("NFD").replace(/\p{M}/gu, "")
return saved.filter(t =>
  key(t.name).includes(key(query)))`,
          [
            "Search the local trail index",
            "Match names with or without accents",
            "Verify results in airplane mode",
          ],
        ),
        sample(
          "Offline map tiles",
          "Keep the map available when I lose reception.",
          "The map now checks downloaded tiles first. If a tile is missing, the trail outline stays visible.",
          "src/map.ts",
          "return download(tile)",
          "const cached = await cache.get(tile)\nreturn cached ?? outline(tile)",
          ["Read cached tiles", "Check missing map tiles"],
        ),
        sample(
          "Trail details on mobile",
          "Make elevation and distance easier to find on a phone.",
          "Distance and elevation now sit above the description. They stack on narrow screens.",
          "src/trail.css",
          ".stats { display: flex }",
          ".stats { display: grid; gap: 12px;\n  grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));\n}",
          ["Reorder trail stats", "Check narrow screens"],
        ),
      ],
    },
    {
      name: "Field Notes",
      threads: [
        sample(
          "Export to Markdown",
          "Include the note title and tags in Markdown exports.",
          "Each export includes the heading and tags. Empty tags are skipped.",
          "src/export.ts",
          "return note.body",
          'return [heading, tags, note.body]\n  .filter(Boolean).join("\\n\\n")',
          ["Format headings", "Check empty tags"],
        ),
      ],
    },
    {
      name: "Studio website",
      threads: [
        sample(
          "Portfolio layout",
          "Let the gallery adapt to smaller screens.",
          "The gallery now fits as many columns as the window allows.",
          "gallery.css",
          "grid-template-columns: repeat(3, 1fr);",
          "grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));",
          ["Adapt the grid", "Review image sizes"],
        ),
      ],
    },
  ];
  const defaultExperts = [
    ["Project Manager", "Coordinate the team and review changes.", "captain"],
    ["Web & Frontend", "Implement the change and review edge cases.", "pixel"],
    ["UI/UX & Product Design", "Review layout, accessibility and empty states.", "muse"],
    ["Testing & QA", "Verify expected results and test failure cases.", "scout"],
  ].map(([name, role, id]) => ({ name, role, avatar: "/assets/" + id + ".svg", enabled: true }));
  let experts = defaultExperts.map((e) => ({ ...e }));
  let project = projects[0],
    thread = project.threads[0],
    tab = "summary";
  const shell = el("div", "shell"),
    nav = el("aside", "nav"),
    chat = el("section", "chat"),
    inspector = el("aside", "inspector");
  nav.setAttribute("aria-label", "Projects and threads");
  inspector.setAttribute("aria-label", "Thread inspector");
  const pop = el("dialog"),
    toast = el("div", "toast");
  toast.setAttribute("role", "status");
  const scrim = button("Close panel", dismiss, null, "icon scrim");
  const grip = el("div", "grip");
  grip.tabIndex = 0;
  grip.setAttribute("role", "separator");
  grip.setAttribute("aria-orientation", "vertical");
  grip.setAttribute("aria-label", "Resize sidebar");
  grip.setAttribute("aria-valuemin", "236");
  grip.setAttribute("aria-valuemax", "340");
  let navWidth = 256,
    drag;
  function resize(value) {
    navWidth = Math.min(340, Math.max(236, Math.round(value)));
    nav.style.setProperty("--nav-width", navWidth + "px");
    grip.setAttribute("aria-valuenow", String(navWidth));
  }
  grip.onpointerdown = (e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    drag = { x: e.clientX, width: navWidth, id: e.pointerId };
    grip.setPointerCapture(e.pointerId);
  };
  grip.onpointermove = (e) => {
    if (drag?.id === e.pointerId) resize(drag.width + e.clientX - drag.x);
  };
  grip.onlostpointercapture = () => {
    drag = null;
  };
  grip.ondblclick = () => resize(256);
  grip.onkeydown = (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      resize(navWidth + (e.key === "ArrowLeft" ? -8 : 8));
    } else if (e.key === "Enter") resize(256);
  };
  resize(256);
  let view = "chat";
  const canvas=el("section","canvas");
  const canvasHead=el("div","heading"), canvasBody=el("div","canvas-body");
  canvas.append(canvasHead,canvasBody);
  const menu=el("div","flyout");
  menu.hidden=true;
  menu.setAttribute("role","group");
  let anchor;
  shell.append(nav, grip, chat, inspector, canvas, scrim, menu, pop, toast);
  for (const name of ["workspace", "nav-demo", "inspector-demo", "analytics-demo", "automations-demo"]) {
    const link = el("link");
    link.rel = "stylesheet";
    link.href = "/" + name + ".css";
    root.append(link);
  }
  root.append(shell);
  let timer;
  function notify(text) {
    toast.textContent = text;
    clearTimeout(timer);
    timer = setTimeout(() => (toast.textContent = ""), 2800);
  }
  function hideMenu(restore=false){
    if(!anchor)return;
    const origin=anchor;
    anchor=null;
    menu.hidden=true;
    menu.replaceChildren();
    origin.setAttribute("aria-expanded","false");
    if(restore)origin.focus({preventScroll:true});
  }
  function flyout(trigger,title,build){
    const same=anchor===trigger;
    hideMenu();
    if(same)return;
    anchor=trigger;
    anchor.setAttribute("aria-expanded","true");
    menu.setAttribute("aria-label",title);
    menu.hidden=false;
    menu.style.maxHeight="";
    build(menu);
    menu.scrollTop=0;
    if(shell.getBoundingClientRect){
      const box=shell.getBoundingClientRect(), origin=trigger.getBoundingClientRect();
      const top=origin.top-box.top,bottom=origin.bottom-box.top;
      const up=bottom+menu.offsetHeight+10>box.height && top>box.height-bottom;
      menu.style.left=Math.max(6,Math.min(origin.left-box.left,box.width-menu.offsetWidth-6))+"px";
      menu.style.top=(up?Math.max(6,top-menu.offsetHeight-5):bottom+5)+"px";
      menu.style.maxHeight=Math.max(60,(up?top:box.height-bottom)-12)+"px";
    }
    menu.querySelector("input,button")?.focus({preventScroll:true});
  }
  function outside(e){
    if(anchor&&!e.composedPath().includes(menu)&&!e.composedPath().includes(anchor))hideMenu();
  }
  document.addEventListener("pointerdown",outside,true);
  document.addEventListener("focusin",outside,true);
  window.addEventListener("resize",()=>hideMenu());
  menu.onkeydown=e=>{
    if(!["ArrowDown","ArrowUp"].includes(e.key))return;
    const list=[...menu.querySelectorAll("input,button:not([disabled])")].filter(n=>!n.hidden);
    if(!list.length)return;
    e.preventDefault();
    list[(list.indexOf(root.activeElement)+(e.key==="ArrowDown"?1:-1)+list.length)%list.length].focus();
  };
  function close() {
    hideMenu();
    if (pop.open) pop.close();
  }
  function dialog(title) {
    hideMenu();
    const body = el("div", "body");
    pop.setAttribute("aria-label", title);
    pop.scrollTop = 0;
    pop.replaceChildren(row(el("strong", "grow", title), ib("Close", "X", close)), body);
    if (!pop.open) pop.showModal();
    return body;
  }
  pop.addEventListener("click", (e) => {
    if (e.target === pop) close();
  });
  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      notify("Copied");
    } catch {
      const area = el("textarea");
      area.readOnly = true;
      area.value = text;
      dialog("Select and copy").append(area);
      area.select();
    }
  };
  const compact = window.matchMedia("(max-width: 1020px)");
  const narrow = window.matchMedia("(max-width: 760px)");
  let hideNav = false,
    hideInspector = false,
    drawer = "";
  function layout() {
    nav.hidden = narrow.matches ? drawer !== "nav" : hideNav;
    chat.hidden=view!=="chat";
    canvas.hidden=!chat.hidden;
    canvas.inert=!!drawer;
    inspector.hidden = chat.hidden || (compact.matches ? drawer !== "inspector" : hideInspector);
    if(chat.hidden){
      const title=view==="usage"?"Usage & stats":"Automations";
      canvas.setAttribute("aria-label",title);
      canvasHead.replaceChildren();
      if(nav.hidden) canvasHead.append(ib("Show sidebar","PanelLeftOpen",()=>panel("nav")));
      canvasHead.append(ib("Back to chat","ArrowLeft",()=>navigate("chat")),el("strong","",title));
    }
    grip.hidden = nav.hidden || narrow.matches || !!drawer;
    scrim.hidden = !drawer;
    shell.classList.toggle("drawer", !!drawer);
    chat.inert = !!drawer;
    if (!narrow.matches) nav.inert = !!drawer;
    else nav.inert = false;
    renderHeader();
  }
  function dismiss() {
    const previous = drawer;
    drawer = "";
    layout();
    if (previous)
      (chat.hidden?canvasHead:heading)
        .querySelector(
          previous === "nav" ? "[aria-label='Show sidebar']" : "[aria-label='Show inspector']",
        )
        ?.focus({ preventScroll: true });
  }
  compact.addEventListener("change", dismiss);
  narrow.addEventListener("change", dismiss);
  root.addEventListener("keydown", (e) => {
    if(e.key==="Escape"&&!pop.open){
      if(anchor)hideMenu(true);
      else if(drawer)dismiss();
      else if(!findBar.hidden&&!chat.hidden)closeFind();
      else if(view!=="chat")navigate("chat");
    }
    if((e.metaKey||e.ctrlKey)&&!pop.open&&e.shiftKey&&["u","a"].includes(e.key.toLowerCase())){
      e.preventDefault();
      open(e.key.toLowerCase()==="u"?"usage":"automations");
    }
  });
  function panel(name) {
    if (name === "nav" ? !narrow.matches : !compact.matches) {
      if (name === "nav") hideNav = !hideNav;
      else hideInspector = !hideInspector;
      drawer = "";
    } else drawer = drawer === name ? "" : name;
    layout();
    if (drawer)
      (drawer === "nav" ? nav : inspector).querySelector("button")?.focus({ preventScroll: true });
  }
  function active(name) {
    for (const b of document.querySelectorAll("[data-screen]"))
      b.setAttribute("aria-pressed", String(b.dataset.screen === name));
  }
  function navigate(next){
    close();
    view=next;
    dismiss();
    renderNav();
    canvasBody.replaceChildren();
    if(view!=="chat"){
      pages[view](canvasBody);
      canvasBody.scrollTop=0;
      canvasHead.querySelector('[aria-label="Back to chat"]').focus({preventScroll:true});
    }
    active(view==="chat"&&tab==="changes"&&!inspector.hidden?"changes":"workspace");
  }
  function showTab(name) {
    if(view!=="chat")navigate("chat");
    tab = name.toLowerCase();
    hideInspector = false;
    drawer = compact.matches ? "inspector" : "";
    layout();
    renderInspector(tab);
    if (drawer) inspector.querySelector("[aria-pressed=true]")?.focus({ preventScroll: true });
    active(tab === "changes" ? "changes" : "workspace");
  }
  function selectThread(next) {
    close();
    view="chat";
    findBar.hidden=true;
    thread = next;
    project.current = thread;
    thread.model ||= models[0];
    thread.request ||= "";
    thread.response ||= "";
    tab = "summary";
    dismiss();
    refresh();
    active("workspace");
  }
  function newThread() {
    const next = sample("New thread", "", "", "", "", "", []);
    project.threads.unshift(next);
    selectThread(next);
    composer.focus({ preventScroll: true });
  }
  function selectProject(next) {
    project.experts = experts;
    project = next;
    experts = project.experts || defaultExperts.map((e) => ({ ...e }));
    const selected = project.threads.includes(next.current) ? next.current : project.threads[0];
    if (selected) selectThread(selected);
    else newThread();
  }
  const api = {
    root,
    nav,
    inspector,
    icon,
    el,
    button,
    dialog,
    flyout,
    draft(text){
      if(drawer)dismiss();
      thread.draft=[composer.value,text].filter(Boolean).join("\n\n");
      composer.value=thread.draft;
      send.disabled=false;
      composer.focus({preventScroll:true});
    },
    get view(){return view},
    close,
    copy,
    notify,
    refresh,
    open,
    showTab,
    projects,
    get experts() {
      return experts;
    },
    models,
    newThread,
    selectThread,
    selectProject,
    get project() {
      return project;
    },
    get thread() {
      return thread;
    },
  };
  const pages={usage:window.demoAnalytics(api),automations:window.demoAutomations(api)};
  const renderNav = window.demoNav(api),
    renderInspector = window.demoInspector(api);
  const heading = el("div", "heading"),
    log = el("div", "log"),
    box = el("div", "composer"),
    composer = el("textarea"),
    tools = el("div", "tools");
  composer.placeholder = "Ask anything… (scripted demo)";
  composer.rows = 2;
  composer.maxLength = 1200;
  composer.setAttribute("aria-label", "Demo message. Replies are scripted.");
  composer.addEventListener("input", () => {
    thread.draft = composer.value;
    send.disabled = !composer.value.trim();
  });
  composer.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      submit();
    }
  });
  const send = ib("Send demo message", "ArrowUp", submit);
  box.append(composer, tools);
  const findBar=el("div","find-bar");
  findBar.hidden=true;
  findBar.setAttribute("role","search");
  chat.append(heading,findBar,log,box);
  function avatar(person) {
    const img = el("img", "avatar");
    img.src = person.avatar;
    img.alt = "";
    return img;
  }
  function choose(trigger,title,items,action) {
    flyout(trigger,title,body=>{
      for(const item of items)body.append(button(item,()=>{
        hideMenu(true);
        action(item);
      },null,"option"));
    });
  }
  function rename(){
    const input=el("input","rename");
    input.value=thread.title;
    input.setAttribute("aria-label","Rename thread");
    input.maxLength=80;
    heading.replaceChildren(input);
    const finish=()=>{
      if(input.value.trim())thread.title=input.value.trim();
      refresh();
    };
    input.onkeydown=e=>{
      if(e.isComposing)return;
      if(e.key==="Enter")input.blur();
      if(e.key==="Escape"){input.onblur=null;renderHeader()}
    };
    input.onblur=finish;
    input.select();
  }
  function edit(title, value, save) {
    const body = dialog(title),
      input = el("input");
    input.value = value;
    input.maxLength = 80;
    input.setAttribute("aria-label", title);
    function accept() {
      if (input.value.trim()) {
        close();
        save(input.value.trim());
        refresh();
      } else input.focus();
    }
    input.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing) accept();
    };
    body.append(input, button("Save", accept, null, "primary"));
    input.select();
  }
  function closeFind(){
    findBar.hidden=true;
    log.querySelector(".found")?.classList.remove("found");
    composer.focus({preventScroll:true});
  }
  function findInThread(){
    if(!findBar.hidden)return closeFind();
    const q=el("input"),count=el("small");
    q.placeholder="Find in thread…";
    q.setAttribute("aria-label","Search messages in thread");
    count.setAttribute("role","status");
    let index=0;
    function update(delta=0){
      const query=q.value.trim().toLowerCase();
      const hits=[...log.querySelectorAll(".question,.reply")].filter(m=>query&&m.textContent.toLowerCase().includes(query));
      log.querySelector(".found")?.classList.remove("found");
      index=delta&&hits.length?(index+delta+hits.length)%hits.length:0;
      count.textContent=!query?"":hits.length?(index+1)+" / "+hits.length:"0 matches";
      const selected=hits[index];
      if(selected){
        selected.classList.add("found");
        if(selected.getBoundingClientRect)log.scrollTop+=selected.getBoundingClientRect().top-log.getBoundingClientRect().top-20;
      }
    }
    q.oninput=()=>update();
    q.onkeydown=e=>{if(e.key==="Enter"&&!e.isComposing){e.preventDefault();update(e.shiftKey?-1:1)}};
    findBar.replaceChildren(icon("Search"),q,count,ib("Previous match","ChevronUp",()=>update(-1)),ib("Next match","ChevronDown",()=>update(1)),ib("Close search","X",closeFind));
    findBar.hidden=false;
    q.focus({preventScroll:true});
  }
  function renderHeader() {
    heading.replaceChildren();
    if (nav.hidden) heading.append(ib("Show sidebar", "PanelLeftOpen", () => panel("nav")));
    const name = button(
      thread.title,
      () =>
        choose(name,"Thread actions", ["Rename thread", "Branch thread", "New thread"], (v) => {
          if (v === "Rename thread") rename();
          else if (v === "New thread") newThread();
          else open("branch");
        }),
      null,
      "thread-name",
    );
    heading.append(
      name,
      ib("Thread actions", "ChevronDown", () => name.click()),
      button(thread.branch || "main", () => open("branch"), "GitBranch", "branch"),
      el("span", "grow"),
      ib("Find in thread", "Search", findInThread),
    );
    if (inspector.hidden) heading.append(ib("Show inspector", "PanelRightOpen", () => showTab(tab)));
  }
  function manage() {
    active("experts");
    const body = dialog("Project Experts · " + project.name);
    body.append(
      button(
        "Build custom expert",
        () =>
          edit("Expert name", "", (name) => {
            experts.push({
              name,
              role: "Custom specialist for this demo.",
              avatar: "/assets/astro.svg",
              enabled: true,
            });
            manage();
          }),
        "Sparkles",
        "primary",
      ),
    );
    const filter = el("input");
    filter.placeholder = "Search experts";
    filter.setAttribute("aria-label", filter.placeholder);
    const list = el("div");
    body.append(filter, list);
    filter.oninput = () => {
      list.replaceChildren();
      for (const [i, e] of experts.entries()) {
        if (!(e.name + " " + e.role).toLowerCase().includes(filter.value.toLowerCase())) continue;
        const item = el("div", "member");
        item.append(avatar(e), el("strong", "grow", e.name));
        if (i === 0) item.append(el("small", "", "Lead"));
        else {
          const toggle = button(e.enabled ? "Included" : "Include", () => {
            e.enabled = !e.enabled;
            refresh();
            filter.oninput();
            list.children[index]?.querySelector("button")?.focus();
          });
          const index = list.childElementCount;
          toggle.setAttribute("aria-pressed", String(e.enabled));
          item.append(toggle);
        }
        item.append(el("p", "", e.role));
        list.append(item);
      }
      if (!list.childElementCount) list.append(el("p", "", "No experts found."));
    };
    filter.oninput();
  }
  pop.addEventListener("close", () => {
    if (!pop.open) active(tab === "changes" && !inspector.hidden ? "changes" : "workspace");
  });
  function open(action) {
    if (action === "nav" || action === "inspector") {
      panel(action);
      active("workspace");
      return;
    }
    if (action === "experts") return manage();
    if (action === "branch")
      return edit(
        "Branch thread",
        "feature/" + thread.title.toLowerCase().replace(/\s+/g, "-"),
        (name) => {
          const fork = { ...thread, branch: name, title: thread.title + " · " + name, draft: "" };
          project.threads.unshift(fork);
          selectThread(fork);
        },
      );
    if(action==="settings"){
      const body=dialog("Settings");
      body.append(button("Toggle large text",()=>shell.classList.toggle("large")),button("Toggle light mode",()=>shell.classList.toggle("light")),button("Reset demo",()=>location.reload()));
      return;
    }
    if(action==="usage"||action==="automations")return navigate(view===action?"chat":action);
    showTab(action);
  }
  function expertCard() {
    const team = experts.filter((e) => e.enabled);
    const card = el("div", "team");
    const members = el("div", "members"),
      detail = el("div", "detail");
    detail.hidden = true;
    let selected;
    for (const person of team) {
      const item = button(
        "",
        () => {
          selected = selected === person ? null : person;
          for (const child of members.children)
            child.setAttribute("aria-expanded", String(!!selected && child === item));
          detail.hidden = !selected;
          detail.replaceChildren(
            el("strong", "", person.name),
            el("p", "", person.role),
            el("p", "", "Task · " + thread.title),
            button("Manage experts", manage, "Users"),
          );
        },
        null,
        "person",
      );
      item.setAttribute("aria-expanded", "false");
      item.append(avatar(person), el("span", "grow", person.name), icon("ChevronRight"));
      members.append(item);
    }
    const collapse = ib("Collapse experts", "ChevronDown", () => {
      members.hidden = !members.hidden;
      detail.hidden = members.hidden || !selected;
      collapse.setAttribute("aria-expanded", String(!members.hidden));
      collapse.setAttribute("aria-label", members.hidden ? "Expand experts" : "Collapse experts");
      collapse.title = collapse.getAttribute("aria-label");
    });
    collapse.setAttribute("aria-expanded", "true");
    const debate = button(
      "Debate",
      () => {
        const body = dialog("Team debate · " + thread.title);
        body.append(el("p", "", "Sample discussion"));
        for (const e of team)
          body.append(
            row(avatar(e), el("strong", "", e.name)),
            el(
              "p",
              "",
              e.role +
                " " +
                (e === team[0]
                  ? thread.title
                  : thread.steps?.[team.indexOf(e) - 1] || "Review the handoff."),
            ),
          );
      },
      "MessagesSquare",
    );
    const head = row(
      avatar(team[0]),
      button(team.length + (team.length === 1 ? " expert" : " experts") + " included", manage),
      el("span", "aligned", "✓ " + team.length + "/" + team.length + " aligned"),
      el("span", "grow"),
      debate,
      collapse,
    );
    card.append(head, members, detail);
    if (thread.steps?.length) {
      const list = el("div", "steps");
      list.hidden = true;
      for (const step of thread.steps) list.append(row(icon("CircleCheck"), el("span", "", step)));
      const toggle = button(
        "",
        () => {
          list.hidden = !list.hidden;
          toggle.setAttribute("aria-expanded", String(!list.hidden));
        },
        null,
        "checklist",
      );
      toggle.setAttribute("aria-expanded", "false");
      toggle.append(
        icon("CircleCheck"),
        el("span", "grow", "Completed " + thread.steps.length + "/" + thread.steps.length + " steps"),
        icon("ChevronRight"),
      );
      card.append(toggle, list);
    }
    return card;
  }
  function message(text, cls) {
    const p = el("div", cls);
    text.split("**").forEach((part, i) => p.append(i % 2 ? el("strong", "", part) : part));
    return p;
  }
  function renderChat() {
    renderHeader();
    log.replaceChildren();
    if (thread.request)
      log.append(el("div", "question", thread.request), expertCard(), message(thread.response, "reply"));
    else {
      const start = el("div", "start");
      start.append(
        el("strong", "", "What would you like to work on?"),
        el("p", "", "Try a sample request or write your own. Replies are scripted."),
      );
      for (const q of ["Review the changes", "Run the tests", "Summarize the handoff"])
        start.append(
          button(
            q,
            () => {
              composer.value = q;
              submit();
            },
            "ArrowUpRight",
            "option",
          ),
        );
      log.append(start);
    }
    for (const turn of thread.turns || [])
      log.append(el("div", "question", turn.q), message(turn.a, "reply"));
    if (thread.request) {
      const last = thread.turns?.at(-1);
      const actions = row(
        button("Copy", () => copy(last?.a || thread.response), "Copy"),
        button(
          "Retry",
          () => {
            composer.value = last?.q || thread.request;
            thread.draft = composer.value;
            send.disabled = false;
            composer.focus();
            notify("Edit the request or send it again");
          },
          "RotateCcw",
        ),
        button("Branch", () => open("branch"), "GitBranch"),
        el("span", "grow"),
        button("Changes", () => showTab("changes"), "FileCode2"),
      );
      actions.classList.add("actions");
      log.append(actions);
    }
    composer.value = thread.draft || "";
    send.disabled = !composer.value.trim();
    tools.replaceChildren(
      ib("Insert a sample file", "Plus", (event) => {
        const files = project.threads.map((t) => t.filename).filter(Boolean);
        choose(event.currentTarget,"Insert a sample reference", [...new Set(["HANDOFF.md", ...files])], (name) => {
          composer.value += "@" + name + " ";
          thread.draft = composer.value;
          composer.focus();
          send.disabled = false;
        });
      }),
      button(
        thread.model,
        (event) =>
          choose(event.currentTarget,"Demo model", models, (name) => {
            thread.model = name;
            refresh();
          }),
        "Cpu",
      ),
      button(
        thread.permission || "Ask permissions",
        (event) =>
          choose(event.currentTarget,"Demo permissions", ["Ask permissions", "Read only", "Auto approve"], (name) => {
            thread.permission = name;
            refresh();
          }),
        "ShieldCheck",
      ),
      el("span", "grow"),
      send,
    );
    log.scrollTop = thread.turns?.length ? log.scrollHeight : 0;
  }
  function submit() {
    const q = composer.value.trim();
    if (!q) return;
    let a;
    if (!thread.request) {
      thread.title = q.slice(0, 52);
      thread.request = q;
      thread.steps = ["Save the brief in this tab", "Prepare a sample handoff"];
      thread.filename = "brief.md";
      thread.before = "";
      thread.code = "# " + thread.title + "\n\n" + q;
      a =
        "Your brief is ready in **brief.md**. Open Files to read it or Changes to review the sample diff. This demo doesn’t run AI or modify your files.";
      thread.response = a;
    } else {
      if (/test|check/i.test(q))
        a = "Sample checklist for " + thread.title + "\n" + thread.steps.map((s) => "✓ " + s).join("\n");
      else if (/change|diff|review|file/i.test(q))
        a =
          "Review **" +
          thread.filename +
          "** in Changes. You can stage the sample, write a commit message and restore it.";
      else if (/summary|summar|handoff|hand over/i.test(q))
        a = "Handoff · " + thread.title + "\n" + thread.response;
      else
        a =
          "Saved your message in this demo thread. Try “Review the changes” or “Run the tests” for a scripted example.";
      thread.turns = [...(thread.turns || []), { q, a }];
    }
    thread.draft = "";
    refresh();
    log.scrollTop = log.scrollHeight;
    notify("Demo only · No AI connected");
  }
  function refresh() {
    renderNav();
    renderChat();
    renderInspector(tab);
    if(!findBar.hidden)findBar.querySelector("input").oninput();
  }
  window.openWorkspace = (name) => {
    close();
    dismiss();
    if(name==="usage"||name==="automations")return navigate(name);
    if(view!=="chat")navigate("chat");
    if (name === "experts") manage();
    else if (name === "changes") showTab("changes");
    else {
      hideNav = false;
      hideInspector = false;
      tab = "summary";
      layout();
      refresh();
      active("workspace");
    }
  };
  layout();
  refresh();
  document.getElementById("full-screen").hidden = true;
  document.getElementById("tour-caption").textContent =
    "Interactive demo · Replies are scripted. Your edits stay in this tab until you reload.";
  host.hidden = false;
})();
