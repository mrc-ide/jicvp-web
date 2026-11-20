// Compile the odin2-generated JavaScript model to WebAssembly, mechanically.
//
//   node scripts/wasm_build.mjs build/model.opt.json build/model.wasm
//
// Reads the generator ({generator|model: "<js> odin_system;"}; the Skadi build, or either version of the hoisted build
// from scripts/optimise_model.mjs), parses it with acorn and transpiles it to AssemblyScript:
//   - buildParams / buildInternal are not run in wasm: they are read for the model's layout (scalar and array
//     parameters, dimensions, internal arrays, interpolators, state packing), which is stored as JSON in a custom
//     section ("odin_fastsim") of the .wasm; src/fastsim.js lays the linear memory out from it at run time
//   - initial() and update() are translated statement by statement (same loops, same order of floating-point
//     operations): array reads and writes become unchecked f64 loads and stores, loop counters and dimensions i32,
//     everything else f64; random.binomial, the array sums and constant interpolation call src/wasm/support.ts
//   - the equations that only feed the Reff output are found by dependency analysis and made skippable
//     (run(n, mode)); when the generator already carries scripts/optimise_model.mjs's `internal.__skipReff` guards,
//     those are used instead
// then compiles build/wasm/model.ts (+ a copy of src/wasm/support.ts) with asc (npm: assemblyscript).
// No hand-written model equations: a change to the odin model only needs this script to be re-run.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as acorn from "acorn";
import asc from "assemblyscript/asc";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [inPath = join(root, "build/model.opt.json"), outPath = join(root, "build/model.wasm")] = process.argv.slice(2);
const genDir = join(dirname(resolve(outPath)), "wasm");
const modelJson = JSON.parse(readFileSync(inPath, "utf8"));
const source = modelJson.generator ?? modelJson.model;
if (modelJson.metadata && modelJson.metadata.time !== "discrete") throw new Error("expected a discrete-time model");

const fail = (msg, node) => {
  const where = node ? ` at ${node.loc?.start.line}:${node.loc?.start.column}: ${source.slice(node.start, Math.min(node.end, node.start + 160))}` : "";
  throw new Error(`wasm_build: ${msg}${where}`);
};

// ---------------------------------------------------------------------------------------------------------
// 1. Parse; find the generator's methods
const ast = acorn.parse(source, { ecmaVersion: 2022, locations: true });
let objNode = null;
for (const s of ast.body) {
  if (s.type === "VariableDeclaration" && s.declarations[0].init?.type === "ObjectExpression") objNode = s.declarations[0].init;
}
if (!objNode) fail("generator object not found");
const methods = Object.fromEntries(objNode.properties.map((p) => [p.key.name, p.value]));
for (const k of ["buildParams", "buildInternal", "initial", "update"]) if (!methods[k]) fail(`generator has no ${k}()`);
for (const k of Object.keys(methods)) {
  if (!["buildParams", "buildInternal", "initial", "update", "updateParams", "compareData"].includes(k)) fail(`unsupported generator method ${k}()`);
}

const walk = (node, fn) => {
  if (!node || typeof node.type !== "string") return;
  fn(node);
  for (const k of Object.keys(node)) {
    const v = node[k];
    if (Array.isArray(v)) v.forEach((c) => walk(c, fn));
    else if (v && typeof v.type === "string") walk(v, fn);
  }
};
const find = (node, pred) => { let hit = null; walk(node, (n) => { if (!hit && pred(n)) hit = n; }); return hit; };
// a.b.c[2] -> ["a", "b", "c", 2]; null if not a static chain
const rawPath = (n) => {
  if (n.type === "Identifier") return [n.name];
  if (n.type === "MemberExpression") {
    const o = rawPath(n.object);
    if (!o) return null;
    if (!n.computed) return [...o, n.property.name];
    if (n.property.type === "Literal") return [...o, n.property.value];
  }
  return null;
};
const eq = (p, ...q) => p && p.length === q.length && q.every((x, i) => x === null || x === p[i]);

// ---------------------------------------------------------------------------------------------------------
// 2. The model's layout, from buildParams() and buildInternal()
const ints = new Map(), reals = new Map(); // name -> default (undefined: required)
const dims = {}; // dim name -> [int parameter name | number]
const arrays = new Map(); // array parameter -> { int, dim }
const interpolators = new Map(); // interpolate_X -> { tt, y, target }
let packing = null; // [{ name, dim | null }]
for (const s of methods.buildParams.body.body) {
  if (s.type === "VariableDeclaration") {
    for (const d of s.declarations) {
      const name = d.id.name, init = d.init;
      const callee = init && (init.type === "CallExpression" || init.type === "NewExpression") ? rawPath(init.callee) : null;
      const a = init?.arguments;
      if (eq(callee, "imports", "io", "readInt") || eq(callee, "imports", "io", "readReal")) {
        if (a[1].value !== name) fail("parameter read into a constant of another name", s);
        const def = a[2] === undefined ? undefined : Function(`return (${source.slice(a[2].start, a[2].end)})`)();
        (callee[2] === "readInt" ? ints : reals).set(name, def);
      } else if (eq(callee, "imports", "io", "readIntArray") || eq(callee, "imports", "io", "readRealArray")) {
        const dp = rawPath(a[2]);
        if (a[1].value !== name || !eq(dp, "dim", null)) fail("unsupported array parameter", s);
        arrays.set(name, { int: callee[2] === "readIntArray", dim: dp[1] });
      } else if (eq(callee, "imports", "interpolate", "InterpolateConstantArray")) {
        interpolators.set(name, { tt: a[0].name, y: a[1].name, target: rawPath(a[2])[1] });
      } else if (eq(callee, "imports", "interpolate", "InterpolateConstant")) {
        interpolators.set(name, { tt: a[0].name, y: a[1].name, target: null });
      } else if (eq(callee, "imports", "array", "getDimObj") || init?.type === "ObjectExpression") {
        // dim, odin
      } else if (init?.type === "NewExpression" && eq(callee, "Map")) {
        packing = a[0].elements.map((e) => {
          const [k, v] = e.elements;
          if (v.type === "ArrayExpression" && v.elements.length === 0) return { name: k.value, dim: null };
          const p = rawPath(v);
          if (!eq(p, "dim", null, "dim")) fail("unsupported packing shape", e);
          return { name: k.value, dim: p[1] };
        });
      } else fail("unsupported statement in buildParams()", s);
    }
  } else if (s.type === "ExpressionStatement" && s.expression.type === "AssignmentExpression") {
    const lp = rawPath(s.expression.left), r = s.expression.right;
    if (eq(lp, "dim", null) && r.type === "ArrayExpression") {
      dims[lp[1]] = r.elements.map((e) => {
        if (e.type === "Literal" && Number.isInteger(e.value)) return e.value;
        if (e.type === "Identifier" && ints.has(e.name)) return e.name;
        fail("dimension is not an integer parameter or constant", s);
      });
    } else if (eq(lp, "params", null) && r.type === "Identifier" && r.name === lp[1]) {
      // params.x = x
    } else if (eq(lp, "odin", "packing")) {
      // odin.packing = new imports.Packer({ shape })
    } else fail("unsupported assignment in buildParams()", s);
  } else if (s.type !== "ReturnStatement") fail("unsupported statement in buildParams()", s);
}
if (!packing) fail("state packing not found");
const internals = new Map(); // name -> dim
{
  const ret = methods.buildInternal.body.body.find((s) => s.type === "ReturnStatement");
  for (const p of ret.argument.properties) {
    const sz = find(p.value, (n) => n.type === "MemberExpression" && eq(rawPath(n), "params", "dim", null, "size"));
    if (!sz) fail("unsupported internal storage", p);
    internals.set(p.key.name, rawPath(sz)[2]);
  }
}
const packingDim = new Map(packing.map((v) => [v.name, v.dim]));
// offsets of the leading scalars (and of the first array) are known without the parameters
const staticOffset = new Map();
for (let i = 0, off = 0; i < packing.length; i++) {
  staticOffset.set(packing[i].name, off);
  if (packing[i].dim !== null) break;
  off++;
}

// ---------------------------------------------------------------------------------------------------------
// 3. Tables shared with src/fastsim.js: i32 (integer parameters, products of dimensions, state offsets, array
//    pointers) and f64 (real parameters). The generated functions load what they use into locals on entry.
const itbl = [], ftbl = [], hostMath = new Set();
const slot = (tbl, key) => { let i = tbl.indexOf(key); if (i < 0) { i = tbl.length; tbl.push(key); } return i; };
const id = (s) => String(s).replace(/[^A-Za-z0-9_]/g, "_");

// ---------------------------------------------------------------------------------------------------------
// 4. Expressions and statements -> AssemblyScript. Types: "i32", "f64", "bool", "lit" (an integer literal, which
//    takes the type of its context).
const fl = (v) => {
  if (!Number.isFinite(v)) fail(`non-finite literal ${v}`);
  let s = Number.isInteger(v) && Math.abs(v) < 1e21 ? `${Math.abs(v)}.0` : String(Math.abs(v));
  if (!/[.e]/.test(s)) s += ".0";
  return v < 0 || Object.is(v, -0) ? `(-${s})` : s;
};
const lit = (v) => (Number.isInteger(v) && Math.abs(v) < 2 ** 31 && !Object.is(v, -0) ? { t: "lit", v, c: v < 0 ? `(${v})` : String(v) } : { t: "f64", c: fl(v) });
const toF = (e, n) => (e.t === "f64" ? e.c : e.t === "i32" ? `<f64>(${e.c})` : e.t === "lit" ? fl(e.v) : fail("expected a number, found a condition", n));
const toI = (e, n) => (e.t === "i32" || e.t === "lit" ? e.c : e.t === "f64" ? `<i32>(${e.c})` : fail("expected an index, found a condition", n));
const isInt = (e) => e.t === "i32" || e.t === "lit";
const HOST1 = ["exp", "log", "log2", "log10", "log1p", "expm1", "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "cbrt"];
const NATIVE1 = { floor: "floor", ceil: "ceil", trunc: "trunc", sqrt: "sqrt", abs: "abs" };

function compileFunction(fnNode, kind) {
  const pre = new Map(); // local -> declaration (table loads, then derived pointers)
  const pre2 = new Map();
  const alias = new Map(); // hoisted constants (scripts/optimise_model.mjs): name -> the expression they stand for
  const stateAlias = new Map(); // S -> "S" (const S = unpacked.get('S').data)
  const consts = new Set(), loopVars = new Set();
  let cur = null; // dependencies of the top-level statement being compiled
  let usesSkip = false;

  const path = (n) => {
    if (n.type === "Identifier" && alias.has(n.name)) return path(alias.get(n.name));
    if (n.type === "Identifier") return [n.name];
    if (n.type === "MemberExpression") {
      const o = path(n.object);
      if (!o) return null;
      if (!n.computed) return [...o, n.property.name];
      if (n.property.type === "Literal") return [...o, n.property.value];
    }
    return null;
  };
  const useI = (key, name) => { pre.set(name, `const ${name}: i32 = load<i32>(<usize>ITBL, ${4 * slot(itbl, key)});`); return name; };
  const useF = (key) => { const name = `_r_${id(key)}`; pre.set(name, `const ${name}: f64 = load<f64>(<usize>FTBL, ${8 * slot(ftbl, key)});`); return name; };
  const dimE = (d) => (typeof d === "number" ? lit(d) : { t: "i32", c: useI(`int:${d}`, `_n_${id(d)}`) });
  const multE = (list) => {
    const names = list.filter((d) => typeof d !== "number");
    const k = list.filter((d) => typeof d === "number").reduce((a, b) => a * b, 1);
    if (names.length === 0) return lit(k);
    if (names.length === 1 && k === 1) return dimE(names[0]);
    return { t: "i32", c: useI(`mult:${list.join("*")}`, `_m_${list.map(id).join("_")}`) };
  };
  const offE = (v) => {
    if (!packingDim.has(v)) fail(`unknown state variable ${v}`);
    return staticOffset.has(v) ? lit(staticOffset.get(v)) : { t: "i32", c: useI(`off:${v}`, `_o_${id(v)}`) };
  };
  const dimOf = (name, n) => dims[name] ?? fail(`unknown dimensions '${name}'`, n);
  const scalar = (p, n) => {
    if (!p) return null;
    if (eq(p, "params", "dim", null, "dim", null)) return dimE(dimOf(p[2], n)[p[4]]);
    if (eq(p, "params", "dim", null, "mult", null)) return multE(dimOf(p[2], n).slice(0, p[4]));
    if (eq(p, "params", "dim", null, "size")) return multE(dimOf(p[2], n));
    if (eq(p, "params", "odin", "packing", "idx", null, "start")) return offE(p[4]);
    if (eq(p, "params", null) && ints.has(p[1])) return { t: "i32", c: useI(`int:${p[1]}`, `_n_${id(p[1])}`) };
    if (eq(p, "params", null) && reals.has(p[1])) return { t: "f64", c: useF(p[1]) };
    if (eq(p, "internal", "__skipReff")) { usesSkip = true; return { t: "bool", c: "skip_reff" }; }
    return null;
  };
  // an array: { ptr, dim (name in dims, or null for the whole state), key (for the dependency analysis) }
  const arr = (n) => {
    const p = path(n);
    if (!p) return null;
    if (eq(p, "params", null) && arrays.has(p[1])) return { ptr: useI(`ptr:param:${p[1]}`, `_p_${id(p[1])}`), dim: arrays.get(p[1]).dim, key: `param:${p[1]}` };
    if (eq(p, "internal", null) && internals.has(p[1])) return { ptr: useI(`ptr:internal:${p[1]}`, `_i_${id(p[1])}`), dim: internals.get(p[1]), key: `internal:${p[1]}` };
    if (p.length === 1 && stateAlias.has(p[0])) {
      const v = stateAlias.get(p[0]), name = `_s_${id(v)}`;
      pre2.set(name, `const ${name}: i32 = _state + (${offE(v).c} << 3);`);
      return { ptr: name, dim: packingDim.get(v), key: `state:${v}` };
    }
    if (eq(p, "state")) return { ptr: "_state", dim: null, key: "state" };
    if (eq(p, "stateNext")) return { ptr: "_next", dim: null, key: "stateNext" };
    return null;
  };
  // which state variable does state[index] / stateNext[index] address?
  const stateVar = (idx) => {
    const m = find(idx, (n) => (n.type === "MemberExpression" || n.type === "Identifier") && eq(path(n), "params", "odin", "packing", "idx", null, "start"));
    if (m) return path(m)[4];
    const k = idx.type === "Literal" ? idx.value : idx.type === "BinaryExpression" && idx.operator === "+" && idx.right.type === "Literal" ? idx.right.value : null;
    for (const [v, off] of staticOffset) if (off === k) return v;
    return "?";
  };
  const interp = (n) => { // params.interpolate_X.eval(time)
    if (n.type !== "CallExpression") return null;
    const p = path(n.callee);
    if (!eq(p, "params", null, "eval") || !interpolators.has(p[1])) return null;
    const it = interpolators.get(p[1]);
    const tt = arr({ type: "MemberExpression", object: { type: "Identifier", name: "params" }, property: { type: "Identifier", name: it.tt }, computed: false });
    const y = arr({ type: "MemberExpression", object: { type: "Identifier", name: "params" }, property: { type: "Identifier", name: it.y }, computed: false });
    return { it, tt, y, n: toI(multE(dimOf(tt.dim, n))), t: toF(ex(n.arguments[0]), n) };
  };

  function ex(n) {
    switch (n.type) {
      case "Literal":
        if (typeof n.value !== "number") fail("unsupported literal", n);
        return lit(n.value);
      case "Identifier": {
        if (loopVars.has(n.name)) return { t: "i32", c: n.name };
        if (consts.has(n.name)) { cur?.uses.add(`const:${n.name}`); return { t: "f64", c: `v_${id(n.name)}` }; }
        if (alias.has(n.name)) return ex(alias.get(n.name));
        if (n.name === "time" || n.name === "dt") return { t: "f64", c: n.name };
        return fail(`unknown identifier ${n.name}`, n);
      }
      case "MemberExpression": {
        const s = scalar(path(n), n);
        if (s) return s;
        if (!n.computed) fail("unsupported property access", n);
        const a = arr(n.object);
        if (!a) fail("unsupported array", n);
        if (a.key === "stateNext") fail("read of stateNext", n);
        cur?.uses.add(a.key === "state" ? `state:${stateVar(n.property)}` : a.key);
        return { t: "f64", c: `rd(${a.ptr}, ${toI(ex(n.property), n)})` };
      }
      case "CallExpression": {
        const p = path(n.callee), a = n.arguments;
        if (eq(p, "Number") && a.length === 1) return ex(a[0]);
        if (eq(p, "Math", null)) {
          const f = p[1];
          if (f === "max" || f === "min") {
            if (a.length < 2) fail(`Math.${f} of fewer than two values`, n);
            return { t: "f64", c: a.map((x) => toF(ex(x), n)).reduce((l, r) => `${f}<f64>(${l}, ${r})`) };
          }
          if (NATIVE1[f] && a.length === 1) return { t: "f64", c: `${NATIVE1[f]}<f64>(${toF(ex(a[0]), n)})` };
          if (HOST1.includes(f) && a.length === 1) { hostMath.add(f); return { t: "f64", c: `host_${f}(${toF(ex(a[0]), n)})` }; }
          if (f === "pow" && a.length === 2) { hostMath.add(f); return { t: "f64", c: `host_pow(${toF(ex(a[0]), n)}, ${toF(ex(a[1]), n)})` }; }
          fail(`unsupported Math.${f}`, n);
        }
        if (eq(p, "random", "binomial") && a.length === 2) {
          if (cur) cur.random = true;
          return { t: "f64", c: `binomial(${toF(ex(a[0]), n)}, ${toF(ex(a[1]), n)})` };
        }
        if (eq(p, "imports", "array", "sumAll")) {
          const x = arr(a[0]);
          if (!x || x.dim === null) fail("unsupported sum", n);
          cur?.uses.add(x.key);
          return { t: "f64", c: `sumAll(${x.ptr}, ${toI(multE(dimOf(x.dim, n)))})` };
        }
        const sm = p && eq(p.slice(0, 2), "imports", "array") && /^sum([1-4])$/.exec(p[2]);
        if (sm) {
          const rank = +sm[1], x = arr(a[0]), dp = path(a[1]);
          if (!x || !eq(dp, "params", "dim", null) || a.length !== 2 + rank) fail("unsupported sum", n);
          cur?.uses.add(x.key);
          const d = dimOf(dp[2], n);
          const mults = Array.from({ length: rank - 1 }, (_, k) => toI(multE(d.slice(0, k + 1))));
          const ranges = a.slice(2).flatMap((r) => {
            if (r.type !== "ArrayExpression" || r.elements.length !== 2) fail("unsupported sum range", n);
            return r.elements.map((e) => toI(ex(e), n));
          });
          return { t: "f64", c: `sum${rank}(${[x.ptr, ...mults, ...ranges].join(", ")})` };
        }
        const ip = interp(n);
        if (ip) {
          if (ip.it.target !== null) fail("array interpolation used as a value", n);
          cur?.uses.add(ip.y.key);
          return { t: "f64", c: `rd(${ip.y.ptr}, interpIndex(${ip.t}, ${ip.tt.ptr}, ${ip.n}))` };
        }
        return fail("unsupported call", n);
      }
      case "UnaryExpression": {
        const a = ex(n.argument);
        if (n.operator === "+" && a.t !== "bool") return a;
        if (n.operator === "-") {
          if (a.t === "lit") return lit(-a.v);
          if (a.t === "i32") return { t: "i32", c: `(0 - ${a.c})` };
          if (a.t === "f64") return { t: "f64", c: `(-${a.c})` };
        }
        if (n.operator === "!" && a.t === "bool") return { t: "bool", c: `(!${a.c})` };
        return fail(`unsupported unary ${n.operator}`, n);
      }
      case "BinaryExpression": {
        const a = ex(n.left), b = ex(n.right), op = n.operator;
        if (a.t === "bool" || b.t === "bool") fail("arithmetic on a condition", n);
        if (["+", "-", "*", "/", "%"].includes(op)) {
          if (a.t === "lit" && b.t === "lit") return lit(op === "+" ? a.v + b.v : op === "-" ? a.v - b.v : op === "*" ? a.v * b.v : op === "/" ? a.v / b.v : a.v % b.v);
          // integers stay i32 (loop counters, dimensions): +, -, * and % (remainder with the sign of the dividend, as in
          // JavaScript) agree with JavaScript's doubles as long as nothing overflows 32 bits; / is always done in f64
          if (op !== "/" && isInt(a) && isInt(b)) return { t: "i32", c: `(${a.c} ${op} ${b.c})` };
          return { t: "f64", c: `(${toF(a, n)} ${op} ${toF(b, n)})` };
        }
        const cmp = { "<": "<", "<=": "<=", ">": ">", ">=": ">=", "==": "==", "===": "==", "!=": "!=", "!==": "!=" }[op];
        if (!cmp) fail(`unsupported operator ${op}`, n);
        if (isInt(a) && isInt(b)) return { t: "bool", c: `(${a.c} ${cmp} ${b.c})` };
        return { t: "bool", c: `(${toF(a, n)} ${cmp} ${toF(b, n)})` };
      }
      case "LogicalExpression": {
        const a = ex(n.left), b = ex(n.right);
        if (a.t !== "bool" || b.t !== "bool" || !["||", "&&"].includes(n.operator)) fail("unsupported logical expression", n);
        return { t: "bool", c: `(${a.c} ${n.operator} ${b.c})` };
      }
      case "ConditionalExpression": {
        const c = ex(n.test), a = ex(n.consequent), b = ex(n.alternate);
        if (c.t !== "bool") fail("condition is not a comparison", n);
        if (a.t === "bool" && b.t === "bool") return { t: "bool", c: `(${c.c} ? ${a.c} : ${b.c})` };
        if (isInt(a) && isInt(b) && !(a.t === "lit" && b.t === "lit")) return { t: "i32", c: `(${c.c} ? ${a.c} : ${b.c})` };
        return { t: "f64", c: `(${c.c} ? ${toF(a, n)} : ${toF(b, n)})` };
      }
      default:
        return fail(`unsupported expression ${n.type}`, n);
    }
  }

  function st(n, ind) {
    switch (n.type) {
      case "EmptyStatement":
        return "";
      case "BlockStatement":
        return n.body.map((s) => st(s, ind)).filter(Boolean).join("\n");
      case "VariableDeclaration":
        return n.declarations.map((d) => {
          const name = d.id.name, init = d.init;
          if (find(init, (x) => x.type === "Identifier" && x.name === "unpackArray")) return ""; // const unpacked = ...
          const g = find(init, (x) => x.type === "CallExpression" && x.callee.type === "MemberExpression" &&
            x.callee.object.type === "Identifier" && x.callee.object.name === "unpacked" && x.callee.property.name === "get");
          if (g) { stateAlias.set(name, g.arguments[0].value); return ""; } // const S = unpacked.get('S').data
          const p = path(init);
          if (p && p[0] !== name && (scalar(p, init) || arr(init))) { alias.set(name, init); return ""; } // hoisted constant
          const e = ex(init);
          consts.add(name);
          cur?.defs.add(`const:${name}`);
          return `${ind}const v_${id(name)}: f64 = ${toF(e, n)};`;
        }).filter(Boolean).join("\n");
      case "ForStatement": {
        const d = n.init?.type === "VariableDeclaration" && n.init.declarations.length === 1 ? n.init.declarations[0] : null;
        const u = n.update;
        if (!d || u?.type !== "UpdateExpression" || u.operator !== "++" || u.argument.name !== d.id.name) fail("unsupported loop", n);
        const v = d.id.name, from = ex(d.init);
        if (!isInt(from)) fail("loop does not start at an integer", n);
        if (loopVars.has(v) || consts.has(v)) fail("loop variable shadows another", n);
        loopVars.add(v);
        const test = ex(n.test);
        if (test.t !== "bool") fail("unsupported loop test", n);
        const body = st(n.body, ind + "  ");
        loopVars.delete(v);
        return `${ind}for (let ${v}: i32 = ${from.c}; ${test.c}; ${v}++) {\n${body}\n${ind}}`;
      }
      case "IfStatement": {
        const c = ex(n.test);
        if (c.t !== "bool") fail("condition is not a comparison", n);
        const wrap = (s) => `{\n${st(s.type === "BlockStatement" ? s : { type: "BlockStatement", body: [s] }, ind + "  ")}\n${ind}}`;
        return `${ind}if ${c.c.startsWith("(") ? c.c : `(${c.c})`} ${wrap(n.consequent)}${n.alternate ? ` else ${wrap(n.alternate)}` : ""}`;
      }
      case "ExpressionStatement": {
        const e = n.expression;
        if (e.type !== "AssignmentExpression" || e.operator !== "=") fail("unsupported statement", n);
        const lp = path(e.left);
        const ip = interp(e.right);
        if (ip && eq(lp, "internal", null) && internals.has(lp[1])) { // internal.x = params.interpolate_x.eval(time)
          const dst = arr(e.left);
          const size = multE(dimOf(dst.dim, n)), tsize = multE(dimOf(ip.it.target, n));
          if (size.c !== tsize.c) fail("interpolation target and internal storage differ in size", n);
          cur?.defs.add(dst.key);
          cur?.uses.add(ip.y.key);
          return `${ind}interpArray(${ip.t}, ${ip.tt.ptr}, ${ip.n}, ${ip.y.ptr}, ${dst.ptr}, ${toI(size)});`;
        }
        if (e.left.type !== "MemberExpression" || !e.left.computed) fail("unsupported assignment", n);
        const a = arr(e.left.object);
        if (!a || a.key.startsWith("param:") || a.key.startsWith("state:") || a.key === (kind === "update" ? "state" : "stateNext")) fail("unsupported assignment target", n);
        cur?.defs.add(a.dim === null ? `out:${stateVar(e.left.property)}` : a.key);
        const idx = toI(ex(e.left.property), n);
        return `${ind}wr(${a.ptr}, ${idx}, ${toF(ex(e.right), n)});`;
      }
      default:
        return fail(`unsupported statement ${n.type}`, n);
    }
  }

  const stmts = fnNode.body.body.map((s) => {
    cur = { defs: new Set(), uses: new Set(), random: false, code: "" };
    cur.code = st(s, "  ");
    return cur;
  }).filter((s) => s.code);
  cur = null;
  return { stmts, pre, pre2, usesSkip };
}

const preamble = (f) => [...f.pre.values(), "const _state: i32 = STATE;", "const _next: i32 = NEXT;", ...f.pre2.values()].map((l) => `  ${l}`).join("\n");

// ---------------------------------------------------------------------------------------------------------
// 5. initial() and update(); the equations that only feed Reff
const fInitial = compileFunction(methods.initial, "initial");
const fUpdate = compileFunction(methods.update, "update");
const written = new Set(fUpdate.stmts.flatMap((s) => [...s.defs].filter((d) => d.startsWith("out:")).map((d) => d.slice(4))));
const unwritten = packing.map((v) => v.name).filter((v) => !written.has(v));
if (unwritten.length) console.warn(`wasm_build: warning: update() does not obviously write state variable(s) ${unwritten.join(", ")}`);

let reffNote;
if (fUpdate.usesSkip) {
  reffNote = "Reff block: the generator's own internal.__skipReff guards (scripts/optimise_model.mjs)";
} else if (packingDim.has("Reff")) {
  const S = fUpdate.stmts;
  const inR = new Set(S.filter((s) => s.defs.has("out:Reff")));
  for (const s of inR) if (s.random || s.defs.size !== 1) fail("the statement writing Reff does more than that");
  for (let changed = true; changed;) {
    changed = false;
    for (const s of S) {
      if (inR.has(s) || s.random || s.defs.size === 0 || [...s.defs].some((d) => d.startsWith("out:"))) continue;
      if ([...s.defs].every((d) => S.every((u) => inR.has(u) || !u.uses.has(d)))) { inR.add(s); changed = true; }
    }
  }
  const off = staticOffset.has("Reff") ? staticOffset.get("Reff") : fail("Reff is not at a fixed offset");
  const names = new Set();
  for (const s of inR) {
    const body = s.code.replace(/^/gm, "  ");
    s.code = s.defs.has("out:Reff")
      ? `  if (!skip_reff) {\n${body}\n  } else {\n    wr(_next, ${off}, rd(_state, ${off}));\n  }`
      : `  if (!skip_reff) {\n${body}\n  }`;
    s.defs.forEach((d) => names.add(d.replace(/^(internal|const|out):/, "")));
  }
  reffNote = `Reff block (dependency analysis): ${inR.size} statements skippable, defining ${[...names].join(", ")}`;
} else {
  reffNote = "no Reff output";
}

const hostDecl = [...hostMath].map((f) => `// @ts-ignore: decorator\n@external("env", "${f}")\ndeclare function host_${f}(${f === "pow" ? "x: f64, y: f64" : "x: f64"}): f64;`).join("\n");
const modelTs = `// GENERATED by scripts/wasm_build.mjs from ${inPath.replace(root + "/", "")} - do not edit.
import { rd, wr, binomial, sumAll, sum1, sum2, sum3, sum4, interpIndex, interpArray } from "./support";
export { rng_set, rng_get, set_deterministic, random_real } from "./support";
${hostDecl}

let ITBL: i32 = 0, FTBL: i32 = 0, STATE: i32 = 0, NEXT: i32 = 0;
let TIME: f64 = 0.0, DT: f64 = 1.0;

function initial(time: f64): void {
${preamble(fInitial)}
${fInitial.stmts.map((s) => s.code).join("\n")}
}

function update(time: f64, dt: f64, skip_reff: bool): void {
${preamble(fUpdate)}
${fUpdate.stmts.map((s) => s.code).join("\n")}
}

// itbl / ftbl: the tables described in the "odin_fastsim" custom section; a, b: two state buffers
export function setup(itbl: i32, ftbl: i32, a: i32, b: i32, n_state: i32, time: f64, dt: f64): void {
  ITBL = itbl;
  FTBL = ftbl;
  STATE = a;
  NEXT = b;
  TIME = time;
  DT = dt;
  initial(time);
  memory.copy(<usize>b, <usize>a, <usize>(n_state << 3)); // dust2-js starts the next state as a copy
}
// n steps; reff: 0 = skip the Reff block (Reff keeps its value), 1 = compute it every step, 2 = only on the last
export function run(n: i32, reff: i32): void {
  for (let s = 0; s < n; s++) {
    update(TIME, DT, reff == 0 || (reff == 2 && s != n - 1));
    const t = STATE;
    STATE = NEXT;
    NEXT = t;
    TIME += DT;
  }
}
export function state_ptr(): i32 { return STATE; }
export function get_time(): f64 { return TIME; }
export function heap_base(): i32 { return <i32>__heap_base; }
`;

// ---------------------------------------------------------------------------------------------------------
// 6. Compile with asc; append the layout as a custom section
mkdirSync(genDir, { recursive: true });
copyFileSync(join(root, "src/wasm/support.ts"), join(genDir, "support.ts"));
writeFileSync(join(genDir, "model.ts"), modelTs);
const rawWasm = join(genDir, "model.raw.wasm");
const { error, stderr } = await asc.main([
  join(genDir, "model.ts"), "--outFile", rawWasm, "--textFile", join(genDir, "model.wat"),
  "--optimizeLevel", "3", "--shrinkLevel", "0", "--runtime", "stub", "--noAssert", "--use", "abort=",
  ...(process.env.WASM_BUILD_ASC_FLAGS ? process.env.WASM_BUILD_ASC_FLAGS.split(" ") : []),
]);
if (error) {
  console.error(stderr.toString());
  throw new Error(`asc failed: ${error.message}`);
}
// shapes: the distinct dimension lists; parameters, internals and state variables refer to them by index
const shapes = [];
const shape = (d) => { const key = JSON.stringify(dims[d]); let i = shapes.findIndex((x) => JSON.stringify(x) === key); if (i < 0) { i = shapes.length; shapes.push(dims[d]); } return i; };
const meta = {
  format: 1,
  source: `${inPath.replace(root + "/", "")}${modelJson.optimised ? ` (${modelJson.optimised})` : ""}`,
  ints: [...ints].map(([name, def]) => ({ name, default: def })),
  reals: [...reals].map(([name, def]) => ({ name, default: def })),
  arrays: [...arrays].map(([name, a]) => ({ name, int: a.int, shape: shape(a.dim) })),
  internals: [...internals].map(([name, dim]) => [name, shape(dim)]),
  interpolators: [...interpolators].map(([name, i]) => ({ name, tt: i.tt, y: i.y, shape: i.target === null ? null : shape(i.target) })),
  packing: packing.map((v) => ({ name: v.name, shape: v.dim === null ? null : shape(v.dim) })),
  shapes,
  itbl,
  ftbl,
  hostMath: [...hostMath],
};
const leb = (n) => { const out = []; do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; out.push(b); } while (n); return out; };
const enc = new TextEncoder();
const secName = enc.encode("odin_fastsim"), payload = enc.encode(JSON.stringify(meta));
const body = [...leb(secName.length), ...secName, ...payload];
const wasm = Buffer.concat([readFileSync(rawWasm), Buffer.from([0, ...leb(body.length)]), Buffer.from(body)]);
new WebAssembly.Module(wasm); // sanity: still valid
writeFileSync(outPath, wasm);
console.log(`wasm_build: ${fUpdate.stmts.length} update statements, ${fInitial.stmts.length} initial statements; ${itbl.length} i32 + ${ftbl.length} f64 table slots`);
console.log(`wasm_build: ${reffNote}`);
console.log(`wasm_build: wrote ${outPath} (${wasm.length} bytes, of which layout ${payload.length})`);
