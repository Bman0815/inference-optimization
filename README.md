# Inference Techniques

A library of inference optimization techniques covering GPU kernels, quantization, caching, speculative decoding, scheduling, serving and measurement. Each Markdown file describes a technique's mechanism, implementation, observed results, tradeoffs and references.

**Browse the library:** [inference-optimization.lxe.co](https://inference-optimization.lxe.co/)

The Markdown corpus is the source of truth. It can be read directly in GitHub, searched with ordinary command-line tools, or supplied to an LLM without running the browser.

## Repository

```text
techniques/           Technique Markdown files, grouped by class
sources/              Public source titles and bibliographic metadata
browser/              React catalog UI and read-only Node.js API
  scripts/            Markdown parser, SQLite catalog generator and browser tests
  src/                Frontend
  server.mjs          API and static file server
  .generated/         Generated SQLite catalog (ignored)
  dist/               Built frontend (ignored)
docs/publication.md   Data selection and release checks
```

## Read and edit techniques

Open any file under [techniques/](techniques/). Each file starts with YAML frontmatter followed by Markdown prose.

- `id`, `name`, `category` and `summary` identify the technique.
- `hardware`, `hardware_features`, `models`, `model_features` and `bottleneck` describe applicability.
- `projects` lists observations, including project labels, statuses, dates and results.
- `lineage` records the origin, credit, confidence and external URLs.
- `secondary_categories` and `related` connect the technique to other classes and entries.

Use a stable kebab-case ID, with the file at `techniques/<category>/<id>.md`. To add an entry, follow the structure of an existing technique and cite the evidence for any claimed result. Edit the Markdown when facts change; do not edit the generated SQLite database. Inline links and the References and Related techniques sections are part of each Markdown file. From `browser/`, run `node scripts/link-references.mjs` to link unambiguous PR numbers, paper identifiers, source titles and related technique IDs; ambiguous references are left unlinked rather than guessed.

## Run the browser

Requires Node.js 22.12+ and npm. SQLite is built into Node.js; no database service is required.

```sh
cd browser
npm ci --include=dev
npm run build
npm start
```

Open [http://127.0.0.1:4174](http://127.0.0.1:4174). Search the full corpus, filter by class, source, hardware or model, sort by relevance, name or date, and browse the associated project and external references.

The build reads every technique Markdown file, validates its frontmatter, generates `browser/.generated/catalog.sqlite` (including an FTS5 index and normalized hardware/model tags) and compiles the UI. The API opens the generated database read-only. To update the catalog after editing Markdown, stop the server, run `npm run catalog` and start it again. Rebuild the frontend only when its code changes.

The server binds to loopback by default. Set `PORT` to change the port, or set `HOST` explicitly for a network deployment. For frontend development, run the API and `npm run dev` in separate terminals from `browser/`.

## API

All endpoints return JSON and are read-only.

| Endpoint | Parameters |
| --- | --- |
| `GET /api/meta` | Class counts, hardware and model tags, and source identifiers |
| `GET /api/techniques` | `q`, `category`, `source`, `citation`, `hardware`, `model`, `sort` (relevance, name, category, source, newest, oldest), `match` (auto, all, any, literal), `limit`, `offset` |
| `GET /api/techniques/:id` | Technique ID; includes Markdown body |
| `GET /api/sources` | `q`, `kind` (project, external), `sort` (count, name, newest), `limit`, `offset` |

List endpoints return `{ total, items }`. The default limit is 24, capped at 100. Source identifiers are canonical strings from `/api/meta`; URL-encode them in queries. Repository file links, paper versions, and equivalent reference URLs are grouped under their canonical source. Older URL filters resolve to the same group; use `citation` for an exact original URL.

```sh
curl 'http://127.0.0.1:4174/api/techniques?q=attention&sort=newest&limit=5'
```

## Retrieval for agents

Use the API metadata endpoint to discover valid tags, classes and sources. Hardware and model tags group explicitly named devices and model variants from the frontmatter; the original labels remain available in each technique's metadata for benchmark context.

Free-text queries use SQLite FTS5 with stemming and relevance ranking that favors names, summaries and tags. By default, search first matches all meaningful query terms, then falls back to any term if no records match. The response's `match` field reports the mode used. Use `match=all` for strict matching, `match=any` for broad ranked retrieval, or `match=literal` for an exact substring such as a code identifier or URL. FTS5 is lexical retrieval, not vector similarity.

```sh
curl -G 'http://127.0.0.1:4174/api/techniques' \
  --data-urlencode 'q=warp specialization' \
  --data-urlencode 'hardware=H200' \
  --data-urlencode 'sort=relevance'
```

Read the full Markdown body of relevant results with `GET /api/techniques/:id`. To browse techniques associated with a cited URL, use its exact `source` identifier. Search `GET /api/sources?q=...` for a paper title, repository name or URL, then use the result's `id` as the source filter. The same evidence can be searched locally with `rg` in `techniques/`.

## Sources

The [sources/](sources/) Markdown files contain source titles, reference types, publication or creation dates where available, and the public URL used to retrieve the metadata. Technique files reference sources by URL, so titles stay in one canonical place. The browser presents each canonical source once and retains all original citation URLs for provenance. The catalog builder joins them into each technique's API response as `lineage.sources` and indexes their titles in FTS5.

A `verified` title comes from the source's public metadata or publication itself. A `locator` label identifies a post by the author named in its URL. If a title cannot be verified, `title_status` is `unavailable` and the UI displays the URL rather than guessing.

To enrich newly added citations (optional; normal builds are offline), run from `browser/`:

```sh
# Requires Python requests and beautifulsoup4, and the authenticated GitHub CLI.
python scripts/gather-source-metadata.py
node scripts/write-sources.mjs
npm run catalog
```

Review the resulting source Markdown changes before committing them. The fetcher uses public metadata and excludes titles for private GitHub repositories.

## Verify changes

From `browser/`:

```sh
npm test                     # Rebuild the catalog; check corpus, database and API
npx playwright install chromium
npm run test:browser         # With the local server running
```

Dates represent observations recorded in the corpus and are not necessarily publication dates. Benchmark claims describe reported observations, not independent reproductions. See [publication policy](docs/publication.md) for privacy and disclosure checks before releasing material.
