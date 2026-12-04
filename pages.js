import { Collection } from "./collection.js";

const collection = new Collection();
const base = new URL("./", import.meta.url);
const params = new URLSearchParams(location.search);
const route = location.pathname.slice(base.pathname.length).split("/", 1)[0];
const main = document.querySelector("main");

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function local(path, values = {}) {
  const url = new URL(path, base);
  for (const [key, value] of Object.entries(values)) {
    for (const item of Array.isArray(value) ? value : [value]) if (item !== "" && item != null) url.searchParams.append(key, item);
  }
  return url.href;
}

function link(text, href) {
  const node = element("a", text);
  const target = new URL(href, base);
  if (["http:", "https:"].includes(target.protocol)) node.href = target.href;
  return node;
}

function setHeader(title, intro, crumbs = []) {
  document.title = `${title} · Dark Ages Knowledge Base`;
  const trail = element("nav", null, "breadcrumbs");
  trail.setAttribute("aria-label", "Breadcrumb");
  trail.append(link("Home", local("")));
  for (const [label, url] of crumbs) trail.append(" / ", link(label, url));
  const header = element("header");
  header.append(element("h1", title));
  if (intro) header.append(element("p", intro));
  main.replaceChildren(trail, header);
}

function number(key, fallback, min, max) {
  const value = params.has(key) ? Number(params.get(key)) : fallback;
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Choose a ${key} between ${min} and ${max}.`);
  return value;
}

function human(value) {
  return String(value).replace(/[_-]/g, " ").replace(/^./u, char => char.toUpperCase());
}

function payouts(data) {
  return [...new Set((data.payouts || []).flatMap(({ minimum, maximum, stat }) => {
    if (typeof minimum === "number") {
      const amount = minimum.toLocaleString("en-US");
      const range = typeof maximum === "number" && maximum !== minimum ? `–${maximum.toLocaleString("en-US")}` : "";
      return [`${amount}${range} ${stat}`];
    }
    return typeof maximum === "number" ? [`Up to ${maximum.toLocaleString("en-US")} ${stat}`] : [];
  }))].join(" · ");
}

function cards(rows, manifest) {
  if (!rows.length) return element("p", "No entries match. Try a shorter phrase or change the filters.");
  const list = element("ul", null, "results");
  for (const row of rows) {
    const item = element("li");
    const meta = [manifest.collections[row.kind].label, row.data.speaker || row.data.author,
      row.data.sense, row.data.availability, row.data.status].filter(value => typeof value === "string" && value !== "unknown");
    item.append(element("p", meta.join(" · "), "meta"));
    const heading = element("h2");
    heading.append(link(row.title, row.url));
    item.append(heading);
    if (row.kind === "rewards") {
      const amount = payouts(row.data);
      if (amount) item.append(element("p", amount));
    }
    const summary = row.summary || row.data.definition;
    if (typeof summary === "string") item.append(element("p", summary.length > 540 ? `${summary.slice(0, 537)}…` : summary));
    if (["glossary", "workflows"].includes(row.kind) && row.links.length) {
      const links = element("ul", null, "related-inline");
      for (const related of row.links.slice(0, 4)) {
        const entry = element("li");
        entry.append(link(related.title, related.url));
        links.append(entry);
      }
      item.append(links);
    }
    list.append(item);
  }
  return list;
}

function showResults(container, response, manifest, path, options) {
  container.replaceChildren(element("p", `${response.total.toLocaleString("en-US")} matching entries`, "result-count"));
  if (path === "search/" && response.filters.length) {
    const criteria = element("p", response.filters.join(" · ") + " ", "measure-strip");
    criteria.append(link("Open filtered collection", local("collection/", { kind: response.collection, where: response.filters })));
    container.append(criteria);
  }
  container.append(cards(response.results, manifest));
  const navigation = element("nav", null, "pagination");
  navigation.setAttribute("aria-label", "Result pages");
  if (response.offset) navigation.append(link("Previous", local(path, { ...options, limit: response.limit, offset: Math.max(0, response.offset - response.limit) })));
  if (response.offset + response.limit < response.total) {
    navigation.append(link("Next", local(path, { ...options, limit: response.limit, offset: response.offset + response.limit })));
  }
  if (navigation.childElementCount) container.append(navigation);
}

function resultArea() {
  const area = element("section");
  area.setAttribute("aria-label", "Results");
  const status = element("p", "Loading results…");
  status.setAttribute("role", "status");
  area.append(status);
  main.append(area);
  return area;
}

function filterForm(kind, definition, query, where) {
  const form = element("form", null, "filter-form");
  form.action = local("collection/");
  function hidden(name, value) {
    const input = element("input");
    Object.assign(input, { type: "hidden", name, value });
    form.append(input);
  }
  function control(id, title, name, value, choices) {
    const group = element("div");
    const label = element("label", title);
    label.htmlFor = id;
    const input = element(choices ? "select" : "input");
    Object.assign(input, { id, name });
    if (choices) {
      input.add(new Option("Any", ""));
      for (const [key, text] of Object.entries(choices)) input.add(new Option(text, key));
    } else {
      input.type = id === "filter-query" ? "search" : "text";
      input.maxLength = id === "filter-query" ? 400 : 160;
    }
    input.value = value || "";
    group.append(label, input);
    form.append(group);
  }
  const used = new Set();
  hidden("kind", kind);
  control("filter-query", "Search this collection", "q", query);
  for (const [field, [title, choices]] of Object.entries(definition)) {
    const match = where.findIndex(value => value.startsWith(`${field}=`));
    if (match >= 0) used.add(match);
    control(field, title, `filter.${field}`, match >= 0 ? where[match].slice(field.length + 1) : "", choices);
  }
  for (const [index, filter] of where.entries()) if (!used.has(index)) hidden("where", filter);
  form.append(element("button", "Apply"));
  return form;
}

async function searchPage() {
  const query = (params.get("q") || "").trim();
  if (!query) return;
  main.querySelector("input[name=q]").value = query;
  for (const demo of main.querySelectorAll("h2, ul")) demo.remove();
  const area = resultArea();
  const kind = params.get("kind");
  const limit = number("limit", 20, 1, 100);
  const offset = number("offset", 0, 0, 5_000_000);
  const [manifest, response] = await Promise.all([collection.manifest(), collection.search(query, { kind, limit, offset })]);
  showResults(area, response, manifest, "search/", { q: query, kind });
}

async function collectionPage() {
  const kind = params.get("kind");
  if (!kind) return;
  const query = (params.get("q") || "").trim();
  const where = params.getAll("where");
  for (const [name, value] of params) if (name.startsWith("filter.") && value.trim()) where.push(`${name.slice(7)}=${value.trim()}`);
  const manifest = await collection.manifest();
  const info = await collection.collectionInfo(kind);
  setHeader(info.label, info.description, [["Collection index", local("collection/")]]);
  main.append(filterForm(kind, manifest.filters[kind] || {}, query, where));
  const area = resultArea();
  const response = await collection.list(kind, { query, where, limit: number("limit", 30, 1, 100), offset: number("offset", 0, 0, 5_000_000) });
  showResults(area, response, manifest, "collection/", { kind, q: query, where });
}

function savedSource(row) {
  const copy = row.data.saved_copy;
  if (!copy) return null;
  const section = element("section", null, "archive-copy");
  if (copy.kind === "text") {
    const details = element("details");
    details.append(element("summary", "Read saved source text"));
    const status = element("p");
    status.setAttribute("role", "status");
    details.append(status);
    let requested = false;
    details.addEventListener("toggle", async () => {
      if (!details.open || requested) return;
      requested = true;
      status.textContent = "Loading saved text…";
      try {
        const text = await collection.readSource(row.id);
        if (!text) throw new Error("This saved copy is unavailable.");
        status.replaceWith(element("pre", text));
      } catch (error) {
        status.textContent = error.message;
        requested = false;
      }
    });
    section.append(details);
  } else {
    section.append(element("h2", "Saved source"));
    if (copy.kind === "image") {
      const image = element("img");
      Object.assign(image, { src: copy.url, alt: row.title, loading: "lazy", decoding: "async" });
      section.append(image);
    } else if (copy.kind === "audio") {
      const audio = element("audio");
      Object.assign(audio, { src: copy.url, controls: true, preload: "none" });
      section.append(audio);
    }
    section.append(link("Open saved file", copy.url));
  }
  return section;
}

async function entryPage() {
  const kind = params.get("kind");
  const id = params.get("id");
  if (!kind || !id) throw new Error("Choose an entry from the collection index.");
  const info = await collection.collectionInfo(kind);
  const row = await collection.get(kind, id);
  if (!row) throw new Error("This entry is unavailable.");
  const crumbs = [[info.label, local("collection/", { kind })]];
  const article = element("article", null, "article");
  if (params.get("format") === "json") {
    setHeader(`${row.title} · Structured record`, "", crumbs);
    const json = JSON.stringify(row, null, 2) + "\n";
    const code = element("code", json);
    const pre = element("pre");
    pre.append(code);
    const href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const download = element("a", "Download JSON");
    download.href = href;
    download.download = `${kind}-entry.json`;
    addEventListener("pagehide", () => URL.revokeObjectURL(href), { once: true });
    article.append(download, " · ", link("Read entry", row.url), pre);
  } else {
    setHeader(row.title, row.summary || row.data.definition, crumbs);
    // The builder writes this fragment with the same HTML-escaping renderer as the local website.
    article.innerHTML = await collection.article(kind, id);
    const source = savedSource(row);
    if (source) article.prepend(source);
  }
  main.append(article);
  if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
}

const render = { search: searchPage, collection: collectionPage, entry: entryPage }[route];
if (render) render().catch(error => {
  const status = element("p", error.message, "measure-strip");
  status.setAttribute("role", "alert");
  const pending = main.querySelector('[role="status"]');
  if (pending) pending.replaceWith(status);
  else main.append(status);
});
