const base = new URL("./", import.meta.url);
if (location.hash === "#contribute" && location.pathname.replace(/\/$/, "") === new URL("research", base).pathname) {
  location.replace(new URL("contribute/", base));
}

export function setSpriteFrame(crop, image, { width, height, canvas_width, canvas_height, left, top }) {
  Object.assign(crop.style, { width: `${width}px`, height: `${height}px` });
  Object.assign(image.style, { width: `${canvas_width}px`, height: `${canvas_height}px`, left: `${left}px`, top: `${top}px` });
}

for (const crop of document.querySelectorAll("[data-sprite-frame]")) {
  const [width, height, canvas_width, canvas_height, left, top] = crop.dataset.spriteFrame.split(",").map(Number);
  setSpriteFrame(crop, crop.querySelector("img"), { width, height, canvas_width, canvas_height, left, top });
}

for (const gallery of document.querySelectorAll("[data-carousel]")) {
  const track = gallery.querySelector(".plate-track");
  const slides = [...track.children];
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
