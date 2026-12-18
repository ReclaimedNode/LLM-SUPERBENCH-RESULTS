// Turns a filed submission into the figures the results site ranks and compares: one flat list for each run, each
// figure with a name that is the same on every machine, so the same step on two machines lines up.
//
// A file is someone else's data. Everything read here is checked for type and cut to length; nothing is run.

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const finite = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v, max = 120) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");
const key = (v) => text(String(v), 80).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const round = (v) => Number(v.toPrecision(6));

const SIZE_NAMES = { short: "short question", "4k": "4K prompt", "8k": "8K prompt", "16k": "16K prompt", "32k": "32K prompt", "64k": "64K prompt", "128k": "128K prompt" };
const sizeName = (preset, kind) => `${SIZE_NAMES[preset] ?? text(preset, 12)}${kind && kind !== "prose" ? `, ${text(kind, 12)}` : ""}`;

/** Which way is better, from the unit: waits are better low, speeds and shares better high, heat and power are not judged. */
function betterFor(unit, title = "") {
  if (/^(seconds|s)$/i.test(unit)) return "lower";
  if (/tokens\/sec|chunks\/sec|^% /.test(unit) || unit === "%" || unit === "streams") return "higher";
  return /\bwait\b/i.test(title) ? "lower" : null;
}

function fromRun(step, f, out) {
  for (const row of Array.isArray(f.rows) ? f.rows.slice(0, 400) : []) {
    if (!isObject(row)) continue;
    const n = finite(row.concurrency);
    if (n === null || typeof row.preset !== "string") continue;
    const kind = typeof row.text === "string" ? row.text : "prose";
    const at = `${sizeName(row.preset, kind)}, ${n} ${n === 1 ? "user" : "users"}`;
    const id = `${step}.${key(row.preset)}.${key(kind)}.c${n}`;
    const unit = row.speedUnit === "chunks/sec" ? "chunks/sec" : "tokens/sec";
    const add = (part, label, field, u, better) => {
      const v = isObject(row[field]) ? finite(row[field].median) : null;
      if (v !== null) out.push({ id: `${id}.${part}`, step, label: `${label}: ${at}`, unit: u, value: round(v), better });
    };
    add("speed", "Writing speed for each user", "speed", unit, "higher");
    if (n > 1) add("all", "Writing speed, all users together", "throughput", unit, "higher");
    add("first", "Wait for the first word", "firstWordSec", "seconds", "lower");
    add("read", "Reading speed (the prompt)", "promptSpeed", "tokens/sec", "higher");
  }
  for (const s of Array.isArray(f.sustained) ? f.sustained.slice(0, 60) : []) {
    const v = isObject(s) ? finite(s.sustained) : null;
    if (v === null || typeof s.preset !== "string") continue;
    const kind = typeof s.text === "string" ? s.text : "prose";
    out.push({ id: `${step}.${key(s.preset)}.${key(kind)}.sustained`, step, label: `Users carried at once without queueing: ${sizeName(s.preset, kind)}`, unit: "streams", value: v, better: "higher" });
  }
}

function fromTest(step, f, hardware, out) {
  // A series is named "<machine>" or "<machine>, <what>". Without the machine it is the same on every run.
  const what = (label) => { const t = text(label, 120); return t === hardware ? "" : t.startsWith(`${hardware}, `) ? t.slice(hardware.length + 2) : t; };
  for (const c of Array.isArray(f.charts) ? f.charts.slice(0, 40) : []) {
    if (!isObject(c) || !Array.isArray(c.series)) continue;
    const xs = Array.isArray(c.xLabels) ? c.xLabels : null;
    // A long line (a soak's thirty minutes, an agent's ten turns) is for looking at, not ranking: its table is used instead.
    if (xs && xs.length > 6) continue;
    const title = text(c.title, 100);
    const unit = text(c.unit, 24);
    for (const s of c.series.slice(0, 12)) {
      if (!isObject(s) || !Array.isArray(s.points)) continue;
      const w = what(s.label);
      s.points.slice(0, 6).forEach((p, i) => {
        const v = isObject(p) ? finite(p.value) : null;
        if (v === null) return;
        const x = xs ? text(String(xs[i]), 20) : "";
        out.push({ id: `${step}.${key(title)}${w ? `.${key(w)}` : ""}${x ? `.${key(x)}` : ""}`, step, label: `${title}${w ? `, ${w}` : ""}${x ? ` (${x}${text(c.xTitle, 40) ? ` ${text(c.xTitle, 40)}` : ""})` : ""}`, unit, value: round(v), better: betterFor(unit, title) });
      });
    }
  }
  if (f.kind === "soak" && Array.isArray(f.tables) && isObject(f.tables[0]) && Array.isArray(f.tables[0].head) && Array.isArray(f.tables[0].rows?.[0])) {
    const head = f.tables[0].head.map((h) => text(h, 40));
    const row = f.tables[0].rows[0];
    const pick = (name, id, label, unit, better) => {
      const v = Number.parseFloat(String(row[head.indexOf(name)] ?? ""));
      if (Number.isFinite(v)) out.push({ id: `${step}.${id}`, step, label, unit, value: round(v), better });
    };
    pick("EARLY SPEED", "early", "Writing speed in the first minutes of 30", "tokens/sec", "higher");
    pick("LATE SPEED", "late", "Writing speed in the last minutes of 30", "tokens/sec", "higher");
    pick("CHANGE", "change", "Change in speed over 30 minutes", "%", "higher");
    pick("HOTTEST (C)", "hottest", "Hottest reading", "degrees C", null);
    pick("GPU JOULES PER TOKEN", "joules", "GPU energy for each token", "joules", "lower");
  }
}

function fromQuality(step, f, out) {
  const b = isObject(f.benchmark) ? f.benchmark : {};
  const name = text(b.name, 60) || "Quality";
  const m = Array.isArray(f.machines) && isObject(f.machines[0]) ? f.machines[0] : null;
  const r = m && isObject(m.result) ? m.result : null;
  if (!r) return;
  const score = isObject(r.score) ? finite(r.score.promptStrict) : null;
  if (score !== null) out.push({ id: `${step}.score`, step, label: `${name}: right answers`, unit: "%", value: round(score * 100), better: "higher", questions: finite(b.questions) });
  const cost = isObject(r.cost) ? r.cost : {};
  const sec = finite(cost.secPerRight);
  if (sec !== null) out.push({ id: `${step}.sec`, step, label: `${name}: seconds for each right answer`, unit: "seconds", value: round(sec), better: "lower" });
  const tokens = finite(cost.tokensPerRight);
  if (tokens !== null) out.push({ id: `${step}.tokens`, step, label: `${name}: tokens for each right answer`, unit: "tokens", value: round(tokens), better: "lower" });
}

/** Every figure in a submission, in the order of the steps. A figure's id is the same on every machine that ran that step. */
export function metricsOf(bundle) {
  const out = [];
  const record = isObject(bundle?.record) ? bundle.record : {};
  const files = isObject(bundle?.files) ? bundle.files : {};
  const hardware = text(bundle?.hardware, 120);
  for (const s of Array.isArray(record.steps) ? record.steps : []) {
    if (!isObject(s) || s.status !== "done" || !/^M\d{2,3}$/.test(s.id) || !Array.isArray(s.files)) continue;
    for (const name of s.files) {
      const f = files[name];
      if (!isObject(f)) continue;
      if (f.format === "llm-super-bench-run") fromRun(s.id, f, out);
      else if (f.format === "llm-super-bench-test") fromTest(s.id, f, hardware, out);
      else if (f.format === "llm-super-bench-quality") fromQuality(s.id, f, out);
    }
  }
  // One figure for each id: a step that somehow gives the same one twice keeps the first.
  const seen = new Set();
  return out.filter((m) => m.id.length <= 160 && !seen.has(m.id) && seen.add(m.id));
}

/** The sentences a test wrote about itself, with the machine's name as given. For a run's own page. */
export function sentencesOf(bundle) {
  const out = [];
  const files = isObject(bundle?.files) ? bundle.files : {};
  for (const s of Array.isArray(bundle?.record?.steps) ? bundle.record.steps : []) {
    if (!isObject(s) || s.status !== "done" || !Array.isArray(s.files)) continue;
    for (const name of s.files) {
      const f = files[name];
      if (isObject(f) && f.format === "llm-super-bench-test" && Array.isArray(f.summary)) for (const line of f.summary.slice(0, 6)) if (text(line, 400)) out.push({ step: s.id, text: text(line, 400) });
    }
  }
  return out;
}
