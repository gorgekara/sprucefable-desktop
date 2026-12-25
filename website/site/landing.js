const motion = matchMedia("(prefers-reduced-motion: reduce)");

for (const image of document.querySelectorAll("[data-gif]")) {
  const poster = image.getAttribute("src");
  const button = document.createElement("button");
  button.type = "button";
  const heading = image.closest("article").querySelector("h3");
  let visible = false;
  let enabled = !motion.matches;
  function update() {
    const src = visible && enabled ? image.dataset.gif : poster;
    if (image.getAttribute("src") !== src) image.src = src;
    button.toggleAttribute("data-stopped", !enabled);
    button.title = enabled ? "Stop animation" : "Play animation";
    button.setAttribute("aria-label", button.title + ": " + heading.textContent);
  }
  button.onclick = () => {
    enabled = !enabled;
    update();
  };
  motion.addEventListener("change", () => {
    enabled = !motion.matches;
    update();
  });
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    update();
  }).observe(image);
  update();
  heading.after(button);
}

const search = document.querySelector("#features input");
const categories = document.querySelectorAll(".directory details");
const results = document.querySelector(".results");
function normalizeSearch(value) {
  return value.toLowerCase()
    .replace(/⌘|\bcmd\b/g, " command ")
    .replace(/⌃|\bctrl\b/g, " control ")
    .replace(/⌥|\balt\b/g, " option ")
    .replace(/⇧/g, " shift ")
    .replace(/↵|⏎|\benter\b/g, " return ")
    .replace(/[+\s]+/g, " ").trim();
}

search.parentElement.hidden = false;
search.addEventListener("input", () => {
  const query = normalizeSearch(search.value);
  let count = 0;
  for (const category of categories) {
    const group = category.querySelector("summary").textContent;
    const start = count;
    for (const topic of category.querySelectorAll(".topics > div")) {
      const text = [group, topic.textContent, topic.dataset.keywords].join(" ");
      topic.hidden = !normalizeSearch(text).includes(query);
      if (!topic.hidden) count++;
    }
    category.hidden = start === count;
    category.open = Boolean(query) && !category.hidden;
  }
  results.textContent = !query ? "" : count ? count + (count === 1 ? " match" : " matches") : "No matches. Try Git, handoff or voice.";
});

const scheduling = document.querySelector("#scheduling");
function revealScheduling() {
  if (location.hash === "#scheduling") scheduling.open = true;
}
addEventListener("hashchange", revealScheduling);
revealScheduling();
