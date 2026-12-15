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

async function watchDataRows(page) {
  return page.evaluateHandle(() => {
    const body = document.querySelector("[data-warehouse-data-table] tbody");
    const day = document.querySelector("[data-replay-day]");
    const data = document.querySelector("[data-agent-data]");
    const snapshots = [];
    const observer = new MutationObserver(() => {
      if (data.getAttribute("aria-pressed") !== "true") return;
      const count = body.rows.length;
      const lastDay = body.rows[count - 1]?.querySelector("button").value;
      if (lastDay === undefined) return;
      const displayedDay = Number(lastDay) + 1;
      const selectedDay = Number(day.value) + 1;
      const previous = snapshots.at(-1);
      if (previous?.count !== count || previous?.selectedDay !== selectedDay) {
        snapshots.push({ count, displayedDay, selectedDay });
      }
    });
    observer.observe(body, { childList: true });
    return { snapshots, observer };
  });
}

async function stopWatchingDataRows(watch) {
  const snapshots = await watch.evaluate(({ snapshots, observer }) => {
    observer.disconnect();
    return snapshots;
  });
  await watch.dispose();
  return snapshots;
}

function assertProgressiveRows(snapshots) {
  assert.ok(snapshots.length >= 3, "Data should visibly grow over multiple playback days");
  for (const [index, { count, displayedDay, selectedDay }] of snapshots.entries()) {
    assert.equal(count, displayedDay);
    assert.equal(displayedDay, selectedDay, "Data should only reveal days reached by playback");
    if (index > 0) assert.equal(count, snapshots[index - 1].count + 1);
  }
}

async function trainAndDownload(page) {
  const lab = page.locator('[data-view="lab"]');
  await lab.click();
  assert.equal(await page.locator("[data-warehouse-training-start]").count(), 0);
  assert.equal(await page.locator("[data-training-config-current]").isVisible(), false);
  await page.locator("[data-training-config] > summary").click();
  const currentResponse = await page.request.get("/api/runs/training-configuration");
  assert.ok(currentResponse.ok());
  const config = await currentResponse.json();
  const { training, seeds } = config;
  await page.locator("[data-training-config-current]").filter({ hasText: String(training.episodes) }).waitFor();
  assert.ok(seeds.learning.length > 0);
  assert.ok(seeds.validation.length > 0);
  assert.ok(seeds.held_out.length > 0);

  const run = await newRun(page, "[data-agent-training-start]");
  assert.equal(run.kind, "training");
  await page.reload();
  await lab.click();
  assert.equal(await page.locator("[data-agent-training-run]").isVisible(), false);
  await page.locator("[data-training-history] > summary").click();
  await page.locator(`[data-agent-training-run] option[value="${run.id}"]`).waitFor({ state: "attached" });
  assert.equal(await page.locator("[data-agent-training-run]").inputValue(), run.id);
  await page.locator("[data-training-details] > summary").click({ timeout: 120_000 });
  const dataView = page.locator("[data-training-data]");
  const chartView = page.locator("[data-training-chart]");
  const trainingRows = page.locator("[data-training-data-table] tbody tr");
  await dataView.click();
  const firstBatch = await page.waitForFunction(() => {
    const status = document.querySelector("[data-agent-training-status]");
    const rows = document.querySelectorAll("[data-training-data-table] tbody tr");
    return /Training model/.test(status?.textContent) && rows.length;
  }, null, { timeout: 120_000 });
  const firstCount = await firstBatch.jsonValue();
  assert.ok(firstCount > 0, "Data should show episodes before the model finishes training");
  await page.waitForFunction(first => {
    const status = document.querySelector("[data-agent-training-status]");
    return /Training model/.test(status?.textContent)
      && document.querySelectorAll("[data-training-data-table] tbody tr").length > first;
  }, firstCount, { timeout: 120_000 });
  await chartView.click();
  await page.locator("[data-figure] svg").waitFor();
  await dataView.click();
  assert.equal(await page.locator("[data-agent-training-run]").inputValue(), run.id);
  const status = await page.waitForFunction(() => {
    const progress = document.querySelector("[data-agent-training-status]");
    const text = progress?.textContent;
    return (progress?.dataset.error === "true" || /Training and evaluation complete/.test(text)) && text;
  }, null, { timeout: 360_000 });
  assert.match(await status.jsonValue(), /Training and evaluation complete/);
  await page.locator("[data-research-results]").filter({ hasText: /Held-out results/ }).waitFor();

  const savedResponse = await page.request.get(`/api/runs/${run.id}/configuration`);
  assert.ok(savedResponse.ok());
  assert.deepEqual(await savedResponse.json(), config);
  await page.locator("[data-training-config] > summary").click();
  await page.locator("[data-training-config-saved] > summary").click();
  await page.locator("[data-training-config-run]").filter({ hasText: String(training.batch_size) }).waitFor();

  const events = await readEvents(page, run.id);
  const modelRuns = training.candidates.length * seeds.learning.length;
  const trainingEvents = events.filter(event => event.type === "training");
  assert.equal(trainingEvents.length, modelRuns * training.episodes);
  assert.equal(events.filter(event => event.type === "validation").length, modelRuns * training.checkpoint_episodes.length);
  await page.waitForFunction(expected =>
    document.querySelectorAll("[data-training-data-table] tbody tr").length === expected,
  trainingEvents.length, { timeout: 60_000 });
  assert.deepEqual(await trainingRows.evaluateAll(rows => rows.map(row => Number(row.dataset.eventSeq))),
    trainingEvents.map(event => event.seq));
  const decimal = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 4 });
  const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });
  const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  const noLoss = trainingEvents.find(event => event.mean_loss === null);
  const withLoss = trainingEvents.find(event => Number.isFinite(event.mean_loss));
  assert.ok(noLoss && withLoss, "The training run should contain both unavailable and computed losses");
  for (const event of [noLoss, withLoss, trainingEvents.at(-1)]) {
    const cells = await page.locator(`[data-training-data-table] [data-event-seq="${event.seq}"]`).evaluate(
      row => Array.from(row.cells, cell => cell.textContent.trim()),
    );
    assert.deepEqual(cells.slice(0, 6), [
      event.candidate_id, String(event.learning_seed), String(event.episode),
      Number.isFinite(event.mean_loss) ? decimal.format(event.mean_loss) : "—",
      percent.format(event.epsilon), currency.format(event.final_net_worth_cents / 100),
    ]);
  }
  assert.equal(await page.locator("[data-agent-training-play]").isVisible(), false);
  await chartView.click();
  assert.equal(await page.locator("[data-training-data-table]").isVisible(), false);
  await page.locator("[data-agent-training-play]").click();
  await page.locator("[data-agent-training-play]").filter({ hasText: /Pause playback/ }).waitFor();
  await page.locator("[data-agent-training-play]").click();
  assert.ok(Number(await page.locator("[data-agent-training-seek]").inputValue()) < training.episodes);

  const requested = page.waitForEvent("download");
  await page.locator("[data-agent-training-download]").click();
  const download = await requested;
  const bundle = JSON.parse(readFileSync(await download.path(), "utf8"));
  assert.equal(bundle.run.split, "held_out");
  assert.equal(bundle.episodes.length, (3 + seeds.learning.length) * seeds.held_out.length);
  assert.ok(bundle.training);
  await page.locator("[data-agent-training-results]").click();
  await page.locator("[data-research-results]").filter({ hasText: /Held-out results/ }).waitFor();
  return run;
}

async function playSavedEvaluation(page) {
  await page.locator('[data-view="shop"]').click();
  assert.equal(await page.locator("[data-agent-seed]").isVisible(), false);
  assert.equal(await page.locator("[data-agent-formal]").isVisible(), false);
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
  await page.locator('[data-screen="shop"][data-agent-embedded] [data-screen="replay"]').waitFor();
  await page.locator('[data-view="shop"][aria-pressed="true"]').waitFor();
  await page.waitForFunction(() => document.querySelector("[data-replay-day]").value === "89"
    && document.querySelector(".sw-world").getAttribute("aria-busy") === "false"
    && document.querySelector("[data-agent-follow]").textContent.trim() === "Replay from day 1", null, { timeout: 30_000 });
  const days = await playback.evaluate(({ days, observer }) => {
    observer.disconnect();
    return days;
  });
  await playback.dispose();
  assert.deepEqual(days, Array.from({ length: 90 }, (_, index) => index + 1));
  await page.locator("[data-replay-decision] > summary").click();
  await page.locator("[data-tool-trace]").filter({ hasText: /No paid tools were called/ }).waitFor();
  const record = await page.locator("[data-replay-source]").inputValue();
  await page.locator("[data-agent-data]").click();
  const table = page.locator("[data-warehouse-data-table]");
  const follow = page.locator("[data-agent-follow]");
  await table.waitFor();
  assert.equal(await table.locator("tbody tr").count(), 90);
  assert.match(await table.locator('tr[data-selected="true"]').innerText(), /Day 90/);
  assert.equal(await follow.isVisible(), true);
  await table.locator('[data-warehouse-data-day][value="14"]').click();
  assert.equal(await page.locator("[data-replay-day]").inputValue(), "14");
  await page.locator("[data-agent-animation]").click();
  assert.equal(await table.isVisible(), false);
  assert.equal(await page.locator("[data-replay-source]").inputValue(), record);
  await page.locator("[data-replay-title]").filter({ hasText: /Day 15/ }).waitFor();

  await page.locator("[data-replay-day]").selectOption("89");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await follow.filter({ hasText: /^Replay from day 1$/ }).click();
  await page.locator('.sw-world[aria-busy="true"]').waitFor();
  const dataProgress = await watchDataRows(page);
  await page.locator("[data-agent-data]").click();
  await follow.filter({ hasText: /^Stop continuous playback$/ }).waitFor();
  await table.locator('[data-warehouse-data-day][value="4"]').waitFor();
  const dataSnapshots = await stopWatchingDataRows(dataProgress);
  assert.ok(dataSnapshots[0]?.count < 5, "Switching to Data must not show the complete record");
  assertProgressiveRows(dataSnapshots);

  await follow.click();
  await follow.filter({ hasText: /^Play continuously$/ }).waitFor();
  await table.locator('[data-warehouse-data-day][value="1"]').click();
  assert.equal(await page.locator("[data-replay-day]").inputValue(), "1");
  await follow.click();
  await follow.filter({ hasText: /^Stop continuous playback$/ }).waitFor();
  const switched = await page.evaluate(() => {
    const day = document.querySelector("[data-replay-day]");
    const before = day.value;
    document.querySelector("[data-agent-animation]").click();
    return { before, after: day.value };
  });
  assert.equal(switched.after, switched.before);
  assert.equal(await table.isVisible(), false);
  await follow.filter({ hasText: /^Stop continuous playback$/ }).waitFor();
  assert.equal(await page.locator("[data-replay-source]").inputValue(), record);
  await page.locator("[data-agent-data]").click();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await table.locator('[data-warehouse-data-day][value="89"]').waitFor({ timeout: 30_000 });
  await follow.filter({ hasText: /^Replay from day 1$/ }).waitFor();
  assert.equal(await table.locator("tbody tr").count(), 90);

  await page.locator("[data-agent-back]").click();
  await page.locator("[data-agent-manual]").click();
  assert.equal(await page.locator("[data-day]").innerText(), "28");
}

async function runLiveAndReopen(page, training) {
  await page.locator('[data-view="shop"]').click();
  await page.locator("[data-agent-new-market]").click();
  await page.locator("[data-agent-seed]").fill("9713");
  const dataProgress = await watchDataRows(page);
  const run = await newRun(page, "[data-agent-run]");
  assert.equal(run.kind, "live");
  assert.equal(run.market_seed, 9713);
  assert.equal(run.training_run_id, training.id);
  await page.locator('[data-screen="shop"][data-agent-embedded] [data-screen="replay"]').waitFor({ timeout: 60_000 });
  await page.locator('[data-view="shop"][aria-pressed="true"]').waitFor();
  if (await page.locator("[data-agent-data]").getAttribute("aria-pressed") !== "true") {
    await page.locator("[data-agent-data]").click();
  }
  await page.locator("[data-agent-live-summary]").waitFor({ timeout: 60_000 });
  const table = page.locator("[data-warehouse-data-table]");
  await table.locator('[data-warehouse-data-day][value="89"]').waitFor({ timeout: 60_000 });
  assert.equal(await table.locator("tbody tr").count(), 90);
  const dataSnapshots = await stopWatchingDataRows(dataProgress);
  assert.equal(dataSnapshots[0]?.count, 1);
  assert.equal(dataSnapshots.at(-1)?.count, 90);
  assertProgressiveRows(dataSnapshots);
  const events = await readEvents(page, run.id);
  const days = events.filter(event => event.type === "day");
  assert.equal(days.length, 90);
  assert.equal(days.at(-1).day.settlement.day, 90);
  assert.equal(events.find(event => event.type === "live_start").episode.seed, 9713);

  await page.reload();
  await page.locator("[data-agent-records]").click();
  const history = page.locator("[data-agent-history]");
  await history.locator(`option[value="${run.id}"]`).waitFor({ state: "attached" });
  await history.selectOption(run.id);
  await page.locator("[data-agent-open-live]").click();
  await page.locator('[data-screen="shop"][data-agent-embedded] [data-screen="replay"]').waitFor();
  const daysPicker = page.locator("[data-replay-day]");
  await daysPicker.locator("option").last().filter({ hasText: /90/ }).waitFor({ state: "attached" });
  await daysPicker.selectOption({ index: 89 });
  await page.locator("[data-replay-title]").filter({ hasText: /Day 90/ }).waitFor();
  await page.locator("[data-agent-back]").click();
  await page.locator('[data-view="shop"][aria-pressed="true"]').waitFor();
  assert.equal(await page.locator("[data-agent-animation]").isVisible(), false);
}

async function main() {
  const browser = await chromium.launch({ executablePath: executable(), headless: true,
    args: ["--disable-crash-reporter", "--disable-breakpad"] });
  try {
    const page = await browser.newPage({
      baseURL: origin.href,
      viewport: { width: 1440, height: 1050 },
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("https://unpkg.com/**", route => route.abort());
    await page.goto(origin.href);
    assert.deepEqual(await page.locator(".sw-navigation [data-view]").evaluateAll(
      buttons => buttons.map(button => button.dataset.view),
    ), ["shop", "lab"]);
    assert.equal(await page.locator("[data-agent-training-start]").isVisible(), false);
    const training = await trainAndDownload(page);
    console.log("Lab training, live episode data, charts, saved configuration, history, and evaluation download passed.");
    await playSavedEvaluation(page);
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
