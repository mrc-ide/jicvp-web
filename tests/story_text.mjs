// Prints the story's generated sentences for every setting and disease, so they can be read and checked against the
// data: node tests/story_text.mjs [ISO] [disease] > out.txt. Reads the same files the page reads, from site/.
import { readFileSync } from "node:fs";

globalThis.document = { baseURI: "http://localhost/" }; // common.js reads it when loaded
const { assemble, storyText } = await import("../src/story/text.js");
const read = (p) => JSON.parse(readFileSync(new URL(`../site/${p}`, import.meta.url)));
const meta = read("meta.json"), ov = read("precomputed/overview.json"), worlds = read("worlds.json"), sweep = read("precomputed/r0_sweep.json");
const [onlyIso, onlyDis] = process.argv.slice(2);
let n = 0;
for (const { iso } of meta.countries) {
  if (onlyIso && iso !== onlyIso) continue;
  const c = read(`precomputed/${iso}.json`), ctx = read(`context/${iso}.json`);
  for (const { id } of meta.diseases) {
    if (onlyDis && id !== onlyDis) continue;
    const T = storyText(assemble(iso, id, { c, ctx, ov, meta, worlds, sweep }));
    console.log(`\n=== ${iso} ${id}`);
    for (const [k, v] of Object.entries(T)) {
      if (typeof v !== "string") continue;
      if (/undefined|NaN|null|–|\bInfinity\b/.test(v)) console.log(`  !! ${k}: suspicious value`);
      if (v) console.log(`  ${k}: ${v}`);
    }
    n++;
  }
}
console.log(`\n${n} combinations`);
