import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { stringify } from "yaml";
import { readTechniques } from "./read-techniques.mjs";

const root = fileURLToPath(new URL("../../sources/", import.meta.url));
const cache = JSON.parse(
  readFileSync(
    new URL("../.generated/source-metadata.json", import.meta.url),
    "utf8",
  ),
);
const refs = [
  ...new Set(readTechniques().flatMap((t) => t.lineage.source_urls)),
].sort();
const groups = new Map();
for (const url of refs) {
  const parsed = new URL(url);
  const host = parsed.hostname;
  const group =
    host === "raw.githubusercontent.com"
      ? "github.com"
      : ["arxiv.org", "github.com", "huggingface.co", "x.com"].includes(host)
        ? host
        : "other";
  let record = cache[url];
  if (!record && host === "x.com") {
    const [handle, type, id] = parsed.pathname.split("/").filter(Boolean);
    if (type === "status" && /^\d+$/.test(id) && /^[\w]+$/.test(handle)) {
      record = {
        url,
        title: `Post by @${handle}`,
        kind: "post",
        title_status: "locator",
      };
    }
  }
  if (!record) record = { url, title_status: "unavailable" };
  if (record.metadata_url) {
    const metadata = new URL(record.metadata_url);
    metadata.search = "";
    metadata.hash = "";
    record = { ...record, metadata_url: metadata.toString() };
  }
  if (!groups.has(group)) groups.set(group, []);
  groups.get(group).push(record);
}
mkdirSync(root, { recursive: true });
for (const [name, records] of groups) {
  const content =
    "---\n" +
    stringify({ sources: records }, { lineWidth: 100 }) +
    "---\n\n# " +
    (name === "other" ? "Other external references" : name + " references") +
    "\n\nPublic source metadata associated with the technique corpus. A verified title comes from the source's public metadata. A locator label is derived from the citation URL; an unavailable title is left blank.\n";
  writeFileSync(join(root, name + ".md"), content);
}
console.log(
  `Wrote ${refs.length} source metadata records to ${groups.size} Markdown files`,
);
