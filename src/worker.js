// Web Worker: runs PREVAIL for chunks of runs of a scenario. The model is the Skadi-built JavaScript
// (stores/prevail/model.json) and, where the browser supports it, the same model as WebAssembly
// (stores/prevail/model.wasm, about four times faster, identical results); see src/engine.js.
// Messages in:  { type: "run", id, iso, disease, sc, from, to, seed, base }
// Messages out: { type: "runs", id, from, runs, engine } and { type: "error", id, message }
import { loadGenerator, runScenario } from "./engine.js";
import { FastSim } from "./fastsim.js";

let model = null;
const assets = new Map();

async function getJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

async function loadModel(base) {
  const out = {};
  try {
    const res = await fetch(`${base}stores/prevail/model.wasm`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    out.wasm = await FastSim.compile(await res.arrayBuffer());
  } catch (e) {
    // no WebAssembly (or it failed to load): fall back to the JavaScript model
    out.generator = loadGenerator(await getJSON(`${base}stores/prevail/model.json`));
  }
  return out;
}

async function load(iso, disease, base) {
  model ??= loadModel(base);
  const k = `${iso}_${disease}`;
  if (!assets.has(k)) {
    assets.set(k, Promise.all([
      getJSON(`${base}stores/prevail/formAssets/${iso.toLowerCase()}__${disease}.json`),
      getJSON(`${base}data/inputs/${k}.json`),
    ]));
  }
  return Promise.all([model, assets.get(k)]);
}

self.onmessage = async (ev) => {
  const m = ev.data;
  if (m.type !== "run") return;
  try {
    const [mod, [fixed, inputs]] = await load(m.iso, m.disease, m.base);
    const runs = runScenario(mod, fixed, inputs, m.sc, { seed: m.seed, from: m.from, to: m.to });
    self.postMessage({ type: "runs", id: m.id, from: m.from, runs, engine: mod.wasm ? "wasm" : "js" });
  } catch (e) {
    self.postMessage({ type: "error", id: m.id, message: String((e && e.stack) || e) });
  }
};
