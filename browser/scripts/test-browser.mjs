import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.LIBRARY_URL || "http://127.0.0.1:4174";
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
});

async function waitForRows(page, selector = ".technique-row") {
  await page.locator(selector).first().waitFor();
}

async function assertNoOverflow(page) {
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    await page.evaluate(() => document.documentElement.clientWidth),
  );
}

try {
  for (const width of [1440, 768, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error" && !message.text().includes("404"))
        errors.push(message.text());
    });
    // Regression: user's exact source-filtered URL, then repeatedly leave the reader.
    await page.goto(base + "/#techniques?source=other%3Adecodrs");
    await waitForRows(page);
    assert.equal(
      await page
        .locator(".technique-row")
        .first()
        .evaluate((el) => getComputedStyle(el).cursor),
      "pointer",
    );
    assert.equal(
      await page.getByLabel("Filter by source").inputValue(),
      "decodrs",
    );
    await page.locator(".technique-row").first().click();
    await page.locator(".markdown").waitFor();
    const back = page.getByRole("link", { name: "Back to techniques" });
    assert.equal(
      await back.evaluate((el) => getComputedStyle(el).cursor),
      "pointer",
    );
    await back.click();
    await waitForRows(page);
    assert.match(page.url(), /source=other%3Adecodrs/);
    await page.locator(".technique-row").first().click();
    await page.locator(".markdown").waitFor();
    await page.goBack();
    await waitForRows(page);
    assert.match(page.url(), /source=other%3Adecodrs/);
    await page.goForward();
    await page.locator(".markdown").waitFor();
    await page.getByRole("link", { name: "Back to techniques" }).click();
    await waitForRows(page);

    // Search and pagination must survive navigation, including restored scroll.
    await page.getByRole("button", { name: "Techniques", exact: true }).click();
    await waitForRows(page);
    await page
      .getByRole("textbox", { name: "Search library" })
      .fill("attention");
    await page.waitForResponse(
      (r) =>
        r.url().includes("/api/techniques?") && r.url().includes("q=attention"),
    );
    await waitForRows(page);
    await page
      .locator(".mantine-Pagination-control")
      .filter({ hasText: /^2$/ })
      .click();
    await page.waitForURL(/page=2/);
    await waitForRows(page);
    const target = page.locator(".technique-row").nth(5);
    await target.scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => window.scrollY);
    const href = await target.getAttribute("href");
    await target.click();
    await page.locator(".markdown").waitFor();
    await page.getByRole("link", { name: "Back to techniques" }).click();
    await waitForRows(page);
    await page.waitForFunction(
      (y) => Math.abs(window.scrollY - y) < 30,
      before,
    );
    assert.match(page.url(), /q=attention/);
    assert.match(page.url(), /page=2/);
    assert.equal(
      await page.getByRole("textbox", { name: "Search library" }).inputValue(),
      "attention",
    );
    assert.equal(
      await page.locator(".technique-row").nth(5).getAttribute("href"),
      href,
    );

    // Source search, source-filtered list, and reverse navigation.
    await page.getByRole("button", { name: "Sources", exact: true }).click();
    await waitForRows(page, ".source-row");
    await page.getByRole("textbox", { name: "Search library" }).fill("decodrs");
    await page.waitForResponse(
      (r) => r.url().includes("/api/sources?") && r.url().includes("q=decodrs"),
    );
    await waitForRows(page, ".source-row");
    const project = page.locator(".source-row").filter({
      has: page.getByRole("heading", { name: "decodrs", exact: true }),
    });
    await project.getByRole("button").click();
    await waitForRows(page);
    assert.match(page.url(), /source=other%3Adecodrs/);
    await page.goBack();
    await waitForRows(page, ".source-row");
    assert.equal(
      await page.getByRole("textbox", { name: "Search library" }).inputValue(),
      "decodrs",
    );
    await project.locator(".source-examples a").first().click();
    await page.locator(".markdown").waitFor();
    await page.getByRole("link", { name: "Back to sources" }).click();
    await waitForRows(page, ".source-row");
    assert.equal(
      await page.getByRole("textbox", { name: "Search library" }).inputValue(),
      "decodrs",
    );

    // Deep-linked readers have a safe fallback even without an internal history entry.
    const isolated = await browser.newPage({
      viewport: { width, height: 900 },
    });
    isolated.on("pageerror", (error) => errors.push(error.message));
    await isolated.goto(base + "/" + href);
    await isolated.locator(".markdown").waitFor();
    await isolated.getByRole("link", { name: "Back to techniques" }).click();
    await waitForRows(isolated);
    await assertNoOverflow(isolated);
    await isolated.close();
    // Combined facet filters and clickable tags in the reader.
    await page.goto(
      base + "/#techniques?hardware=RTX+3090&model=Qwen4-35B-A3B",
    );
    await waitForRows(page);
    assert.equal(
      await page.getByLabel("Filter by hardware").inputValue(),
      "RTX 3090",
    );
    assert.equal(
      await page.getByLabel("Filter by model").inputValue(),
      "Qwen4-35B-A3B",
    );
    await page.locator(".technique-row").first().click();
    await page
      .getByRole("link", {
        name: "Browse techniques for RTX 3090",
        exact: true,
      })
      .click();
    await waitForRows(page);
    assert.equal(
      await page.getByLabel("Filter by hardware").inputValue(),
      "RTX 3090",
    );
    // Measurement details stay intact but never appear as clickable hardware tags.
    await page.goto(base + "/#technique/box-vs-judge-hardware-parity");
    await page
      .getByRole("heading", { name: "Eval-box vs judge hardware parity study" })
      .waitFor();
    const hardware = page
      .locator(".tag-section")
      .filter({ hasText: "Hardware" })
      .first();
    assert.deepEqual(await hardware.locator(".facet-tag").allTextContents(), [
      "H200",
    ]);
    await hardware.locator("summary").click();
    assert.match(await hardware.innerText(), /1,980 MHz/);
    assert.doesNotMatch(
      await page.locator(".markdown").innerText(),
      /GENERATED REFERENCES/,
    );
    assert.ok(
      await page
        .locator('.markdown a[href="#technique/judge-faithful-timing-replica"]')
        .count(),
    );
    // Source type buttons select exact external kinds, preserve search, and
    // reset the subtype when returning to all projects or external sources.
    await page.goto(base + "/#sources?kind=external");
    await waitForRows(page, ".source-row");
    const externalGroup = page.getByRole("group", {
      name: "External reference type",
    });
    for (const [button, kind, badge] of [
      ["Repositories", "repository", "Repository"],
      ["Papers", "paper", "Paper"],
      ["Websites", "web_page", "Web page"],
    ]) {
      const selected = externalGroup.getByRole("button", {
        name: button,
        exact: true,
      });
      await selected.click();
      await page.waitForURL(new RegExp("source_kind=" + kind));
      await waitForRows(page, ".source-row");
      assert.equal(await selected.getAttribute("aria-pressed"), "true");
      const badges = await page
        .locator(".source-row .mantine-Badge-root")
        .allTextContents();
      assert.ok(
        badges.length > 0 &&
          badges.every((text) => text.toLowerCase() === badge.toLowerCase()),
      );
      await assertNoOverflow(page);
    }
    await page
      .getByRole("group", { name: "Source type", exact: true })
      .getByRole("button", { name: /^Projects/ })
      .click();
    await waitForRows(page, ".source-row");
    assert.ok(!page.url().includes("source_kind="));
    assert.equal(await externalGroup.count(), 0);
    await page
      .getByRole("group", { name: "Source type", exact: true })
      .getByRole("button", { name: /^External/ })
      .click();
    await externalGroup
      .getByRole("button", { name: "Papers", exact: true })
      .click();
    await page
      .getByRole("textbox", { name: "Search library" })
      .fill("Online normalizer calculation for softmax");
    await page.waitForResponse(
      (r) =>
        r.url().includes("/api/sources?") &&
        r.url().includes("Online+normalizer"),
    );
    await waitForRows(page, ".source-row");
    assert.equal(
      await externalGroup
        .getByRole("button", { name: "Papers", exact: true })
        .getAttribute("aria-pressed"),
      "true",
    );
    await assertNoOverflow(page);
    // Actual public source title is searchable and visible in both surfaces.
    await page.goto(
      base + "/#sources?q=Online+normalizer+calculation+for+softmax",
    );
    await waitForRows(page, ".source-row");
    assert.equal(
      (await page.locator(".source-row h2").first().innerText()).trim(),
      "Online normalizer calculation for softmax",
    );
    await page.locator(".source-row button").first().click();
    await waitForRows(page);
    await page.locator(".technique-row").first().click();
    await page
      .locator(".reference-item")
      .filter({ hasText: "Online normalizer calculation for softmax" })
      .first()
      .waitFor();
    await assertNoOverflow(page);
    assert.deepEqual(errors, []);

    console.log(
      `Passed navigation, filters, pagination and scrolling at ${width}px`,
    );
    await page.close();
  }
} finally {
  await browser.close();
}
