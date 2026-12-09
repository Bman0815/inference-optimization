import collections, concurrent.futures, json, re, subprocess, time, urllib.parse, xml.etree.ElementTree as ET
from pathlib import Path
import requests, bs4

# Optional network refresh. Core browser builds require neither Python nor network.
browser = Path(__file__).resolve().parents[1]
urls = json.loads(
    subprocess.check_output(
        [
            "node",
            "--input-type=module",
            "-e",
            "import { readTechniques } from './scripts/read-techniques.mjs'; console.log(JSON.stringify([...new Set(readTechniques().flatMap(t=>t.lineage.source_urls))].sort()));",
        ],
        cwd=browser,
        text=True,
    )
)
output = browser / ".generated" / "source-metadata.json"
output.parent.mkdir(parents=True, exist_ok=True)
if output.exists():
    cache = json.loads(output.read_text())
else:
    # Preserve hand-verified titles already present in the canonical Markdown.
    cache = json.loads(
        subprocess.check_output(
            [
                "node",
                "--input-type=module",
                "-e",
                "import { readSources } from './scripts/read-sources.mjs'; console.log(JSON.stringify(Object.fromEntries([...readSources()].filter(([_,s])=>s.title_status==='verified'))));",
            ],
            cwd=browser,
            text=True,
        )
    )


def persist():
    output.write_text(json.dumps(cache, ensure_ascii=False, indent=2) + "\n")


def clean(text):
    return re.sub(r"\s+", " ", str(text or "")).strip()[:350]


def setmeta(
    u, title, kind, metadata_url, description=None, published=None, status="verified"
):
    if not clean(title):
        return
    parsed = urllib.parse.urlsplit(metadata_url)
    metadata_url = urllib.parse.urlunsplit(
        ("https", parsed.netloc, parsed.path, "", "")
    )
    row = {
        "url": u,
        "title": clean(title),
        "kind": kind,
        "title_status": status,
        "metadata_url": metadata_url,
    }
    if description and clean(description):
        row["description"] = clean(description)
    if published:
        row["published"] = published[:10]
    cache[u] = row


def chunks(xs, n):
    return [xs[i : i + n] for i in range(0, len(xs), n)]


def parts(u):
    p = urllib.parse.urlsplit(u)
    return p.hostname, p.path.strip("/").split("/")


# arXiv bulk metadata; group versioned/HTML/PDF URLs by paper ID.
papers = collections.defaultdict(list)
for u in urls:
    h, _ = parts(u)
    if h == "arxiv.org":
        m = re.search(r"\d{4}\.\d{4,5}", u)
        if m:
            papers[m.group()].append(u)
ns = {"a": "http://www.w3.org/2005/Atom"}
for batch in chunks(list(papers), 30):
    if all(all(u in cache for u in papers[i]) for i in batch):
        continue
    try:
        resp = requests.get(
            "https://export.arxiv.org/api/query",
            params={"id_list": ",".join(batch), "max_results": len(batch)},
            timeout=35,
            headers={"User-Agent": "InferenceTechniquesCatalog/1.0"},
        )
        resp.raise_for_status()
        for entry in ET.fromstring(resp.text).findall("a:entry", ns):
            link = entry.findtext("a:id", namespaces=ns) or ""
            m = re.search(r"\d{4}\.\d{4,5}", link)
            if not m or m.group() not in papers:
                continue
            ident = m.group()
            title = entry.findtext("a:title", namespaces=ns)
            if not title or title.strip().lower() == "error":
                continue
            for u in papers[ident]:
                setmeta(
                    u,
                    title,
                    "paper",
                    "https://arxiv.org/abs/" + ident,
                    published=entry.findtext("a:published", namespaces=ns),
                )
    except Exception as e:
        print("arxiv batch", type(e).__name__, str(e)[:150], flush=True)
    persist()
    print(
        "arxiv verified",
        sum(u in cache for v in papers.values() for u in v),
        flush=True,
    )
    time.sleep(3)
# GitHub public repository metadata and issue/PR/discussion titles.
repos = collections.defaultdict(list)
items = collections.defaultdict(list)
for u in urls:
    h, v = parts(u)
    if h not in ("github.com", "raw.githubusercontent.com") or len(v) < 2:
        continue
    if v[0] in (
        "topics",
        "orgs",
        "features",
        "search",
        "login",
        "sponsors",
        "marketplace",
        "collections",
    ):
        continue
    repos[(v[0], v[1].removesuffix(".git"))].append(u)
    if (
        h == "github.com"
        and len(v) >= 4
        and v[2] in ("pull", "issues", "discussions")
        and v[3].isdigit()
    ):
        items[(v[0], v[1].removesuffix(".git"), v[2], int(v[3]))].append(u)


def gql(fields):
    query = "{" + "".join(fields) + "}"
    p = subprocess.run(
        ["gh", "api", "graphql", "-f", "query=" + query],
        capture_output=True,
        text=True,
        timeout=45,
    )
    try:
        return json.loads(p.stdout).get("data") or {}
    except Exception:
        return {}


q = json.dumps
repo_meta = {}
for batch in chunks(list(repos), 35):
    fields = [
        f"r{i}:repository(owner:{q(o)},name:{q(r)}){{nameWithOwner description isPrivate url}}"
        for i, (o, r) in enumerate(batch)
    ]
    try:
        d = gql(fields)
    except Exception:
        d = {}
    for i, key in enumerate(batch):
        v = d.get("r" + str(i))
        if not v or v.get("isPrivate") is not False:
            continue
        repo_meta[key] = v
        for u in repos[key]:
            if u not in cache:
                setmeta(
                    u,
                    v["nameWithOwner"],
                    "repository",
                    v["url"],
                    description=v.get("description"),
                )
    persist()
    print("public github repos", len(repo_meta), flush=True)
for batch in chunks([key for key in items if key[:2] in repo_meta], 25):
    fields = []
    for i, (o, r, kind, num) in enumerate(batch):
        field = {"pull": "pullRequest", "issues": "issue", "discussions": "discussion"}[
            kind
        ]
        fields.append(
            f"r{i}:repository(owner:{q(o)},name:{q(r)}){{isPrivate {field}(number:{num}){{title url createdAt}}}}"
        )
    try:
        d = gql(fields)
    except Exception:
        d = {}
    for i, key in enumerate(batch):
        v = d.get("r" + str(i))
        if not v or v.get("isPrivate") is not False:
            continue
        field = {"pull": "pullRequest", "issues": "issue", "discussions": "discussion"}[
            key[2]
        ]
        item = v.get(field)
        if not item:
            continue
        for u in items[key]:
            setmeta(
                u,
                item["title"],
                {
                    "pull": "pull_request",
                    "issues": "issue",
                    "discussions": "discussion",
                }[key[2]],
                item["url"],
                published=item.get("createdAt"),
            )
    persist()
    print(
        "github item titles",
        sum(
            1
            for u in cache
            if cache[u]["kind"] in ("pull_request", "issue", "discussion")
        ),
        flush=True,
    )
# HF: read public API metadata only; no authentication is used.
hf = collections.defaultdict(list)
for u in urls:
    h, v = parts(u)
    if h == "huggingface.co" and len(v) > 1:
        kind = "model"
        if v[0] in ("datasets", "spaces"):
            kind = {"datasets": "dataset", "spaces": "space"}[v[0]]
            v = v[1:]
        if len(v) > 1 and v[0] not in (
            "docs",
            "blog",
            "papers",
            "collections",
            "organizations",
            "learn",
        ):
            hf[(kind, "/".join(v[:2]))].append(u)


def hf_fetch(key):
    kind, repo = key
    api = f"https://huggingface.co/api/{kind}s/{repo}"
    try:
        r = requests.get(
            api, timeout=15, headers={"User-Agent": "InferenceTechniquesCatalog/1.0"}
        )
        if not r.ok:
            return
        d = r.json()
        if d.get("private") is not False:
            return
        title = (
            (d.get("cardData") or {}).get("model_name")
            or d.get("id")
            or d.get("modelId")
        )
        if not isinstance(title, str):
            title = d.get("id") or repo
        for u in hf[key]:
            setmeta(u, title, kind, api, published=d.get("createdAt"))
    except Exception:
        pass


with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
    list(pool.map(hf_fetch, hf))
persist()
print("HF verified", sum(u in cache for v in hf.values() for u in v), flush=True)


# General public web pages: extract published HTML title, not article contents.
# No credentials, and do not follow redirects to network/private addresses.
def general(u):
    h, path = parts(u)
    if (
        u in cache
        or h in ("github.com", "raw.githubusercontent.com", "x.com", "twitter.com")
        or h == "arxiv.org"
        and "pdf" in path
    ):
        return
    try:
        import ipaddress, socket

        def safe_host(host):
            if not host:
                return False
            return all(
                ipaddress.ip_address(a[4][0]).is_global
                for a in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
            )

        url = u
        for _ in range(5):
            if not safe_host(urllib.parse.urlsplit(url).hostname):
                return
            r = requests.get(
                url,
                timeout=(5, 10),
                allow_redirects=False,
                stream=True,
                headers={
                    "User-Agent": "InferenceTechniquesCatalog/1.0",
                    "Accept": "text/html,application/xhtml+xml",
                },
            )
            if r.is_redirect:
                target = urllib.parse.urljoin(url, r.headers["Location"])
                r.close()
                if urllib.parse.urlsplit(target).scheme != "https":
                    return
                url = target
                continue
            break
        else:
            return
        with r:
            if not r.ok or "html" not in r.headers.get("Content-Type", "").lower():
                return
            raw = b""
            for block in r.iter_content(32768):
                raw += block
                if b"</head>" in raw.lower() or len(raw) > 524288:
                    break
        soup = bs4.BeautifulSoup(raw, "html.parser")
        title = None
        for k, v in [
            ("name", "citation_title"),
            ("property", "og:title"),
            ("name", "twitter:title"),
        ]:
            m = soup.find("meta", attrs={k: v})
            if m and m.get("content"):
                title = m["content"]
                break
        if not title and soup.title:
            title = soup.title.get_text()
        title = clean(title)
        if not title or re.search(
            r"(?i)^(?:just a moment|access denied|attention required|sign in|log in|page not found|404|forbidden|request blocked|error|not found|unauthorized|verify|human verification|robot check|rate limit)",
            title,
        ):
            return
        if title.lower() in ("github", "hugging face", "arxiv.org", "x", "twitter"):
            return
        setmeta(u, title, "paper" if h == "arxiv.org" else "web_page", url)
    except Exception:
        pass


pending = [u for u in urls if u not in cache]
with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
    list(pool.map(general, pending))
persist()
print("Verified titles", len(cache), "of", len(urls), flush=True)
# Do not invent titles for inaccessible references. Their URLs remain visible.
