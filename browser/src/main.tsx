import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  MantineProvider,
  createTheme,
  TextInput,
  Select,
  Button,
  Badge,
  Group,
  Stack,
  Text,
  Title,
  Paper,
  Pagination,
  Skeleton,
  Alert,
  ActionIcon,
  Anchor,
  Tooltip,
} from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import {
  IconSearch,
  IconX,
  IconBook2,
  IconExternalLink,
  IconArrowLeft,
  IconChevronRight,
  IconCode,
  IconBrandGithub,
  IconFilterOff,
  IconLayersIntersect,
  IconLink,
} from "@tabler/icons-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import "@mantine/core/styles.css";
import "./style.css";
import {
  readRoute,
  subscribeRoute,
  navigate,
  updateQuery,
  replaceQuery,
  goBack,
  pageNumber,
  useRestoreScroll,
  type Route,
} from "./navigation";

type Project = {
  project: string;
  status: string;
  date?: string;
  result?: string;
};
type SourceReference = {
  url: string;
  source_id?: string;
  title?: string;
  kind?: string;
  title_status?: "verified" | "locator" | "unavailable";
  published?: string;
  metadata_url?: string;
};
type Technique = {
  id: string;
  name: string;
  category: string;
  summary: string;
  date: string;
  hardware: string[];
  hardware_tags: string[];
  model_tags: string[];
  hardware_features: string[];
  model_features: string[];
  models: string[];
  bottleneck: string;
  projects: Project[];
  related: string[];
  lineage: {
    origin?: string;
    credit?: string[];
    confidence?: string;
    source_urls: string[];
    sources: SourceReference[];
  };
  body?: string;
};
type Source = {
  id: string;
  name: string;
  kind: "project" | "external";
  locator: string;
  citation_urls: string[];
  title?: string;
  title_status?: "verified" | "locator" | "unavailable";
  source_kind?: string;
  published?: string;
  count: number;
  categories: string[];
  description: string;
  firstDate: string | null;
  lastDate: string | null;
  examples: Pick<Technique, "id" | "name" | "summary">[];
};
type Meta = {
  total: number;
  categories: { id: string; count: number }[];
  sourceCount: number;
  sourceTypes: { kind: string; count: number }[];
  hardware: { name: string; count: number }[];
  models: { name: string; count: number }[];
  sources: Pick<
    Source,
    "id" | "name" | "locator" | "kind" | "count" | "citation_urls"
  >[];
};
type Page<T> = {
  total: number;
  items: T[];
  match?: "all" | "any" | "literal" | "none";
};

const categoryNames: Record<string, string> = {
  "quant-weights": "Weight quantization",
  "quant-calibration": "Calibration",
  "kv-cache": "KV cache",
  "attention-kernels": "Attention kernels",
  "linear-attention-ssm": "Linear attention & SSM",
  "gemm-gemv": "GEMM & GEMV",
  moe: "Mixture of experts",
  "offload-memory": "Memory & offload",
  "multi-gpu": "Multi-GPU",
  "launch-fusion": "Launch & fusion",
  speculative: "Speculative decoding",
  sampling: "Sampling",
  "prefill-batching": "Prefill & batching",
  "model-specific": "Model-specific",
  "cpu-kernels": "CPU kernels",
  "low-level-gpu": "Low-level GPU",
  numerics: "Numerics",
  "serving-system": "Serving systems",
  methodology: "Methodology",
  "hardware-os": "Hardware & OS",
};
const label = (category: string) => categoryNames[category] || category;
const size = 24;
const fmt = (n: number) => n.toLocaleString();
const projectLabel = (s: string) => s.replace(/^other:/, "");
const theme = createTheme({
  primaryColor: "teal",
  cursorType: "pointer",
  fontFamily: "Inter, system-ui, sans-serif",
  headings: { fontFamily: "Inter, system-ui, sans-serif", fontWeight: "650" },
  defaultRadius: "md",
  components: {
    TextInput: TextInput.extend({ defaultProps: { size: "md" } }),
    Select: Select.extend({
      defaultProps: { size: "md", allowDeselect: false, limit: 75 },
    }),
    Button: Button.extend({ defaultProps: { size: "md" } }),
  },
});

function useApi<T>(path: string | null) {
  type Result = {
    path: string | null;
    data: T | null;
    error: string;
    loading: boolean;
  };
  const [result, setResult] = useState<Result>({
    path: null,
    data: null,
    error: "",
    loading: false,
  });
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    setResult({ path, data: null, error: "", loading: true });
    fetch(path, { signal: controller.signal })
      .then((response) => {
        if (!response.ok)
          throw new Error(
            response.status === 404
              ? "This record was not found."
              : "Could not load the library.",
          );
        return response.json() as Promise<T>;
      })
      .then((data) => {
        if (!controller.signal.aborted)
          setResult({ path, data, error: "", loading: false });
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setResult({ path, data: null, error: error.message, loading: false });
      });
    return () => controller.abort();
  }, [path]);
  // A new route must never display records from the previous request.
  return result.path === path
    ? result
    : { path, data: null, error: "", loading: true };
}

function App() {
  const [route, setRoute] = useState(readRoute);
  useEffect(() => subscribeRoute(() => setRoute(readRoute())), []);
  function followLink(event: React.MouseEvent<HTMLElement>) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const target = event.target as Element;
    const href = target.closest("a")?.getAttribute("href");
    if (
      !href ||
      !/^#(?:techniques(?:\?|$)|sources(?:\?|$)|technique\/)/.test(href)
    )
      return;
    event.preventDefault();
    navigate(href.slice(1));
  }
  const meta = useApi<Meta>("/api/meta");
  const isSources = route.view === "sources";
  const id = route.view.startsWith("technique/") ? route.view.slice(10) : "";
  return (
    <>
      <header className="header">
        <div className="header-inner">
          <button className="brand" onClick={() => navigate("techniques")}>
            <span className="brand-icon">
              <IconBook2 size={22} stroke={1.8} />
            </span>
            <span>
              Inference Techniques<small>Research library</small>
            </span>
          </button>
          <nav aria-label="Main navigation">
            <button
              className={!isSources ? "active" : ""}
              aria-current={!isSources ? "page" : undefined}
              onClick={() => navigate("techniques")}
            >
              <IconLayersIntersect size={17} /> Techniques
            </button>
            <button
              className={isSources ? "active" : ""}
              aria-current={isSources ? "page" : undefined}
              onClick={() => navigate("sources")}
            >
              <IconLink size={17} /> Sources
            </button>
          </nav>
          <div className="header-links">
            <Tooltip label="Read-only JSON API">
              <Anchor
                href="/api/meta"
                className="header-link"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Read-only JSON API"
              >
                <IconCode size={17} aria-hidden="true" /> <span>API</span>
              </Anchor>
            </Tooltip>
            <Tooltip label="GitHub repository">
              <Anchor
                href="https://github.com/lxe/inference-optimization"
                className="header-link"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="GitHub repository"
              >
                <IconBrandGithub size={18} aria-hidden="true" />{" "}
                <span>GitHub</span>
              </Anchor>
            </Tooltip>
          </div>
        </div>
      </header>
      <main className="shell" onClick={followLink}>
        {meta.error && (
          <Alert color="red" title="Library unavailable">
            {meta.error}
          </Alert>
        )}
        {id ? (
          <Reader key={route.entry + id} id={id} route={route} />
        ) : isSources ? (
          <Sources key={route.entry} route={route} meta={meta.data} />
        ) : (
          <Library key={route.entry} meta={meta.data} route={route} />
        )}
      </main>
      <footer>
        Inference Techniques · Reported results and cited references.{" "}
        <Anchor href="/api/meta" size="xs">
          API metadata
        </Anchor>
        {" · "}
        <Anchor href="/NOTICE.txt" size="xs">
          CC0 &amp; source licenses
        </Anchor>
      </footer>
    </>
  );
}
function Search({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <TextInput
      size="md"
      label="Search"
      leftSection={<IconSearch size={19} />}
      aria-label="Search library"
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.currentTarget.value)}
      rightSection={
        value && (
          <ActionIcon
            variant="subtle"
            color="gray"
            onClick={() => onChange("")}
            aria-label="Clear search"
            size="lg"
          >
            <IconX size={17} />
          </ActionIcon>
        )
      }
    />
  );
}
function Library({ meta, route }: { meta: Meta | null; route: Route }) {
  const category = route.query.get("category") || "";
  const sourceFilter = route.query.get("source") || "";
  const selectedSource =
    meta?.sources.find(
      (s) => s.id === sourceFilter || s.citation_urls?.includes(sourceFilter),
    )?.id || sourceFilter;
  const search = route.query.get("q") || "";
  const hardware = route.query.get("hardware") || "";
  const model = route.query.get("model") || "";
  const sort = route.query.get("sort") || (search ? "relevance" : "name");
  const page = pageNumber(route.query);
  const change = (values: Record<string, string | number>) =>
    updateQuery("techniques", { page: 1, ...values });
  const [q] = useDebouncedValue(search, 220);
  const params = new URLSearchParams({
    q,
    category,
    source: sourceFilter,
    hardware,
    model,
    sort,
    limit: String(size),
    offset: String((page - 1) * size),
  });
  const list = useApi<Page<Technique>>(
    q === search ? "/api/techniques?" + params : null,
  );
  const resultCount = list.data?.total;
  useRestoreScroll(Boolean(list.data), route.scrollY);
  const filtered = Boolean(
    search ||
    category ||
    sourceFilter ||
    hardware ||
    model ||
    route.query.has("sort"),
  );
  const reset = () => replaceQuery("techniques");
  const changeCategory = (v: string) => change({ category: v });
  return (
    <>
      <div className="page-heading">
        <div>
          <Title order={1}>Techniques</Title>
          <Text c="dimmed" mt={6}>
            Explore inference optimizations by mechanism, hardware and source.
          </Text>
        </div>
        {meta && (
          <Text className="total-label">
            <b>{fmt(meta.total)}</b> techniques
            <br />
            <span>{meta.categories.length} classes</span>
          </Text>
        )}
      </div>
      <div className="library-grid">
        <aside className="sidebar" aria-label="Technique classes">
          <Text fw={600} size="sm" mb="xs">
            Classes
          </Text>
          <button
            className={"facet " + (!category ? "selected" : "")}
            aria-pressed={!category}
            onClick={() => changeCategory("")}
          >
            All techniques <span>{meta?.total ?? "—"}</span>
          </button>
          {meta?.categories.map((c) => (
            <button
              key={c.id}
              className={"facet " + (category === c.id ? "selected" : "")}
              aria-pressed={category === c.id}
              onClick={() => changeCategory(c.id)}
            >
              {label(c.id)}
              <span>{c.count}</span>
            </button>
          ))}
        </aside>
        <section className="results" aria-label="Techniques">
          <div className="toolbar">
            <Search
              value={search}
              onChange={(v) => change({ q: v })}
              placeholder="Search techniques, hardware, or models"
            />
            <div className="filter-row">
              <Select
                className="mobile-class"
                aria-label="Filter by class"
                label="Class"
                placeholder="All classes"
                value={category || null}
                clearable
                searchable
                onChange={(v) => changeCategory(v || "")}
                data={
                  meta?.categories.map((c) => ({
                    value: c.id,
                    label: label(c.id),
                  })) || []
                }
              />
              <Select
                className="source-filter"
                aria-label="Filter by source"
                label="Source"
                placeholder="All sources"
                value={selectedSource || null}
                clearable
                searchable
                onChange={(v) => change({ source: v || "" })}
                data={
                  meta
                    ? [
                        {
                          group: "Projects",
                          items: meta.sources
                            .filter((s) => s.kind === "project")
                            .map((s) => ({
                              value: s.id,
                              label: projectLabel(s.name),
                            })),
                        },
                        {
                          group: "External references",
                          items: meta.sources
                            .filter((s) => s.kind === "external")
                            .map((s) => ({ value: s.id, label: s.name })),
                        },
                      ]
                    : []
                }
              />
              <Select
                aria-label="Sort techniques"
                label="Sort by"
                value={sort}
                onChange={(v) => change({ sort: v || "name" })}
                data={[
                  { value: "relevance", label: "Relevance" },
                  { value: "name", label: "Name A–Z" },
                  { value: "category", label: "Class" },
                  { value: "source", label: "Project source" },
                  { value: "newest", label: "Newest first" },
                  { value: "oldest", label: "Oldest first" },
                ]}
              />
              {
                <Button
                  variant="default"
                  className="reset-filters"
                  leftSection={<IconFilterOff size={16} />}
                  onClick={reset}
                  disabled={!filtered}
                >
                  Reset
                </Button>
              }
            </div>
            <div className="tag-filters">
              <Select
                aria-label="Filter by hardware"
                label="Hardware"
                placeholder="All hardware"
                value={hardware || null}
                clearable
                searchable
                onChange={(v) => change({ hardware: v || "" })}
                data={
                  meta?.hardware.map((tag) => ({
                    value: tag.name,
                    label: tag.name,
                  })) || []
                }
              />
              <Select
                aria-label="Filter by model"
                label="Model"
                placeholder="All models"
                value={model || null}
                clearable
                searchable
                onChange={(v) => change({ model: v || "" })}
                data={
                  meta?.models.map((tag) => ({
                    value: tag.name,
                    label: tag.name,
                  })) || []
                }
              />
            </div>
          </div>
          <Group
            justify="space-between"
            className="result-head"
            role="status"
            aria-live="polite"
          >
            <Text size="sm" fw={600}>
              {resultCount === undefined
                ? list.error
                  ? "Techniques unavailable"
                  : "Loading techniques…"
                : fmt(resultCount) +
                  (resultCount === 1 ? " technique" : " techniques")}
            </Text>
            {resultCount !== undefined && resultCount > 0 && (
              <Text size="xs" c="dimmed">
                {(page - 1) * size + 1}–{Math.min(page * size, resultCount)} of{" "}
                {fmt(resultCount)}
              </Text>
            )}
          </Group>
          {list.data?.match === "any" && search && (
            <Text size="xs" c="dimmed" mb="sm">
              No exact term combination; showing results that match some search
              terms, ranked by relevance.
            </Text>
          )}
          <Status
            error={list.error}
            loading={list.loading || q !== search}
            empty={list.data?.total === 0}
          />
          <div className="record-list">
            {list.data?.items.map((t) => (
              <TechniqueRow key={t.id} t={t} />
            ))}
          </div>
          {list.data && list.data.total > size && (
            <Pagination
              mt="xl"
              size="sm"
              total={Math.ceil(list.data.total / size)}
              value={page}
              onChange={(v) => change({ page: v })}
            />
          )}
        </section>
      </div>
    </>
  );
}
function TechniqueRow({ t }: { t: Technique }) {
  const projects = [...new Set(t.projects.map((p) => p.project))];
  return (
    <a className="technique-row" href={"#technique/" + t.id}>
      <div className="record-content">
        <Group gap={8}>
          <Badge variant="light" color="teal" radius="sm">
            {label(t.category)}
          </Badge>
          {t.date && (
            <Text size="xs" c="dimmed" className="date">
              {t.date}
            </Text>
          )}
        </Group>
        <Title order={2}>{t.name}</Title>
        <Text size="sm" className="summary">
          {t.summary}
        </Text>
        <div className="row-meta">
          {projects.slice(0, 3).map((p) => (
            <span key={p}>{projectLabel(p)}</span>
          ))}
          {projects.length > 3 && <span>+{projects.length - 3}</span>}
          {t.hardware?.[0] && <span className="hardware">{t.hardware[0]}</span>}
          {t.model_tags?.[0] && (
            <span className="model-meta">{t.model_tags[0]}</span>
          )}
        </div>
      </div>
      <IconChevronRight className="row-chevron" size={18} />
    </a>
  );
}
function Status({
  error,
  loading,
  empty,
}: {
  error: string;
  loading: boolean;
  empty: boolean;
}) {
  if (error)
    return (
      <Alert color="red" title="Unable to load records">
        {error}{" "}
        <Button variant="subtle" onClick={() => location.reload()}>
          Retry
        </Button>
      </Alert>
    );
  if (loading)
    return (
      <Stack gap="sm">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} height={112} radius="md" />
        ))}
      </Stack>
    );
  if (empty)
    return (
      <Paper withBorder p="xl">
        <Title order={3}>No matching records</Title>
        <Text c="dimmed" mt="xs">
          Try a different search or clear a filter.
        </Text>
      </Paper>
    );
  return null;
}
const sourceKindLabel: Record<string, string> = {
  paper: "Paper",
  repository: "Repository",
  pull_request: "Pull request",
  issue: "Issue",
  discussion: "Discussion",
  model: "Model",
  dataset: "Dataset",
  space: "Space",
  post: "Social post",
  web_page: "Web page",
};
const sourceTypeOptions = [
  ["repository", "Repositories"],
  ["paper", "Papers"],
  ["web_page", "Websites"],
  ["pull_request", "Pull requests"],
  ["model", "Models"],
  ["post", "Posts"],
  ["issue", "Issues"],
  ["dataset", "Datasets"],
  ["discussion", "Discussions"],
  ["space", "Spaces"],
] as const;

function SourceFilterButton({
  selected,
  children,
  onClick,
  count,
}: {
  selected: boolean;
  children: React.ReactNode;
  onClick: () => void;
  count?: number;
}) {
  return (
    <Button
      type="button"
      className="source-type-button"
      aria-pressed={selected}
      variant={selected ? "light" : "default"}
      color="teal"
      onClick={onClick}
    >
      {children}
      {count !== undefined && (
        <span className="source-type-count">{fmt(count)}</span>
      )}
    </Button>
  );
}

function Sources({ route, meta }: { route: Route; meta: Meta | null }) {
  const search = route.query.get("q") || "";
  const sourceKind = route.query.get("source_kind") || "";
  const kind = sourceKind ? "external" : route.query.get("kind") || "";
  const externalCount = meta?.sourceTypes?.reduce(
    (sum, source) => sum + source.count,
    0,
  );
  const typeCounts = new Map(
    meta?.sourceTypes?.map((source) => [source.kind, source.count]),
  );
  const sort = route.query.get("sort") || "count";
  const page = pageNumber(route.query);
  const change = (values: Record<string, string | number>) =>
    updateQuery("sources", { page: 1, ...values });
  const [q] = useDebouncedValue(search, 220);
  const list = useApi<Page<Source>>(
    q === search
      ? "/api/sources?" +
          new URLSearchParams({
            q,
            kind,
            source_kind: sourceKind,
            sort,
            limit: String(size),
            offset: String((page - 1) * size),
          })
      : null,
  );
  useRestoreScroll(Boolean(list.data), route.scrollY);
  return (
    <>
      <div className="page-heading">
        <div>
          <Title order={1}>Sources</Title>
          <Text c="dimmed" mt={6}>
            Project observations and external references associated with
            techniques.
          </Text>
        </div>
      </div>
      <div className="source-toolbar">
        <Search
          value={search}
          onChange={(v) => change({ q: v })}
          placeholder="Search sources or techniques"
        />
        <Select
          aria-label="Sort sources"
          label="Sort by"
          value={sort}
          onChange={(v) => change({ sort: v || "count" })}
          data={[
            { value: "count", label: "Most techniques" },
            { value: "name", label: "Name A–Z" },
            { value: "newest", label: "Latest observed" },
          ]}
        />
      </div>
      <div className="source-filters">
        <div className="source-filter-label" id="source-type-label">
          Source type
        </div>
        <div
          className="source-scope"
          role="group"
          aria-labelledby="source-type-label"
        >
          {[
            { value: "", name: "All sources", count: meta?.sourceCount },
            {
              value: "project",
              name: "Projects",
              count:
                meta && externalCount !== undefined
                  ? meta.sourceCount - externalCount
                  : undefined,
            },
            { value: "external", name: "External", count: externalCount },
          ].map((option) => (
            <SourceFilterButton
              key={option.value}
              selected={kind === option.value}
              onClick={() => change({ kind: option.value, source_kind: "" })}
              count={option.count}
            >
              {option.name}
            </SourceFilterButton>
          ))}
        </div>
        {kind === "external" && (
          <div
            className="source-subtypes"
            role="group"
            aria-label="External reference type"
          >
            <SourceFilterButton
              selected={!sourceKind}
              onClick={() => change({ kind: "external", source_kind: "" })}
            >
              All external
            </SourceFilterButton>
            {sourceTypeOptions
              .filter(
                ([value]) =>
                  !meta || typeCounts.has(value) || sourceKind === value,
              )
              .map(([value, name]) => (
                <SourceFilterButton
                  key={value}
                  selected={sourceKind === value}
                  onClick={() =>
                    change({ kind: "external", source_kind: value })
                  }
                >
                  {name}
                </SourceFilterButton>
              ))}
          </div>
        )}
      </div>
      <Group
        className="result-head"
        justify="space-between"
        role="status"
        aria-live="polite"
      >
        <Text fw={600} size="sm">
          {list.data
            ? fmt(list.data.total) +
              (list.data.total === 1 ? " source" : " sources")
            : list.error
              ? "Sources unavailable"
              : "Loading sources…"}
        </Text>
        <Text c="dimmed" size="xs">
          Date ranges reflect observations; publication dates are labeled.
        </Text>
      </Group>
      <Status
        error={list.error}
        loading={list.loading || q !== search}
        empty={list.data?.total === 0}
      />
      <div className="record-list">
        {list.data?.items.map((s) => (
          <article key={s.id} className="source-row">
            <div className="source-main">
              <Group gap={8}>
                <Badge
                  variant="light"
                  color={s.kind === "project" ? "teal" : "gray"}
                  radius="sm"
                >
                  {s.kind === "project"
                    ? "Project"
                    : sourceKindLabel[s.source_kind || ""] ||
                      "External reference"}
                </Badge>
                {s.lastDate && (
                  <Text c="dimmed" size="xs" className="date">
                    {s.firstDate === s.lastDate
                      ? s.lastDate
                      : s.firstDate + " – " + s.lastDate}
                  </Text>
                )}
              </Group>
              <Title order={2}>
                {s.kind === "project" ? (
                  projectLabel(s.name)
                ) : (
                  <Anchor
                    href={s.id}
                    target="_blank"
                    rel="noopener noreferrer"
                    inherit
                  >
                    {s.name} <IconExternalLink size={14} />
                  </Anchor>
                )}
              </Title>
              {s.kind === "external" && s.name !== s.locator && (
                <Text size="xs" c="dimmed" className="source-locator">
                  {s.locator}
                </Text>
              )}
              {s.kind === "external" && s.title_status === "unavailable" && (
                <Text size="xs" c="dimmed" mb={4}>
                  Title unavailable
                </Text>
              )}
              {s.published && (
                <Text size="xs" c="dimmed" mb={4}>
                  {s.source_kind === "paper" ? "Published" : "Source date"}{" "}
                  {s.published}
                </Text>
              )}
              <Text c="dimmed" size="sm" className="source-description">
                {s.description}
              </Text>
              <Text c="dimmed" size="xs" mt={5}>
                {s.categories.slice(0, 5).map(label).join(" · ")}
                {s.categories.length > 5 &&
                  " · +" + (s.categories.length - 5) + " classes"}
              </Text>
              {s.citation_urls?.length > 1 && (
                <details className="source-citations">
                  <summary>{s.citation_urls.length} citation links</summary>
                  <Stack gap={6} mt={6}>
                    {s.citation_urls.map((url) => (
                      <Anchor
                        key={url}
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        size="xs"
                      >
                        {url.replace(/^https:\/\//, "")}
                      </Anchor>
                    ))}
                  </Stack>
                </details>
              )}
              <div className="source-examples">
                {s.examples.map((t) => (
                  <Anchor key={t.id} href={"#technique/" + t.id} size="sm">
                    {t.name}
                  </Anchor>
                ))}
              </div>
            </div>
            <Button
              variant="light"
              color="teal"
              onClick={() => navigate("techniques", s.id)}
              rightSection={<IconChevronRight size={16} />}
            >
              {s.count} {s.count === 1 ? "technique" : "techniques"}
            </Button>
          </article>
        ))}
      </div>
      {list.data && list.data.total > size && (
        <Pagination
          mt="xl"
          size="sm"
          total={Math.ceil(list.data.total / size)}
          value={page}
          onChange={(v) => change({ page: v })}
        />
      )}
    </>
  );
}
function TagLinks({
  title,
  kind,
  tags,
  reported,
}: {
  title: string;
  kind: "hardware" | "model";
  tags: string[];
  reported: string[];
}) {
  const values = tags || [];
  return (
    <section className="tag-section">
      <Text fw={650} mb="xs">
        {title}
      </Text>
      {values.length ? (
        <div className="tag-list">
          {values.map((tag) => (
            <Anchor
              key={tag}
              className="facet-tag"
              href={"#techniques?" + new URLSearchParams({ [kind]: tag })}
              aria-label={"Browse techniques for " + tag}
            >
              {tag}
            </Anchor>
          ))}
        </div>
      ) : (
        <Text size="sm" c="dimmed">
          {reported?.length ? "No specific tags" : "Not specified"}
        </Text>
      )}
      {reported?.length > 0 && reported.join("|") !== values.join("|") && (
        <details className="tag-context">
          <summary>
            Reported {kind === "hardware" ? "hardware" : "model"} details
          </summary>
          <Text size="sm" mt={6}>
            {reported.join(" · ")}
          </Text>
        </details>
      )}
    </section>
  );
}

function ReferenceGroups({ sources }: { sources: SourceReference[] }) {
  const groups = new Map<string, SourceReference[]>();
  for (const source of sources) {
    const key = source.source_id || source.url;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(source);
  }
  return (
    <Stack gap={12} mt="sm">
      {[...groups].map(([id, refs]) => {
        const source = refs[0];
        return (
          <div key={id} className="reference-item">
            <Anchor
              href={refs.length > 1 ? id : source.url}
              size="sm"
              target="_blank"
              rel="noopener noreferrer"
            >
              {source.title || id.replace(/^https:\/\//, "")}{" "}
              <IconExternalLink size={12} />
            </Anchor>
            {refs.length > 1 ? (
              <details className="source-citations">
                <summary>{refs.length} citation links</summary>
                <Stack gap={6} mt={6}>
                  {refs.map((ref) => (
                    <Anchor
                      key={ref.url}
                      href={ref.url}
                      size="xs"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {ref.url.replace(/^https:\/\//, "")}
                    </Anchor>
                  ))}
                </Stack>
              </details>
            ) : (
              source.title && (
                <Text size="xs" c="dimmed" className="source-locator">
                  {source.url.replace(/^https:\/\//, "")}
                </Text>
              )
            )}
            {source.published && (
              <Text size="xs" c="dimmed">
                {source.kind === "paper" ? "Published" : "Source date"}{" "}
                {source.published}
              </Text>
            )}
          </div>
        );
      })}
    </Stack>
  );
}

function Reader({ id, route }: { id: string; route: Route }) {
  const item = useApi<Technique>("/api/techniques/" + encodeURIComponent(id));
  useRestoreScroll(Boolean(item.data), route.scrollY);
  const t = item.data;
  return (
    <section className="reader">
      <div className="reader-nav">
        <Anchor
          href={"#" + (route.from || "techniques")}
          className="reader-back"
          onClick={(event) => {
            if (
              event.button !== 0 ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey ||
              event.altKey
            )
              return;
            event.preventDefault();
            goBack();
          }}
        >
          <IconArrowLeft size={17} stroke={1.8} aria-hidden="true" />
          <span>
            {route.from?.startsWith("sources")
              ? "Back to sources"
              : route.from?.startsWith("technique/")
                ? "Back to previous technique"
                : "Back to techniques"}
          </span>
        </Anchor>
      </div>
      <Status error={item.error} loading={item.loading} empty={false} />
      {t && (
        <>
          <div className="reader-head">
            <Group gap={10}>
              <Badge variant="light" radius="sm">
                {label(t.category)}
              </Badge>
              {t.date && (
                <Text c="dimmed" size="sm">
                  Latest observation {t.date}
                </Text>
              )}
            </Group>
            <Title order={1}>{t.name}</Title>
            <Text size="lg" className="lead">
              {t.summary}
            </Text>
          </div>
          <div className="reader-grid">
            <article className="markdown">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  a: ({ href, children, node: _node, ...props }) => {
                    const technique =
                      /^(?:\.\/|\.\.\/[a-z0-9-]+\/)([a-z0-9-]+)\.md$/.exec(
                        href || "",
                      );
                    if (technique)
                      return (
                        <a {...props} href={"#technique/" + technique[1]}>
                          {children}
                        </a>
                      );
                    const external = /^https?:\/\//i.test(href || "");
                    return (
                      <a
                        {...props}
                        href={href}
                        {...(external
                          ? { target: "_blank", rel: "noopener noreferrer" }
                          : {})}
                      >
                        {children}
                      </a>
                    );
                  },
                }}
              >
                {(t.body || "").replace(
                  /^<!-- (?:BEGIN|END) GENERATED REFERENCES -->\s*$/gm,
                  "",
                )}
              </ReactMarkdown>
            </article>
            <aside className="reader-aside">
              <Text fw={650} mb="sm">
                Project observations
              </Text>
              {t.projects.map((p, i) => (
                <div className="observation" key={i}>
                  <Group gap={7}>
                    <Anchor
                      size="sm"
                      fw={600}
                      href={
                        "#techniques?" +
                        new URLSearchParams({ source: p.project })
                      }
                    >
                      {projectLabel(p.project)}
                    </Anchor>
                    <Badge
                      color={
                        p.status === "rejected" || p.status === "reverted"
                          ? "orange"
                          : "gray"
                      }
                      size="sm"
                      variant="light"
                    >
                      {p.status}
                    </Badge>
                  </Group>
                  {p.date && (
                    <Text c="dimmed" size="xs" mt={4}>
                      {p.date}
                    </Text>
                  )}
                  {p.result && (
                    <Text size="sm" mt={5}>
                      {p.result}
                    </Text>
                  )}
                </div>
              ))}
              <TagLinks
                title="Hardware"
                kind="hardware"
                tags={t.hardware_tags}
                reported={t.hardware}
              />
              <TagLinks
                title="Models"
                kind="model"
                tags={t.model_tags}
                reported={t.models}
              />
              <Text fw={650} mt="lg" mb="xs">
                Lineage
              </Text>
              <Text size="sm">{t.lineage.origin}</Text>
              {Array.isArray(t.lineage.credit) &&
                t.lineage.credit.length > 0 && (
                  <Text size="sm" mt="xs">
                    <b>Credit:</b> {t.lineage.credit.join("; ")}
                  </Text>
                )}
              <ReferenceGroups
                sources={
                  t.lineage.sources ||
                  t.lineage.source_urls.map((url) => ({ url }))
                }
              />
              {t.related?.length > 0 && (
                <>
                  <Text fw={650} mt="lg" mb="xs">
                    Related techniques
                  </Text>
                  <Stack gap={6}>
                    {t.related.map((r) => (
                      <Anchor size="sm" key={r} href={"#technique/" + r}>
                        {r.replaceAll("-", " ")}
                      </Anchor>
                    ))}
                  </Stack>
                </>
              )}
            </aside>
          </div>
        </>
      )}
    </section>
  );
}
class AppBoundary extends React.Component<
  React.PropsWithChildren,
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <main className="shell">
          <Alert
            color="red"
            title="The library encountered an unexpected error"
          >
            <Text size="sm">
              Reload the browser to recover, or return to the technique list.
            </Text>
            <Group mt="md">
              <Button onClick={() => location.reload()}>Reload</Button>
              <Button
                variant="default"
                onClick={() => {
                  location.hash = "techniques";
                  location.reload();
                }}
              >
                Return to techniques
              </Button>
            </Group>
          </Alert>
        </main>
      );
    return this.props.children;
  }
}

createRoot(document.getElementById("root")!).render(
  <MantineProvider theme={theme} forceColorScheme="light">
    <AppBoundary>
      <App />
    </AppBoundary>
  </MantineProvider>,
);
