import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { readTechniques } from "./read-techniques.mjs";
import { readSources } from "./read-sources.mjs";
import { sourceIdentity } from "./source-identity.mjs";

const root = fileURLToPath(new URL("../../techniques/", import.meta.url));
const records = readTechniques(),
  byId = new Map(records.map((t) => [t.id, t]));
const sourceMetadata = readSources();
const parser = unified().use(remarkParse).use(remarkGfm);
const escape = (value) => value.replace(/[\\\[\]]/g, "\\$&");
const rx = (value) => value.replace(/[.*+?^$${}()|[\]\\]/g, "\\$&");
const link = (label, url) => `[${escape(label)}](<${url}>)`;
const relative = (from, to) =>
  from.category === to.category
    ? `./${to.id}.md`
    : `../${to.category}/${to.id}.md`;
let edits = 0,
  changed = 0;

for (const t of records) {
  const { body, ...metadata } = t;
  // Regenerate only the sections maintained by this script.
  const original = body
    .split("\n<!-- BEGIN GENERATED REFERENCES -->")[0]
    .trimEnd();
  const candidates = new Map();
  const related = [...new Set(t.related)]
    .map((id) => byId.get(id))
    .filter(Boolean);
  const add = (text, url) => {
    if (!candidates.has(text)) candidates.set(text, new Set());
    candidates.get(text).add(url);
  };
  for (const other of related) add(other.id, relative(t, other));
  for (const url of t.lineage.source_urls) {
    const parsed = new URL(url),
      source = sourceMetadata.get(url);
    const github =
      /^\/([^/]+)\/([^/]+)\/(?:pull|issues|discussions)\/(\d+)(?:\/|$)/.exec(
        parsed.pathname,
      );
    if (parsed.hostname === "github.com" && github) add("#" + github[3], url);
    if (parsed.hostname === "arxiv.org") {
      const paper = /\d{4}\.\d{4,5}/.exec(parsed.pathname);
      if (paper) add(paper[0], sourceIdentity(url, source));
    }
    if (source?.kind === "paper" && source.title?.length >= 12)
      add(source.title, sourceIdentity(url, source));
    if (source?.kind === "repository" && source.title)
      add(source.title, sourceIdentity(url, source));
  }
  // Only link an inline label when it resolves uniquely among this technique's
  // own citations. Avoid inventing a repository or issue from a bare number.
  const entries = [...candidates]
    .filter(([, urls]) => urls.size === 1)
    .sort((a, b) => b[0].length - a[0].length);
  const lookup = new Map(entries.map(([label, urls]) => [label, [...urls][0]]));
  const pattern = entries.length
    ? new RegExp(
        "(?<![\\p{L}\\p{N}_-])(" +
          entries.map(([name]) => rx(name)).join("|") +
          ")(?![\\p{L}\\p{N}_-])",
        "gu",
      )
    : null;
  const patches = [];
  function visit(node) {
    if (
      [
        "link",
        "linkReference",
        "image",
        "imageReference",
        "code",
        "html",
      ].includes(node.type)
    )
      return;
    if (
      node.type === "inlineCode" &&
      related.some((r) => r.id === node.value)
    ) {
      const path = lookup.get(node.value);
      if (path)
        patches.push({
          start: node.position.start.offset,
          end: node.position.end.offset,
          text: link(node.value, path),
        });
      return;
    }
    if (pattern && node.type === "text") {
      const start = node.position.start.offset,
        end = node.position.end.offset;
      const raw = original.slice(start, end);
      const replaced = raw.replace(pattern, (label) => {
        edits++;
        return link(label, lookup.get(label));
      });
      if (replaced !== raw) patches.push({ start, end, text: replaced });
    }
    for (const child of node.children || []) visit(child);
  }
  visit(parser.parse(original));
  let linked = original;
  for (const patch of patches.sort((a, b) => b.start - a.start))
    linked =
      linked.slice(0, patch.start) + patch.text + linked.slice(patch.end);
  const groups = new Map();
  for (const url of t.lineage.source_urls) {
    const source = sourceMetadata.get(url);
    const id = sourceIdentity(url, source);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push({ url, source });
  }
  const sections = [];
  if (groups.size) {
    const lines = ["## References", ""];
    for (const [id, refs] of groups) {
      const title =
        refs.find((r) => r.source?.title)?.source.title ||
        id.replace(/^https:\/\//, "");
      const primary = refs.length === 1 ? refs[0].url : id;
      const locators =
        refs.length > 1
          ? refs.map((r, i) => link("Citation " + (i + 1), r.url)).join(", ")
          : "";
      lines.push(
        "- " + link(title, primary) + (locators ? " — " + locators : ""),
      );
    }
    sections.push(lines.join("\n"));
  }
  if (related.length)
    sections.push(
      [
        "## Related techniques",
        "",
        ...related.map((other) => "- " + link(other.name, relative(t, other))),
      ].join("\n"),
    );
  if (sections.length)
    linked +=
      "\n\n<!-- BEGIN GENERATED REFERENCES -->\n\n" +
      sections.join("\n\n") +
      "\n\n<!-- END GENERATED REFERENCES -->";
  if (linked === body) continue;
  const path = `${root}${t.category}/${t.id}.md`;
  const text = readFileSync(path, "utf8"),
    marker = text.indexOf("\n---\n", 4);
  // Keep the original YAML frontmatter verbatim.
  writeFileSync(path, text.slice(0, marker + 5) + "\n" + linked.trim() + "\n");
  changed++;
}
console.log(
  `Linked ${edits} inline references; updated ${changed} technique files`,
);
