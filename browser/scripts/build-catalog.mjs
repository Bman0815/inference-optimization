import { DatabaseSync } from "node:sqlite";
import { mkdirSync, renameSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readTechniques } from "./read-techniques.mjs";
import { tagsFor } from "./tags.mjs";
import { readSources } from "./read-sources.mjs";
import { groupSources } from "./source-identity.mjs";

const directory = fileURLToPath(new URL("../.generated/", import.meta.url));
const output = directory + "catalog.sqlite";
const temporary = output + ".tmp";
const records = readTechniques();
const sourceMetadata = readSources();
const { groups, citations } = groupSources(records, sourceMetadata);

mkdirSync(directory, { recursive: true });
rmSync(temporary, { force: true });
const db = new DatabaseSync(temporary);
try {
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE techniques (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      summary TEXT NOT NULL,
      latest_date TEXT NOT NULL,
      project TEXT NOT NULL,
      metadata TEXT NOT NULL CHECK (json_valid(metadata)),
      body TEXT NOT NULL,
      search_text TEXT NOT NULL
    );
    CREATE INDEX techniques_category ON techniques(category);
    CREATE INDEX techniques_date ON techniques(latest_date);
    CREATE TABLE sources (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('project', 'external')),
      metadata TEXT NOT NULL CHECK (json_valid(metadata))
    );
    CREATE TABLE source_citations (
      url TEXT PRIMARY KEY,
      source_id TEXT NOT NULL REFERENCES sources(id),
      metadata TEXT NOT NULL CHECK (json_valid(metadata))
    );
    CREATE INDEX source_citations_source ON source_citations(source_id);
    CREATE TABLE technique_sources (
      technique_id TEXT NOT NULL REFERENCES techniques(id),
      source_id TEXT NOT NULL REFERENCES sources(id),
      PRIMARY KEY (technique_id, source_id)
    );
    CREATE INDEX technique_sources_source ON technique_sources(source_id);
    CREATE TABLE technique_tags (
      technique_id TEXT NOT NULL REFERENCES techniques(id),
      kind TEXT NOT NULL CHECK (kind IN ('hardware', 'model')),
      tag TEXT NOT NULL COLLATE NOCASE,
      PRIMARY KEY (technique_id, kind, tag)
    );
    CREATE INDEX technique_tags_lookup ON technique_tags(kind, tag);
    CREATE VIRTUAL TABLE technique_fts USING fts5(
      id UNINDEXED, name, summary, tags, sources, body,
      tokenize = 'porter unicode61 remove_diacritics 2'
    );
    BEGIN;
  `);
  const insert = db.prepare(
    "INSERT INTO techniques VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const source = db.prepare("INSERT OR IGNORE INTO sources VALUES (?, ?, ?)");
  const citation = db.prepare("INSERT INTO source_citations VALUES (?, ?, ?)");
  for (const [id, metadata] of groups)
    source.run(id, "external", JSON.stringify(metadata));
  for (const [url, metadata] of citations)
    citation.run(url, metadata.source_id, JSON.stringify(metadata));
  const association = db.prepare(
    "INSERT OR IGNORE INTO technique_sources VALUES (?, ?)",
  );
  const addTag = db.prepare(
    "INSERT OR IGNORE INTO technique_tags VALUES (?, ?, ?)",
  );
  const addFts = db.prepare(
    "INSERT INTO technique_fts VALUES (?, ?, ?, ?, ?, ?)",
  );
  for (const { body, ...t } of records) {
    const date =
      t.projects
        .map((p) => p.date)
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
        .sort()
        .at(-1) || "";
    insert.run(
      t.id,
      t.name,
      t.category,
      t.summary,
      date,
      t.projects[0]?.project || "",
      JSON.stringify(t),
      body,
      JSON.stringify({ ...t, body }).toLowerCase(),
    );
    const tags = tagsFor(t);
    for (const tag of tags.hardware_tags) addTag.run(t.id, "hardware", tag);
    for (const tag of tags.model_tags) addTag.run(t.id, "model", tag);
    addFts.run(
      t.id,
      t.name,
      t.summary,
      [
        t.category,
        ...t.secondary_categories,
        ...t.hardware,
        ...t.models,
        ...tags.hardware_tags,
        ...tags.model_tags,
        ...t.hardware_features,
        ...t.model_features,
        t.bottleneck,
      ].join(" "),
      [
        t.lineage.origin,
        ...(t.lineage.credit || []),
        ...t.lineage.source_urls,
        ...t.lineage.source_urls.map(
          (url) => sourceMetadata.get(url)?.title || "",
        ),
        ...t.projects.map((p) => p.project),
      ].join(" "),
      [body, ...t.projects.map((p) => p.result || "")].join("\n"),
    );
    for (const p of t.projects) {
      if (!p.project) continue;
      source.run(p.project, "project", "{}");
      association.run(t.id, p.project);
    }
    for (const url of t.lineage.source_urls) {
      association.run(t.id, citations.get(url).source_id);
    }
  }
  db.exec("COMMIT;");
} finally {
  db.close();
}
renameSync(temporary, output);
console.log(
  `Built catalog from ${records.length} Markdown files: .generated/catalog.sqlite`,
);
