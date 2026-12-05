const base = new URL("./", import.meta.url);
if (location.hash === "#contribute" && location.pathname.replace(/\/$/, "") === new URL("research", base).pathname) {
  location.replace(new URL("contribute/", base));
}

export function setSpriteFrame(crop, image, { width, height, canvas_width, canvas_height, left, top }) {
  Object.assign(crop.style, { width: `${width}px`, height: `${height}px` });
  Object.assign(image.style, { width: `${canvas_width}px`, height: `${canvas_height}px`, left: `${left}px`, top: `${top}px` });
}

function setSpriteFrames(root) {
  for (const crop of root.querySelectorAll("[data-sprite-frame]")) {
    const [width, height, canvas_width, canvas_height, left, top] = crop.dataset.spriteFrame.split(",").map(Number);
    setSpriteFrame(crop, crop.querySelector("img"), { width, height, canvas_width, canvas_height, left, top });
  }
}

setSpriteFrames(document);

export function liveCatalog(form, results, read) {
  const status = document.createElement("p");
  status.className = "sr-only";
  status.setAttribute("role", "status");
  form.after(status);
  const query = form.elements.namedItem("q");
  const clear = form.querySelector(".clear-filter");
  const initiallyClearable = clear && !clear.hidden && !query.value;
  let controller;
  let timer;

  function search(delay = 180) {
    clearTimeout(timer);
    controller?.abort();
    const request = new AbortController();
    controller = request;
    const target = new URL(form.action);
    target.search = new URLSearchParams([...new FormData(form)].filter(([, value]) => value.trim()));
    if (clear) clear.hidden = !(initiallyClearable || query.value.trim());
    timer = setTimeout(async () => {
      results.setAttribute("aria-busy", "true");
      try {
        const content = await read(target, request.signal);
        if (request.signal.aborted) return;
        const left = results.querySelector(".table-wrap")?.scrollLeft || 0;
        results.replaceChildren(...content.childNodes);
        const table = results.querySelector(".table-wrap");
        if (table) table.scrollLeft = left;
        setSpriteFrames(results);
        history.replaceState(history.state, "", target);
        status.textContent = results.querySelector(".result-count")?.textContent || "No matching entries";
      } catch {
        if (!request.signal.aborted) status.textContent = "Search could not load. Try Search again.";
      } finally {
        if (!request.signal.aborted) results.removeAttribute("aria-busy");
      }
    }, delay);
  }

  query.addEventListener("input", event => { if (!event.isComposing) search(); });
  query.addEventListener("compositionend", () => search());
  form.addEventListener("change", event => { if (event.target instanceof HTMLSelectElement) search(0); });
  form.addEventListener("submit", event => { event.preventDefault(); search(0); });
}

const localCatalog = document.querySelector("form[data-live-catalog]");
if (localCatalog) {
  const results = document.querySelector("[data-catalog-results]");
  liveCatalog(localCatalog, results, async (url, signal) => {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error("Catalog search failed");
    const page = new DOMParser().parseFromString(await response.text(), "text/html");
    return page.querySelector("[data-catalog-results]");
  });
}

for (const gallery of document.querySelectorAll("[data-carousel]")) {
  const track = gallery.querySelector(".plate-track");
  const library = gallery.querySelector("[data-plate-library]");
  const count = track.children.length;
  const pool = [...track.children, ...(library?.content.children ?? [])];
  for (let index = 0; index < count; index++) {
    const random = index + Math.floor(Math.random() * (pool.length - index));
    [pool[index], pool[random]] = [pool[random], pool[index]];
  }
  const slides = pool.slice(0, count);
  for (const [index, slide] of slides.entries()) {
    const image = slide.querySelector("img");
    image.loading = index ? "lazy" : "eager";
    image.fetchPriority = index ? "auto" : "high";
  }
  track.replaceChildren(...slides);
  track.scrollLeft = 0;
  if (slides.length < 2) continue;

  const controls = gallery.querySelector(".plate-controls");
  const status = gallery.querySelector("[data-plate-status]");
  let active = 0;
  let target = null;
  const motion = matchMedia("(prefers-reduced-motion: reduce)");

  function update(index) {
    if (index === active && status.textContent) return;
    active = index;
    status.textContent = `${slides[active].querySelector("figcaption a").textContent}, ${active + 1} of ${slides.length}`;
  }

  function move(direction) {
    target = ((target ?? active) + direction + slides.length) % slides.length;
    track.scrollTo({ left: target * track.clientWidth, behavior: motion.matches ? "instant" : "smooth" });
    update(target);
  }

  track.addEventListener("scroll", () => {
    const index = Math.min(slides.length - 1, Math.round(track.scrollLeft / track.clientWidth));
    if (target === null || index === target) update(index);
    if (index === target) target = null;
  }, { passive: true });
  track.addEventListener("pointerdown", () => { target = null; }, { passive: true });
  gallery.querySelector("[data-previous]").addEventListener("click", () => move(-1));
  gallery.querySelector("[data-next]").addEventListener("click", () => move(1));
  gallery.addEventListener("keydown", event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    move(event.key === "ArrowLeft" ? -1 : 1);
  });
  update(active);
  controls.hidden = false;
  track.classList.add("enhanced");
}

const menu = document.querySelector(".mobile-menu");
if (menu) {
  menu.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !menu.open) return;
    menu.open = false;
    menu.querySelector("summary").focus();
  });
  document.addEventListener("click", event => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
}
