import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ROOT, attachmentUrls, download, evaluate, file, isSubmission, plain, readAll, rebuild, resultsPage, storePath } from "../.github/scripts/intake.mjs";
import { checkSubmission } from "../.github/scripts/submission-check.mjs";

const fixture = () => JSON.parse(readFileSync(join(ROOT, "test/fixtures/submission.json"), "utf8"));
const URL_OK = "https://github.com/user-attachments/files/123456/submission-2026-12-18T12-58-33-875Z.json";
const body = (link = `[submission.json](${URL_OK})`) => `### Hardware\n\nTest Box\n\n### Model\n\nmock-model\n\n### Results file\n\n${link}\n\n### Before you submit\n\n- [x] yes`;
const serving = (text, calls = []) => async (url, init) => {
  calls.push(url);
  assert.equal(init.redirect, "manual");
  if (url === URL_OK) return new Response(null, { status: 302, headers: { location: "https://objects.githubusercontent.com/abc?sig=1" } });
  return new Response(text);
};

test("the fixture is a file the tool really wrote, and it passes", () => {
  const check = checkSubmission(fixture());
  assert.deepEqual(check.errors, []);
  assert.equal(check.summary.hardware, "Test Box, 4x CMP 170HX");
  assert.deepEqual(check.summary.steps, ["M06"]);
});

test("only an issue made with the form is a submission", () => {
  assert.equal(isSubmission(body()), true);
  assert.equal(isSubmission("My results are great, please add them"), false);
  assert.equal(isSubmission(null), false);
});

test("only files attached on github.com are ever fetched", () => {
  assert.deepEqual(attachmentUrls(body()), [URL_OK]);
  assert.deepEqual(attachmentUrls("see https://github.com/someone/repo/files/99/results.txt and again https://github.com/someone/repo/files/99/results.txt"), ["https://github.com/someone/repo/files/99/results.txt"]);
  for (const bad of [
    "https://evil.example/user-attachments/files/1/x.json",
    "https://github.com.evil.example/user-attachments/files/1/x.json",
    "http://github.com/user-attachments/files/1/x.json",
    "https://github.com/user-attachments/files/1/x.zip",
    "https://github.com/user-attachments/files/1/../../x.json",
    "https://github.com/user-attachments/assets/1/x.json",
    "https://raw.githubusercontent.com/a/b/main/x.json",
  ]) assert.deepEqual(attachmentUrls(`file: ${bad}`), [], bad);
});

test("a download follows redirects only to GitHub's own hosts, and stops at the size limit", async () => {
  const calls = [];
  assert.equal((await download(URL_OK, serving("{}", calls))).text, "{}");
  assert.deepEqual(calls, [URL_OK, "https://objects.githubusercontent.com/abc?sig=1"]);
  const away = async () => new Response(null, { status: 302, headers: { location: "https://169.254.169.254/latest/meta-data" } });
  assert.ok((await download(URL_OK, away)).error);
  const inward = async () => new Response(null, { status: 302, headers: { location: "http://localhost:8080/" } });
  assert.ok((await download(URL_OK, inward)).error);
  const huge = async () => new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1024 * 1024)); } }));
  assert.match((await download("https://objects.githubusercontent.com/big", huge)).error, /larger than 20 MB/);
  const down = async () => { throw new Error("network"); };
  assert.ok((await download(URL_OK, down)).error);
});

test("a good file is summarised, with notes for the reviewer", async () => {
  const r = await evaluate(body(), serving(JSON.stringify(fixture())));
  assert.equal(r.ok, true);
  assert.match(r.comment, /\*\*This file can be accepted\.\*\*/);
  assert.match(r.comment, /\| Hardware \| Test Box, 4x CMP 170HX \|/);
  assert.match(r.comment, /\| Steps finished \| M06 \|/);
  assert.match(r.comment, /For the reviewer:/);
});

test("what cannot be accepted is said plainly, and nothing from the file is repeated", async () => {
  assert.match((await evaluate(body("(nothing attached)"), serving("{}"))).comment, /No results file is attached yet/);
  assert.match((await evaluate(body(`${URL_OK} ${URL_OK.replace("123456", "7")}`), serving("{}"))).comment, /More than one file/);
  assert.match((await evaluate(body(), serving("<html>not json"))).comment, /It is not JSON/);
  const bad = fixture();
  bad.record.setup.notes = "runs at 10.1.2.3 @everyone <script>alert(1)</script>";
  const r = await evaluate(body(), serving(JSON.stringify(bad)));
  assert.equal(r.ok, false);
  assert.match(r.comment, /a network address/);
  assert.doesNotMatch(r.comment, /10\.1\.2\.3|everyone|script/);
});

test("names written back in public are cut down to plain characters", () => {
  assert.equal(plain("Qwen/Qwen4-32B:AWQ"), "Qwen/Qwen4-32B:AWQ");
  assert.equal(plain("x | y `z` <b> @maintainer [a](http://b) \n# h"), "x y z b maintainer a (http b) # h");
  assert.equal(plain(null), "");
  assert.equal(plain("a".repeat(500)).length, 80);
});

test("a submission is filed under names that cannot leave submissions/", () => {
  const s = checkSubmission(fixture()).summary;
  assert.equal(storePath(s, 12).split("\\").join("/"), "submissions/test-box-4x-cmp-170hx/mock-model/2026-12-18-12.json");
  assert.equal(storePath({ ...s, hardware: "../../.github/workflows", model: "..\\..\\x" }, 3).split("\\").join("/"), "submissions/github-workflows/x/2026-12-18-3.json");
  for (const n of [0, -1, 1.5, "7", NaN]) assert.throws(() => storePath(s, n));
});

test("filing writes the file once, and the table is rebuilt from what is there", () => {
  const root = mkdtempSync(join(tmpdir(), "results-"));
  const bundle = fixture();
  const s = checkSubmission(bundle).summary;
  const first = file(bundle, s, 12, "octo-cat", false, root, new Date("2026-12-19T00:00:00Z"));
  assert.deepEqual(first, { rel: "submissions/test-box-4x-cmp-170hx/mock-model/2026-12-18-12.json", existed: false });
  assert.equal(file(bundle, s, 12, "someone-else", true, root).existed, true);
  const saved = JSON.parse(readFileSync(join(root, first.rel), "utf8"));
  assert.deepEqual(saved.published, { by: "octo-cat", issue: 12, at: "2026-12-19T00:00:00.000Z", verified: false });
  assert.deepEqual(checkSubmission(saved).errors, []);

  // A file put there by hand that does not pass is left out of the table, and named.
  writeFileSync(join(root, "submissions/test-box-4x-cmp-170hx/broken.json"), "{ not json");
  const { rows, skipped } = readAll(root);
  assert.equal(rows.length, 1);
  assert.deepEqual(skipped, ["submissions/test-box-4x-cmp-170hx/broken.json"]);
  assert.deepEqual({ by: rows[0].by, issue: rows[0].issue, verified: rows[0].verified, path: rows[0].path }, { by: "octo-cat", issue: 12, verified: false, path: first.rel });

  assert.equal(rebuild(root).rows, 1);
  const page = readFileSync(join(root, "RESULTS.md"), "utf8");
  assert.match(page, /\| Test Box, 4x CMP 170HX \| mock-model \| not reported \|/);
  assert.match(page, /octo-cat \(#12\) \| \[open\]\(submissions\/test-box-4x-cmp-170hx\/mock-model\/2026-12-18-12\.json\) \|/);
  assert.equal(JSON.parse(readFileSync(join(root, "index.json"), "utf8")).results.length, 1);
});

test("the table shows the headline speed and marks Reclaimed Node's own runs", () => {
  const page = resultsPage([{ path: "submissions/a/b/2026-12-18-1.json", hardware: "Mac Studio M3 Ultra, 512 GB", model: "Qwen4-32B", engine: "llama.cpp", quant: "Q8_0", build: "b1", tool: "c9cdf89", ranAt: "2026-12-18T00:00:00.000Z", steps: ["M01", "M02"], headline: { speed: 41.25, unit: "tokens/sec", streams: 16, throughput: 310.4 }, by: "ReclaimedNode", issue: 1, verified: true }]);
  assert.match(page, /\| Mac Studio M3 Ultra, 512 GB \| Qwen4-32B \| llama\.cpp · Q8_0 \| 41\.3 tokens\/sec \| 310\.4 at 16 \| 2 \| 2026-12-18 \| ✓ ReclaimedNode \(#1\) \|/);
  assert.match(resultsPage([]), /No results yet/);
});

test("the pages in the repository are what the script writes from the files here", () => {
  const root = mkdtempSync(join(tmpdir(), "results-"));
  cpSync(join(ROOT, "submissions"), join(root, "submissions"), { recursive: true });
  rebuild(root);
  for (const name of ["RESULTS.md", "index.json", "docs/data.json"]) assert.equal(readFileSync(join(root, name), "utf8"), readFileSync(join(ROOT, name), "utf8"), name);
});

test("spellings of one model are listed under the name published first, and different models stay apart", async () => {
  const { modelKey, normalizeModels } = await import("../.github/scripts/intake.mjs");
  const row = (model, issue) => ({ model, issue, ranAt: "2026-01-01" });
  const rows = normalizeModels([row("DeepSeek V4.1 Flash 1214", 5), row("DeepSeek-V4.1-Flash-1214", 2), row("deepseek_v4.1_flash_1214", 9)]);
  assert.deepEqual(rows.map((r) => r.model), Array(3).fill("DeepSeek-V4.1-Flash-1214"));
  assert.equal(rows[0].submittedModel, "DeepSeek V4.1 Flash 1214");
  assert.equal(rows[1].submittedModel, undefined);
  for (const [a, b] of [["Qwen3.5-35B", "Qwen3-5-35B"], ["Qwen4-35B-A3B", "Qwen4-35B-A3B Uncensored"], ["DeepSeek-V4.1-Flash-1017", "DeepSeek-V4.1-Flash-1214"], ["Qwen4-35B 4-bit", "Qwen4-35B 8-bit"]]) assert.notEqual(modelKey(a), modelKey(b));
});
