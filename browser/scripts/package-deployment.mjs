import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const browser = fileURLToPath(new URL("../", import.meta.url));
const output = resolve(process.argv[2] || "");
const commit = process.argv[3];
if (!process.argv[2] || !/^[0-9a-f]{40}$/.test(commit || "")) {
  throw new Error(
    "Usage: node scripts/package-deployment.mjs OUTPUT COMMIT_SHA",
  );
}
if (existsSync(output)) throw new Error("Output directory must not exist");
mkdirSync(output, { recursive: true });

const lock = JSON.parse(
  readFileSync(join(browser, "package-lock.json"), "utf8"),
).packages;
const visited = new Set();
function copyPackage(path) {
  if (visited.has(path)) return;
  const pkg = lock[path];
  if (!pkg) throw new Error("Missing lock entry: " + path);
  visited.add(path);
  const destination = join(output, path);
  mkdirSync(dirname(destination), { recursive: true });
  cpSync(join(browser, path), destination, {
    recursive: true,
    dereference: true,
  });
  for (const dependency of Object.keys(pkg.dependencies || {})) {
    let directory = path;
    while (true) {
      const candidate = join(directory, "node_modules", dependency);
      if (lock[candidate]) {
        copyPackage(candidate);
        break;
      }
      if (!directory) throw new Error("Missing dependency: " + dependency);
      directory = directory.includes("/node_modules/")
        ? directory.slice(0, directory.lastIndexOf("/node_modules/"))
        : "";
    }
  }
}
// Only Node dependencies needed by server.mjs; the frontend is already bundled.
copyPackage("node_modules/express");
for (const path of [
  "server.mjs",
  "scripts/tags.mjs",
  "scripts/search.mjs",
  ".generated/catalog.sqlite",
  "dist",
]) {
  const destination = join(output, path);
  mkdirSync(dirname(destination), { recursive: true });
  cpSync(join(browser, path), destination, {
    recursive: true,
    dereference: true,
  });
}
const db = new DatabaseSync(join(browser, ".generated/catalog.sqlite"), {
  readOnly: true,
});
const { total } = db.prepare("SELECT count(*) AS total FROM techniques").get();
db.close();
writeFileSync(
  join(output, "dist/release.json"),
  JSON.stringify({ commit, techniques: total }) + "\n",
);
console.log(
  `Packaged commit ${commit.slice(0, 12)}: ${total} techniques, ${visited.size} runtime dependencies`,
);
