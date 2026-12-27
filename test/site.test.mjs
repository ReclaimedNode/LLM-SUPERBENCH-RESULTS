import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ROOT, readAll, siteData, stampDates } from "../.github/scripts/intake.mjs";
import { metricsOf, sentencesOf } from "../.github/scripts/metrics.mjs";
import { boardHash, fmt, listedModel, metricList, rank, readHash } from "../docs/app.js";

const fixture = () => JSON.parse(readFileSync(join(ROOT, "test/fixtures/submission.json"), "utf8"));

test("a run's figures are named without the machine, so the same step lines up on every machine", () => {
  const a = fixture();
  const b = JSON.parse(JSON.stringify(a).split(a.hardware).join("Another Box"));
  const ma = metricsOf(a);
  assert.ok(ma.length > 5);
  assert.deepEqual(metricsOf(b).map((m) => [m.id, m.label]), ma.map((m) => [m.id, m.label]));
  assert.equal(new Set(ma.map((m) => m.id)).size, ma.length);
  for (const m of ma) { assert.match(m.id, /^M\d\d\.[a-z0-9.-]+$/); assert.ok(Number.isFinite(m.value)); assert.ok(!m.label.includes(a.hardware)); }
});

test("waits are better low, shares and speeds better high, and a share about waiting is still better high", () => {
  const by = Object.fromEntries(metricsOf(fixture()).map((m) => [m.id, m]));
  assert.equal(by["M06.middle-wait-for-the-first-word.0-25"].better, "lower");
  assert.equal(by["M06.requests-answered-in-time-5s-to-the-first-word.0-25"].better, "higher");
  assert.match(by["M06.middle-wait-for-the-first-word.0-25"].label, /^Middle wait for the first word \(0\.25 requests per second, on average\)$/);
});

test("speed, quality and soak figures are read from each kind of result", () => {
  const run = { format: "llm-super-bench-run", rows: [
    { preset: "short", concurrency: 1, speedUnit: "tokens/sec", speed: { median: 80 }, throughput: null, firstWordSec: { median: 0.2 }, promptSpeed: null },
    { preset: "4k", text: "code", concurrency: 4, speedUnit: "tokens/sec", speed: { median: 20 }, throughput: { median: 78 }, firstWordSec: { median: 1.5 }, promptSpeed: { median: 3000 } },
    { preset: 7, concurrency: "x" }, null,
  ], sustained: [{ preset: "short", sustained: 8 }] };
  const quality = { format: "llm-super-bench-quality", benchmark: { name: "GSM8K", questions: 200 }, machines: [{ result: { score: { promptStrict: 0.97 }, cost: { secPerRight: 1.25, tokensPerRight: 160 } } }] };
  const soak = { format: "llm-super-bench-test", kind: "soak", charts: [{ title: "Speed, minute by minute", unit: "tokens/sec", xLabels: Array.from({ length: 30 }, (_, i) => String(i + 1)), series: [{ label: "Box", points: Array.from({ length: 30 }, () => ({ value: 80 })) }] }], tables: [{ head: ["MACHINE", "EARLY SPEED", "LATE SPEED", "CHANGE", "HOTTEST (C)", "SLOWED BY HEAT", "GPU JOULES PER TOKEN"], rows: [["Box", "87.5", "89.1", "1.9%", 72, "0 of 9", "0.69"]] }], summary: ["Box held its speed."] };
  const bundle = { hardware: "Box", record: { steps: [{ id: "M01", status: "done", files: ["a"] }, { id: "M08", status: "done", files: ["b"] }, { id: "M12", status: "done", files: ["c"] }, { id: "M13", status: "failed", files: ["a"] }] }, files: { a: run, b: quality, c: soak } };
  const m = Object.fromEntries(metricsOf(bundle).map((x) => [x.id, x.value]));
  assert.deepEqual(m, {
    "M01.short.prose.c1.speed": 80, "M01.short.prose.c1.first": 0.2,
    "M01.4k.code.c4.speed": 20, "M01.4k.code.c4.all": 78, "M01.4k.code.c4.first": 1.5, "M01.4k.code.c4.read": 3000,
    "M01.short.prose.sustained": 8,
    "M08.score": 97, "M08.sec": 1.25, "M08.tokens": 160,
    "M12.early": 87.5, "M12.late": 89.1, "M12.change": 1.9, "M12.hottest": 72, "M12.joules": 0.69,
  });
  assert.deepEqual(sentencesOf(bundle), [{ step: "M12", text: "Box held its speed." }]);
  for (const junk of [null, {}, { record: 3, files: [] }, { record: { steps: [{ id: "M01", status: "done", files: ["a"] }] }, files: { a: "text" } }]) assert.deepEqual(metricsOf(junk), []);
});

test("the site's data file is what the script writes from the runs here, and every published run has figures", () => {
  const { rows, bundles } = readAll();
  const data = siteData(rows, bundles);
  assert.deepEqual(JSON.parse(readFileSync(join(ROOT, "docs/data.json"), "utf8")), data);
  for (const r of data.runs) { assert.ok(r.metrics.length > 0, r.path); assert.match(r.id, /^[a-z0-9-]+$/); }
});

const runs = [
  { id: "1", hardware: "Mac Studio", model: "Qwen", engine: "mlx-serve", quant: null, by: "ReclaimedNode", verified: true, ranAt: "2026-12-18T00:00:00Z", metrics: [{ id: "s", step: "M01", label: "Speed", unit: "tokens/sec", better: "higher", value: 80 }, { id: "w", step: "M01", label: "Wait", unit: "seconds", better: "lower", value: 0.2 }] },
  { id: "2", hardware: "Mac Studio", model: "Qwen", engine: "mlx-serve", quant: null, by: "ReclaimedNode", verified: true, ranAt: "2026-12-19T00:00:00Z", metrics: [{ id: "s", step: "M01", label: "Speed", unit: "tokens/sec", better: "higher", value: 90 }, { id: "w", step: "M01", label: "Wait", unit: "seconds", better: "lower", value: 0.3 }] },
  { id: "3", hardware: "4x CMP 170HX", model: "Qwen", engine: "llama.cpp", quant: "Q8_0", by: "octo", verified: false, ranAt: "2026-12-20T00:00:00Z", metrics: [{ id: "s", step: "M01", label: "Speed", unit: "tokens/sec", better: "higher", value: 40 }] },
];
const none = { q: "", hw: "", model: "", engine: "", best: false, own: false };

test("the leaderboard ranks by the figure's own direction, filters, and can keep one run for each machine and model", () => {
  const list = metricList(runs);
  assert.deepEqual(list.map((m) => [m.id, m.runs]), [["s", 3], ["w", 2]]);
  const ids = (m, s) => rank(runs, list.find((x) => x.id === m), { ...none, ...s }).rows.map((x) => x.run.id);
  assert.deepEqual(ids("s", {}), ["2", "1", "3"]);
  assert.deepEqual(ids("w", {}), ["1", "2"]);
  assert.deepEqual(ids("s", { best: true }), ["2", "3"]);
  assert.deepEqual(ids("w", { best: true }), ["1"]);
  assert.deepEqual(ids("s", { own: true }), ["2", "1"]);
  assert.deepEqual(ids("s", { hw: "4x CMP 170HX" }), ["3"]);
  assert.deepEqual(ids("s", { engine: "llama.cpp" }), ["3"]);
  assert.deepEqual(ids("s", { q: "cmp q8" }), ["3"]);
  assert.deepEqual(ids("s", { q: "nothing like this" }), []);
  assert.equal(rank(runs, list[1], none).matched, 3);
});

test("a link carries the whole query, and reads back the same", () => {
  const s = { view: "board", metric: "M08.score", q: "mac studio", hw: "Mac Studio M3 Ultra, 512 GB", model: "Qwen/Qwen4 & co", engine: "", best: true, own: false };
  assert.deepEqual(readHash(boardHash(s)), s);
  assert.equal(boardHash({ ...none, metric: "M01.short.prose.c1.speed" }), "#/");
  assert.deepEqual(readHash("#/run/12"), { view: "run", id: "12" });
  assert.deepEqual(readHash("#/compare?runs=2,10,12&all=1"), { view: "compare", runs: ["2", "10", "12"], all: true });
  assert.deepEqual(readHash("#/add"), { view: "add" });
  assert.equal(readHash("").view, "board");
  assert.equal(readHash("#/compare?runs=" + Array.from({ length: 20 }, (_, i) => i).join(",")).runs.length, 6);
});

test("numbers are shown with as many places as their size needs", () => {
  assert.deepEqual([0.1834, 9.999, 81.91, 165.13, 3685.02, NaN].map(fmt), ["0.18", "10.00", "81.9", "165", "3,685", ""]);
});

test("the page loads nothing from another site, and the script never writes the data as markup", () => {
  const page = readFileSync(join(ROOT, "docs/index.html"), "utf8");
  const script = readFileSync(join(ROOT, "docs/app.js"), "utf8");
  assert.match(page, /Content-Security-Policy" content="default-src 'self'/);
  assert.doesNotMatch(page.match(/Content-Security-Policy" content="([^"]*)"/)[1], /https?:/);
  // One script runs; the other is the page's description for search engines, which browsers never run.
  assert.equal((page.match(/<script(?![^>]*application\/ld\+json)/g) ?? []).length, 1);
  for (const m of page.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(m[1]);
  assert.match(page, /<script type="module" src="app\.js\?v=\d+"><\/script>/);
  // The only full addresses in <link> tags are this site's own (its canonical address).
  assert.deepEqual([...new Set([...page.matchAll(/<link[^>]*href="(https:\/\/[^"/]+)/g)].map((m) => m[1]))], ["https://bench.reclaimednode.com"]);
  for (const f of ["fonts/inter.woff2", "fonts/oswald.woff2", "logo-icon.png", "favicon.ico", "og.png", "robots.txt", "sitemap.xml"]) assert.ok(existsSync(join(ROOT, "docs", f)), f);
  assert.doesNotMatch(page, /<(?:script|img|iframe)[^>]*src="https?:/);
  assert.doesNotMatch(script, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
  for (const id of [...script.matchAll(/\$\("([a-z-]+)"\)/g)].map((m) => m[1])) assert.ok(page.includes(`id="${id}"`), id);
});

test("a run is found by the name it was submitted with, and a link that filters by that name still works", () => {
  const list = [{ ...runs[0], model: "Deep-Seek" }, { ...runs[2], model: "Deep-Seek", submittedModel: "Deep Seek" }];
  const metric = metricList(list).find((m) => m.id === "s");
  assert.deepEqual(rank(list, metric, { ...none, q: "deep seek" }).rows.map((x) => x.run.id), ["1", "3"]);
  assert.deepEqual(rank([list[1]], metric, { ...none, q: "Deep Seek" }).rows.length, 1);
  assert.equal(listedModel(list, "Deep Seek"), "Deep-Seek");
  assert.equal(listedModel(list, "Deep-Seek"), "Deep-Seek");
  assert.equal(listedModel(list, ""), "");
  assert.deepEqual(rank(list, metric, { ...none, model: "Deep-Seek" }).rows.length, 2);
});

test("publishing a run moves the dates search engines read forward, never back", () => {
  const root = mkdtempSync(join(tmpdir(), "stamp-"));
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "docs/sitemap.xml"), "<lastmod>2026-12-27</lastmod>");
  writeFileSync(join(root, "docs/index.html"), '{"dateModified":"2026-12-23"}');
  const read = () => ["sitemap.xml", "index.html"].map((f) => readFileSync(join(root, "docs", f), "utf8").match(/\d{4}-\d\d-\d\d/)[0]);
  const at = (day) => new Map([[{}, { published: { at: `${day}T10:00:00.000Z` } }], [{}, {}]]);
  stampDates(at("2026-12-25"), root);
  assert.deepEqual(read(), ["2026-12-27", "2026-12-25"]);
  stampDates(at("2027-01-02"), root);
  assert.deepEqual(read(), ["2027-01-02", "2027-01-02"]);
  stampDates(new Map(), root);
  assert.deepEqual(read(), ["2027-01-02", "2027-01-02"]);
});
