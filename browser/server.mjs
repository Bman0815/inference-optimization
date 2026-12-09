import express from "express";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { tagsFor } from "./scripts/tags.mjs";
import { queryTerms, matchExpression } from "./scripts/search.mjs";

const db = new DatabaseSync(
  fileURLToPath(new URL("./.generated/catalog.sqlite", import.meta.url)),
  { readOnly: true },
);
const records = db
  .prepare("SELECT metadata, body FROM techniques ORDER BY id")
  .all()
  .map((row) => ({ ...JSON.parse(row.metadata), body: row.body }));
const byId = new Map(records.map((t) => [t.id, t]));
const tagMap = new Map(records.map((t) => [t.id, tagsFor(t)]));
const sourceMetadata = new Map(
  db
    .prepare("SELECT id, metadata FROM sources WHERE kind = 'external'")
    .all()
    .map((row) => [row.id, JSON.parse(row.metadata)]),
);
const citationMetadata = new Map(
  db
    .prepare("SELECT url, metadata FROM source_citations")
    .all()
    .map((row) => [row.url, JSON.parse(row.metadata)]),
);
const citationUrls = new Map();
for (const [url, citation] of citationMetadata) {
  if (!citationUrls.has(citation.source_id))
    citationUrls.set(citation.source_id, []);
  citationUrls.get(citation.source_id).push(url);
}
for (const urls of citationUrls.values()) urls.sort();
function enrich(t) {
  return {
    ...t,
    ...tagMap.get(t.id),
    lineage: {
      ...t.lineage,
      sources: t.lineage.source_urls.map(
        (url) =>
          citationMetadata.get(url) || {
            url,
            source_id: url,
            title_status: "unavailable",
          },
      ),
    },
  };
}
const tagFacets = (kind) =>
  db
    .prepare(
      "SELECT tag AS name, count(*) AS count FROM technique_tags WHERE kind = ? GROUP BY tag ORDER BY count DESC, tag",
    )
    .all(kind);
const dates = (t) =>
  t.projects
    .map((p) => p.date)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
const latest = (t) => dates(t).at(-1) || "";
const projectKey = (p) => p.project;
const sourceMap = new Map();
const projectDescriptions = {
  "muse-kernel": "GPU kernel experiments for the Muse inference challenge.",
  "muse-serving":
    "End-to-end serving, scheduling and throughput experiments for Muse.",
  dsx: "DeepSeek inference engine, including quantization, expert placement and kernel optimization.",
  q4x: "Qwen4 inference optimization and serving experiments.",
  q38x: "Qwen3.8 inference optimization.",
  qfnx: "Qwen Flash Next inference experiments.",
  "pocket-engine":
    "Native inference engine for compact models across GPU architectures.",
  switchyard: "Model serving orchestration, deployment and request routing.",
  volta: "GPU inference kernel and portability experiments on Volta.",
  sass: "Low-level GPU instruction scheduling and assembly experiments.",
};
function register(id, kind, t) {
  if (!sourceMap.has(id))
    sourceMap.set(id, { id, kind, techniques: new Set() });
  sourceMap.get(id).techniques.add(t.id);
}
for (const t of records) {
  for (const p of t.projects)
    if (p.project) register(projectKey(p), "project", t);
  for (const u of t.lineage.source_urls)
    register(citationMetadata.get(u)?.source_id || u, "external", t);
}
const sources = [...sourceMap.values()].map((s) => {
  const ts = [...s.techniques].map((id) => byId.get(id));
  const categories = [...new Set(ts.map((t) => t.category))].sort();
  const allDates = ts
    .flatMap((t) =>
      s.kind === "project"
        ? dates({ projects: t.projects.filter((p) => p.project === s.id) })
        : dates(t),
    )
    .sort();
  const external = s.kind === "external" ? sourceMetadata.get(s.id) || {} : {};
  const locator =
    s.kind === "external" ? s.id.replace(/^https:\/\//, "") : s.id;
  return {
    id: s.id,
    kind: s.kind,
    name: external.title || locator,
    locator,
    title: external.title,
    title_status: external.title_status,
    source_kind:
      s.kind === "external" ? external.kind || "web_page" : undefined,
    published: external.published,
    metadata_url: external.metadata_url,
    citation_urls: citationUrls.get(s.id) || [],
    count: ts.length,
    categories,
    description:
      s.kind === "project"
        ? projectDescriptions[s.id] ||
          "Project observations in the linked techniques."
        : external.description ||
          "External reference cited in the linked techniques.",
    firstDate: allDates[0] || null,
    lastDate: allDates.at(-1) || null,
    // Describes the source's documented relevance rather than guessing the source's contents.
    examples: ts
      .slice(0, 3)
      .map((t) => ({ id: t.id, name: t.name, summary: t.summary })),
  };
});
const categories = [...new Set(records.map((t) => t.category))]
  .sort()
  .map((id) => ({
    id,
    count: records.filter((t) => t.category === id).length,
  }));
const app = express();
app.disable("x-powered-by");
const sourceTypes = Object.entries(
  sources.reduce((counts, s) => {
    if (s.kind === "external") {
      const kind = s.source_kind;
      counts[kind] = (counts[kind] || 0) + 1;
    }
    return counts;
  }, {}),
)
  .map(([kind, count]) => ({ kind, count }))
  .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));
const facets = {
  total: records.length,
  categories,
  sourceCount: sources.length,
  sourceTypes,
  hardware: tagFacets("hardware"),
  models: tagFacets("model"),
};
const sourceOptions = sources
  .map((s) => ({
    id: s.id,
    name: s.name,
    locator: s.locator,
    kind: s.kind,
    count: s.count,
    title_status: s.title_status,
    source_kind: s.source_kind,
    citation_urls: s.citation_urls,
  }))
  .sort((a, b) => a.id.localeCompare(b.id));
app.get("/api/meta", (req, res) => {
  if (["false", "0"].includes(req.query.include_sources)) {
    return res.json(facets);
  }
  res.json({ ...facets, sources: sourceOptions });
});
const string = (v) => (typeof v === "string" ? v : "");
function pagination(req) {
  const limit = Math.min(
    100,
    Math.max(1, Math.trunc(Number(req.query.limit)) || 24),
  );
  const offset = Math.max(0, Math.trunc(Number(req.query.offset)) || 0);
  return { limit, offset: Number.isSafeInteger(offset) ? offset : 0 };
}
function page(req, res, rows) {
  const { limit, offset } = pagination(req);
  res.json({ total: rows.length, items: rows.slice(offset, offset + limit) });
}
app.get("/api/techniques", (req, res) => {
  const q = string(req.query.q).trim();
  const category = string(req.query.category),
    source = string(req.query.source);
  const sort = string(req.query.sort) || (q ? "relevance" : "name");
  const mode = string(req.query.match);
  const where = [],
    args = [];
  if (category) {
    where.push("techniques.category = ?");
    args.push(category);
  }
  if (source) {
    where.push(
      "EXISTS (SELECT 1 FROM technique_sources ts WHERE ts.technique_id = techniques.id AND ts.source_id = ?)",
    );
    args.push(citationMetadata.get(source)?.source_id || source);
  }
  const citation = string(req.query.citation);
  if (citation) {
    where.push(
      "EXISTS (SELECT 1 FROM json_each(techniques.metadata, '$.lineage.source_urls') WHERE value = ?)",
    );
    args.push(citation);
  }
  for (const [kind, value] of [
    ["hardware", string(req.query.hardware)],
    ["model", string(req.query.model)],
  ]) {
    if (value) {
      where.push(
        "EXISTS (SELECT 1 FROM technique_tags tt WHERE tt.technique_id = techniques.id AND tt.kind = ? AND tt.tag = ? COLLATE NOCASE)",
      );
      args.push(kind, value);
    }
  }
  const terms = queryTerms(q);
  const ranked = Boolean(q && terms.length && mode !== "literal");
  const from = ranked
    ? "technique_fts JOIN techniques ON techniques.id = technique_fts.id"
    : "techniques";
  let matchMode = ranked
    ? mode === "any"
      ? "any"
      : "all"
    : q
      ? "literal"
      : "none";
  function conditions() {
    const clauses = [...where],
      values = [...args];
    if (ranked) {
      clauses.push("technique_fts MATCH ?");
      values.push(matchExpression(terms, matchMode));
    } else if (q) {
      clauses.push("instr(techniques.search_text, ?) > 0");
      values.push(q.toLowerCase());
    }
    return {
      clause: clauses.length ? " WHERE " + clauses.join(" AND ") : "",
      values,
    };
  }
  let { clause, values } = conditions();
  const count = () =>
    db.prepare("SELECT count(*) AS total FROM " + from + clause).get(...values)
      .total;
  let total = count();
  if (
    ranked &&
    !total &&
    matchMode === "all" &&
    mode !== "all" &&
    terms.length > 1
  ) {
    matchMode = "any";
    ({ clause, values } = conditions());
    total = count();
  }
  const orders = {
    relevance: ranked
      ? "bm25(technique_fts, 0, 8, 5, 3, 2, 1), techniques.name COLLATE NOCASE"
      : "techniques.name COLLATE NOCASE",
    newest: "latest_date DESC, techniques.name COLLATE NOCASE",
    oldest: "latest_date = '', latest_date ASC, techniques.name COLLATE NOCASE",
    category: "category, techniques.name COLLATE NOCASE",
    source: "project, techniques.name COLLATE NOCASE",
    name: "techniques.name COLLATE NOCASE",
  };
  const order = Object.hasOwn(orders, sort) ? orders[sort] : orders.name;
  const { limit, offset } = pagination(req);
  const rows = db
    .prepare(
      "SELECT techniques.metadata, techniques.latest_date FROM " +
        from +
        clause +
        " ORDER BY " +
        order +
        ", techniques.id LIMIT ? OFFSET ?",
    )
    .all(...values, limit, offset);
  res.json({
    total,
    match: matchMode,
    items: rows.map((row) => {
      const t = JSON.parse(row.metadata);
      return { ...enrich(t), date: row.latest_date };
    }),
  });
});
app.get("/api/techniques/:id", (req, res) => {
  const t = byId.get(req.params.id);
  if (!t) return res.status(404).json({ error: "Technique not found" });
  res.json({ ...enrich(t), date: latest(t) });
});
app.get("/api/sources", (req, res) => {
  const q = string(req.query.q).toLowerCase().trim(),
    kind = string(req.query.kind),
    sourceKind = string(req.query.source_kind);
  const rows = sources.filter(
    (s) =>
      (!kind || s.kind === kind) &&
      (!sourceKind ||
        (s.kind === "external" && s.source_kind === sourceKind)) &&
      (!q || JSON.stringify(s).toLowerCase().includes(q)),
  );
  const sort = string(req.query.sort);
  rows.sort((a, b) =>
    sort === "name"
      ? a.name.localeCompare(b.name)
      : sort === "newest"
        ? (b.lastDate || "").localeCompare(a.lastDate || "") ||
          a.name.localeCompare(b.name)
        : b.count - a.count || a.name.localeCompare(b.name),
  );
  page(req, res, rows);
});
app.use("/api", (_req, res) =>
  res.status(404).json({ error: "Unknown API endpoint" }),
);
app.use(express.static(fileURLToPath(new URL("./dist/", import.meta.url))));
app.use("/assets", (_req, res) => res.status(404).send("Asset not found"));
app.get("/{*path}", (_req, res) =>
  res.sendFile(fileURLToPath(new URL("./dist/index.html", import.meta.url)), {
    headers: { "Cache-Control": "no-cache" },
  }),
);
const port = Number(process.env.PORT || 4174);
app.listen(port, process.env.HOST || "127.0.0.1", () =>
  console.log(`Library: http://127.0.0.1:${port}`),
);
