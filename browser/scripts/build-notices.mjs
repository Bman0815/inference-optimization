import {
  readFileSync,
  readdirSync,
  existsSync,
  statSync,
  writeFileSync,
  copyFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const browser = fileURLToPath(new URL("../", import.meta.url));
const root = dirname(browser.replace(/\/$/, ""));
const dist = join(browser, "dist");
const lock = JSON.parse(
  readFileSync(join(browser, "package-lock.json"), "utf8"),
);
const notices = [
  "Third-party software notices",
  "Original repository content is CC0. Each dependency retains its applicable terms.",
  "This list includes installed build and runtime packages, some of which are not distributed in the browser bundle.",
];
for (const [path, pkg] of Object.entries(lock.packages)) {
  if (!path || !existsSync(join(browser, path))) continue;
  const dir = join(browser, path);
  const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const name = manifest.name || path;
  notices.push(
    "",
    "=".repeat(72),
    `${name} ${pkg.version || manifest.version} — ${pkg.license || manifest.license || "License not specified"}`,
  );
  const texts = readdirSync(dir)
    .filter((f) => /^(?:license|licence|copying|notice)(?:[._-]|$)/i.test(f))
    .filter((f) => statSync(join(dir, f)).isFile());
  const supplemental = join(
    browser,
    "licenses",
    name.replaceAll("/", "-") + ".LICENSE.txt",
  );
  for (const file of texts)
    notices.push("", file, readFileSync(join(dir, file), "utf8").trim());
  if (existsSync(supplemental))
    notices.push("", readFileSync(supplemental, "utf8").trim());
  if (!texts.length && !existsSync(supplemental)) {
    const repo =
      typeof manifest.repository === "string"
        ? manifest.repository
        : manifest.repository?.url;
    notices.push(
      "License file not included in installed package. Refer to the upstream repository:",
      repo || manifest.homepage || `https://www.npmjs.com/package/${name}`,
    );
  }
}
writeFileSync(join(dist, "THIRD_PARTY_NOTICES.txt"), notices.join("\n") + "\n");
copyFileSync(join(root, "LICENSE"), join(dist, "LICENSE.txt"));
copyFileSync(join(root, "NOTICE.md"), join(dist, "NOTICE.txt"));
console.log("Wrote license and third-party notices to dist/");
