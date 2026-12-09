import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = fileURLToPath(new URL("../../sources/", import.meta.url));
export function readSources(directory = root) {
  const results = new Map();
  if (!existsSync(directory)) return results;
  for (const file of readdirSync(directory).filter((name) =>
    name.endsWith(".md"),
  )) {
    const text = readFileSync(join(directory, file), "utf8").replace(
      /\r\n/g,
      "\n",
    );
    const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
    if (!match) continue;
    const info = parse(match[1], { maxAliasCount: 0 });
    if (!Array.isArray(info?.sources))
      throw new Error(`Missing source records in ${file}`);
    for (const row of info.sources) {
      if (typeof row.url !== "string" || results.has(row.url))
        throw new Error(`Invalid or duplicate source in ${file}`);
      const url = new URL(row.url);
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.search
      )
        throw new Error(`Invalid public source URL in ${file}`);
      if (!["verified", "locator", "unavailable"].includes(row.title_status))
        throw new Error(`Invalid title status in ${file}`);
      if (row.title_status !== "unavailable" && typeof row.title !== "string")
        throw new Error(`Missing source title in ${file}`);
      if (row.metadata_url) {
        const metadata = new URL(row.metadata_url);
        if (
          metadata.protocol !== "https:" ||
          metadata.username ||
          metadata.password ||
          metadata.search ||
          /\.(?:local|internal|ts\.net)$|^localhost$|^\d+\./i.test(
            metadata.hostname,
          )
        ) {
          throw new Error(`Invalid metadata provenance URL in ${file}`);
        }
      }
      results.set(row.url, row);
    }
  }
  return results;
}
