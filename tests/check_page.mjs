// Smoke test of the built site in headless Chrome (CI runs it before deploying):
//   * every page loads with no exceptions, console errors or warnings, failed or third-party requests
//   * story: every step activates and draws a chart; choosing a setting and disease updates the URL and the explorer link
//   * explorer: the default view appears from precomputed results; a custom population with a campaign runs the model
//     live (desktop, and phone width with the CPU slowed 4x), a control change reruns it, URL state round-trips, the
//     printable brief lays out, no horizontal overflow
//   * country briefs and methods: render
// Usage: node tests/check_page.mjs http://127.0.0.1:8765/ [screenshot-dir]
import { launch, sleep } from "./lib/cdp.mjs";

const url = (process.argv[2] ?? "http://127.0.0.1:8765/").replace(/\/?$/, "/");
const shotDir = process.argv[3];
const problems = [];
const results = {};
const b = await launch();

async function check(label, { width, height, mobile, cpu }) {
  const p = await b.page({ width, height, mobile, cpu });
  const shot = (name) => (shotDir ? p.shot(`${shotDir}/${label}-${name}.png`) : null);
  const overflow = async (page) => {
    const o = await p.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth");
    if (o > 1) problems.push(`${label} ${page}: horizontal overflow ${o}px`);
  };

  // ---- story
  await p.goto(url);
  if ((await p.waitFor("window.__storyReady === true", 30000)) < 0) problems.push(`${label} story: never ready`);
  await shot("story-hero");
  const chapters = await p.evaluate("document.querySelectorAll('.st-rail [data-ch]').length");
  if (chapters !== 8) problems.push(`${label} story: ${chapters} chapters in the rail, not 8`);
  const nTiles = await p.evaluate("document.querySelectorAll('#st-grid [data-iso], #st-grid-bench [data-iso]').length");
  if (nTiles < 13) problems.push(`${label} story: ${nTiles} setting tiles`);
  const steps = await p.evaluate("[...document.querySelectorAll('[data-step]')].filter(s => !s.hidden).map(s => s.dataset.step)");
  if (steps.length < 12) problems.push(`${label} story: only ${steps.length} steps`);
  for (const step of steps) {
    await p.evaluate(`document.querySelector('[data-step="${step}"]').scrollIntoView({block: 'center', behavior: 'instant'})`);
    await sleep(700);
    const shown = await p.evaluate("document.querySelector('#story-figure').dataset.shown");
    if (shown !== step) problems.push(`${label} story: step ${step} is in view but the chart shows ${shown}`);
    // count marks in the visible layer only (hidden layers keep earlier charts)
    const marks = await p.evaluate("(() => { const l = document.querySelector('#story-chart .st-layer.is-on'); return l ? l.querySelectorAll('path, rect, circle, line, li').length : 0; })()");
    if (marks < 3) problems.push(`${label} story: no chart for step ${step}`);
  }
  // choosing a tile and a disease retells the page and carries over to the explorer link
  await p.evaluate("scrollTo({top: 0, behavior: 'instant'}); document.querySelector('#st-grid [data-iso=\"TCD\"]').click()");
  await sleep(1500);
  await p.evaluate("document.querySelector('#st-disease [data-d=\"pertussis\"]').click()");
  await sleep(1500);
  const hand = await p.evaluate("JSON.stringify({q: location.search, href: document.querySelector('#st-tool-go').getAttribute('href'), pressed: document.querySelector('#st-disease [data-d=\"pertussis\"]').getAttribute('aria-pressed'), sel: document.querySelector('#st-setting').value})");
  const h = JSON.parse(hand);
  if (!/c=TCD/.test(h.q) || !/d=pertussis/.test(h.q)) problems.push(`${label} story: choice not in the URL (${h.q})`);
  if (h.href !== "explore.html?c=TCD&d=pertussis") problems.push(`${label} story: explorer link is ${h.href}`);
  if (h.pressed !== "true" || h.sel !== "TCD") problems.push(`${label} story: setting or disease control out of step`);
  await shot("story-last-step");
  await overflow("story");

  // ---- explorer: the default view comes from precomputed results, at once
  await p.goto(`${url}explore.html`);
  const ready = "window.__explore && window.__explore.done !== undefined";
  if ((await p.waitFor(ready, 60000)) < 0) problems.push(`${label} explorer: never ready`);
  if ((await p.evaluate("window.__explore?.source")) !== "precomputed") problems.push(`${label} explorer: default view is not the precomputed one`);
  const tiles = await p.evaluate("[...document.querySelectorAll('#ex-tiles .tile-value')].map(e => e.textContent)");
  if (tiles.length < 3 || !tiles.every((t) => /\d/.test(t))) problems.push(`${label} explorer: tiles not filled (${tiles.join(" | ")})`);
  for (const id of ["fig-out", "fig-inc", "fig-reff", "fig-imm", "fig-age", "fig-year"]) {
    const marks = await p.evaluate(`document.querySelectorAll('#${id} .chart path, #${id} .chart rect').length`);
    if (marks < 3) problems.push(`${label} explorer: ${id} not drawn`);
  }
  await shot("explore-default");
  // the R0 slider: moving it runs the model live and changes the result (R today scales with R0); reset restores the
  // precomputed default
  const reffTile = "document.querySelectorAll('#ex-tiles .tile-value')[3].textContent";
  const reff0 = await p.evaluate(reffTile);
  const resetShown = "getComputedStyle(document.querySelector('#ex-r0-reset')).display !== 'none'";
  if (await p.evaluate(resetShown)) problems.push(`${label} explorer: the R0 reset button shows at the default`);
  await p.evaluate("window.__explore.done = undefined; const r = document.querySelector('#ex-r0'); r.value = String(+r.value * 1.5); r.dispatchEvent(new Event('input', { bubbles: true }))");
  if ((await p.waitFor(ready, 180000)) < 0) problems.push(`${label} explorer: the live run after moving the R0 slider never finished`);
  const moved = await p.evaluate(`({ source: window.__explore?.source, reff: ${reffTile}, url: location.search, help: document.querySelector('#ex-r0-help').textContent })`);
  if (!(await p.evaluate(resetShown))) problems.push(`${label} explorer: the R0 reset button is hidden after moving the slider`);
  if (moved.source !== "live") problems.push(`${label} explorer: moving R0 did not run the model live`);
  if (!(parseFloat(moved.reff) > 1.2 * parseFloat(reff0))) problems.push(`${label} explorer: R today did not rise with R0 (${reff0} -> ${moved.reff})`);
  if (!/r0=/.test(moved.url) || !/multiplied by 1\.5/.test(moved.help)) problems.push(`${label} explorer: R0 not in the URL or the help text (${moved.url})`);
  await p.evaluate("window.__explore.done = undefined; document.querySelector('#ex-r0-reset').click()");
  if ((await p.waitFor(ready, 60000)) < 0) problems.push(`${label} explorer: reset of the R0 slider never finished`);
  if (await p.evaluate(resetShown)) problems.push(`${label} explorer: the R0 reset button still shows after reset`);
  const back = await p.evaluate(`({ source: window.__explore?.source, reff: ${reffTile}, url: location.search })`);
  if (back.source !== "precomputed" || back.reff !== reff0 || /r0=/.test(back.url)) problems.push(`${label} explorer: reset did not restore the default (${JSON.stringify(back)} against ${reff0})`);
  // a custom population with a campaign runs the model live (WebAssembly where the browser has it)
  await p.goto(`${url}explore.html?c=SDN&pop=100000&gap=20&y=3&camp=6:80:u15&n=16`);
  if ((await p.waitFor(ready, 180000)) < 0) problems.push(`${label} explorer: the live model never finished`);
  const live = await p.evaluate("({ source: window.__explore?.source, seconds: window.__explore?.seconds, status: document.querySelector('#ex-status').textContent })");
  if (live.source !== "live") problems.push(`${label} explorer: custom scenario did not run live`);
  results[`${label}_explorer_live_16x2_runs_3y_s`] = live.seconds;
  results[`${label}_explorer_engine`] = /WebAssembly/.test(live.status) ? "wasm" : "js";
  const restored = await p.evaluate("[document.querySelector('#ex-country').value, document.querySelector('#ex-camp-on').checked, document.querySelectorAll('#ex-cov-years input').length, document.querySelector('#ex-pop').value]");
  if (restored.join() !== "SDN,true,3,100000") problems.push(`${label} explorer: URL state not restored (${restored})`);
  await shot("explore-custom");
  // changing a control reruns it and writes the URL
  await p.evaluate("window.__explore.done = undefined; document.querySelector('[data-preset=\"halved\"]').click()");
  if ((await p.waitFor(ready, 180000)) < 0) problems.push(`${label} explorer: rerun after a preset never finished`);
  results[`${label}_explorer_rerun_s`] = await p.evaluate("window.__explore?.seconds");
  if (!/cov=50/.test(await p.evaluate("location.search"))) problems.push(`${label} explorer: URL state not written`);
  await overflow("explorer");
  // the brief layout
  await p.evaluate("window.__printView(true)");
  await sleep(600);
  if ((await p.evaluate("getComputedStyle(document.querySelector('#ex-panel')).display")) !== "none") problems.push(`${label} explorer: controls shown in the brief`);
  if (!(await p.evaluate("document.querySelector('#ex-brief-head').textContent.length > 40"))) problems.push(`${label} explorer: brief header empty`);
  await shot("explore-brief");
  await p.evaluate("window.__printView(false)");

  // ---- briefs and methods
  await p.goto(`${url}briefs.html?c=SDN`);
  if ((await p.waitFor("window.__briefReady === true", 60000)) < 0) problems.push(`${label} briefs: never ready`);
  await overflow("briefs");
  await shot("briefs");
  await p.goto(`${url}methods.html`);
  if ((await p.waitFor("window.__methodsReady === true", 30000)) < 0) problems.push(`${label} methods: never ready`);
  await overflow("methods");
  await shot("methods");

  // dark mode renders (charts redraw on the theme attribute)
  await p.goto(`${url}briefs.html?c=PSE`);
  await p.waitFor("window.__briefReady === true", 60000);
  await p.theme("dark");
  await sleep(800);
  await shot("briefs-dark");

  problems.push(...p.problems.map((x) => `${label}: ${x}`));
}

try {
  await check("desktop", { width: 1280, height: 860, mobile: false, cpu: 1 });
  await check("mobile", { width: 390, height: 844, mobile: true, cpu: 4 });
} finally {
  await b.close();
}
console.log(JSON.stringify(results, null, 2));
if (problems.length) {
  console.error(`FAIL\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log("PASS: all pages load cleanly; story steps draw; explorer shows precomputed results, runs live, reruns, restores URL state, lays out a brief");
