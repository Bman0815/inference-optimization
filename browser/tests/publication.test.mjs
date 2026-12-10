import test from "node:test";
import assert from "node:assert/strict";
import { hardwareTags } from "../scripts/tags.mjs";
import { readTechniques } from "../scripts/read-techniques.mjs";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { readSources } from "../scripts/read-sources.mjs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

const records = readTechniques();
const ids = new Set(records.map((t) => t.id));

test("SQLite catalog exactly matches Markdown sources", () => {
  const db = new DatabaseSync(
    fileURLToPath(new URL("../.generated/catalog.sqlite", import.meta.url)),
    { readOnly: true },
  );
  try {
    const rows = db.prepare("SELECT metadata, body FROM techniques").all();
    const byId = new Map(records.map((t) => [t.id, t]));
    assert.equal(rows.length, records.length);
    for (const row of rows) {
      const t = { ...JSON.parse(row.metadata), body: row.body };
      assert.deepEqual(t, byId.get(t.id));
    }
  } finally {
    db.close();
  }
});
test("hardware facets identify devices without promoting measurements", () => {
  assert.deepEqual(hardwareTags(["H200 SXM (sm_90a)", "700 W", "1,980 MHz"]), [
    "H200",
  ]);
  assert.deepEqual(hardwareTags(["8xH200", "1,600-1,900 GiB host RAM"]), [
    "H200",
  ]);
  assert.deepEqual(hardwareTags(["RTX 3090/4090", "RTX A6000", "A6000"]), [
    "RTX 3090",
    "RTX 4090",
    "RTX A6000",
  ]);
  assert.deepEqual(
    hardwareTags(["RTX 4080 SUPER", "Intel Arc A750", "AMD Instinct MI325X"]),
    ["RTX 4080 SUPER", "Intel Arc A750", "MI325X"],
  );
  assert.deepEqual(
    hardwareTags(["132 SMs", "128 GB DDR4", "no NVLink", "700 W"]),
    [],
  );
  const parity = records.find((t) => t.id === "box-vs-judge-hardware-parity");
  assert.deepEqual(parity.hardware, [
    "H200 SXM (sm_90a)",
    "700 W",
    "1,980 MHz",
  ]);
  const sizing = records.find((t) => t.id === "hicache-host-kv-pool-sizing");
  assert.deepEqual(sizing.hardware, [
    "8x H200 SXM (sm_90a) NVLink node",
    "1,600-1,900 GiB host RAM",
  ]);
  for (const t of records) {
    for (const credit of t.lineage.credit || []) {
      assert.equal(typeof credit, "string");
      assert.equal(
        (credit.match(/\(/g) || []).length,
        (credit.match(/\)/g) || []).length,
        t.id,
      );
    }
  }
});
test("source metadata covers all cited URLs and verified papers have titles", () => {
  const sources = readSources();
  const refs = new Set(records.flatMap((t) => t.lineage.source_urls));
  assert.equal(sources.size, refs.size);
  for (const url of refs) {
    const source = sources.get(url);
    assert.ok(source);
    if (new URL(url).hostname === "arxiv.org") {
      assert.equal(source.title_status, "verified");
      assert.ok(source.title && source.kind === "paper");
    }
  }
});
test("Markdown internal technique links resolve and explicit cited PRs are linked", () => {
  const parser = unified().use(remarkParse).use(remarkGfm);
  let linked = 0;
  for (const t of records) {
    function visit(node) {
      if (node.type === "link" && /^(?:\.\/|\.\.\/)/.test(node.url)) {
        assert.ok(
          existsSync(resolve("../techniques", t.category, node.url)),
          t.id + ": " + node.url,
        );
        linked++;
      }
      for (const child of node.children || []) visit(child);
    }
    visit(parser.parse(t.body));
  }
  assert.ok(linked > 1000);
  const sample = records.find(
    (t) => t.id === "custom-allreduce-size-threshold-tuning",
  );
  assert.ok(
    sample.body.includes(
      "[#42811](<https://github.com/sgl-project/sglang/pull/42811>)",
    ),
  );
});
test("public data has stable unique IDs and documented fields", () => {
  assert.equal(ids.size, records.length);
  for (const t of records) {
    assert.match(t.id, /^[a-z0-9-]+$/);
    for (const field of ["name", "category", "summary", "body"])
      assert.equal(typeof t[field], "string");
    for (const field of ["projects", "hardware", "models", "related"])
      assert.ok(Array.isArray(t[field]));
    assert.ok(!("raw_ids" in t));
    for (const p of t.projects) {
      assert.ok(!("where" in p) && !("commit" in p));
    }
    for (const source of t.lineage.source_urls) {
      const u = new URL(source);
      assert.equal(u.protocol, "https:");
      assert.ok(!u.search && !u.username && !u.password);
      assert.doesNotMatch(
        u.hostname,
        /\.(?:local|internal|ts\.net)$|^localhost$|^\d+\./i,
      );
    }
  }
});
test("publication data contains no raw evidence or common private identifiers", () => {
  const rules = [
    /(?:\/home\/|\/Users\/|\/root\/|~\/|\/tmp\/|\/run\/user\/)[^\s"'\x60]+/,
    /(?<![\d.])192\.168\.\d{1,3}\.\d{1,3}(?![\d.])/,
    /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/i,
    /\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/i,
    /\b(?:gh[pousr]_[a-z0-9_]{20,}|sk-[a-z0-9_-]{20,}|hf_[a-z0-9]{20,}|AKIA[A-Z0-9]{16})\b/i,
    /^## Evidence\s*$/m,
  ];
  const deny = (process.env.PUBLIC_DENY_TERMS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const items = [
    ...records,
    ...[...readSources().values()].map((source) => ({
      id: source.url,
      body: "",
      ...source,
    })),
  ];
  for (const t of items) {
    const text = JSON.stringify(t) + "\n" + t.body;
    for (const rule of rules)
      assert.ok(
        !rule.test(text),
        `Private locator pattern in ${t.id}: ${rule}`,
      );
    for (const term of deny)
      assert.ok(
        !text.toLowerCase().includes(term.toLowerCase()),
        `Private term in ${t.id}`,
      );
  }
});
test("read-only API filters, sorts, paginates and resolves sources", async () => {
  const port = 4189;
  const child = spawn(process.execPath, ["server.mjs"], {
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1" },
    stdio: "ignore",
  });
  const base = `http://127.0.0.1:${port}/api`;
  try {
    let meta;
    for (let i = 0; i < 40; i++) {
      try {
        meta = await fetch(base + "/meta").then((r) => r.json());
        break;
      } catch {
        await delay(100);
      }
    }
    assert.equal(meta?.total, records.length);
    const compactMeta = await fetch(base + "/meta?include_sources=false").then(
      (r) => r.json(),
    );
    const { sources: fullSources, ...expectedFacets } = meta;
    assert.deepEqual(compactMeta, expectedFacets);
    assert.ok(fullSources.length > 0);
    assert.equal(compactMeta.sourceCount, fullSources.length);
    assert.ok(
      meta.hardware.some((t) => t.name === "RTX 3090" && t.count > 100),
    );
    assert.ok(
      meta.models.some((t) => t.name === "Qwen4-35B-A3B" && t.count > 0),
    );
    assert.ok(
      !meta.hardware.some((t) =>
        ["1", "700 W", "980 MHz", "1,980 MHz", "600-1"].includes(t.name),
      ),
    );
    const invalidHardware = await fetch(base + "/techniques?hardware=1").then(
      (r) => r.json(),
    );
    assert.equal(invalidHardware.total, 0);
    const parity = await fetch(
      base + "/techniques/box-vs-judge-hardware-parity",
    ).then((r) => r.json());
    assert.deepEqual(parity.hardware_tags, ["H200"]);
    const exl3 = meta.sources.filter(
      (s) => s.name === "turboderp-org/exllamav3",
    );
    assert.equal(exl3.length, 1);
    assert.equal(exl3[0].citation_urls.length, 3);
    const cited = records.filter((t) =>
      t.lineage.source_urls.some((url) => exl3[0].citation_urls.includes(url)),
    );
    assert.equal(exl3[0].count, cited.length);
    const legacy = exl3[0].citation_urls[1];
    const group = await fetch(
      base + "/techniques?" + new URLSearchParams({ source: legacy }),
    ).then((r) => r.json());
    assert.equal(group.total, cited.length);
    const exactCitation = await fetch(
      base + "/techniques?" + new URLSearchParams({ citation: legacy }),
    ).then((r) => r.json());
    assert.equal(
      exactCitation.total,
      records.filter((t) => t.lineage.source_urls.includes(legacy)).length,
    );
    assert.ok(
      exactCitation.items.every((t) => t.lineage.source_urls.includes(legacy)),
    );
    const tags = await fetch(
      base +
        "/techniques?" +
        new URLSearchParams({ hardware: "RTX 3090", model: "Qwen4-35B-A3B" }),
    ).then((r) => r.json());
    assert.ok(tags.total > 0);
    assert.ok(
      tags.items.every(
        (t) =>
          t.hardware_tags.includes("RTX 3090") &&
          t.model_tags.includes("Qwen4-35B-A3B"),
      ),
    );
    const search = await fetch(
      base + "/techniques?" + new URLSearchParams({ q: "wgmma", limit: "5" }),
    ).then((r) => r.json());
    assert.ok(
      search.total > 0 && search.items[0].name.toLowerCase().includes("wgmma"),
    );
    const question = await fetch(
      base +
        "/techniques?" +
        new URLSearchParams({
          q: "reducing memory traffic by loading weights once",
        }),
    ).then((r) => r.json());
    assert.ok(question.total > 0);
    const exact = await fetch(
      base +
        "/techniques?" +
        new URLSearchParams({
          q: "arxiv.org/abs/2406.11235",
          match: "literal",
        }),
    ).then((r) => r.json());
    const expectedExact = records.filter((t) =>
      (JSON.stringify(t) + "\n" + t.body).includes("arxiv.org/abs/2406.11235"),
    ).length;
    assert.equal(exact.total, expectedExact);
    assert.ok(exact.total >= 13);
    const none = await fetch(
      base +
        "/techniques?" +
        new URLSearchParams({ q: "wgmma zzzzznotaword", match: "all" }),
    ).then((r) => r.json());
    assert.equal(none.total, 0);
    const fallback = await fetch(
      base + "/techniques?" + new URLSearchParams({ q: "wgmma zzzzznotaword" }),
    ).then((r) => r.json());
    assert.equal(fallback.match, "any");
    assert.ok(fallback.total > 0);
    const category = records[0].category;
    const query = new URLSearchParams({ category, sort: "newest", limit: "5" });
    const page = await fetch(base + "/techniques?" + query).then((r) =>
      r.json(),
    );
    assert.equal(
      page.total,
      records.filter((t) => t.category === category).length,
    );
    assert.ok(
      page.items.length <= 5 &&
        page.items.every((t) => t.category === category && !("body" in t)),
    );
    assert.deepEqual(
      page.items.map((t) => t.date),
      page.items
        .map((t) => t.date)
        .sort()
        .reverse(),
    );
    const detail = await fetch(base + "/techniques/" + page.items[0].id).then(
      (r) => r.json(),
    );
    assert.ok(detail.body.includes("##"));
    assert.equal(
      detail.lineage.sources.length,
      detail.lineage.source_urls.length,
    );
    const paper = (
      await fetch(
        base +
          "/sources?" +
          new URLSearchParams({
            q: "Online normalizer calculation for softmax",
          }),
      ).then((r) => r.json())
    ).items.find(
      (s) => s.title === "Online normalizer calculation for softmax",
    );
    assert.ok(
      paper &&
        paper.source_kind === "paper" &&
        paper.title_status === "verified",
    );
    const paperTechniques = await fetch(
      base +
        "/techniques?" +
        new URLSearchParams({
          q: "Online normalizer calculation for softmax",
          match: "all",
        }),
    ).then((r) => r.json());
    assert.ok(paperTechniques.total > 0);
    const sources = await fetch(base + "/sources?kind=project&limit=1").then(
      (r) => r.json(),
    );
    const source = sources.items[0];
    const filtered = await fetch(
      base + "/techniques?" + new URLSearchParams({ source: source.id }),
    ).then((r) => r.json());
    assert.equal(filtered.total, source.count);
    assert.ok(
      filtered.items.every((t) =>
        t.projects.some((p) => p.project === source.id),
      ),
    );
    const external = (
      await fetch(base + "/sources?kind=external&limit=1").then((r) => r.json())
    ).items[0];
    let externalTotal = 0;
    for (const { kind, count } of compactMeta.sourceTypes) {
      const results = await fetch(
        base +
          "/sources?" +
          new URLSearchParams({
            kind: "external",
            source_kind: kind,
            limit: "100",
          }),
      ).then((r) => r.json());
      assert.equal(results.total, count);
      assert.ok(
        results.items.every(
          (s) => s.kind === "external" && s.source_kind === kind,
        ),
      );
      externalTotal += count;
    }
    assert.equal(
      externalTotal,
      fullSources.filter((s) => s.kind === "external").length,
    );
    for (const kind of ["repository", "paper", "web_page"])
      assert.ok(
        compactMeta.sourceTypes.some(
          (type) => type.kind === kind && type.count > 0,
        ),
      );
    const specificPaper = await fetch(
      base +
        "/sources?" +
        new URLSearchParams({
          source_kind: "paper",
          q: "Online normalizer calculation for softmax",
        }),
    ).then((r) => r.json());
    assert.ok(
      specificPaper.items.some(
        (s) => s.source_kind === "paper" && s.title_status === "verified",
      ),
    );
    const conflicting = await fetch(
      base + "/sources?kind=project&source_kind=paper",
    ).then((r) => r.json());
    assert.equal(conflicting.total, 0);
    const refs = await fetch(
      base + "/techniques?" + new URLSearchParams({ source: external.id }),
    ).then((r) => r.json());
    assert.equal(refs.total, external.count);
    assert.equal((await fetch(base + "/techniques/missing")).status, 404);
    assert.equal((await fetch(base + "/raw/harvest.jsonl")).status, 404);
    assert.ok(
      (await fetch(base + "/techniques?limit=999999").then((r) => r.json()))
        .items.length <= 100,
    );
  } finally {
    child.kill();
    await once(child, "exit");
  }
});
