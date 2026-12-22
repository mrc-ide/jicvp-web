// Mechanical speed-ups for odin2's generated JS (odin2 @52a037f). Results are bit-identical (tests/validate.mjs):
//  1. hoist the property chains the generated update() evaluates for every array element (params.dim.X.mult[1],
//     params.X, internal.X, params.odin.packing.idx.X.start) into local constants at the top of update()
//  2. read the state variables as zero-copy views (state.subarray) instead of unpacking a copy of each every step,
//     when the caller steps the model on a Float64Array (src/sim.js); plain arrays (dust2-js) still work
//  3. in a model with a Reff output (PREVAIL up to 0.2.0), make the next-generation-matrix block, which only feeds
//     it and is the most expensive equation, skippable: it runs unless the caller sets internal.__skipReff (Reff then
//     keeps its previous value). The current model has no Reff output, and this step then does nothing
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
// 2. zero-copy state views
const unpackLine = rest.findIndex((l) => /const unpacked = params\.odin\.packing\.unpackArray\(state\);/.test(l));
if (unpackLine < 0) throw new Error("unpackArray(state) not found");
let nViews = 0;
rest = rest.map((l) => l.replace(/^(\s*)const ([A-Za-z0-9_]+) = unpacked\.get\('([A-Za-z0-9_]+)'\)\.data;$/, (s0, sp, v, name) => {
  nViews++;
  return `${sp}const ${v} = state.subarray ? state.subarray(params.odin.packing.idx.${name}.start, params.odin.packing.idx.${name}.start + params.dim.${name}.size) : unpacked.get('${name}').data;`;
}));
rest[unpackLine] = rest[unpackLine].replace("const unpacked = params.odin.packing.unpackArray(state);", "const unpacked = state.subarray ? null : params.odin.packing.unpackArray(state);");
if (rest.some((l) => /unpacked\.get\(/.test(l) && !/state\.subarray \?/.test(l))) throw new Error("unhandled use of unpacked");

// 3. skippable Reff block: the loops filling ngm_unfolded and ngm, and the Reff state itself
const blockEnd = (from) => { // index of the line closing the for-block that opens at `from`
  let depth = 0;
  for (let i = from; i < rest.length; i++) {
    depth += (rest[i].match(/\{/g) || []).length - (rest[i].match(/\}/g) || []).length;
    if (depth === 0) return i;
  }
  throw new Error("unbalanced block");
};
const a1 = rest.findIndex((l) => /^\s*for \(let i = 1; i <= params\.dim\.ngm_unfolded\.dim\[0\]/.test(l));
const a2 = rest.findIndex((l) => /^\s*for \(let i = 1; i <= params\.dim\.ngm\.dim\[0\]/.test(l));
const reffLine = rest.findIndex((l) => /^\s*stateNext\[0\] = .*internal\.ngm\b/.test(l));
const hasReff = rest.some((l) => /internal\.ngm(_unfolded)?\b/.test(l));
if (hasReff) {
  if (a1 < 0 || a2 < 0 || reffLine < 0) throw new Error("Reff block not found in the expected shape");
  const b1 = blockEnd(a1), b2 = blockEnd(a2);
  const inBlock = (i) => (i >= a1 && i <= b1) || (i >= a2 && i <= b2) || i === reffLine;
  if (rest.some((l, i) => !inBlock(i) && /internal\.ngm(_unfolded)?\b/.test(l))) throw new Error("ngm is used outside the Reff block");
  for (const [a, b] of [[a1, b1], [a2, b2]]) {
    rest[a] = `    if (!internal.__skipReff) {\n${rest[a]}`;
    rest[b] = `${rest[b]}\n    }`;
  }
  rest[reffLine] = rest[reffLine].replace(/^(\s*)stateNext\[0\] = (.*);$/, "$1stateNext[0] = internal.__skipReff ? state[0] : $2;");
}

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
const reffNote = hasReff ? "skippable Reff block" : "no Reff output";
m.optimised = `scripts/optimise_model.mjs: hoisted ${decls.size} property chains in update(), ${nViews} zero-copy state views, ${reffNote}`;
writeFileSync(outPath, JSON.stringify(m));
console.log(`hoisted ${decls.size} property chains; ${nViews} zero-copy state views; ${reffNote}; ${reassigned.size} interpolated internals re-assigned at top of update()`);
