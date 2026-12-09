const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

const origin = new URL(process.env.LITTLE_SIGNAL_WEB_URL || "http://127.0.0.1:8138");
assert.ok(["127.0.0.1", "localhost"].includes(origin.hostname), "Use an isolated local research server.");

function executable() {
  if (process.env.PLAYWRIGHT_BROWSER_EXECUTABLE) return process.env.PLAYWRIGHT_BROWSER_EXECUTABLE;
  if (process.platform === "win32") {
    return [
      join(process.env.ProgramFiles || "C:/Program Files", "Google/Chrome/Application/chrome.exe"),
      join(process.env["ProgramFiles(x86)"] || "C:/Program Files (x86)", "Microsoft/Edge/Application/msedge.exe"),
    ].find(existsSync);
  }
}

async function newRun(page, selector) {
  const response = page.waitForResponse(reply =>
    new URL(reply.url()).pathname === "/api/runs" && reply.request().method() === "POST");
  await page.locator(selector).click();
  const reply = await response;
  const result = await reply.json();
  assert.ok(reply.ok(), result.error);
  return result;
}

async function readEvents(page, id) {
  const events = [];
  let after = 0;
  let batch;
  do {
    const reply = await page.request.get(`/api/runs/${id}/events?after=${after}`);
    assert.ok(reply.ok());
    batch = await reply.json();
    events.push(...batch.events);
    after = events.at(-1)?.seq || 0;
  } while (batch.has_more);
  assert.deepEqual(events.map(event => event.seq), events.map((_, index) => index + 1));
  return events;
}

async function trainAndDownload(page) {
  const run = await newRun(page, "[data-warehouse-training-start]");
  assert.equal(run.kind, "training");
  await page.reload();
  await page.locator('[data-view="lab"]').click();
  await page.locator(`[data-agent-training-run] option[value="${run.id}"]`).waitFor({ state: "attached" });
  assert.equal(await page.locator("[data-agent-training-run]").inputValue(), run.id);
  const status = await page.waitForFunction(() => {
    const progress = document.querySelector("[data-agent-training-status]");
    const text = progress?.textContent;
    return (progress?.dataset.error === "true" || /Training and evaluation complete/.test(text)) && text;
  }, null, { timeout: 360_000 });
  assert.match(await status.jsonValue(), /Training and evaluation complete/);

  const events = await readEvents(page, run.id);
  assert.equal(events.filter(event => event.type === "training").length, 5_000);
  assert.equal(events.filter(event => event.type === "validation").length, 30);
  await page.locator("[data-agent-training-play]").click();
  await page.locator("[data-agent-training-play]").filter({ hasText: /Pause playback/ }).waitFor();
  await page.locator("[data-agent-training-play]").click();
  assert.ok(Number(await page.locator("[data-agent-training-seek]").inputValue()) < 500);

  const requested = page.waitForEvent("download");
  await page.locator("[data-agent-training-download]").click();
  const download = await requested;
  const bundle = JSON.parse(readFileSync(await download.path(), "utf8"));
  assert.equal(bundle.run.split, "held_out");
  assert.equal(bundle.episodes.length, 512);
  assert.ok(bundle.training);
  await page.locator("[data-agent-training-results]").click();
  await page.locator("[data-research-results]").filter({ hasText: /Held-out results/ }).waitFor();
  return run;
}

async function playSavedEvaluation(page, training) {
  await page.locator('[data-view="shop"]').click();
  await page.locator("[data-reduce]").check();
  await page.locator(`[data-agent-formal] option[value="${training.id}"]`).waitFor({ state: "attached" });
  await page.locator("[data-warehouse-training-open]").click();
  await page.locator('[data-screen="shop"][data-agent-embedded] [data-screen="replay"]').waitFor();
  const recordPicker = page.locator("[data-agent-record]");
  const record = recordPicker.locator("option").filter({ hasText: /DQN/ }).first();
  await record.waitFor({ state: "attached" });
  await recordPicker.selectOption(await record.getAttribute("value"));
  await page.locator("[data-replay-day]").selectOption("22");
  const playback = await page.evaluateHandle(() => {
    const world = document.querySelector(".sw-world");
    const day = document.querySelector("[data-replay-day]");
    const days = [];
    const observer = new MutationObserver(() => {
      if (world.getAttribute("aria-busy") !== "true") return;
      const current = Number(day.value) + 1;
      if (days.at(-1) !== current) days.push(current);
    });
    observer.observe(world, { attributes: true, attributeFilter: ["aria-busy"] });
    return { days, observer };
  });
  await page.locator("[data-agent-watch]").filter({ hasText: /^Watch agent decisions$/ }).click();
  await page.locator('[data-view="shop"][aria-pressed="true"]').waitFor();
  await page.waitForFunction(() => document.querySelector("[data-replay-day]").value === "89"
    && document.querySelector(".sw-world").getAttribute("aria-busy") === "false"
    && document.querySelector("[data-agent-follow]").textContent.trim() === "Play continuously", null, { timeout: 30_000 });
  const days = await playback.evaluate(({ days, observer }) => {
    observer.disconnect();
    return days;
  });
  await playback.dispose();
  assert.deepEqual(days, Array.from({ length: 90 }, (_, index) => index + 1));
  await page.locator("[data-tool-trace]").filter({ hasText: /No paid tools were called/ }).waitFor();
  await page.locator("[data-agent-data]").click();
  const table = page.locator("[data-warehouse-data-table]");
  await table.waitFor();
  assert.equal(await table.locator("tbody tr").count(), 90);
  assert.match(await table.locator('tr[data-selected="true"]').innerText(), /Day 90/);
  await page.locator("[data-agent-watch]").filter({ hasText: /^View operating data$/ }).click();
  assert.equal(await page.locator("[data-replay-day]").inputValue(), "0");
  assert.equal(await page.locator("[data-agent-follow]").isVisible(), false);
  await table.locator('[data-warehouse-data-day][value="14"]').click();
  assert.equal(await page.locator("[data-replay-day]").inputValue(), "14");
  await page.locator("[data-agent-animation]").click();
  assert.equal(await table.isVisible(), false);
  await page.locator("[data-replay-title]").filter({ hasText: /Day 15/ }).waitFor();
  await page.locator("[data-agent-follow]").click();
  await page.waitForFunction(() => Number(document.querySelector("[data-replay-day]").value) > 14);
  await page.locator("[data-agent-data]").click();
  const selected = await page.locator("[data-replay-day]").inputValue();
  assert.equal(await table.locator('tr[data-selected="true"] button').getAttribute("value"), selected);
  await page.locator('.sw-world[aria-busy="false"]').waitFor({ state: "attached" });
  await page.locator("[data-agent-manual]").click();
  assert.equal(await page.locator("[data-day]").innerText(), "28");
}

async function runLiveAndReopen(page, training) {
  await page.locator('[data-view="shop"]').click();
  await page.locator("[data-agent-seed]").fill("9713");
  const run = await newRun(page, "[data-agent-run]");
  assert.equal(run.kind, "live");
  assert.equal(run.market_seed, 9713);
  assert.equal(run.training_run_id, training.id);
  await page.locator('[data-screen="shop"][data-agent-embedded] [data-screen="replay"]').waitFor({ timeout: 60_000 });
  await page.locator('[data-view="shop"][aria-pressed="true"]').waitFor();
  await page.locator("[data-agent-live-summary]").waitFor({ timeout: 60_000 });
  const table = page.locator("[data-warehouse-data-table]");
  await table.locator('[data-warehouse-data-day][value="89"]').waitFor();
  assert.equal(await table.locator("tbody tr").count(), 90);
  const events = await readEvents(page, run.id);
  const days = events.filter(event => event.type === "day");
  assert.equal(days.length, 90);
  assert.equal(days.at(-1).day.settlement.day, 90);
  assert.equal(events.find(event => event.type === "live_start").episode.seed, 9713);

  await page.reload();
  const history = page.locator("[data-agent-history]");
  await history.locator(`option[value="${run.id}"]`).waitFor({ state: "attached" });
  await history.selectOption(run.id);
  await page.locator("[data-agent-open-live]").click();
  await page.locator('[data-screen="shop"][data-agent-embedded] [data-screen="replay"]').waitFor();
  const daysPicker = page.locator("[data-replay-day]");
  await daysPicker.locator("option").last().filter({ hasText: /90/ }).waitFor({ state: "attached" });
  await daysPicker.selectOption({ index: 89 });
  await page.locator("[data-replay-title]").filter({ hasText: /Day 90/ }).waitFor();
  await page.locator('[data-view="replay"]').click();
  await page.locator('[data-view="replay"][aria-pressed="true"]').waitFor();
  assert.equal(await page.locator("[data-agent-animation]").isVisible(), false);
}

async function main() {
  const browser = await chromium.launch({ executablePath: executable(), headless: true,
    args: ["--disable-crash-reporter", "--disable-breakpad"] });
  try {
    const page = await browser.newPage({ baseURL: origin.href, viewport: { width: 1440, height: 1050 } });
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("https://unpkg.com/**", route => route.abort());
    await page.goto(origin.href);
    const training = await trainAndDownload(page);
    console.log("Fresh web training, history reload, timeline playback, and evaluation download passed.");
    await playSavedEvaluation(page, training);
    console.log("One-click Warehouse playback of all 90 days and data mode passed.");
    await runLiveAndReopen(page, training);
    assert.deepEqual(errors, []);
    console.log("Live model inference and persisted 90-day replay passed.");
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
