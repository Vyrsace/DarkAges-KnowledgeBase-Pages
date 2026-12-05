const base = new URL("./", import.meta.url);
if (location.hash === "#contribute" && location.pathname.replace(/\/$/, "") === new URL("research", base).pathname) {
  location.replace(new URL("contribute/", base));
}

export function setSpriteFrame(crop, image, { width, height, canvas_width, canvas_height, left, top }) {
  Object.assign(crop.style, { width: `${width}px`, height: `${height}px` });
  Object.assign(image.style, { width: `${canvas_width}px`, height: `${canvas_height}px`, left: `${left}px`, top: `${top}px` });
}

export function setSpriteFrames(root) {
  for (const crop of root.querySelectorAll("[data-sprite-frame]")) {
    const [width, height, canvas_width, canvas_height, left, top] = crop.dataset.spriteFrame.split(",").map(Number);
    setSpriteFrame(crop, crop.querySelector("img"), { width, height, canvas_width, canvas_height, left, top });
  }
}

setSpriteFrames(document);

export function updateCatalogScrollHints(root = document) {
  for (const table of root.querySelectorAll(".table-wrap > .catalog-table")) {
    const wrap = table.parentElement;
    const overflows = wrap.scrollWidth > wrap.clientWidth;
    let hint = wrap.previousElementSibling;
    if (!hint?.classList.contains("table-scroll-hint")) {
      if (!overflows) continue;
      hint = document.createElement("p");
      hint.className = "table-scroll-hint";
      hint.textContent = "Scroll sideways for more columns.";
      wrap.before(hint);
    }
    hint.hidden = !overflows;
  }
}

updateCatalogScrollHints();
window.addEventListener("resize", () => updateCatalogScrollHints());

export function enablePageFind(root = document) {
  const form = root.querySelector("[data-page-find]");
  const content = root.querySelector("[data-page-find-content]");
  if (!form || !content || form.dataset.ready) return;
  form.dataset.ready = "true";
  form.hidden = false;
  const input = form.querySelector("input");
  const count = form.querySelector("[data-find-count]");
  const previous = form.querySelector("[data-find-prev]");
  const next = form.querySelector("[data-find-next]");
  let marks = [], active = -1;

  function showCount() {
    count.textContent = marks.length ? (active < 0 ? marks.length + " matches" : (active + 1) + " of " + marks.length) : "No matches";
  }

  function find() {
    const parents = new Set();
    for (const mark of marks) {
      parents.add(mark.parentNode);
      mark.replaceWith(document.createTextNode(mark.textContent));
    }
    for (const parent of parents) parent.normalize();
    marks = [];
    active = -1;
    const term = input.value.trim();
    for (const control of [count, previous, next]) control.hidden = !term;
    if (!term) {
      count.textContent = "";
      return;
    }
    const literal = Array.from(term, char => "\\^$.*+?()[]{}|".includes(char) ? "\\" + char : char).join("");
    const pattern = new RegExp(literal, "giu");
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT, {
      acceptNode: node => node.parentElement.closest(".guide-contents, button, script, style, [aria-hidden='true']")
        ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    });
    const text = [];
    while (walker.nextNode()) text.push(walker.currentNode);
    for (const node of text) {
      const matches = [...node.data.matchAll(pattern)];
      if (!matches.length) continue;
      const marked = document.createDocumentFragment();
      let start = 0;
      for (const match of matches) {
        const span = document.createElement("mark");
        span.className = "page-match";
        span.textContent = match[0];
        marked.append(node.data.slice(start, match.index), span);
        start = match.index + match[0].length;
        marks.push(span);
      }
      marked.append(node.data.slice(start));
      node.replaceWith(marked);
    }
    previous.disabled = next.disabled = !marks.length;
    showCount();
  }

  function jump(direction) {
    if (!marks.length) return;
    marks[active]?.removeAttribute("aria-current");
    active = active < 0 ? (direction > 0 ? 0 : marks.length - 1) : (active + direction + marks.length) % marks.length;
    const mark = marks[active];
    mark.setAttribute("aria-current", "true");
    for (let node = mark.parentElement; node && node !== content; node = node.parentElement) {
      if (node instanceof HTMLDetailsElement) node.open = true;
    }
    mark.scrollIntoView({ block: "center", inline: "nearest" });
    showCount();
  }

  input.addEventListener("input", find);
  form.addEventListener("submit", event => { event.preventDefault(); jump(1); });
  previous.addEventListener("click", () => jump(-1));
  next.addEventListener("click", () => jump(1));
}

enablePageFind();

const gallery = document.querySelector("[data-community-gallery]");
if (gallery) {
  const form = gallery.querySelector("form");
  const input = form.querySelector("input");
  const status = gallery.querySelector("[data-gallery-status]");
  const fold = value => value.normalize("NFKD").replace(/\p{M}|['’]/gu, "").toLowerCase();
  const sections = [...gallery.querySelectorAll("[data-gallery-section]")].map(section => ({
    section,
    jump: gallery.querySelector('a[href="#' + section.id + '"]'),
    works: [...section.querySelectorAll("[data-gallery-work]")].map(work => [work, fold(work.dataset.galleryWork)])
  }));

  function filterGallery() {
    const terms = fold(input.value).trim().split(/\s+/).filter(Boolean);
    let count = 0;
    for (const { section, jump, works } of sections) {
      let visible = 0;
      for (const [work, text] of works) {
        work.hidden = !terms.every(term => text.includes(term));
        if (!work.hidden) visible++;
      }
      jump.hidden = section.hidden = visible === 0;
      count += visible;
    }
    const matches = count ? count + (count === 1 ? " work" : " works") : "No works match.";
    status.textContent = terms.length ? matches : "";
  }

  form.hidden = false;
  input.addEventListener("input", filterGallery);
  form.addEventListener("submit", event => event.preventDefault());
  filterGallery();
}

export function liveCatalog(form, results, read) {
  const status = document.createElement("p");
  status.className = "catalog-search-status sr-only";
  status.setAttribute("role", "status");
  form.after(status);
  const catalogTabs = document.querySelectorAll("[data-ability-tabs] a, [data-quest-tabs] a, [data-legend-tabs] a");
  const clear = form.querySelector(".clear-filter");
  const defaults = clear && new Set(new URL(clear.href).searchParams.getAll("where"));
  let controller;
  let timer;

  function search(delay = 180) {
    clearTimeout(timer);
    controller?.abort();
    const request = new AbortController();
    controller = request;
    const target = new URL(form.action);
    target.search = new URLSearchParams([...new FormData(form)].filter(([, value]) => value.trim()));
    const query = target.searchParams.get("q")?.trim();
    for (const tab of catalogTabs) {
      const url = new URL(tab.href);
      if (query) url.searchParams.set("q", query);
      else url.searchParams.delete("q");
      tab.href = url;
    }
    if (clear) {
      const hasFilters = [...target.searchParams].some(([name, value]) =>
        (name === "where" && !defaults.has(value)) ||
        (name.startsWith("filter.") && !defaults.has(`${name.slice(7)}=${value}`)));
      clear.hidden = !(target.searchParams.has("q") || target.searchParams.has("sort") || hasFilters);
    }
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
        updateCatalogScrollHints(results);
        history.replaceState(history.state, "", target);
        status.classList.add("sr-only");
        status.textContent = results.querySelector(".result-count")?.textContent || "No matching entries";
      } catch {
        if (!request.signal.aborted) {
          status.classList.remove("sr-only");
          status.textContent = "Search could not load. Showing previous results. Select Search to try again.";
        }
      } finally {
        if (!request.signal.aborted) results.removeAttribute("aria-busy");
      }
    }, delay);
  }

  form.addEventListener("input", event => {
    if (!event.isComposing && event.target instanceof HTMLInputElement) search();
  });
  form.addEventListener("compositionend", event => { if (event.target instanceof HTMLInputElement) search(); });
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
  const slides = [...track.children];
  if (slides.length < 2) continue;
  const start = Math.floor(Math.random() * slides.length);
  slides.push(...slides.splice(0, start));
  for (const [index, slide] of slides.entries()) {
    const image = slide.querySelector("img");
    image.loading = index ? "lazy" : "eager";
    image.fetchPriority = index ? "auto" : "high";
  }
  const edgeCopies = [slides.at(-1), slides[0]].map(slide => {
    const copy = slide.cloneNode(true);
    copy.inert = true;
    copy.setAttribute("aria-hidden", "true");
    return copy;
  });
  track.replaceChildren(edgeCopies[0], ...slides, edgeCopies[1]);
  setSpriteFrames(track);

  const controls = gallery.querySelector(".plate-controls");
  const progress = gallery.querySelector("[data-plate-progress]");
  const status = gallery.querySelector("[data-plate-status]");
  let active = 1;
  let target = null;
  let settleTimer;
  let width = track.clientWidth;
  const motion = matchMedia("(prefers-reduced-motion: reduce)");

  function showSlide() {
    for (const [index, slide] of slides.entries()) {
      const offscreen = index + 1 !== active;
      if (offscreen && slide.contains(document.activeElement)) track.focus({ preventScroll: true });
      slide.inert = offscreen;
      if (offscreen) slide.setAttribute("aria-hidden", "true");
      else slide.removeAttribute("aria-hidden");
    }
    const position = `${active} of ${slides.length}`;
    if (progress) progress.textContent = position;
    status.textContent = `${slides[active - 1].querySelector(".plate-title").textContent}, ${position}`;
  }

  function settle() {
    const slotWidth = track.clientWidth;
    if (!slotWidth) return;
    const position = Math.min(slides.length + 1, Math.max(0, Math.round(track.scrollLeft / slotWidth)));
    const next = position === 0 ? slides.length : position > slides.length ? 1 : position;
    if (next !== position) track.scrollLeft = next * slotWidth;
    target = null;
    if (next === active) return;
    active = next;
    showSlide();
  }

  function scheduleSettle() {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(settle, 115);
  }

  function move(direction, immediate) {
    const next = (target ?? active) + direction;
    if (next < 0 || next > slides.length + 1) return;
    target = next;
    track.scrollTo({ left: target * track.clientWidth, behavior: immediate ? "instant" : "smooth" });
    if (immediate) settle();
    else scheduleSettle();
  }

  track.scrollLeft = width;
  track.addEventListener("scroll", scheduleSettle, { passive: true });
  track.addEventListener("pointerdown", () => { target = null; }, { passive: true });
  for (const [selector, direction] of [["[data-previous]", -1], ["[data-next]", 1]]) {
    controls.querySelector(selector).addEventListener("click", event => move(direction, motion.matches || event.detail === 0));
  }
  gallery.addEventListener("keydown", event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    move(event.key === "ArrowLeft" ? -1 : 1, true);
  });
  new ResizeObserver(() => {
    if (track.clientWidth === width) return;
    clearTimeout(settleTimer);
    width = track.clientWidth;
    track.scrollLeft = active * width;
    target = null;
  }).observe(track);
  showSlide();
  controls.hidden = false;
  track.classList.add("enhanced");
}

for (const nav of document.querySelectorAll("[data-primary-menu]")) {
  let openItem = null;
  const hover = matchMedia("(hover: hover) and (pointer: fine)");
  const desktop = Boolean(nav.closest(".navigation"));

  function show(item) {
    if (openItem) {
      openItem.querySelector("button").setAttribute("aria-expanded", "false");
      openItem.querySelector(".nav-dropdown").hidden = true;
    }
    openItem = item;
    if (openItem) {
      openItem.querySelector("button").setAttribute("aria-expanded", "true");
      openItem.querySelector(".nav-dropdown").hidden = false;
    }
  }

  for (const item of nav.querySelectorAll("[data-nav-item]")) {
    const button = item.querySelector("button");
    button.hidden = false;
    button.addEventListener("click", () => show(openItem === item ? null : item));
    button.addEventListener("keydown", event => {
      if (event.key !== "ArrowDown") return;
      event.preventDefault();
      if (openItem !== item) show(item);
      item.querySelector(".nav-dropdown a")?.focus();
    });
    if (desktop) {
      item.addEventListener("pointerenter", event => {
        if (!hover.matches || event.pointerType !== "mouse" || openItem === item) return;
        if (!openItem?.querySelector(".nav-dropdown").contains(document.activeElement)) show(item);
      });
      item.addEventListener("pointerleave", event => {
        if (event.pointerType === "mouse" && openItem === item && !item.contains(document.activeElement)) show(null);
      });
    }
  }
  nav.addEventListener("click", event => {
    if (!event.target.closest("a[href]")) return;
    show(null);
    const menu = nav.closest(".mobile-menu");
    if (menu) menu.open = false;
  });
  nav.addEventListener("focusout", event => {
    if (openItem?.contains(event.target) && !openItem.contains(event.relatedTarget)) show(null);
  });
  nav.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !openItem) return;
    event.stopPropagation();
    const button = openItem.querySelector("button");
    show(null);
    button.focus();
  });
  document.addEventListener("pointerdown", event => {
    if (openItem && !nav.contains(event.target)) show(null);
  });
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
