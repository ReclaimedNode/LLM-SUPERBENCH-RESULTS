// The results site: a leaderboard over every published run, a page for each run, and a side-by-side comparison.
// One file of data (data.json, written when a run is published), no libraries, no requests anywhere else.
// Everything in the data is someone's submission: it is only ever put on the page as text, never as markup.

const REPO = "https://github.com/ReclaimedNode/LLM-SUPERBENCH-RESULTS";
const DEFAULT_METRIC = "M01.short.prose.c1.speed";
const $ = (id) => document.getElementById(id);

/** Makes an element. Children that are strings become text nodes, so nothing from the data is ever parsed as HTML. */
function h(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "on") for (const [name, fn] of Object.entries(v)) e.addEventListener(name, fn);
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}

export function fmt(v) {
  if (!Number.isFinite(v)) return "";
  const a = Math.abs(v);
  return a >= 1000 ? Math.round(v).toLocaleString("en-US") : a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
}

/** The state a link carries: which view, and for the leaderboard what it is ranked and filtered by. */
export function readHash(hash) {
  const [path, query = ""] = String(hash).replace(/^#\/?/, "").split("?");
  const q = new URLSearchParams(query);
  const parts = path.split("/").filter(Boolean);
  if (parts[0] === "run" && parts[1]) return { view: "run", id: decodeURIComponent(parts[1]) };
  if (parts[0] === "compare") return { view: "compare", runs: (q.get("runs") ?? "").split(",").filter(Boolean).slice(0, 6), all: q.get("all") === "1" };
  if (parts[0] === "add") return { view: "add" };
  return { view: "board", metric: q.get("m") ?? "", q: q.get("q") ?? "", hw: q.get("hw") ?? "", model: q.get("model") ?? "", engine: q.get("engine") ?? "", best: q.get("best") === "1", own: q.get("own") === "1" };
}

export function boardHash(s) {
  const q = new URLSearchParams();
  if (s.metric && s.metric !== DEFAULT_METRIC) q.set("m", s.metric);
  for (const k of ["q", "hw", "model", "engine"]) if (s[k]) q.set(k, s[k]);
  if (s.best) q.set("best", "1");
  if (s.own) q.set("own", "1");
  const text = q.toString();
  return `#/${text ? `?${text}` : ""}`;
}

/** Every figure any run has, once, in step order, with how many runs have it. */
export function metricList(runs) {
  const seen = new Map();
  for (const r of runs) for (const m of r.metrics) {
    const have = seen.get(m.id);
    if (have) have.runs++;
    else seen.set(m.id, { id: m.id, step: m.step, label: m.label, unit: m.unit, better: m.better, runs: 1 });
  }
  return [...seen.values()];
}

const valueOf = (run, id) => run.metrics.find((m) => m.id === id)?.value ?? null;

/** The runs that pass the filters and have the figure, best first. Figures with no better direction sort high to low. */
export function rank(runs, metric, s) {
  const words = s.q.toLowerCase().split(/\s+/).filter(Boolean);
  const kept = runs.filter((r) => {
    if (s.hw && r.hardware !== s.hw) return false;
    if (s.model && r.model !== s.model) return false;
    if (s.engine && (r.engine ?? "") !== s.engine) return false;
    if (s.own && !r.verified) return false;
    const hay = `${r.hardware} ${r.model} ${r.engine ?? ""} ${r.quant ?? ""} ${r.by ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const lower = metric?.better === "lower";
  let rows = kept.map((run) => ({ run, value: metric ? valueOf(run, metric.id) : null })).filter((x) => x.value !== null);
  rows.sort((a, b) => (lower ? a.value - b.value : b.value - a.value) || b.run.ranAt.localeCompare(a.run.ranAt));
  if (s.best) {
    const had = new Set();
    rows = rows.filter((x) => { const k = `${x.run.hardware}\u0000${x.run.model}`; return had.has(k) ? false : (had.add(k), true); });
  }
  return { rows, matched: kept.length };
}

// ------------------------------------------------------------------ the page

if (typeof document !== "undefined") start();

async function start() {
  let data;
  try {
    data = await (await fetch("data.json", { cache: "no-cache" })).json();
    if (data?.format !== "llm-super-bench-results-site" || !Array.isArray(data.runs)) throw new Error();
  } catch {
    $("loading").textContent = "The results could not be loaded. Try again in a moment.";
    return;
  }
  $("loading").hidden = true;
  const runs = data.runs;
  const steps = data.steps ?? {};
  const metrics = metricList(runs);
  const byId = new Map(metrics.map((m) => [m.id, m]));
  const stepName = (id) => steps[id]?.name ?? id;
  let picked = (() => { try { return JSON.parse(sessionStorage.getItem("compare") ?? "[]").filter((id) => runs.some((r) => r.id === id)); } catch { return []; } })();
  const savePicked = () => { try { sessionStorage.setItem("compare", JSON.stringify(picked)); } catch { /* private window */ } $("compare-count").textContent = picked.length ? `(${picked.length})` : ""; document.querySelector('[data-nav="compare"]').setAttribute("href", `#/compare${picked.length ? `?runs=${picked.join(",")}` : ""}`); };
  const toggle = (id) => { picked = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id].slice(-6); savePicked(); };

  // ---- controls, filled once
  const groups = new Map();
  for (const m of metrics) groups.set(m.step, [...(groups.get(m.step) ?? []), m]);
  for (const [step, list] of groups) $("f-metric").append(h("optgroup", { label: `${step} ${stepName(step)}` }, list.map((m) => h("option", { value: m.id }, `${m.label} (${m.unit})`))));
  const fill = (select, all, values) => { select.append(h("option", { value: "" }, all), ...[...new Set(values)].filter(Boolean).sort((a, b) => a.localeCompare(b)).map((v) => h("option", { value: v }, v))); };
  fill($("f-hw"), "All hardware", runs.map((r) => r.hardware));
  fill($("f-model"), "All models", runs.map((r) => r.model));
  fill($("f-engine"), "All servers", runs.map((r) => r.engine));
  const chips = (list, key, param) => {
    const counts = new Map();
    for (const r of runs) counts.set(r[key], (counts.get(r[key]) ?? 0) + 1);
    list.append(...[...counts].sort((a, b) => a[0].localeCompare(b[0])).map(([name, n]) => h("li", {}, h("a", { href: boardHash({ [param]: name }) }, name, h("small", {}, String(n))))));
  };
  chips($("browse-hw"), "hardware", "hw");
  chips($("browse-model"), "model", "model");

  const state = () => ({ metric: $("f-metric").value, q: $("f-q").value.trim(), hw: $("f-hw").value, model: $("f-model").value, engine: $("f-engine").value, best: $("f-best").checked, own: $("f-own").checked });
  $("controls").addEventListener("input", () => { history.replaceState(null, "", boardHash(state())); board(state()); });
  $("controls").addEventListener("submit", (e) => e.preventDefault());

  const server = (r) => [r.engine, r.quant].filter(Boolean).join(" · ") || "not reported";
  const who = (r) => [r.verified ? h("span", { class: "mark", title: "Run by Reclaimed Node" }, "✓ ") : null, r.by || "unknown"];

  function board(s) {
    const metric = byId.get(s.metric) ?? byId.get(DEFAULT_METRIC) ?? metrics[0];
    const { rows, matched } = rank(runs, metric, s);
    const body = $("board").tBodies[0];
    body.textContent = "";
    $("board-metric-head").textContent = metric ? `${metric.unit.toUpperCase()}${metric.better ? ` · ${metric.better.toUpperCase()} IS BETTER` : ""}` : "RESULT";
    const top = Math.max(...rows.map((x) => Math.abs(x.value)), 0);
    rows.forEach((x, i) => {
      const r = x.run;
      const share = top > 0 ? Math.max(2, (Math.abs(x.value) / top) * 100) : 0;
      const bar = h("i");
      bar.style.width = `${share}%`;
      body.append(h("tr", { class: i === 0 && rows.length > 1 ? "first" : null },
        // Equal figures share a place.
        h("td", { class: "num rank" }, String(rows.findIndex((y) => y.value === x.value) + 1)),
        h("td", {}, h("a", { class: "hw", href: `#/run/${encodeURIComponent(r.id)}` }, r.hardware)),
        h("td", {}, r.model),
        h("td", { class: "hide-s dim" }, server(r)),
        h("td", { class: "result" }, h("b", {}, fmt(x.value)), h("small", {}, metric.unit), h("span", { class: "bar" }, bar)),
        h("td", { class: "hide-s dim date" }, r.ranAt.slice(0, 10)),
        h("td", { class: "hide-s dim" }, who(r)),
        h("td", {}, h("input", { type: "checkbox", checked: picked.includes(r.id), "aria-label": `Compare ${r.hardware}, ${r.model}`, on: { change: () => toggle(r.id) } })),
      ));
    });
    const filtered = s.q || s.hw || s.model || s.engine || s.own;
    const missing = matched - new Set(rows.map((x) => x.run)).size;
    $("board-note").textContent = "";
    $("board-note").append(
      rows.length === 0 ? (matched === 0 ? "No runs match. " : "None of the matching runs has this figure. ") : `${rows.length} ${rows.length === 1 ? "run" : "runs"}${filtered ? " match" : ""}, ranked by: ${metric.label}. `,
      missing > 0 && !s.best && rows.length > 0 ? `${missing} more did not run that step. ` : "",
      filtered || s.best ? h("a", { href: boardHash({ metric: s.metric }) }, "Clear the filters") : "",
    );
    $("board-foot").textContent = picked.length > 1 ? "" : "Tick two or more runs to compare them side by side.";
  }

  function runPage(id) {
    const r = runs.find((x) => x.id === id);
    if (!r) { location.hash = "#/"; return; }
    $("run-title").textContent = `${r.hardware} · ${r.model}`;
    $("run-sub").textContent = "";
    $("run-sub").append(`${r.steps.length} of the test set's steps, run ${r.ranAt.slice(0, 10)}, submitted by `, ...who(r), r.verified ? "" : ". Reported by the submitter, not measured again.");
    const button = $("run-compare");
    const paint = () => { button.textContent = picked.includes(r.id) ? "IN THE COMPARISON ✓" : "ADD TO COMPARISON"; button.setAttribute("aria-pressed", String(picked.includes(r.id))); };
    button.onclick = () => { toggle(r.id); paint(); };
    paint();
    $("run-file").href = `${REPO}/raw/main/${r.path.split("/").map(encodeURIComponent).join("/")}`;
    $("run-issue").hidden = !r.issue;
    if (r.issue) $("run-issue").href = `${REPO}/issues/${r.issue}`;
    const facts = [
      ["SERVER", [r.engine, r.build, r.quant].filter(Boolean).join(" · ") || "not reported"],
      ["AT ONCE", r.slots ? `${r.slots} request${r.slots === 1 ? "" : "s"}${r.context ? `, ${r.context.toLocaleString("en-US")} tokens of context each` : ""}` : null],
      ["LAUNCH NOTES", r.launchNotes, "mono"],
      ["SUBMITTER'S NOTES", r.notes],
      ["TEST RAN FROM", r.client],
      ["TOOL VERSION", `${r.tool}${r.toolChanged ? " (with local changes)" : ""}`],
    ].filter(([, v]) => v);
    $("run-facts").textContent = "";
    for (const [k, v, cls] of facts) $("run-facts").append(h("dt", {}, k), h("dd", { class: cls ?? null }, v));
    $("run-said").textContent = "";
    if (r.sentences.length) $("run-said").append(h("h2", {}, "What the tests said"), h("ul", {}, r.sentences.map((s) => h("li", {}, s.text))));
    $("run-steps").textContent = "";
    for (const step of r.steps) {
      const list = r.metrics.filter((m) => m.step === step);
      if (list.length === 0) continue;
      $("run-steps").append(h("div", { class: "step" },
        h("h3", {}, h("span", {}, step), stepName(step)),
        steps[step]?.question ? h("p", { class: "note" }, steps[step].question) : null,
        h("div", { class: "scroll" }, h("table", {}, h("tbody", {}, list.map((m) => h("tr", {},
          h("td", {}, h("a", { href: boardHash({ metric: m.id }), title: "Rank every run by this" }, m.label)),
          h("td", { class: "num" }, fmt(m.value)), h("td", { class: "dim" }, m.unit)))))),
      ));
    }
  }

  function compare(s) {
    const chosen = (s.runs.length ? s.runs : picked).map((id) => runs.find((r) => r.id === id)).filter(Boolean);
    picked = chosen.map((r) => r.id);
    savePicked();
    $("compare-all").checked = s.all;
    $("compare-all").onchange = () => { location.hash = `#/compare?runs=${picked.join(",")}${$("compare-all").checked ? "&all=1" : ""}`; };
    const head = $("compare").tHead;
    const body = $("compare").tBodies[0];
    head.textContent = body.textContent = "";
    if (chosen.length < 2) {
      $("compare-lede").textContent = "";
      $("compare-lede").append(chosen.length === 0 ? "Nothing is picked yet. " : "One run is picked. ", "Tick two or more runs on the ", h("a", { href: "#/" }, "leaderboard"), " and come back.");
      return;
    }
    $("compare-lede").textContent = "The best figure in each row is marked. The percentage under a figure is its difference from the first run's.";
    head.append(h("tr", {}, h("th", {}, "FIGURE"), chosen.map((r) => h("th", { class: "num" },
      h("a", { href: `#/run/${encodeURIComponent(r.id)}` }, r.hardware), h("small", {}, `${r.model} · ${r.ranAt.slice(0, 10)}`),
      h("button", { type: "button", on: { click: () => { location.hash = `#/compare?runs=${picked.filter((x) => x !== r.id).join(",")}`; } } }, "remove")))));
    let step = "";
    for (const m of metrics) {
      const values = chosen.map((r) => valueOf(r, m.id));
      const have = values.filter((v) => v !== null);
      if (have.length === 0 || (have.length < 2 && !s.all)) continue;
      if (m.step !== step) { step = m.step; body.append(h("tr", { class: "group" }, h("td", { colspan: chosen.length + 1 }, h("span", {}, step), stepName(step)))); }
      const best = m.better && have.length > 1 ? (m.better === "lower" ? Math.min(...have) : Math.max(...have)) : null;
      body.append(h("tr", {}, h("td", {}, m.label, " ", h("span", { class: "dim" }, `(${m.unit})`)), values.map((v, i) => {
        const base = values[0];
        const diff = i > 0 && v !== null && base ? ((v - base) / Math.abs(base)) * 100 : null;
        return h("td", { class: `num${v !== null && v === best && new Set(have).size > 1 ? " best" : ""}` }, v === null ? h("span", { class: "dim" }, "not run") : fmt(v), diff !== null ? h("small", { class: "diff" }, `${diff >= 0 ? "+" : ""}${diff.toFixed(0)}%`) : null);
      })));
    }
    if (body.rows.length === 0) body.append(h("tr", {}, h("td", { colspan: chosen.length + 1, class: "dim" }, "These runs have no step in common.")));
  }

  function route() {
    const s = readHash(location.hash);
    for (const view of ["board", "run", "compare", "add"]) $(`view-${view}`).hidden = view !== s.view;
    for (const a of document.querySelectorAll("nav a")) a.dataset.nav === s.view ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
    if (s.view === "board") {
      $("f-metric").value = byId.has(s.metric) ? s.metric : byId.has(DEFAULT_METRIC) ? DEFAULT_METRIC : (metrics[0]?.id ?? "");
      $("f-q").value = s.q;
      for (const [id, v] of [["f-hw", s.hw], ["f-model", s.model], ["f-engine", s.engine]]) $(id).value = [...$(id).options].some((o) => o.value === v) ? v : "";
      $("f-best").checked = s.best;
      $("f-own").checked = s.own;
      board(state());
      document.title = "LLM-Super-Bench results: local AI machines, ranked by the same tests";
    } else if (s.view === "run") { runPage(s.id); document.title = `${$("run-title").textContent} · LLM-Super-Bench results`; window.scrollTo(0, 0); }
    else if (s.view === "compare") { compare(s); document.title = "Compare runs · LLM-Super-Bench results"; }
    else document.title = "Add your rig · LLM-Super-Bench results";
  }
  savePicked();
  window.addEventListener("hashchange", route);
  route();
}
