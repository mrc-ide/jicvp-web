// Smoke test of the built site in headless Chrome (CI runs it before deploying):
//   * every page loads with no exceptions, console errors or warnings, failed or third-party requests
//   * story: every step activates and draws a chart
//   * explorer: the live model runs (desktop, and phone width with the CPU slowed 4x), a control change reruns it,
//     headline tiles fill, URL state round-trips, no horizontal overflow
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
  const steps = await p.evaluate("[...document.querySelectorAll('[data-step]')].map(s => s.dataset.step)");
  if (steps.length < 4) problems.push(`${label} story: only ${steps.length} steps`);
  for (const step of steps) {
    await p.evaluate(`document.querySelector('[data-step="${step}"]').scrollIntoView({block: 'center'})`);
    await sleep(700);
    const marks = await p.evaluate("(() => { const c = document.querySelector('#story-chart'); return c ? c.querySelectorAll('path, rect, circle, line').length : 0; })()");
    if (marks < 3) problems.push(`${label} story: no chart for step ${step}`);
  }
  await shot("story-last-step");
  await overflow("story");

  // ---- explorer
  await p.goto(`${url}explore.html?n=16`);
  const tFirst = await p.waitFor("window.__explore && window.__explore.done !== undefined", 180000);
  if (tFirst < 0) problems.push(`${label} explorer: the model never finished`);
  results[`${label}_explorer_first_run_s`] = await p.evaluate("window.__explore?.seconds");
  const tiles = await p.evaluate("[...document.querySelectorAll('#ex-tiles .tile-value')].map(e => e.textContent)");
  if (tiles.length < 3 || !tiles.every((t) => /\d/.test(t))) problems.push(`${label} explorer: tiles not filled (${tiles.join(" | ")})`);
  await shot("explore-default");
  await p.evaluate("window.__explore.done = undefined; document.querySelector('[data-preset=\"halved\"]').click()");
  if ((await p.waitFor("window.__explore && window.__explore.done !== undefined", 180000)) < 0) problems.push(`${label} explorer: rerun after preset never finished`);
  results[`${label}_explorer_rerun_s`] = await p.evaluate("window.__explore?.seconds");
  const q = await p.evaluate("location.search");
  if (!/cov=50/.test(q) || !/n=16/.test(q)) problems.push(`${label} explorer: URL state not written (${q})`);
  await overflow("explorer");
  await shot("explore-halved");
  // URL state restores
  await p.goto(`${url}explore.html?c=SDN&d=diphtheria&y=3&cov=0,50,100&intro=20&camp=6:70:u5&n=16`);
  if ((await p.waitFor("window.__explore && window.__explore.done !== undefined", 180000)) < 0) problems.push(`${label} explorer: URL scenario never finished`);
  const restored = await p.evaluate("[document.querySelector('#ex-country').value, document.querySelector('#ex-camp-on').checked, document.querySelectorAll('#ex-cov-years input').length]");
  if (restored.join() !== "SDN,true,3") problems.push(`${label} explorer: URL state not restored (${restored})`);
  await shot("explore-url");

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
console.log("PASS: all pages load cleanly; story steps draw; explorer runs live, reruns, restores URL state");
