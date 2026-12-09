# Inference Techniques

A growing library of techniques for making LLM inference faster and more efficient, collected from engine implementations, research papers, and benchmark experiments. Includes what worked, what failed, and the conditions behind the results.

**[Browse the library →](https://inference-optimization.lxe.co/)**

## Explore the corpus

- [Techniques](techniques/) — kernels, quantization, caching, speculation, scheduling, serving, and measurement.
- [Sources](sources/) — papers, repositories, and public references.
- [Browser](browser/) — search by relevance, hardware, model, class, and source.

Markdown is the source of truth. Each technique contains implementation details, measured results, tradeoffs, and linked references. SQLite and its FTS5 index are generated from the Markdown.

## Use with agents

Clone the repository and search the Markdown, or query the public API:

```sh
curl -G 'https://inference-optimization.lxe.co/api/techniques' \
  --data-urlencode 'q=warp specialization' \
  --data-urlencode 'hardware=H200'
```

## Run locally

Node.js 22.12+:

```sh
cd browser
npm ci --include=dev
npm run build
npm start
```

Open [localhost:4174](http://127.0.0.1:4174).

[Agent contribution guide](AGENTS.md) · [API reference](docs/usage.md) · [Publication policy](docs/publication.md)

Original content and code: [CC0 1.0 Universal](LICENSE). [Third-party terms and notices](NOTICE.md) apply to referenced material.
