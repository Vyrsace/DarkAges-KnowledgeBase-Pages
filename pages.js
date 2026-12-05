import { Collection, columnKey, tableView } from "./collection.js";
import { enablePageFind, liveCatalog, setSpriteFrame, setSpriteFrames } from "./reader.js";

const collection = new Collection();
const base = new URL("./", import.meta.url);
const params = new URLSearchParams(location.search);
const route = location.pathname.slice(base.pathname.length).split("/", 1)[0];
const main = document.querySelector("main");
const editorialKinds = new Set(["guides", "workflows", "research", "findings"]);
const spriteKinds = new Set(["npcs", "monsters", "items", "equipment", "weapons", "armor", "accessories", "trinkets", "pets", "quests"]);

function brandText(value) {
  return typeof value === "string" ? value.replace(/\bdark\s+ages\b/gi, "DarkAges") : value;
}

function readerText(row, value) {
  return editorialKinds.has(row.kind) ? brandText(value) : value;
}

function readerTitle(row) {
  return readerText(row, row.reader_title || row.title);
}

function isOpenQuestions(where) {
  return where.includes("kind=question") && where.includes("status=open");
}

function timelineLabel(where) {
  return where.includes("timeline_type=community") ? "Community Records" : "Official Posts";
}

function itemReportLabel(where) {
  return where.includes("catalog_review=drop-report-only") ? "Unmatched Drop Reports" : "Item Reports";
}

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

function setHeader(title, intro, crumbs = [], findOnPage = false) {
  document.title = `${title} · DarkAges Knowledge Base`;
  const trail = element("nav", null, "breadcrumbs");
  trail.setAttribute("aria-label", "Breadcrumb");
  trail.append(link("Home", local("")));
  for (const [label, url] of crumbs) trail.append(" / ", link(label, url));
  const header = element("header", null, "page-heading");
  header.append(element("h1", title));
  if (intro) header.append(element("p", intro));
  const tools = element("div", null, "page-tools");
  tools.append(trail);
  const form = findOnPage && main.querySelector("[data-page-find]");
  if (form) tools.append(form);
  main.replaceChildren(tools, header);
}

function number(key, fallback, min, max, values = params) {
  const value = values.has(key) ? Number(values.get(key)) : fallback;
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

function collectionLabel(manifest, kind) {
  return manifest.reader_labels?.[kind] || manifest.collections[kind].label;
}

function resultName(row, placeholder = false) {
  const name = element("span", null, "table-name");
  const artwork = row.illustration || row.subject_illustrations?.[0];
  if (artwork) {
    const styling = artwork.artwork_type === "scene" ? "thumbnail scene-thumbnail" : "thumbnail";
    const image = element("img", null, styling);
    Object.assign(image, { src: artwork.image, alt: "", loading: "lazy", decoding: "async" });
    if (artwork.frame) {
      const frame = artwork.frame;
      const slot = element("span", null, "sprite-slot");
      const crop = element("span", null, "sprite-crop");
      setSpriteFrame(crop, image, frame);
      crop.append(image);
      slot.append(crop);
      name.append(slot);
    } else name.append(image);
  } else if (placeholder) {
    const box = element("span", "◇", "sprite-slot sprite-placeholder");
    box.setAttribute("role", "img");
    box.setAttribute("aria-label", "Sprite unavailable");
    name.append(box);
  }
  name.append(link(readerTitle(row), row.url));
  return name;
}

function compactResults(rows) {
  const list = element("ul", null, "results");
  for (const row of rows) {
    const item = element("li");
    const heading = element("strong");
    heading.append(resultName(row));
    item.append(heading);
    const meta = [row.data.speaker || row.data.author, row.data.sense, row.kind === "guides" && row.data.topic_title]
      .filter(value => typeof value === "string" && value && value !== "unknown");
    if (meta.length) item.append(element("p", meta.join(" · "), "meta"));
    const summary = row.kind !== "workflows" && readerText(row, row.summary || row.data.definition);
    if (typeof summary === "string" && summary) {
      const brief = summary.length > 330 ? `${summary.slice(0, 327).replace(/\s\S*$/, "")}…` : summary;
      item.append(element("p", brief));
    }
    if (row.kind === "glossary") {
      const links = element("ul", null, "related-inline");
      for (const related of row.links.filter(link => ["guides", "findings"].includes(link.kind)).slice(0, 2)) {
        const entry = element("li");
        entry.append(link(related.title, related.url));
        links.append(entry);
      }
      if (links.childElementCount) item.append(links);
    }
    list.append(item);
  }
  return list;
}

function readCells(value, fields) {
  if (Array.isArray(value)) return value.flatMap(item => readCells(item, fields));
  if (fields.length) return value && typeof value === "object" ? readCells(value[fields[0]], fields.slice(1)) : [];
  return ["string", "number"].includes(typeof value) && value !== "" ? [value] : [];
}

function columnValues(row, spec) {
  for (const path of spec.split("|")) {
    const values = path.startsWith("@") ? readCells(row, path.slice(1).split(".")) : readCells(row.data, path.split("."));
    if (values.length) return [...new Set(values)];
  }
  return [];
}

function formatDate(value) {
  const parts = String(value).match(/^(\d{4})[.-](\d{2})[.-](\d{2})/);
  const month = parts && ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(parts[2]) - 1];
  return month ? `${month} ${Number(parts[3])}, ${parts[1]}` : value;
}

function tableValue(row, fields, style, labels) {
  if (style === "payouts") {
    const bonuses = (row.data.bonuses || []).filter(value => value.stats?.length && value.multiplier)
      .map(value => `${value.stats.join(" / ")} ×${value.multiplier}`);
    return [...new Set([payouts(row.data), ...bonuses])].filter(Boolean).join(" · ");
  }
  if (style === "size" || style === "coordinates") {
    const values = fields.split(" ").map(field => columnValues(row, field)[0]);
    return values.includes(undefined) ? "" : values.join(style === "size" ? " × " : ", ");
  }
  let values = columnValues(row, fields);
  if (style === "date") values = values.map(formatDate);
  if (style === "number") values = values.map(value => typeof value === "number" ? value.toLocaleString("en-US") : value);
  if (style === "label") values = values.map(value => labels[String(value).toLowerCase()] ||
    (typeof value === "string" && value.toLowerCase() === value ? human(value) : value));
  return values.join(", ");
}

function compactCell(text) {
  if (!text) return element("span", "—", "empty-value");
  if (text.length <= 46) return document.createTextNode(text);
  const details = element("details", null, "cell-details");
  const summary = element("summary");
  const short = text.slice(0, 44);
  summary.append(element("span", `${short.includes(" ") ? short.replace(/\s[^\s]*$/, "") : short}…`));
  details.append(summary, element("div", text));
  return details;
}

function makeTable(kind, rows, manifest, where, options) {
  const view = tableView(manifest, kind, where);
  const [first, definitions] = view.definition;
  const columns = [["title", first], ...definitions.map(([label, ...fields]) => [columnKey(label), label, ...fields])];
  if (view.name === "questions") columns.unshift(columns.splice(1, 1)[0]);
  const title = view.name === "sprites" ? "Game Sprites" : view.name === "questions" && isOpenQuestions(where) ? "Open Questions"
    : view.name === "tasks" ? "Task Queue" : view.name === "item-reports" ? itemReportLabel(where)
    : kind === "timeline" ? timelineLabel(where) : collectionLabel(manifest, kind);
  const container = element("div", null, "table-wrap");
  container.tabIndex = 0;
  container.setAttribute("role", "region");
  container.setAttribute("aria-label", `${title} table`);
  const table = element("table", null, "catalog-table");
  table.dataset.collection = kind;
  table.dataset.tableView = view.name;
  const head = table.createTHead();
  const headers = head.insertRow();
  for (const [key, label] of columns) {
    const cell = element("th");
    cell.scope = "col";
    if (options) {
      const active = options.sort === key;
      const order = active && options.order !== "desc" ? "desc" : "asc";
      const control = link(label, local("collection/", { ...options, sort: key, order }));
      control.className = "sort-link";
      control.setAttribute("aria-label", label);
      cell.append(control);
      if (active) cell.setAttribute("aria-sort", options.order === "desc" ? "descending" : "ascending");
    } else cell.textContent = label;
    headers.append(cell);
  }
  table.createCaption().replaceWith(element("caption", title, "sr-only"));
  const groups = new Map();
  const groupedQuests = kind === "quests" && where.some(value => value.startsWith("stage="));
  for (const row of rows) {
    const stage = groupedQuests ? row.data.stage || "unknown" : "";
    if (!groups.has(stage)) groups.set(stage, []);
    groups.get(stage).push(row);
  }
  const stages = groupedQuests ? Object.entries(manifest.quest_stages || { unknown: "Quests" }) : [["", ""]];
  for (const [stage, label] of stages) {
    if (!groups.has(stage)) continue;
    const body = table.createTBody();
    if (label) {
      const band = body.insertRow();
      band.className = "catalog-band";
      const heading = element("th", label);
      heading.scope = "rowgroup";
      heading.colSpan = columns.length;
      band.append(heading);
    }
    for (const row of groups.get(stage)) {
      const tr = body.insertRow();
      for (const [key, , fields, style] of columns) {
        if (key === "title") {
          const heading = element("th");
          heading.scope = "row";
          heading.append(resultName(row, spriteKinds.has(kind)));
          tr.append(heading);
        } else tr.insertCell().append(compactCell(tableValue(row, fields, style, manifest.reader_values || {})));
      }
    }
  }
  container.append(table);
  return container;
}

function topicDirectory(rows, untitled, manifest) {
  const sections = new Map();
  for (const row of rows) {
    const topic = row.data.topic_title || untitled;
    const title = brandText(topic).replace(/\b\w[\w'-]*/g, (word, index) =>
      index && /^(a|an|and|for|in|of|on|or|the|to)$/i.test(word) ? word : word[0].toUpperCase() + word.slice(1));
    const grouping = row.data.reader_section === "play" ? manifest.guide_sections?.[row.data.topic] : null;
    const [parent, child] = grouping || [title, ""];
    if (!sections.has(parent)) sections.set(parent, new Map());
    const topics = sections.get(parent);
    if (!topics.has(child)) topics.set(child, []);
    topics.get(child).push(row);
  }
  function guideLinks(guides) {
    const entries = element("ul", null, "link-list");
    guides.sort((a, b) => readerTitle(a).localeCompare(readerTitle(b), "en", { sensitivity: "base" }));
    for (const row of guides) {
      const item = element("li");
      item.append(resultName(row));
      const tasks = row.links.filter(link => link.rel === "workflow");
      if (tasks.length) {
        const details = element("details", null, "guide-tasks");
        const entries = element("ul", null, "link-list");
        for (const task of tasks) {
          const step = element("li");
          step.append(link(brandText(task.title), task.url));
          entries.append(step);
        }
        details.append(element("summary", "Tasks"), entries);
        item.append(details);
      }
      entries.append(item);
    }
    return entries;
  }
  const directory = element("div", null, "guide-directory");
  const rank = (title) => title === "Getting Started" ? 0 : title === "Playing DarkAges" ? 1 : 2;
  for (const [title, groups] of [...sections].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))) {
    const group = element("section", null, "guide-section");
    group.append(element("h2", title));
    for (const [subtitle, guides] of groups) {
      const links = guideLinks(guides);
      if (subtitle) {
        const child = element("section");
        child.append(element("h3", subtitle), links);
        group.append(child);
      } else group.append(links);
    }
    directory.append(group);
  }
  return directory;
}

function groupedResults(rows, manifest, tableOnly, where, options) {
  if (!rows.length) return element("p", "No entries match. Try a shorter phrase or change the filters.");
  if (tableOnly && rows[0].kind === "guides") return topicDirectory(rows, "Other Guides", manifest);
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.kind)) groups.set(row.kind, []);
    groups.get(row.kind).push(row);
  }
  const content = document.createDocumentFragment();
  for (const [kind, items] of groups) {
    const useTable = manifest.tables?.[kind] && (tableOnly || kind !== "glossary");
    const results = useTable ? makeTable(kind, items, manifest, where, tableOnly ? options : null) : compactResults(items);
    if (tableOnly) content.append(results);
    else {
      const section = element("section", null, "result-group");
      section.append(element("h2", collectionLabel(manifest, kind)), results);
      content.append(section);
    }
  }
  return content;
}

function showResults(container, response, manifest, path, options) {
  const total = response.total.toLocaleString("en-US");
  const isTable = path === "collection/";
  const count = isTable && response.results.length
    ? `Showing ${(response.offset + 1).toLocaleString("en-US")}–${(response.offset + response.results.length).toLocaleString("en-US")} of ${total}`
    : `${total} matching entries`;
  const toolbar = element("div", null, "results-toolbar");
  toolbar.append(element("p", count, "result-count"));
  const offset = response.offset;
  const limit = response.limit;
  if (offset || offset + limit < response.total) {
    const navigation = element("nav", null, "pagination");
    navigation.setAttribute("aria-label", "Result pages");
    for (const [label, target, rel] of [["Previous", offset ? Math.max(0, offset - limit) : null, "prev"],
      ["Next", offset + limit < response.total ? offset + limit : null, "next"]]) {
      if (target === null) {
        const unavailable = element("span", label);
        unavailable.setAttribute("aria-disabled", "true");
        navigation.append(unavailable);
      } else {
        const control = link(label, local(path, { ...options, limit, offset: target }));
        control.rel = rel;
        navigation.append(control);
      }
    }
    toolbar.append(navigation);
  }
  container.replaceChildren(toolbar);
  if (path === "search/" && response.filters.length) {
    const labels = response.filters.map(criterion => {
      const [field, ...rest] = criterion.split("=");
      const value = rest.join("=");
      const [label, choices] = manifest.filters[response.collection]?.[field] || [human(field), null];
      return `${label}: ${choices?.[value] || value}`;
    });
    const criteria = element("p", labels.join(" · ") + " · ", "measure-strip");
    criteria.append(link("Open Filtered Collection", local("collection/", { kind: response.collection, where: response.filters })));
    container.append(criteria);
  }
  container.append(groupedResults(response.results, manifest, isTable, response.filters, { ...options, limit }));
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

function filterForm(kind, title, definition, { query, where, sort, order, limit }, defaults = []) {
  const form = element("form", null, "filter-form");
  form.action = local("collection/");
  form.setAttribute("role", "search");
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
      if (input.type === "search") input.placeholder = "Name or keyword";
    }
    input.value = value || "";
    group.append(label, input);
    form.append(group);
  }
  const used = new Set();
  hidden("kind", kind);
  hidden("limit", limit);
  if (sort) {
    hidden("sort", sort);
    hidden("order", order);
  }
  control("filter-query", `Search ${title}`, "q", query);
  for (const [field, [title, choices]] of Object.entries(definition)) {
    const match = where.findIndex(value => value.startsWith(`${field}=`));
    if (match >= 0) used.add(match);
    control(field, title, `filter.${field}`, match >= 0 ? where[match].slice(field.length + 1) : "", choices);
  }
  for (const [index, filter] of where.entries()) if (!used.has(index)) hidden("where", filter);
  form.append(element("button", "Search"));
  const clear = link("Clear", local("collection/", { kind, where: defaults }));
  clear.className = "clear-filter";
  clear.hidden = !(query || sort || where.some(value => !defaults.includes(value)));
  form.append(clear);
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
  const [manifest, response] = await Promise.all([collection.manifest(), collection.search(query, { kind, limit, offset, reader: true })]);
  showResults(area, response, manifest, "search/", { q: query, kind });
}

function collectionState(parameters, manifest, kind) {
  const query = (parameters.get("q") || "").trim();
  const where = parameters.get("kind") === "workflows" ? [] : parameters.getAll("where");
  for (const [name, value] of parameters) {
    if (parameters.get("kind") !== "workflows" && name.startsWith("filter.") && value.trim()) where.push(`${name.slice(7)}=${value.trim()}`);
  }
  const defaultFilter = manifest.browse_defaults?.[kind] || (kind === "events" ? manifest.event_filter : null);
  if (defaultFilter && !where.some(value => value.startsWith(defaultFilter.split("=", 1)[0] + "="))) where.push(defaultFilter);
  const table = tableView(manifest, kind, where);
  const defaults = manifest.browse_default_sorts;
  const [defaultSort, defaultOrder] = defaults?.[table?.name] || defaults?.[kind] || ["", "asc"];
  const requestedSort = parameters.get("sort") || defaultSort;
  const sort = table && ["title", ...table.definition[1].map(([label]) => columnKey(label))].includes(requestedSort) ? requestedSort : "";
  const order = (parameters.get("order") || defaultOrder) === "desc" ? "desc" : "asc";
  const limit = number("limit", manifest.browse_page_sizes?.[kind] || 30, 1, 100, parameters);
  const offset = number("offset", 0, 0, 5_000_000, parameters);
  return { query, where, sort, order, limit, offset };
}

function petNavigation(where) {
  const guide = element("details", null, "catalog-guide");
  const next = element("p");
  next.append(link("Read the complete Pet Guide", local("entry/", { kind: "guides", id: "guide:pets" })));
  guide.append(element("summary", "Pet Guide"), element("p", "Summon a companion from its item or equip a pet in your weapon slot. The two lists show how to get each pet and its documented requirements."), next);
  const nav = element("nav", null, "catalog-tabs");
  nav.setAttribute("aria-label", "Pet types");
  const type = where.find(value => value.startsWith("pet_types=")) || "";
  for (const [label, filter] of [["All Pets", ""], ["Summonable Pets", "pet_types=summonable"], ["Equippable Pets", "pet_types=equippable"]]) {
    const tab = link(label, local("collection/", { kind: "pets", where: filter }));
    if (type === filter) tab.setAttribute("aria-current", "page");
    nav.append(tab);
  }
  main.append(guide, nav);
}

async function collectionPage() {
  const requestedKind = params.get("kind");
  const kind = requestedKind === "workflows" ? "guides" : requestedKind;
  if (!kind) return;
  const manifest = await collection.manifest();
  await collection.collectionInfo(kind);
  const state = collectionState(params, manifest, kind);
  const { query, where } = state;
  const sprites = kind === "archive-sources" && where.includes(manifest.sprite_filter);
  const title = kind === "research" && isOpenQuestions(where) ? "Open Questions"
    : kind === "research" && where.includes("kind=task") ? "Task Queue" : sprites ? "Game Sprites"
    : kind === "items" && where.includes("inventory_kind=unresolved") ? itemReportLabel(where)
    : kind === "timeline" ? timelineLabel(where) : collectionLabel(manifest, kind);
  setHeader(title, "", [["Index", local("collection/")]]);
  if (kind === "pets") petNavigation(where);
  if (kind === "timeline") {
    const nav = element("nav", null, "catalog-tabs");
    nav.setAttribute("aria-label", "History timeline");
    for (const [label, key] of [["Official Posts", "official"], ["Community Records", "community"]]) {
      const tab = link(label, local("collection/", { kind, where: `timeline_type=${key}` }));
      if (label === title) tab.setAttribute("aria-current", "page");
      nav.append(tab);
    }
    main.append(nav);
  }
  if (kind === "quests") {
    const links = element("ul", null, "related-inline");
    for (const [stage, label] of [["", "All Quests"], ...Object.entries(manifest.quest_stages || {})]) {
      const item = element("li");
      item.append(link(label, local("collection/", { kind, q: query, where: stage ? `stage=${stage}` : [] })));
      links.append(item);
    }
    main.append(links);
  }
  const defaults = where.filter(value => [manifest.sprite_filter, manifest.event_filter, manifest.browse_defaults?.[kind],
    "kind=question", "status=open", "kind=task"].includes(value)
    || /^(stage|pet_types|timeline_type)=/.test(value));
  const filters = sprites ? manifest.sprite_filters : kind === "pets" ? {} : manifest.filters[kind];
  const form = filterForm(kind, title, filters || {}, state, defaults);
  main.append(form);
  const area = resultArea();
  async function render(state, target) {
    const response = await collection.list(kind, { ...state, reader: true });
    showResults(target, response, manifest, "collection/", { kind, q: state.query, where: state.where,
      sort: state.sort, order: state.sort ? state.order : "" });
  }
  await render(state, area);
  if (manifest.tables?.[kind]) {
    liveCatalog(form, area, async url => {
      const content = document.createDocumentFragment();
      await render(collectionState(url.searchParams, manifest, kind), content);
      return content;
    });
    const input = form.elements.namedItem("q");
    if (input.value.trim() !== state.query) input.dispatchEvent(new Event("input"));
  }
}

function savedSource(row) {
  const copy = row.data.saved_copy;
  if (!copy || (copy.kind === "image" && row.illustration)) return null;
  const section = element("section", null, "archive-copy");
  if (copy.kind === "text") {
    const details = element("details", null, "disclosure");
    details.append(element("summary", "Read Saved Source Text"));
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
    section.append(element("h2", "Saved Source"));
    if (copy.kind === "image") {
      const image = element("img");
      Object.assign(image, { src: copy.url, alt: row.title, loading: "lazy", decoding: "async" });
      section.append(image);
    } else if (copy.kind === "audio") {
      const audio = element("audio");
      Object.assign(audio, { src: copy.url, controls: true, preload: "none" });
      section.append(audio);
    }
    section.append(link("Open Saved File", copy.url));
  }
  return section;
}

async function entryPage() {
  const kind = params.get("kind");
  const id = params.get("id");
  if (!kind || !id) throw new Error("Choose an entry from the collection index.");
  const manifest = await collection.manifest();
  const row = await collection.get(kind, id);
  if (!row) throw new Error("This entry is unavailable.");
  const crumbs = [[collectionLabel(manifest, kind), local("collection/", { kind })]];
  const article = element("article", null, "article");
  if (params.get("format") === "json") {
    setHeader(`${readerTitle(row)} · Structured record`, "", crumbs);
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
    const date = [row.data.date, row.data.date_end].filter(Boolean).map(formatDate).join(" – ");
    const intro = kind === "timeline" ? [date || "Date unlisted", row.data.author, row.data.category].filter(Boolean).join(" · ")
      : ["workflows", "library-works"].includes(kind) ? "" : row.summary || row.data.definition;
    setHeader(readerTitle(row), readerText(row, intro), crumbs, kind === "guides");
    if (kind === "guides") article.dataset.pageFindContent = "";
    // The builder writes this fragment with the same HTML-escaping renderer as the local website.
    article.innerHTML = await collection.article(kind, id);
    const source = savedSource(row);
    if (source) article.prepend(source);
    if (kind === "timeline" && row.data.post_archive_id) {
      const posted = await collection.readSource(row.data.post_archive_id);
      if (posted) {
        const archive = element("section", null, "published-post");
        archive.append(element("h2", "Saved Post"), element("pre", posted));
        article.prepend(archive);
      }
    }
  }
  main.append(article);
  setSpriteFrames(article);
  enablePageFind(main);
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
