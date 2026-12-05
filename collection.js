/** Read and query the versioned collection published as static files. */
const dataRoot = new URL("./data/v1/", import.meta.url);
const activeResearch = new Set(["open", "ready", "waiting", "triage"]);

function normalized(value) {
  return String(value).normalize("NFKC").replaceAll("’", "'").toLowerCase()
    .replaceAll("ß", "ss").replaceAll("ς", "σ").trim().replace(/\s+/gu, " ");
}

function phrase(value) {
  return (normalized(value).replace(/\bdarkages\b/g, "dark ages").match(/[\p{L}\p{N}]+/gu) || []).join(" ");
}

export function tableView(manifest, kind, where) {
  for (const [name, [owner, conditions, definition]] of Object.entries(manifest.table_variants || {})) {
    if (kind === owner && conditions.every(filter => where.includes(filter))) return { name, definition };
  }
  if (kind === "archive-sources" && where.includes(manifest.sprite_filter)) return { name: "sprites", definition: manifest.sprite_table };
  return manifest.tables?.[kind] ? { name: kind, definition: manifest.tables[kind] } : null;
}

export function columnKey(label) {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function tableSortKey(manifest, kind, key) {
  return kind === "player-roles" && key === "player" && manifest.table_name_fields?.[kind] ? "title" : key;
}

function tableOffsets(index, query, sort, order) {
  const ranking = Object.hasOwn(index.sort, sort) ? index.sort[sort] : null;
  const positions = ranking ? ranking[0] : index.search.map((_, position) => position);
  const sorted = ranking && order === "desc" ? [...positions.slice(0, ranking[1]).reverse(), ...positions.slice(ranking[1])] : positions;
  const terms = [...new Set(phrase(query).split(" ").filter(Boolean))].map(word => new RegExp(`(?:^| )${word}`, "u"));
  return sorted.filter(position => terms.every(term => term.test(index.search[position])));
}

function bucketFor(value, buckets) {
  let hash = 2166136261;
  for (const char of value) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return ((hash >>> 0) % buckets).toString(16).padStart(2, "0");
}

function readValues(value, fields) {
  if (Array.isArray(value)) return value.flatMap(item => readValues(item, fields));
  if (value == null) return [];
  if (!fields.length) return [value];
  const [key, ...remaining] = fields;
  return typeof value === "object" && Object.hasOwn(value, key) ? readValues(value[key], remaining) : [];
}

function parseFilter(expression) {
  const position = expression.indexOf("=");
  if (position < 1 || position === expression.length - 1) throw new Error("Use field=value for each filter.");
  return [expression.slice(0, position).trim(), normalized(expression.slice(position + 1))];
}

function sameReportGroups(expressions) {
  const groups = new Map();
  for (const expression of expressions) {
    const [path, value] = parseFilter(expression);
    const parts = path.split(".");
    if (parts.length < 2 || parts.some(part => !part)) throw new Error("Use a report path and field.");
    const field = parts.pop();
    const parent = parts.join(".");
    if (!groups.has(parent)) groups.set(parent, []);
    groups.get(parent).push([field, value]);
  }
  return groups;
}

function matchesReports(fields, groups) {
  return [...groups].every(([path, predicates]) =>
    readValues(fields, path.split(".")).some(report => report && typeof report === "object" &&
      predicates.every(([key, expected]) => readValues(report, [key]).some(value => normalized(value) === expected))));
}

function optionBounds(query, where, limit, offset) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) {
    throw new Error("Limit must be 1–100 and offset must be zero or higher.");
  }
  if (query.length > 400 || where.length > 12 || where.some(expression => expression.length > 200)) {
    throw new Error("Use a query of up to 400 characters and up to twelve short filters.");
  }
}

export class Collection {
  constructor(root = dataRoot) {
    this.root = new URL(root, import.meta.url);
    this.cache = new Map();
  }

  load(path) {
    if (!this.cache.has(path)) {
      const request = fetch(new URL(path, this.root)).then(async response => {
        if (!response.ok) throw new Error("A collection file could not be loaded.");
        if (!path.endsWith(".gz")) return response.json();
        const bytes = new Uint8Array(await response.arrayBuffer());
        // Some static servers set Content-Encoding on a gzip file, which fetch already decodes.
        if (bytes[0] !== 31 || bytes[1] !== 139) return new Response(bytes).json();
        const compressed = new ReadableStream({ start(controller) {
          controller.enqueue(bytes);
          controller.close();
        } });
        return new Response(compressed.pipeThrough(new DecompressionStream("gzip"))).json();
      }).catch(error => {
        this.cache.delete(path);
        throw error;
      });
      this.cache.set(path, request);
    }
    return this.cache.get(path);
  }

  manifest() { return this.load("manifest.json"); }
  async coverage({ audience } = {}) {
    if (!audience) return this.load("coverage.json");
    const { groups, contract } = await this.membership(audience);
    const manifest = await this.manifest();
    const collections = Object.fromEntries(Object.entries(groups).map(([kind, group]) =>
      [kind, { label: manifest.collections[kind].label, description: manifest.collections[kind].description, count: group.count }]));
    return { schema_version: 2, data_revision: contract.data_revision, audience, collections };
  }

  async membership(audience) {
    const contract = await this.load("../v2/manifest.json");
    if (!Object.hasOwn(contract.audiences, audience)) throw new Error("Choose player, application or curator for audience.");
    return { contract, groups: contract.audiences[audience] };
  }

  project(row, audience, contract) {
    if (!audience || audience === "curator") return row;
    const fields = contract.published_fields ? (contract.published_fields[row.kind] || []) : null;
    const data = Object.fromEntries(Object.entries(row.data).filter(([key]) =>
      fields ? fields.includes(key) : !contract.operation_fields.includes(key)));
    return { ...row, data, links: row.links.filter(link => link.kind !== "research"), open_questions: [] };
  }

  async collectionInfo(kind) {
    const manifest = await this.manifest();
    if (!Object.hasOwn(manifest.collections, kind)) throw new Error("Choose a collection from the index.");
    return manifest.collections[kind];
  }

  async lookupOffset(kind, identity) {
    await this.collectionInfo(kind);
    const identities = await this.load(`ids/${kind}.json.gz`);
    return identities.findIndex(id => String(id) === String(identity));
  }

  async chunkItem(folder, kind, offset) {
    const { chunk_size: size } = await this.manifest();
    const chunk = await this.load(`${folder}/${kind}/${Math.floor(offset / size)}.json.gz`);
    return chunk[offset % size];
  }

  async get(kind, identity, { audience } = {}) {
    const offset = await this.lookupOffset(kind, identity);
    if (offset < 0) return null;
    if (!audience) return this.chunkItem("records", kind, offset);
    const { groups, contract } = await this.membership(audience);
    const omitted = groups[kind].omit;
    if (omitted === "all" || omitted.includes(offset)) return null;
    return { ...this.project(await this.chunkItem("records", kind, offset), audience, contract),
      schema_version: 2, data_revision: contract.data_revision, audience };
  }

  async article(kind, identity) {
    const offset = await this.lookupOffset(kind, identity);
    return offset < 0 ? null : this.chunkItem("articles", kind, offset);
  }

  async evidence(kind, identity) {
    const offset = await this.lookupOffset(kind, identity);
    if (offset < 0 || !(await this.chunkItem("records", kind, offset)).evidence_url) return null;
    return this.chunkItem("evidence", kind, offset);
  }

  async readSource(identity) {
    const record = await this.get("archive-sources", identity);
    if (record?.data.saved_copy?.kind !== "text") return null;
    const offset = await this.lookupOffset("archive-sources", identity);
    return this.chunkItem("reading", "archive-sources", offset);
  }

  async rank(query, manifest, kind, requireAll = false) {
    const normalizedQuery = phrase(query);
    const stop = new Set(manifest.stop_words);
    const topical = normalizedQuery.replace(/\b(?:went|go|goes) through\b/g, "");
    const terms = [...new Set(topical.split(" ").filter(term => term && !stop.has(term)))].slice(0, 24);
    if (!normalizedQuery) return new Map();
    const exactTerms = new Set([`=${normalizedQuery}`]);
    if (terms.length) exactTerms.add(`=${terms.join(" ")}`);
    const keys = [...terms, ...exactTerms];
    const postings = await Promise.all(keys.map(async term => {
      const bucket = await this.load(`terms/${bucketFor(term, manifest.term_buckets)}.json.gz`);
      return Object.hasOwn(bucket, term) ? bucket[term] : [];
    }));
    const ranges = Object.entries(manifest.collections);
    const total = ranges.reduce((sum, [, group]) => sum + group.count, 0);
    const restricted = kind ? manifest.collections[kind] : null;
    const scores = new Map();
    function candidate(document) {
      if (restricted && (document < restricted.start || document >= restricted.start + restricted.count)) return null;
      if (!scores.has(document)) scores.set(document, { score: 0, matches: 0, alias: 0 });
      return scores.get(document);
    }
    for (let index = 0; index < keys.length; index++) {
      const exact = exactTerms.has(keys[index]);
      const rarity = Math.log(1 + total / Math.max(1, postings[index].length));
      for (const hit of postings[index]) {
        const document = Math.floor(hit / 128);
        const entry = candidate(document);
        if (!entry) continue;
        entry.score += exact ? (hit % 128) * 4 : (hit % 128) * rarity;
        if (!exact) entry.matches++;
      }
    }
    const aliases = await this.load("aliases.json.gz");
    for (const [wording, documents] of Object.entries(aliases)) {
      if (!` ${normalizedQuery} `.includes(` ${wording} `)) continue;
      const boost = 30 + Math.min(wording.split(" ").length * 15, 100);
      for (const document of documents) {
        const entry = candidate(document);
        if (entry) entry.alias = Math.max(entry.alias, boost);
      }
    }
    const glossary = /^(what is|what are|define|meaning of)\b/.test(normalizedQuery);
    const howTo = /\b(how (do|can)|where (can|do) i|walk me through)\b/.test(normalizedQuery);
    const source = /\b(where can i read|what sources|which sources|where was .* published)\b/.test(normalizedQuery);
    for (const [document, entry] of scores) {
      if (requireAll && entry.matches < terms.length) {
        scores.delete(document);
        continue;
      }
      const [group, range] = ranges.find(([, span]) => document >= span.start && document < span.start + span.count);
      const intent = (glossary && group === "glossary") || (howTo && ["guides", "workflows"].includes(group))
        || (source && ["library-works", "sources", "archive-sources"].includes(group));
      entry.kind = group;
      entry.offset = document - range.start;
      entry.score += entry.alias + (entry.matches === terms.length && terms.length > 1 ? 22 : 0) + (intent ? 34 : 0);
    }
    return scores;
  }

  async indexedConditions(kind, conditions, manifest) {
    if (!conditions.length) return { matching: null, scan: [] };
    const indexed = new Set(manifest.collections[kind].indexed_filters);
    const index = await this.load(`filters/${kind}.json.gz`);
    let matching = null;
    const scan = [];
    for (const [field, value] of conditions) {
      if (!indexed.has(field)) {
        scan.push([field.split("."), value]);
        continue;
      }
      const terms = Object.hasOwn(index, field) ? index[field] : {};
      const postings = Object.hasOwn(terms, value) ? terms[value] : [];
      matching = new Set(matching === null ? postings : postings.filter(offset => matching.has(offset)));
    }
    return { matching, scan };
  }

  async resultSet(query, { kind, where = [], same = [], limit, offset, openOnly = false, reader = false, sort = "", order = "asc", readerSearch = false, audience }) {
    optionBounds(query, [...where, ...same], limit, offset);
    const manifest = await this.manifest();
    sort = tableSortKey(manifest, kind, sort);
    const info = kind ? await this.collectionInfo(kind) : null;
    const conditions = where.map(parseFilter);
    const groups = sameReportGroups(same);
    // Indexed component values can narrow the scan. Verify the conjunction on one original report.
    const prefilter = same.map(parseFilter).filter(([field]) => info?.indexed_filters.includes(field));
    let { matching, scan } = await this.indexedConditions(kind, [...conditions, ...prefilter], manifest);
    if (openOnly) {
      const statuses = (await this.load(`filters/${kind}.json.gz`)).status || {};
      const allowed = [...activeResearch].flatMap(status => statuses[status] || []);
      matching = new Set(matching === null ? allowed : allowed.filter(index => matching.has(index)));
    }
    let candidates;
    const table = reader && tableView(manifest, kind, where);
    const indexedTable = table && manifest.table_indexes?.includes(table.name);
    const sortedTable = indexedTable && sort && ["title", ...table.definition[1].map(column => columnKey(column[0]))].includes(sort);
    if (indexedTable && (query.trim() || sortedTable)) {
      const index = await this.load(`tables/${table.name}.json.gz`);
      candidates = tableOffsets(index, query, sortedTable ? sort : "", order).map(offset => ({ kind, offset }));
    } else if (query.trim()) {
      const ranks = await this.rank(query, manifest, kind, reader);
      candidates = [...ranks.values()].sort((a, b) => b.score - a.score || a.kind.localeCompare(b.kind) || a.offset - b.offset);
    } else if (info) {
      const indices = matching === null ? Array.from({ length: info.count }, (_, index) => index) : [...matching].sort((a, b) => a - b);
      candidates = indices.map(index => ({ kind, offset: index }));
    } else {
      candidates = [];
    }
    if (matching !== null) candidates = candidates.filter(entry => matching.has(entry.offset));
    if (readerSearch && candidates.some(entry => entry.kind === "items")) {
      const { inventory_kind: kinds } = await this.load("filters/items.json.gz");
      const listed = new Set(["inventory", "equipment", "weapon"].flatMap(kind => kinds?.[kind] || []));
      candidates = candidates.filter(entry => entry.kind !== "items" || listed.has(entry.offset));
    }
    const membership = audience ? await this.membership(audience) : null;
    if (membership) {
      const excluded = new Map();
      candidates = candidates.filter(entry => {
        const group = membership.groups[entry.kind];
        if (group.omit === "all" || (!kind && !group.discover)) return false;
        if (!excluded.has(entry.kind)) excluded.set(entry.kind, new Set(group.omit));
        return !excluded.get(entry.kind).has(entry.offset);
      });
    }
    if (scan.length || groups.size) {
      // Less common fields still work with the same exact-value semantics, reading the relevant chunks.
      const filtered = [];
      for (let start = 0; start < candidates.length; start += manifest.chunk_size * 4) {
        const batch = candidates.slice(start, start + manifest.chunk_size * 4);
        const rows = await Promise.all(batch.map(entry => this.chunkItem("records", entry.kind, entry.offset)));
        for (let index = 0; index < rows.length; index++) {
          const row = rows[index];
          const fields = { ...row.data, id: row.id, scope: row.scope, system: row.system, systems: row.systems,
            evidence_category: row.evidence_category };
          if (scan.every(([parts, expected]) => readValues(fields, parts).some(value => normalized(value) === expected))
              && matchesReports(fields, groups)) {
            filtered.push(batch[index]);
          }
        }
      }
      candidates = filtered;
    }
    if (reader && !sortedTable && manifest.reader_order?.[kind]) {
      const order = new Map(manifest.reader_order[kind].map((position, rank) => [position, rank]));
      candidates.sort((a, b) => order.get(a.offset) - order.get(b.offset));
    }
    const results = await Promise.all(candidates.slice(offset, offset + limit)
      .map(entry => this.chunkItem("records", entry.kind, entry.offset)));
    return { schema_version: same.length || audience ? 2 : 1, ...(audience ? { audience } : {}),
      ...(same.length || audience ? { same, data_revision: manifest.data_revision } : {}),
      collection: kind || null, query, filters: where, offset, limit, total: candidates.length, results: results.map(row => this.project(row, audience, membership?.contract)) };
  }

  list(kind, { query = "", where = [], same = [], limit = 30, offset = 0, reader = false, sort = "", order = "asc", audience } = {}) {
    return this.resultSet(query, { kind, where, same, limit, offset, reader, sort, order, audience });
  }

  async search(query, { kind = null, limit = 20, offset = 0, reader = false, audience } = {}) {
    const result = await this.searchReferences(query, { kind, limit, offset, reader, audience });
    if (!audience) return result;
    const rows = result.results;
    let answer;
    if (result.variant) {
      const branch = result.variant;
      answer = { state: branch.status, statement: branch.outcome, subject: branch.name,
        supports: branch.sources || [], checks: branch.result_checks || {} };
    } else if (["item_acquisition", "playable_music"].includes(result.intent)) {
      answer = { state: "catalog", total: result.total, supports: rows.map(row => ({ kind: row.kind, id: row.id,
        reports: row.data.acquisition_report_ids || [], source_id: row.data.playback?.source_id || null })) };
    } else {
      const senses = rows.filter(row => row.kind === "glossary");
      const alternatives = senses.filter(row => normalized(row.title) === normalized(senses[0]?.title));
      answer = alternatives.length > 1 || (result.intent === "definition" && result.total > 1)
        ? { state: "ambiguous", senses: alternatives.map(row => ({ id: row.id, sense: row.data.sense })) }
        : { state: result.total ? "references" : "no_matching_evidence" };
    }
    return { ...result, answer };
  }

  async searchReferences(query, { kind, limit, offset, reader, audience }) {
    optionBounds(query, [], limit, offset);
    const normalizedQuery = phrase(query);
    const terms = new Set(normalizedQuery.split(" "));
    const manifest = await this.manifest();
    const routes = manifest.query_routes ? await this.load(manifest.query_routes) : [];
    for (const rule of routes) {
      if ((kind && kind !== rule.kind) || !rule.conditions.every(pattern => new RegExp(pattern).test(normalizedQuery))) continue;
      let subject;
      if (rule.subjects) {
        const matches = Object.keys(rule.subjects).filter(name => (" " + normalizedQuery + " ").includes(" " + phrase(name) + " "));
        const whole = matches.filter(name => !matches.some(other => other !== name && (" " + phrase(other) + " ").includes(" " + phrase(name) + " ")));
        if (whole.length !== 1 || rule.subjects[whole[0]].length !== 1) continue;
        subject = rule.subjects[whole[0]][0];
      }
      const result = await this.list(rule.kind, { where: subject ? subject.where || ["id=" + subject.id] : rule.where, limit, offset, audience });
      const answer = { ...result, query, intent: rule.intent };
      if (subject?.variant && result.results.length) {
        answer.variant = result.results[0].data.variants.find(branch => branch.name === subject.variant);
        answer.results = [{ ...result.results[0], summary: answer.variant.outcome }];
      }
      return answer;
    }
    if ((!kind || kind === "rewards") && (terms.has("quest") || terms.has("quests"))
        && (terms.has("reward") || terms.has("rewards"))) {
      const stat = terms.has("ap") || (terms.has("ability") && terms.has("points")) ? "AP"
        : terms.has("exp") || terms.has("experience") ? "EXP" : null;
      if (stat) {
        const result = await this.list("rewards", { where: ["acquisition=quest", `payouts.stat=${stat}`], limit, offset, audience });
        return { ...result, query };
      }
    }
    if (!kind || kind === "research") {
      const research = /^(?:(?:which|what|show|list) )?(?:the )?((?:open|still open|unanswered|pending) (?:research )?(?:questions|tasks)|(?:(?:research )?(?:questions|tasks|checks)|research) (?:are |is |remain )?(?:still )?(?:open|unanswered|unverified|pending)|(?:remains?|is) (?:unverified|unanswered|unknown))(?:(?: are| is)? (?:about|on|for))?\s*(.*)$/.exec(normalizedQuery);
      if (research) {
        const actions = /\b(?:tasks|checks)\b/.test(research[1]);
        const where = actions ? ["kind=task"] : ["kind=question", "status=open"];
        const result = await this.resultSet(research[2], { kind: "research", where, limit, offset, openOnly: actions, audience });
        return { ...result, query };
      }
    }
    if (!kind && ["list", "count", "many"].some(word => terms.has(word))) {
      const manifest = await this.manifest();
      const ignored = new Set([...manifest.stop_words, "many", "count", "identified", "documented", "there"]);
      const subject = [...terms].filter(word => !ignored.has(word)).sort().join(" ");
      for (const [name, info] of Object.entries(manifest.collections)) {
        if ([name, info.label].some(label => [...new Set(phrase(label).split(" "))].sort().join(" ") === subject)) {
          const where = reader && name === "items" ? ["inventory_kind=inventory"] : [];
          return { ...await this.list(name, { limit, offset, where, audience }), query };
        }
      }
    }
    return this.resultSet(query, { kind, limit, offset, readerSearch: reader, audience });
  }
}
