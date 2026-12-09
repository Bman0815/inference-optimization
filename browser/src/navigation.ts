import { useEffect, useRef } from "react";

const routeChange = "libraryroutechange";

type Entry = {
  key: string;
  from?: string;
  scrollY?: number;
};

export type Route = {
  view: string;
  query: URLSearchParams;
  entry: string;
  from?: string;
  scrollY: number;
};

function currentHash() {
  return location.hash.slice(1) || "techniques";
}

function entry(): Entry {
  return history.state?.library || { key: "initial" };
}

function notify() {
  window.dispatchEvent(new Event(routeChange));
}

function saveEntry(value: Entry, hash: string) {
  history.replaceState({ ...history.state, library: value }, "", "#" + hash);
}

export function readRoute(): Route {
  const [view, query = ""] = currentHash().split("?", 2);
  const state = entry();
  return {
    view,
    query: new URLSearchParams(query),
    entry: state.key,
    from: state.from,
    scrollY: state.scrollY || 0,
  };
}

export function subscribeRoute(change: () => void) {
  history.scrollRestoration = "manual";
  window.addEventListener("popstate", change);
  window.addEventListener("hashchange", change);
  window.addEventListener(routeChange, change);
  return () => {
    window.removeEventListener("popstate", change);
    window.removeEventListener("hashchange", change);
    window.removeEventListener(routeChange, change);
  };
}

export function navigate(view: string, source = "") {
  const target = view + (source ? "?" + new URLSearchParams({ source }) : "");
  const from = currentHash();
  if (target === from) {
    window.scrollTo(0, 0);
    return;
  }
  saveEntry({ ...entry(), scrollY: window.scrollY }, from);
  history.pushState(
    {
      library: {
        key: String(Date.now()) + "-" + Math.random().toString(36).slice(2),
        from,
        scrollY: 0,
      },
    },
    "",
    "#" + target,
  );
  window.scrollTo(0, 0);
  notify();
}

export function updateQuery(
  view: string,
  changes: Record<string, string | number>,
) {
  const query = new URLSearchParams(currentHash().split("?", 2)[1] || "");
  for (const [key, value] of Object.entries(changes)) {
    if (value === "" || (key === "page" && value === 1)) query.delete(key);
    else query.set(key, String(value));
  }
  const suffix = query.toString();
  saveEntry({ ...entry(), scrollY: 0 }, view + (suffix ? "?" + suffix : ""));
  window.scrollTo(0, 0);
  notify();
}

export function replaceQuery(view: string) {
  saveEntry({ ...entry(), scrollY: 0 }, view);
  window.scrollTo(0, 0);
  notify();
}

export function goBack() {
  if (entry().from) history.back();
  else navigate("techniques");
}

export function pageNumber(query: URLSearchParams) {
  const page = Number(query.get("page"));
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

// Restore the captured position only after the destination's data has rendered.
export function useRestoreScroll(ready: boolean, position: number) {
  const pending = useRef(position);
  useEffect(() => {
    if (!ready || !pending.current) return;
    const y = pending.current;
    pending.current = 0;
    const frame = requestAnimationFrame(() => {
      window.scrollTo(0, y);
    });
    return () => cancelAnimationFrame(frame);
  }, [ready]);
}
