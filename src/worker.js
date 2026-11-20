// Web Worker: runs PREVAIL (the Skadi-built model, compiled from odin2 to JavaScript) for chunks of runs of a scenario.
// Messages in:  { type: "run", id, iso, disease, sc, from, to, seed, base }
// Messages out: { type: "runs", id, from, runs } and { type: "error", id, message }
import { loadGenerator, runScenario } from "./engine.js";

let generator = null;
const assets = new Map();

async function getJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

async function load(iso, disease, base) {
  if (!generator) generator = loadGenerator(await getJSON(`${base}stores/prevail/model.json`));
  const k = `${iso}_${disease}`;
  if (!assets.has(k)) {
    assets.set(k, Promise.all([
      getJSON(`${base}stores/prevail/formAssets/${iso.toLowerCase()}__${disease}.json`),
      getJSON(`${base}data/inputs/${k}.json`),
    ]));
  }
  return assets.get(k);
}

self.onmessage = async (ev) => {
  const m = ev.data;
  if (m.type !== "run") return;
  try {
    const [fixed, inputs] = await load(m.iso, m.disease, m.base);
    const runs = runScenario(generator, fixed, inputs, m.sc, { seed: m.seed, from: m.from, to: m.to });
    self.postMessage({ type: "runs", id: m.id, from: m.from, runs });
  } catch (e) {
    self.postMessage({ type: "error", id: m.id, message: String((e && e.stack) || e) });
  }
};
