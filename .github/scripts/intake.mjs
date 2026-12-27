// Takes a results file sent through the issue form: checks it, says what it found, and, once a maintainer has
// accepted it, files it under submissions/ and rebuilds the table.
//
//   node .github/scripts/intake.mjs check     an issue was opened or edited
//   node .github/scripts/intake.mjs accept    a maintainer added the "accepted" label
//   node .github/scripts/intake.mjs index     rebuild RESULTS.md and index.json from submissions/
//
// Everything in an issue and in a file is someone else's text. None of it is run, none of it reaches a shell, and
// what is written back in public is either a fixed sentence or a name cut down to plain characters.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { metricsOf, sentencesOf } from "./metrics.mjs";
import { MAX_BYTES, checkSubmission, slug } from "./submission-check.mjs";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TOOL = "https://github.com/ReclaimedNode/LLM-Super-Bench";
/** The heading the issue form gives the box the file is dragged into. An issue without it is not a submission. */
const FORM_HEADING = "### Results file";
/** A file attached to an issue on github.com, and nothing else: no other host is ever fetched. */
const ATTACHMENT = /https:\/\/github\.com\/(?:user-attachments\/files\/\d+|[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/files\/\d+)\/[A-Za-z0-9_.-]+\.(?:json|txt)(?=[)\s"'<>]|$)/g;
const DOWNLOAD_HOSTS = /^(?:github\.com|objects\.githubusercontent\.com|[a-z0-9-]+\.githubusercontent\.com|github-production-user-asset-[a-z0-9]+\.s3\.amazonaws\.com)$/;

export const isSubmission = (body) => typeof body === "string" && body.includes(FORM_HEADING);

export function attachmentUrls(body) {
  return [...new Set(String(body ?? "").match(ATTACHMENT) ?? [])];
}

/** The file's text, or the sentence that says why not. Follows redirects by hand so each hop is a GitHub host, and stops at the size limit. */
export async function download(url, fetchImpl = fetch) {
  let at = url;
  for (let hop = 0; hop < 5; hop++) {
    const host = new URL(at).hostname;
    if (new URL(at).protocol !== "https:" || !DOWNLOAD_HOSTS.test(host)) return { error: "The attached file could not be downloaded." };
    let response;
    try {
      response = await fetchImpl(at, { redirect: "manual", signal: AbortSignal.timeout(60_000) });
    } catch {
      return { error: "The attached file could not be downloaded. Try attaching it again." };
    }
    if (response.status >= 300 && response.status < 400) {
      const next = response.headers.get("location");
      if (!next) return { error: "The attached file could not be downloaded." };
      at = new URL(next, at).toString();
      continue;
    }
    if (!response.ok) return { error: "The attached file could not be downloaded. Try attaching it again." };
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > MAX_BYTES) return { error: `The attached file is larger than ${MAX_BYTES / 1048576} MB, which is more than a run's results come to.` };
      chunks.push(chunk);
    }
    return { text: Buffer.concat(chunks).toString("utf8") };
  }
  return { error: "The attached file could not be downloaded." };
}

// ------------------------------------------------------------------ words written back in public

/** A name for a table cell or a sentence: plain characters only, so it can neither break the table, mention anyone, carry markup nor become a link. */
export function plain(value, max = 80) {
  return String(value ?? "").normalize("NFKC").replace(/[^\p{L}\p{N} .,()+/_:#'-]/gu, " ").replace(/:\/\/|\bwww\./gi, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
const num = (v) => (Number.isFinite(v) ? (v < 10 ? v.toFixed(2) : v.toFixed(1)) : "");

const summaryTable = (s) => [
  "| | |", "|---|---|",
  `| Hardware | ${plain(s.hardware, 120)} |`,
  `| Model | ${plain(s.model, 120)} |`,
  `| Server | ${[s.engine, s.build, s.quant].map((v) => plain(v)).filter(Boolean).join(" · ") || "not reported"} |`,
  `| Tool version | ${plain(s.tool, 20)} |`,
  `| Run started | ${plain(s.ranAt, 16).replace("T", " ")} UTC |`,
  `| Steps finished | ${s.steps.map((id) => plain(id, 5)).join(", ")} |`,
  ...(s.headline ? [`| One user, short question | ${num(s.headline.speed)} ${plain(s.headline.unit, 12)} |`] : []),
].join("\n");

const list = (items) => items.map((i) => `- ${i}`).join("\n");

/** Reads the issue's file and says, as a comment, whether it can be accepted. */
export async function evaluate(body, fetchImpl = fetch) {
  const urls = attachmentUrls(body);
  if (urls.length === 0) {
    return { ok: false, comment: `**No results file is attached yet.**\n\nEdit this issue and drag the \`submission-<time>.json\` file into the box marked RESULTS FILE. The file is made by SHARE THESE RESULTS under TESTS on the page, or by \`bun run submit\`, in [LLM-Super-Bench](${TOOL}). Wait for the upload to finish before saving: the box then shows a link to the file.` };
  }
  if (urls.length > 1) return { ok: false, comment: "**More than one file is attached.**\n\nOne issue takes one run. Edit this issue to leave a single file, and open another issue for each other run." };
  const got = await download(urls[0], fetchImpl);
  if (got.error) return { ok: false, comment: `**The file could not be read.**\n\n${got.error}` };
  let bundle;
  try {
    bundle = JSON.parse(got.text);
  } catch {
    return { ok: false, comment: "**The file could not be read.**\n\nIt is not JSON. Attach the `submission-<time>.json` file as the tool wrote it." };
  }
  const check = checkSubmission(bundle);
  if (check.errors.length > 0) {
    return { ok: false, comment: `**This file cannot be accepted yet.**\n\n${list(check.errors)}\n\nMake the file again with the tool, then edit this issue and attach the new one in place of the old.` };
  }
  const notes = check.warnings.length > 0 ? `\n\nFor the reviewer:\n\n${list(check.warnings)}` : "";
  return { ok: true, bundle, check, comment: `**This file can be accepted.**\n\n${summaryTable(check.summary)}${notes}\n\nA maintainer looks at every submission before it is published. Nothing more is needed from you.` };
}

// ------------------------------------------------------------------ filing

/** Where a submission is kept. Built only from names cut down to letters, digits and dashes, a date and the issue's number. */
export function storePath(summary, issue) {
  if (!Number.isInteger(issue) || issue <= 0) throw new Error("no issue number");
  const day = /^\d{4}-\d{2}-\d{2}/.exec(summary.ranAt)?.[0] ?? "undated";
  return join("submissions", slug(summary.hardware), slug(summary.model), `${day}-${issue}.json`);
}

function* jsonFiles(dir) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* jsonFiles(path);
    else if (name.endsWith(".json")) yield path;
  }
}

/** What two spellings of one model name share: case, and spaces, dashes and underscores, are ignored. Dots count, so 3.5 is never 3-5, and so does every word. */
export const modelKey = (name) => String(name ?? "").normalize("NFKC").trim().toLowerCase().replace(/[\s_\p{Pd}]+/gu, "-");

/** Gives every spelling of a model the one published first, in the tables only. The filed submissions are not touched. */
export function normalizeModels(rows) {
  const first = new Map();
  const order = (r) => r.issue ?? Infinity;
  for (const r of [...rows].sort((a, b) => order(a) - order(b) || a.ranAt.localeCompare(b.ranAt))) if (!first.has(modelKey(r.model))) first.set(modelKey(r.model), r.model);
  for (const r of rows) {
    const name = first.get(modelKey(r.model));
    if (name !== r.model) { r.submittedModel = r.model; r.model = name; }
  }
  return rows;
}

/** Every filed submission, read and checked again, as rows for the table. A file that no longer passes is left out and named. */
export function readAll(root = ROOT) {
  const rows = [];
  const skipped = [];
  const bundles = new Map();
  for (const path of jsonFiles(join(root, "submissions"))) {
    const rel = relative(root, path).split("\\").join("/");
    let bundle;
    try {
      bundle = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      skipped.push(rel);
      continue;
    }
    const { summary } = checkSubmission(bundle);
    if (!summary) { skipped.push(rel); continue; }
    const p = bundle.published && typeof bundle.published === "object" ? bundle.published : {};
    const row = { path: rel, ...summary, by: plain(p.by, 40), issue: Number.isInteger(p.issue) ? p.issue : null, verified: p.verified === true };
    rows.push(row);
    bundles.set(row, bundle);
  }
  normalizeModels(rows);
  rows.sort((a, b) => a.hardware.localeCompare(b.hardware) || a.model.localeCompare(b.model) || b.ranAt.localeCompare(a.ranAt));
  return { rows, skipped, bundles };
}

/** What the results site reads: every run with all its figures. Text here is shown by the site as text, never as markup. */
export function siteData(rows, bundles) {
  const steps = JSON.parse(readFileSync(join(ROOT, ".github/scripts/step-names.json"), "utf8"));
  const cut = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : null);
  return {
    format: "llm-super-bench-results-site",
    version: 1,
    steps,
    runs: rows.map((r) => {
      const b = bundles.get(r);
      const setup = b.record.setup && typeof b.record.setup === "object" ? b.record.setup : {};
      const whole = (v) => (Number.isInteger(v) && v > 0 ? v : null);
      return {
        id: r.issue ? String(r.issue) : slug(r.path), path: r.path, hardware: r.hardware, model: r.model, ...(r.submittedModel ? { submittedModel: cut(r.submittedModel, 120) } : {}), engine: r.engine, quant: r.quant, build: r.build, tool: r.tool, ranAt: r.ranAt,
        by: r.by, issue: r.issue, verified: r.verified, steps: r.steps, slots: whole(setup.slots), context: whole(setup.contextPerSlot),
        launchNotes: cut(setup.notes, 1000), notes: cut(b.notes, 500), client: cut(b.record.client, 80), toolChanged: b.record.tool?.changed === true,
        sentences: sentencesOf(b), metrics: metricsOf(b),
      };
    }),
  };
}

export function resultsPage(rows) {
  const head = [
    "# Results",
    "",
    "**[Open the leaderboard](https://bench.reclaimednode.com/)** to rank, filter and compare these runs by any figure.",
    "",
    "Every row is one run of the [LLM-Super-Bench standard test set](https://github.com/ReclaimedNode/LLM-Super-Bench/blob/main/METHODOLOGY.md) on one machine. This page is written by a script: to add a row, [send your results](README.md#send-your-results).",
    "",
    "✓ marks runs made by Reclaimed Node. Every other row is as its submitter reported it: the file is checked for form, not measured again.",
    "",
  ];
  if (rows.length === 0) return [...head, "No results yet. Yours can be the first.", ""].join("\n");
  const table = [
    "| Hardware | Model | Server | One user (short) | Most streams (short) | Steps | Run | By | File |",
    "|---|---|---|---|---|---|---|---|---|",
    ...rows.map((r) => {
      const h = r.headline;
      const server = [r.engine, r.quant].map((v) => plain(v, 40)).filter(Boolean).join(" · ") || "not reported";
      return `| ${plain(r.hardware, 120)} | ${plain(r.model, 120)} | ${server} | ${h ? `${num(h.speed)} ${plain(h.unit, 12)}` : ""} | ${h?.streams ? `${num(h.throughput)} at ${h.streams}` : ""} | ${r.steps.length} | ${r.ranAt.slice(0, 10)} | ${r.verified ? "✓ " : ""}${r.by || "unknown"}${r.issue ? ` (#${r.issue})` : ""} | [open](${r.path.split("/").map(encodeURIComponent).join("/")}) |`;
    }),
  ];
  return [...head, ...table, "", "To look at a run closely, download its file and open it with ADD ANOTHER RUN FILE on the tool's results page: its charts are drawn beside your own.", ""].join("\n");
}

/** The day the newest run was published, for search engines: in the sitemap and in the page's description of the data. A later date already there is kept. */
export function stampDates(bundles, root = ROOT) {
  const days = [...bundles.values()].map((b) => /^\d{4}-\d{2}-\d{2}/.exec(b.published?.at ?? "")?.[0]).filter(Boolean).sort();
  const newest = days.at(-1);
  if (!newest) return;
  for (const [name, pattern] of [["docs/sitemap.xml", /(<lastmod>)(\d{4}-\d{2}-\d{2})/], ["docs/index.html", /("dateModified":")(\d{4}-\d{2}-\d{2})/]]) {
    const path = join(root, name);
    if (!existsSync(path)) continue;
    const text = readFileSync(path, "utf8");
    const stamped = text.replace(pattern, (all, before, day) => (day < newest ? before + newest : all));
    if (stamped !== text) writeFileSync(path, stamped);
  }
}

export function rebuild(root = ROOT) {
  const { rows, skipped, bundles } = readAll(root);
  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, "docs/data.json"), JSON.stringify(siteData(rows, bundles)) + "\n");
  writeFileSync(join(root, "RESULTS.md"), resultsPage(rows));
  writeFileSync(join(root, "index.json"), JSON.stringify({ format: "llm-super-bench-results-index", version: 1, results: rows }, null, 1) + "\n");
  stampDates(bundles, root);
  return { rows: rows.length, skipped };
}

/** Writes an accepted submission to its place. Never over a file that is already there. */
export function file(bundle, summary, issue, by, verified, root = ROOT, now = new Date()) {
  const rel = storePath(summary, issue);
  const path = resolve(root, rel);
  if (!path.startsWith(resolve(root, "submissions") + "/") && !path.startsWith(resolve(root, "submissions") + "\\")) throw new Error("path left submissions/");
  if (existsSync(path)) return { rel: rel.split("\\").join("/"), existed: true };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ ...bundle, published: { by: plain(by, 40), issue, at: now.toISOString(), verified } }, null, 1) + "\n");
  return { rel: rel.split("\\").join("/"), existed: false };
}

// ------------------------------------------------------------------ GitHub

function github(env) {
  const base = `https://api.github.com/repos/${env.GITHUB_REPOSITORY}`;
  const call = async (method, path, body) => {
    const r = await fetch(`${base}${path}`, { method, headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "llm-superbench-results-intake", ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (!r.ok && r.status !== 404) throw new Error(`GitHub answered ${r.status} to ${method} ${path}`);
    return r.status === 204 || r.status === 404 ? null : r.json();
  };
  return {
    comment: (n, text) => call("POST", `/issues/${n}/comments`, { body: text }),
    label: (n, names) => call("POST", `/issues/${n}/labels`, { labels: names }),
    /** What someone may do here: "admin", "maintain", "write", "triage", "read" or "none". */
    permission: async (login) => (await call("GET", `/collaborators/${encodeURIComponent(login)}/permission`))?.permission ?? "none",
    unlabel: (n, name) => call("DELETE", `/issues/${n}/labels/${encodeURIComponent(name)}`),
    close: (n) => call("PATCH", `/issues/${n}`, { state: "closed", state_reason: "completed" }),
  };
}

const git = (...args) => execFileSync("git", args, { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"] }).toString();

async function main() {
  const mode = process.argv[2];
  if (mode === "index") {
    const r = rebuild();
    console.log(`${r.rows} result(s).${r.skipped.length ? ` Left out, no longer readable: ${r.skipped.join(", ")}.` : ""}`);
    return 0;
  }
  if (mode !== "check" && mode !== "accept") { console.error("Use: intake.mjs check | accept | index"); return 2; }
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const issue = event.issue;
  if (!issue || issue.pull_request) return 0;
  const n = issue.number;
  const labels = (issue.labels ?? []).map((l) => l.name);
  const gh = github(process.env);
  if (!isSubmission(issue.body)) {
    if (mode === "accept") await gh.comment(n, "This issue was not made with the results form, so there is nothing to publish.");
    return 0;
  }
  if (labels.includes("published")) return 0;
  // An edit that did not touch the body (a new title, say) changes nothing about the file.
  if (mode === "check" && event.action === "edited" && !event.changes?.body) return 0;

  const result = await evaluate(issue.body);
  if (mode === "check") {
    await gh.comment(n, result.comment);
    await gh.unlabel(n, result.ok ? "needs a new file" : "ready for review");
    await gh.label(n, [result.ok ? "ready for review" : "needs a new file"]);
    return 0;
  }

  // Only someone who may write to this repository can publish, whoever managed to add the label.
  const who = event.sender?.login ?? "";
  if (!["admin", "maintain", "write"].includes(await gh.permission(who))) {
    await gh.unlabel(n, "accepted");
    return 0;
  }
  if (!result.ok) {
    await gh.comment(n, `Not published: the file no longer passes the check.\n\n${result.comment}`);
    await gh.unlabel(n, "accepted");
    return 0;
  }
  const verified = ["OWNER", "MEMBER", "COLLABORATOR"].includes(issue.author_association);
  // Two runs accepted at the same moment both push. The one that loses starts again from what is now there.
  const branch = process.env.GITHUB_REF_NAME || "main";
  let filed = null;
  for (let attempt = 1; filed === null; attempt++) {
    const made = file(result.bundle, result.check.summary, n, issue.user?.login ?? "", verified);
    rebuild();
    const written = ["submissions", "RESULTS.md", "index.json", "docs/data.json", "docs/index.html", "docs/sitemap.xml"];
    git("add", "--", ...written);
    if (git("status", "--porcelain", "--", ...written).trim() === "") { filed = made; break; }
    git("-c", "user.name=results-intake", "-c", "user.email=results-intake@users.noreply.github.com", "commit", "-m", `Results from issue #${n}`);
    try {
      git("push", "origin", `HEAD:${branch}`);
      filed = made;
    } catch (err) {
      if (attempt >= 4) throw err;
      git("fetch", "origin", branch);
      git("reset", "--hard", `origin/${branch}`);
    }
  }
  const where = `https://github.com/${process.env.GITHUB_REPOSITORY}/blob/${process.env.GITHUB_REF_NAME || "main"}`;
  await gh.comment(n, `**Published.** Thank you.\n\nYour run is in the [results table](${where}/RESULTS.md), and its file is [here](${where}/${filed.rel.split("/").map(encodeURIComponent).join("/")}).`);
  await gh.unlabel(n, "ready for review");
  await gh.label(n, ["published"]);
  await gh.close(n);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(await main());
