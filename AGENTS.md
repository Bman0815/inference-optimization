# Inference Techniques

This repository catalogs reusable LLM inference optimizations and their experimental evidence. It is intended for engineers and agents researching kernel design, quantization, memory, model execution, serving, and measurement.

## Find existing techniques

The canonical corpus is `techniques/<category>/<id>.md`, with YAML frontmatter and Markdown descriptions. Search it with `rg` or use the [public browser](https://inference-optimization.lxe.co/) and read-only API.

- `GET /api/meta?include_sources=false`: available classes, hardware and model tags, plus the source count. Omit the parameter only when the full source catalog is needed.
- `GET /api/techniques?q=...`: ranked full-text search; combine with `category`, `hardware`, `model`, and `source`.
- `GET /api/techniques/:id`: full technique and references.
- `GET /api/sources?q=...`: look up a paper, repository, or URL. Filter external references with `source_kind` (e.g. `paper`, `repository`, `web_page`).

Read the full entry and its related techniques before drawing conclusions. Check the reported hardware, model, workload, and status of each observation.

## Contribute a technique

1. Search for the mechanism, alternate names, and related techniques first. Extend an existing entry if the underlying idea is the same; create a new one only for a distinct reusable technique.
2. Choose an existing category and a stable kebab-case ID. Use an existing Markdown file in that category as the schema and writing template.
3. Explain what the technique does, how it works, where it applies, measured results, and tradeoffs or failure cases. Preserve the measurement conditions and exact reported numbers. Record negative results and unmeasured ideas honestly.
4. Add hardware, model, project observation, and lineage metadata. Use YAML block lists with quoted strings where necessary (especially values containing colons or commas). Put complete device names in hardware entries; retain measurement details such as clock rates and memory sizes as context, not filter tags. Distinguish original experimentation from prior art. Use direct public paper, repository, PR, or documentation URLs. Do not invent attribution, dates, benchmark results, or source titles.
5. Link related technique IDs and citations in the prose. Source metadata belongs in `sources/`; if a title cannot be verified, mark it unavailable rather than guessing.
6. Write original analysis and illustrative examples. Do not reproduce upstream code, paper text, figures, or other protected material unless its terms permit redistribution and you preserve required notices. Prefer describing the mechanism or writing independent pseudocode; upstream citations do not confer license rights. The original contribution is dedicated under CC0; see [NOTICE.md](NOTICE.md).
7. Remove personal identifiers, private paths, credentials, internal hostnames, account and session IDs, and unrelated personal material. Do not copy raw transcripts or private repository history into this public corpus.

## Validate and commit

From `browser/`:

```sh
node scripts/link-references.mjs
npm test
npm run build
```

If new citations were added, update their source metadata first; see [the usage guide](docs/usage.md#sources) for the enrichment workflow. Review the Markdown diff and [publication policy](docs/publication.md).

Keep SQLite databases, build artifacts, and dependencies out of Git. Commit only the relevant changes with a descriptive semantic message, such as `feat(corpus): document tiled KV-cache prefetch`. Do not publish or deploy without explicit authorization.
