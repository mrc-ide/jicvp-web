// Optional speed-up for odin2's generated JS (odin2 @52a037f): hoist the property chains the generated update()
// evaluates for every array element (params.dim.X.mult[1], params.X, internal.X, params.odin.packing.idx.X.start)
// into local constants at the top of update(). Pure renaming: results are bit-identical (checked by tests/validate.mjs).
// Usage: node scripts/optimise_model.mjs build/stores/prevail/model.json build/model.opt.json
// (Skadi's model.json has the JavaScript under "generator", odin.api's response under "model"; both work.)
import { readFileSync, writeFileSync } from "node:fs";

const [inPath, outPath] = process.argv.slice(2);
const m = JSON.parse(readFileSync(inPath, "utf8"));
const key = m.generator !== undefined ? "generator" : "model";
const src = m[key];

const start = src.indexOf("  update(imports, time, dt, state, params, internal, stateNext, random) {");
if (start < 0) throw new Error("update() not found");
// update() ends at the first line that is exactly "  }," after start
const endMarker = "\n  },\n";
const end = src.indexOf(endMarker, start);
const head = src.slice(0, start);
const body = src.slice(start, end);
const tail = src.slice(end);

const lines = body.split("\n");
const sig = lines[0];
let rest = lines.slice(1);

// internal arrays that update() re-assigns (interpolation results): alias only after the last such assignment
let lastReassign = -1;
const reassigned = new Set();
rest.forEach((l, i) => {
  const mm = l.match(/^\s*internal\.([A-Za-z0-9_]+) = /);
  if (mm) { lastReassign = i; reassigned.add(mm[1]); }
});
// guard: params.X must never be assigned in update()
if (rest.some((l) => /params\.[A-Za-z0-9_]+ = /.test(l))) throw new Error("update() assigns to params; refusing");

// Hoist everything read-only to the top of update(): params.* (never assigned in update()) and internal.* arrays
// that update() fills element-wise. Internals that update() re-assigns (interpolation results) stay as is.
let text = rest.join("\n");
const decls = new Map();
const local = (expr, name) => { if (!decls.has(expr)) decls.set(expr, name); return decls.get(expr); };
text = text.replace(/params\.dim\.([A-Za-z0-9_]+)\.(mult|dim)\[(\d)\]/g, (s, a, b, c) => local(s, `_d_${a}_${b}${c}`));
text = text.replace(/params\.odin\.packing\.idx\.([A-Za-z0-9_]+)\.start/g, (s, a) => local(s, `_o_${a}`));
text = text.replace(/params\.(?!odin\b|dim\b|interpolate_)([A-Za-z0-9_]+)(?![A-Za-z0-9_.])/g, (s, a) => local(s, `_p_${a}`));
text = text.replace(/internal\.([A-Za-z0-9_]+)/g, (s, a) => (reassigned.has(a) ? s : local(s, `_i_${a}`)));
const declLines = [...decls.entries()].map(([expr, name]) => `    const ${name} = ${expr};`);
const out = head + [sig, ...declLines, text].join("\n") + tail;
// sanity: still parses
new Function(`${out}`);
m[key] = out;
m.optimised = "scripts/optimise_model.mjs: hoisted " + decls.size + " property chains in update()";
writeFileSync(outPath, JSON.stringify(m));
console.log(`hoisted ${decls.size} property chains; ${reassigned.size} interpolated internals re-assigned at top of update()`);
