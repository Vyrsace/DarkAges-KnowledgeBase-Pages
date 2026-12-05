import { Collection, columnKey, tableSortKey, tableView } from "./collection.js";
import { enablePageFind, liveCatalog, setSpriteFrame, setSpriteFrames, updateCatalogScrollHints } from "./reader.js";

const collection = new Collection();
const base = new URL("./", import.meta.url);
const params = new URLSearchParams(location.search);
const [route, subsection] = location.pathname.slice(base.pathname.length).split("/", 2);
const main = document.querySelector("main");
const editorialKinds = new Set(["guides", "workflows", "research", "findings"]);
const spriteKinds = new Set(["npcs", "monsters", "items", "equipment", "weapons", "armor", "accessories", "trinkets", "pets", "quests", "spells", "skills"]);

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

function itemReportLabel(where) {
  if (where.includes("catalog_review=drop-report-only")) return "Unmatched Drop Reports";
  return where.includes("catalog_review=market-only") ? "Market Names to Check" : "Item Reports";
}

function readerFilterView(kind, where, manifest) {
  const views = manifest.reader_filter_views?.[kind] || {};
  const filter = where.find(value => Object.hasOwn(views, value));
  return filter ? { filter, ...views[filter] } : null;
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

function resultName(row, placeholder = false, title = readerTitle(row)) {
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
    box.setAttribute("aria-label", ["spells", "skills"].includes(row.kind) ? "Icon unavailable" : "Sprite unavailable");
    name.append(box);
  }
  name.append(link(title, row.canonical_url || row.url));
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

function optionsCell(values, title) {
  if (!values.length) return compactCell("");
  if (values.length === 1) return document.createTextNode(String(values[0]));
  const details = element("details", null, "cell-options");
  const summary = element("summary", "Multiple");
  summary.setAttribute("aria-label", `Multiple ways to get ${title}`);
  const options = element("ul");
  options.setAttribute("role", "list");
  options.append(...values.map(value => element("li", String(value))));
  details.append(summary, options);
  return details;
}

function legendLine(text, display, identity) {
  const badge = link(text, local("entry/", { kind: "legend-marks", id: identity }));
  badge.className = "legend-line";
  badge.dataset.color = (display.sample_color || display.color || "white").toLowerCase();
  return badge;
}

function legendRewards(marks) {
  if (!marks?.length) return compactCell("");
  if (marks.length === 1) {
    const [mark] = marks;
    return legendLine(mark.text, mark.display, mark.id);
  }
  const details = element("details", null, "cell-options legend-options");
  const list = element("ul", null, "legend-rewards");
  list.setAttribute("role", "list");
  for (const mark of marks) {
    const item = element("li");
    item.append(legendLine(mark.text, mark.display, mark.id));
    list.append(item);
  }
  details.append(element("summary", "Multiple"), list);
  return details;
}

function makeTable(kind, rows, manifest, where, options, caption) {
  const view = tableView(manifest, kind, where);
  const [first, definitions] = view.definition;
  const columns = [["title", first], ...definitions.map(([label, ...fields]) => [columnKey(label), label, ...fields])];
  if (view.name === "questions" || view.name === "timeline") columns.unshift(columns.splice(1, 1)[0]);
  const defaultTitle = view.name === "sprites" ? "Sprites" : view.name === "questions" && isOpenQuestions(where) ? "Open Questions"
    : view.name === "tasks" ? "Task Queue" : view.name === "item-reports" ? itemReportLabel(where)
    : collectionLabel(manifest, kind);
  const title = caption || readerFilterView(kind, where, manifest)?.title || defaultTitle;
  const nameField = manifest.table_name_fields?.[view.name];
  const container = element("div", null, "table-wrap");
  container.tabIndex = 0;
  container.setAttribute("role", "region");
  container.setAttribute("aria-label", `${title} table`);
  const table = element("table", null, "catalog-table");
  table.dataset.collection = kind;
  table.dataset.tableView = view.name;
  const head = table.createTHead();
  const headers = head.insertRow();
  for (const [key, label, , style] of columns) {
    const cell = element("th");
    cell.scope = "col";
    if (options && style !== "audio") {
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
  const body = table.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const [key, , fields, style] of columns) {
      if (key === "title") {
        const heading = element("th");
        heading.scope = "row";
        const name = nameField ? columnValues(row, nameField)[0] : undefined;
        heading.append(kind === "legend-marks" ? legendLine(name || readerTitle(row), row.data.display || {}, row.id)
          : resultName(row, spriteKinds.has(kind), name));
        tr.append(heading);
      } else if (style === "audio") {
        const cell = tr.insertCell();
        if (row.data.playback?.file) {
          const player = element("audio", null, "table-player");
          Object.assign(player, { controls: true, preload: "none", src: row.data.playback.file });
          player.setAttribute("aria-label", row.title);
          cell.append(player);
        } else cell.textContent = "—";
      } else if (style === "legend") {
        tr.insertCell().append(legendRewards(row.data.legend_marks));
      } else if (style === "list") {
        tr.insertCell().append(optionsCell(columnValues(row, fields), readerTitle(row)));
      } else tr.insertCell().append(compactCell(tableValue(row, fields, style, manifest.reader_values || {})));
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

function resultToolbar(response, path, options, count, anchor = "") {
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
        const control = link(label, local(path, { ...options, limit, offset: target }) + anchor);
        control.rel = rel;
        navigation.append(control);
      }
    }
    toolbar.append(navigation);
  }
  return toolbar;
}

function showResults(container, response, manifest, path, options) {
  const total = response.total.toLocaleString("en-US");
  const isTable = path === "collection/";
  const count = isTable && response.results.length
    ? `Showing ${(response.offset + 1).toLocaleString("en-US")}–${(response.offset + response.results.length).toLocaleString("en-US")} of ${total}`
    : `${total} matching entries`;
  container.replaceChildren(resultToolbar(response, path, options, count));
  if (response.variant) {
    const answer = element("section", null, "answer-panel");
    answer.append(element("h2", response.variant.name), element("p", response.variant.outcome));
    container.append(answer);
  }
  if (response.intent === "playable_music") {
    container.append(link("Open the Music Catalog", local("collection/", { kind: "library-works", where: "categories=Music" })));
  }
  if (path === "search/" && response.filters.length && !response.intent) {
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
  container.append(groupedResults(response.results, manifest, isTable, response.filters, { ...options, limit: response.limit }));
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

function filterForm(kind, title, definition, { query, where, sort, order, customSort, limit }, defaults = []) {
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
  if (customSort) {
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
  clear.hidden = !(query || customSort || where.some(value => !defaults.includes(value)));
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
  const [manifest, response] = await Promise.all([collection.manifest(), collection.search(query, { kind, limit, offset, reader: true, audience: "player" })]);
  showResults(area, response, manifest, "search/", { q: query, kind });
}

async function evidencePage() {
  const kind = params.get("kind");
  const id = params.get("id");
  if (kind || id) {
    const crumbs = [["Research Desk", local("research/")], ["Evidence", local("research/evidence/")]];
    setHeader("Evidence", "", crumbs);
    const row = kind && id ? await collection.get(kind, id) : null;
    if (!row) throw new Error("This evidence entry is unavailable.");
    const title = readerTitle(row);
    const body = await collection.evidence(kind, id);
    setHeader(`Evidence for ${title}`, "", crumbs);
    const article = element("article", null, "article");
    const back = element("p");
    back.append(link(`Back to ${title}`, row.url + (body ? "#evidence" : "")));
    article.append(back);
    const details = element("div");
    // Evidence fragments use the same escaping and link handling as the local reader.
    if (body) details.innerHTML = body;
    else details.append(element("p", "No evidence is listed for this entry."));
    article.append(details);
    main.append(article);
    return;
  }

  const query = (params.get("q") || "").trim();
  if (!query) return;
  if (query.length > 400) throw new Error("Search terms must be 400 characters or fewer.");
  main.querySelector("input[name=q]").value = query;
  const area = main.querySelector("[data-evidence-results]");
  const loading = element("p", "Loading results…");
  loading.setAttribute("role", "status");
  area.append(loading);
  const limit = number("limit", 20, 1, 100);
  const offset = number("offset", 0, 0, 5_000_000);
  const [manifest, result] = await Promise.all([collection.manifest(), collection.search(query, { limit, offset, reader: true })]);
  area.replaceChildren(resultToolbar(result, "research/evidence/", { q: query }, `${result.total.toLocaleString("en-US")} results`));
  if (!result.results.length) {
    area.append(element("p", "No entries match. Try a shorter title or phrase."));
    return;
  }
  const wrap = element("div", null, "table-wrap");
  wrap.tabIndex = 0;
  wrap.setAttribute("role", "region");
  wrap.setAttribute("aria-label", "Evidence search results");
  const table = element("table", null, "catalog-table");
  const headings = table.createTHead().insertRow();
  for (const name of ["Entry", "Collection", "Evidence"]) {
    const header = element("th", name);
    header.scope = "col";
    headings.append(header);
  }
  const rows = table.createTBody();
  for (const row of result.results) {
    const title = readerTitle(row);
    const tr = rows.insertRow();
    const item = element("th");
    item.scope = "row";
    item.append(link(title, row.canonical_url || row.url));
    tr.append(item);
    tr.insertCell().textContent = collectionLabel(manifest, row.kind);
    const action = tr.insertCell();
    if (row.evidence_url) {
      const control = link("Evidence", row.evidence_url);
      control.setAttribute("aria-label", `Evidence for ${title}`);
      action.append(control);
    } else action.textContent = "—";
  }
  wrap.append(table);
  area.append(wrap);
}

function collectionState(parameters, manifest, kind) {
  const query = (parameters.get("q") || "").trim();
  const where = parameters.get("kind") === "workflows" ? [] : parameters.getAll("where");
  for (const [name, value] of parameters) {
    if (parameters.get("kind") !== "workflows" && name.startsWith("filter.") && value.trim()) where.push(`${name.slice(7)}=${value.trim()}`);
  }
  const defaultFilter = manifest.browse_defaults?.[kind] || (kind === "events" ? manifest.event_filter : null);
  if (defaultFilter && !where.some(value => value.startsWith(defaultFilter.split("=", 1)[0] + "="))) where.push(defaultFilter);
  if (kind === "library-works" && !where.includes("reader_available=true")) where.push("reader_available=true");
  const table = tableView(manifest, kind, where);
  const defaults = manifest.browse_default_sorts;
  const [defaultSort, defaultOrder] = defaults?.[table?.name] || defaults?.[kind] || ["", "asc"];
  const requestedSort = tableSortKey(manifest, kind, parameters.get("sort") || defaultSort);
  const sort = table && ["title", ...table.definition[1].map(([label]) => columnKey(label))].includes(requestedSort) ? requestedSort : "";
  const order = (parameters.get("order") || defaultOrder) === "desc" ? "desc" : "asc";
  const customSort = Boolean(sort && (sort !== defaultSort || order !== defaultOrder));
  const limit = number("limit", manifest.browse_page_sizes?.[kind] || 30, 1, 100, parameters);
  const offset = number("offset", 0, 0, 5_000_000, parameters);
  return { query, where, sort, order, customSort, limit, offset, pageGroup: parameters.get("page_group") || "pre-master" };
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

function filterNavigation(kind, { query, where, sort, order, limit }, { field, choices, marker, label, reset = [] }) {
  const nav = element("nav", null, "catalog-tabs ability-tabs");
  nav.dataset[marker] = "";
  nav.setAttribute("aria-label", label);
  const prefix = field + "=";
  const selected = (where.find(value => value.startsWith(prefix)) || "").toLowerCase();
  const shared = where.filter(value => ![prefix, ...reset].some(item => value.startsWith(item)));
  for (const [value, caption] of [["", "All"], ...choices]) {
    const condition = value ? prefix + value : "";
    const filters = condition ? [...shared, condition] : shared;
    const tab = link(caption, local("collection/", { kind, q: query, where: filters, sort, order: sort ? order : "", limit }));
    if (selected === condition.toLowerCase()) tab.setAttribute("aria-current", "page");
    nav.append(tab);
  }
  main.append(nav);
}

async function renderQuestTables(state, manifest, target) {
  const { groups, group_field: groupField } = manifest.quest_catalog;
  const options = { kind: "quests", where: state.where, q: state.query, sort: state.sort,
    order: state.sort ? state.order : "", limit: state.limit };
  const results = await Promise.all(groups.map(([group]) => collection.list("quests", {
    ...state, where: [...state.where, `${groupField}=${group}`],
    offset: state.pageGroup === group ? state.offset : 0, reader: true,
  })));
  const sections = [];
  const navigation = element("nav", null, "quest-jump");
  navigation.setAttribute("aria-label", "Quest progression");
  const formatCount = value => value.toLocaleString("en-US");
  for (const [index, [group, title]] of groups.entries()) {
    const result = results[index];
    if (!result.results.length) continue;
    const caption = `${title} Quests`;
    const section = element("section", null, "quest-group");
    section.id = `quests-${group}`;
    const destination = element("a", title);
    destination.href = `#${section.id}`;
    navigation.append(destination);
    const heading = element("h2", caption);
    heading.id = `${section.id}-heading`;
    section.setAttribute("aria-labelledby", heading.id);
    const count = `Showing ${formatCount(result.offset + 1)}–${formatCount(result.offset + result.results.length)} of ${formatCount(result.total)}`;
    section.append(heading,
      resultToolbar(result, "collection/", { ...options, page_group: group }, count, `#${section.id}`),
      makeTable("quests", result.results, manifest, state.where, options, caption));
    sections.push(section);
  }
  if (sections.length > 1) sections.unshift(navigation);
  target.replaceChildren(...(sections.length ? sections : [element("p", "No entries match. Try a shorter phrase or change the filters.")]));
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
  const preset = readerFilterView(kind, where, manifest);
  const defaultTitle = kind === "research" && isOpenQuestions(where) ? "Open Questions"
    : kind === "research" && where.includes("kind=task") ? "Task Queue" : sprites ? "Sprites"
    : kind === "items" && where.includes("inventory_kind=unresolved") ? itemReportLabel(where)
    : collectionLabel(manifest, kind);
  const title = preset?.title || defaultTitle;
  const view = tableView(manifest, kind, where)?.name || kind;
  const abilityTabs = manifest.ability_tabs;
  const abilityView = abilityTabs?.collections.includes(kind);
  const questView = kind === "quests" && manifest.quest_catalog;
  const legendView = kind === "legend-marks" && manifest.legend_catalog;
  const section = preset?.section || (kind === "library-works" ? "library" : manifest.community_collections?.includes(kind) ? "community" : null);
  const crumbs = questView ? [["Play DarkAges", local("play/")]] : abilityView || legendView ? [["Explore", local("world/")]]
    : kind === "timeline" ? [["History", local("history/")]]
    : section ? [[human(section), local(section + "/")]] : [["Index", local("collection/")]];
  setHeader(title, preset?.intro || manifest.reader_intros?.[view] || "", crumbs);
  if (kind === "pets") petNavigation(where);
  if (abilityView || questView) {
    const { field, paths } = questView || abilityTabs;
    const label = `${kind === "quests" ? "Quest" : kind === "spells" ? "Spell" : "Skill"} classes`;
    filterNavigation(kind, state, { field, choices: paths.map(path => [path, path]), marker: questView ? "questTabs" : "abilityTabs", label });
  }
  if (legendView) {
    filterNavigation(kind, state, { field: legendView.field, choices: legendView.categories, marker: "legendTabs",
      label: "Legend mark categories", reset: ["subcategory="] });
  }
  const related = [...(manifest.reader_links?.[kind] || []), ...(preset?.links || [])];
  if (related.length) {
    const links = element("ul", null, "related-inline");
    for (const [label, target, filters] of related) {
      const item = element("li");
      item.append(link(label, local("collection/", filters ? { kind: target, where: filters } : { kind: target })));
      links.append(item);
    }
    main.append(links);
  }
  if (kind === "timeline") {
    const nav = element("nav", null, "catalog-tabs");
    nav.setAttribute("aria-label", "History timeline");
    for (const [label, key] of [["Official Posts", "official"], ["Community Records", "community"]]) {
      const tab = link(label, local("collection/", { kind, where: `timeline_type=${key}` }));
      if (where.includes(`timeline_type=${key}`)) tab.setAttribute("aria-current", "page");
      nav.append(tab);
    }
    main.append(nav);
  }
  const defaults = where.filter(value => [manifest.sprite_filter, manifest.event_filter, manifest.browse_defaults?.[kind],
    "kind=question", "status=open", "kind=task", "reader_available=true"].includes(value)
    || value === preset?.filter || /^(stage|pet_types|timeline_type|categories)=/.test(value)
    || (abilityView && value.startsWith(abilityTabs.field + "="))
    || (questView && value.startsWith(questView.field + "="))
    || (legendView && value.startsWith(legendView.field + "=")));
  const hideFilters = kind === "pets" || (legendView && !where.includes(`${legendView.field}=${legendView.class_category}`));
  const filters = sprites ? manifest.sprite_filters : hideFilters ? {} : manifest.filters[kind];
  const form = filterForm(kind, title, filters || {}, state, defaults);
  main.append(form);
  const area = resultArea();
  async function render(state, target) {
    if (questView) return renderQuestTables(state, manifest, target);
    const response = await collection.list(kind, { ...state, reader: true });
    showResults(target, response, manifest, "collection/", { kind, q: state.query, where: state.where,
      sort: state.sort, order: state.sort ? state.order : "" });
  }
  await render(state, area);
  updateCatalogScrollHints(area);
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
    } else if (copy.kind === "video") {
      const video = element("video", null, "work-film");
      Object.assign(video, { src: copy.url, controls: true, preload: "none" });
      section.append(video);
    }
    section.append(link("Open Saved File", copy.url));
  }
  return section;
}

function readingBlocks(blocks) {
  const body = element("div", null, "work-text");
  for (const block of blocks) {
    if (block.kind === "text") body.append(element("p", block.text));
    else if (block.kind === "link") {
      const paragraph = element("p", null, "map-reference");
      paragraph.append(link(block.label, block.file || block.url));
      if (block.availability === "reference_only") paragraph.append(" · Original unavailable");
      body.append(paragraph);
    }
    else if (block.kind === "image") {
      const picture = element("img", null, "work-image");
      Object.assign(picture, { src: block.file, alt: block.alt, decoding: "async" });
      body.append(picture);
    }
  }
  return body;
}

async function workReader(row) {
  const editions = row.data.reading_editions;
  if (!editions?.length) return null;
  const editionNumber = Math.min(number("edition", 1, 1, 10_000), editions.length);
  const edition = editions[editionNumber - 1];
  const pageNumber = Math.min(number("page", 1, 1, 10_000), edition.pages.length);
  const current = edition.pages[pageNumber - 1];
  const section = element("section", null, "work-reader");
  section.id = "read-work";
  section.setAttribute("aria-label", "Saved work");
  if (edition.missing_components?.length) {
    section.append(element("p", "Partial edition. Missing components: " + edition.missing_components.join(", ") + ".", "source-locator"));
    if (edition.publisher_url) section.append(link("Open the publisher’s edition", edition.publisher_url));
  }
  const address = (edition, page = 1) => local("entry/", { kind: row.kind, id: row.id, edition, page }) + "#read-work";
  if (editions.length > 1) {
    const chooser = element("nav", null, "work-editions");
    chooser.setAttribute("aria-label", "Editions");
    chooser.append(element("span", "Editions"));
    editions.forEach((option, index) => {
      const tab = link(option.label, address(index + 1));
      if (index + 1 === editionNumber) tab.setAttribute("aria-current", "page");
      chooser.append(tab);
    });
    section.append(chooser);
  }
  if (edition.pages.length > 1) {
    const pagination = element("nav", null, "work-pagination");
    pagination.setAttribute("aria-label", "Pages");
    const controls = element("div");
    if (pageNumber > 1) controls.append(link("Previous Page", address(editionNumber, pageNumber - 1)));
    if (pageNumber < edition.pages.length) controls.append(link("Next Page", address(editionNumber, pageNumber + 1)));
    pagination.append(element("span", `Page ${pageNumber} of ${edition.pages.length}`), controls);
    section.append(pagination);
  }
  if (current.kind === "text") {
    if (current.rendered_html) {
      const body = element("div", null, "work-text work-markdown");
      body.innerHTML = current.rendered_html;
      section.append(body);
      return section;
    }
    try {
      let blocks = current.blocks;
      if (!blocks?.length) {
        const saved = await collection.readSource(current.source_id);
        if (!saved) throw new Error("This edition is unavailable.");
        blocks = saved.trim().split(/\n\s*\n/).map(text => ({ kind: "text", text }));
      }
      section.append(readingBlocks(blocks));
    } catch (error) {
      const status = element("p", error.message);
      status.setAttribute("role", "status");
      section.append(status);
    }
  } else if (current.kind === "audio") {
    const player = element("audio", null, "work-player");
    Object.assign(player, { src: current.file, controls: true, preload: "none" });
    player.setAttribute("aria-label", row.title);
    section.append(player);
    if (current.rendered_midi) {
      const note = element("p", "Audio rendered from the archived MIDI score. ", "group-intro");
      if (current.midi_file) note.append(link("Download the MIDI Score", current.midi_file));
      section.append(note);
    }
  } else if (current.kind === "video") {
    const player = element("video", null, "work-film");
    Object.assign(player, { src: current.file, controls: true, preload: "none" });
    player.setAttribute("aria-label", row.title);
    section.append(player);
  } else if (current.kind === "image") {
    const original = link("", current.file);
    const picture = element("img", null, "work-image");
    const preview = row.illustration?.source_id === current.source_id ? row.illustration.image : current.file;
    Object.assign(picture, { src: preview, alt: row.title, decoding: "async" });
    original.append(picture);
    section.append(original);
  } else if (current.kind === "document") {
    const frame = element("iframe", null, "work-document");
    Object.assign(frame, { title: row.title, src: current.file, loading: "lazy" });
    const direct = element("p");
    direct.append(link("Open PDF", current.file));
    section.append(frame, direct);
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
  const roleView = kind === "player-roles" ? readerFilterView(kind, [`community_group=${row.data.community_group}`], manifest) : null;
  const crumbs = [[roleView?.title || collectionLabel(manifest, kind),
    local("collection/", roleView ? { kind, where: roleView.filter } : { kind })]];
  if (manifest.community_collections?.includes(kind)) crumbs.unshift(["Community", local("community/")]);
  if (manifest.ability_tabs?.collections.includes(kind) || kind === "legend-marks") crumbs.unshift(["Explore", local("world/")]);
  if (kind === "quests") crumbs.unshift(["Play DarkAges", local("play/")]);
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
    if (kind === "library-works") {
      const reading = await workReader(row);
      if (reading) article.prepend(reading);
    }
    const source = savedSource(row);
    if (source) article.prepend(source);
    if (kind === "timeline" && row.data.post_archive_id) {
      const posted = await collection.readSource(row.data.post_archive_id);
      if (posted) {
        const archive = element("section", null, "published-post");
        archive.append(element("h2", "Saved Post"), row.data.post_blocks?.length ? readingBlocks(row.data.post_blocks) : element("pre", posted));
        article.prepend(archive);
      }
    }
  }
  main.append(article);
  setSpriteFrames(article);
  enablePageFind(main);
  if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
}

const render = route === "research" && subsection === "evidence" ? evidencePage
  : { search: searchPage, collection: collectionPage, entry: entryPage }[route];
if (render) render().catch(error => {
  const status = element("p", error.message, "measure-strip");
  status.setAttribute("role", "alert");
  status.append(" ", link("Browse the reading index", local("read/")));
  const pending = main.querySelector('[role="status"]');
  if (pending) pending.replaceWith(status);
  else main.append(status);
});
