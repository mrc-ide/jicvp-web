// Development aid: rewrite the no-JS fallback text of every <x data-fact="key">…</x> in index.html with the value the
// built page fills in from the data, so the page reads the same before the script runs. Run after a rebuild whenever
// the data change:  node scripts/story_fallbacks.mjs [url of the built site]
import { readFileSync, writeFileSync } from "node:fs";
import { launch, sleep } from "../tests/lib/cdp.mjs";
const url = process.argv[2] ?? "http://127.0.0.1:8000/";
const file = new URL("../index.html", import.meta.url);
const b = await launch();
let facts;
try {
  const p = await b.page({ width: 1280, height: 860 });
  await p.goto(url);
  if ((await p.waitFor("window.__storyReady === true", 30000)) < 0) throw new Error("story never ready");
  await sleep(300);
  facts = Object.fromEntries(JSON.parse(await p.evaluate(`JSON.stringify([...document.querySelectorAll('[data-fact]')].map(e => [e.dataset.fact, e.textContent]))`)));
} finally { await b.close(); }
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
let n = 0;
const src = readFileSync(file, "utf8");
const out = src.replace(/(data-fact="([^"]+)">)([^<]*)(<)/g, (all, open, key, old, close) => {
  if (!(key in facts) || esc(facts[key]) === old) return all;
  n++;
  console.log(`${key}: "${old}" -> "${facts[key]}"`);
  return open + esc(facts[key]) + close;
});
if (n) writeFileSync(file, out);
console.log(`${n} fallback${n === 1 ? "" : "s"} updated`);
