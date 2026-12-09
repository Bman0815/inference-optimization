import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = fileURLToPath(new URL("../../techniques/", import.meta.url));

export function readTechniques(directory = root) {
  const records = [];
  const ids = new Set();
  for (const category of readdirSync(directory, { withFileTypes: true })) {
    if (!category.isDirectory()) continue;
    const folder = join(directory, category.name);
    for (const file of readdirSync(folder).sort()) {
      if (!file.endsWith(".md")) continue;
      const path = join(folder, file);
      const text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
      const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
      if (!match) throw new Error(`Missing YAML frontmatter: ${path}`);
      const t = parse(match[1], { maxAliasCount: 0 });
      if (
        !t ||
        t.id !== file.slice(0, -3) ||
        t.category !== category.name ||
        !/^[a-z0-9-]+$/.test(t.id) ||
        ids.has(t.id)
      ) {
        throw new Error(`Invalid or duplicate technique ID: ${path}`);
      }
      for (const field of ["name", "summary", "category"]) {
        if (typeof t[field] !== "string" || !t[field])
          throw new Error(`Missing ${field}: ${path}`);
      }
      for (const field of [
        "projects",
        "hardware",
        "models",
        "related",
        "secondary_categories",
        "hardware_features",
        "model_features",
      ]) {
        if (!Array.isArray(t[field]))
          throw new Error(`Expected a list: ${path}:${field}`);
        if (
          field !== "projects" &&
          t[field].some(
            (value) =>
              typeof value !== "string" || !value.trim() || /^\d+$/.test(value),
          )
        )
          throw new Error(
            `Expected nonempty descriptive strings: ${path}:${field}`,
          );
      }
      if (!Array.isArray(t.lineage?.source_urls))
        throw new Error(`Missing sources: ${path}`);
      ids.add(t.id);
      records.push({ ...t, body: match[2].trim() });
    }
  }
  if (!records.length) throw new Error("No technique Markdown files found");
  return records.sort((a, b) => a.id.localeCompare(b.id));
}
