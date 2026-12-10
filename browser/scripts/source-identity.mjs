// Canonicalize source identities, not citation locators. The original URLs
// (including revisions and line anchors) remain available on each technique.
const githubReservedPaths = [
  "topics",
  "orgs",
  "features",
  "search",
  "login",
  "sponsors",
  "marketplace",
  "collections",
];

function pageUrl(value) {
  const url = new URL(value);
  url.hash = "";
  url.search = "";
  if (url.hostname === "github.com") {
    const parts = url.pathname.split("/");
    if (parts.length >= 3) {
      parts[1] = parts[1].toLowerCase();
      parts[2] = parts[2].replace(/\.git$/i, "").toLowerCase();
    }
    url.pathname = parts.join("/");
  }
  if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/+$/, "");
  return url.toString().replace(/\/$/, "");
}

export function sourceIdentity(citation, metadata = {}) {
  const cited = new URL(citation);
  const verified =
    metadata.title_status === "verified" && metadata.metadata_url;
  if (verified) {
    const origin = new URL(metadata.metadata_url);
    if (
      origin.hostname === "huggingface.co" &&
      /^\/api\/(models|datasets|spaces)\//.test(origin.pathname)
    ) {
      // The API metadata endpoint identifies the public repository. Use its
      // human-readable URL as the browseable source identity.
      origin.pathname = origin.pathname
        .replace(/^\/api\/models\//, "/")
        .replace(/^\/api\/(datasets|spaces)\//, "/$1/");
    }
    return pageUrl(origin.toString());
  }
  // A GitHub file/revision is still a repository citation. Issues, pulls and
  // discussions remain distinct sources when their own identity is known.
  if (["github.com", "raw.githubusercontent.com"].includes(cited.hostname)) {
    const [owner, repo, type, number] = cited.pathname
      .split("/")
      .filter(Boolean);
    if (owner && repo && !githubReservedPaths.includes(owner)) {
      const root = `https://github.com/${owner.toLowerCase()}/${repo.replace(/\.git$/i, "").toLowerCase()}`;
      if (
        ["pull", "issues", "discussions"].includes(type) &&
        /^\d+$/.test(number)
      )
        return `${root}/${type}/${number}`;
      return root;
    }
  }
  if (cited.hostname === "x.com") {
    const [handle, type, id] = cited.pathname.split("/").filter(Boolean);
    if (type === "status" && /^\d+$/.test(id))
      return `https://x.com/${handle.toLowerCase()}/status/${id}`;
  }
  return pageUrl(citation);
}

// A failed title lookup does not prevent classification from a recognizable URL.
function referenceKind(id) {
  const { hostname, pathname } = new URL(id);
  const parts = pathname.split("/").filter(Boolean);
  if (
    hostname === "github.com" &&
    parts.length >= 2 &&
    !githubReservedPaths.includes(parts[0])
  ) {
    if (parts[2] === "pull" && /^\d+$/.test(parts[3])) return "pull_request";
    if (parts[2] === "issues" && /^\d+$/.test(parts[3])) return "issue";
    if (parts[2] === "discussions" && /^\d+$/.test(parts[3]))
      return "discussion";
    if (parts.length === 2) return "repository";
  }
  if (hostname === "arxiv.org" || hostname === "doi.org") return "paper";
  if (/\/papers?\/[^/]+\.pdf$/i.test(pathname)) return "paper";
  if (hostname === "x.com" && parts[1] === "status") return "post";
  return "web_page";
}

export function groupSources(records, metadata) {
  const groups = new Map(),
    citations = new Map();
  const priority = { verified: 2, locator: 1, unavailable: 0 };
  for (const url of new Set(records.flatMap((t) => t.lineage.source_urls))) {
    const original = metadata.get(url) || { url, title_status: "unavailable" };
    const id = sourceIdentity(url, original);
    const detail = { ...original, kind: original.kind || referenceKind(id) };
    citations.set(url, { ...detail, url, source_id: id });
    const current = groups.get(id);
    if (
      !current ||
      priority[detail.title_status] > priority[current.title_status] ||
      (priority[detail.title_status] === priority[current.title_status] &&
        url === id)
    ) {
      groups.set(id, { ...detail, url: id });
    }
  }
  return { groups, citations };
}
