# Publication policy

This repository is a separate distribution snapshot. Its public history contains only the privacy-reviewed corpus, public source metadata and browser implementation. The private mining records and their Git history are excluded.

## Data selection

The export keeps technical descriptions, project labels, classes, hardware and model features, reported results, statuses, observation dates, related technique IDs and external citations. It excludes raw harvest IDs, evidence sections, private repository and transcript locators, internal revision metadata, credentials, private network identifiers and personal details. Public citations and professional credits remain when relevant. Source dates indicate documented use rather than claiming publication dates.

The API reads only the generated SQLite catalog built from the public technique and source Markdown files; it does not read private repositories, transcripts or workspace directories.

## Release checks

1. Export a snapshot from the curated technique pages, never the raw harvest.
2. Review free text as well as metadata for identities, contact information, local paths, hostnames, addresses, account and session identifiers, credentials, private URLs, personal anecdotes and confidential project data.
3. Review source links, titles and credits for public visibility, accuracy and permission to quote. Prefer original technical explanations over copied source code. Check any retained third-party excerpt against its applicable license, including required attribution and notices; if permission is uncertain, reformulate the idea independently. See [NOTICE.md](../NOTICE.md). Keep relevant public attribution. Remove URL query parameters and private locators.
4. From `browser/`, run `npm test` to check schema, identifier patterns, URL constraints and API behavior. Supply owner-specific terms through the private environment using `PUBLIC_DENY_TERMS` (comma-separated); do not commit those terms.
5. Run [Gitleaks](https://github.com/gitleaks/gitleaks) locally against the distribution and its reachable Git history. Investigate every finding; a scanner match may be an ordinary technical identifier.
6. Review technical results and project details for disclosure authorization, third-party rights, confidential benchmark or challenge information, and re-identification risk before publishing. Do not push the private repository or its history.

Pattern matching cannot establish that a corpus is anonymous or that all third-party material is authorized for redistribution. Human review of the release is still required. This policy follows the distinction between direct identifiers and indirect disclosure risks described in [NIST SP 800-188](https://csrc.nist.gov/pubs/sp/800/188/final), and GitHub's [guidance on sensitive repository history](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository).

## Dataset fields

Each technique Markdown file includes a stable ID, name, primary and secondary categories, summary, hardware, hardware and model features, model names, bottleneck, project observations (project, status, date and reported result), lineage (origin, credit, confidence and external source URLs), related IDs, and a Markdown body.

The source directory is derived from project observations and external URLs; the browser shows technique associations as evidence of each source's relevance.
