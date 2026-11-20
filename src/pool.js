// Main-thread side of the live model: a pool of Web Workers fed small chunks of runs from a queue, so
//  * all cores are used whatever the number of runs,
//  * a superseded request is cancelled between chunks (latest wins, per channel),
//  * partial results stream back and charts can fill in as runs complete,
//  * finished scenarios are cached (the comparison scenario is usually unchanged when one control moves).
// Run r of every scenario uses the same random stream (engine.runStreams), so scenario differences are paired.
import { BASE } from "./common.js";

const CHUNK = 2; // runs per message: small, so progress is smooth and superseded requests stop quickly

export class ModelPool {
  constructor(n = Math.min(8, Math.max(1, (navigator.hardwareConcurrency || 4) - 1))) {
    this.n = n;
    this.idle = [];
    this.queue = [];
    this.inflight = new Map();
    this.cache = new Map();
    this.channels = new Map();
    this.nextId = 1;
    this.workers = Array.from({ length: n }, () => {
      const w = new Worker(new URL("worker.js", BASE));
      w.onmessage = (ev) => this.#receive(w, ev.data);
      w.onerror = (e) => console.error("model worker error", e.message);
      this.idle.push(w);
      return w;
    });
  }

  #pump() {
    while (this.idle.length && this.queue.length) {
      const task = this.queue.shift();
      if (task.job.cancelled) continue;
      const w = this.idle.pop();
      const id = this.nextId++;
      this.inflight.set(id, task);
      w.postMessage({ type: "run", id, ...task.msg, base: BASE });
    }
  }

  #receive(w, m) {
    const task = this.inflight.get(m.id);
    this.inflight.delete(m.id);
    this.idle.push(w);
    if (task && !task.job.cancelled) {
      const job = task.job;
      if (m.type === "error") {
        job.cancelled = true;
        job.reject(new Error(m.message));
      } else {
        this.engine = m.engine;
        m.runs.forEach((r, i) => (job.runs[m.from + i] = r));
        job.done += m.runs.length;
        job.onProgress?.(job.done, job.n, job.runs);
        if (job.done === job.n) {
          this.cache.set(job.key, job.runs);
          if (this.cache.size > 24) this.cache.delete(this.cache.keys().next().value);
          job.resolve(job.runs);
        }
      }
    }
    this.#pump();
  }

  /** run n runs of scenario sc for a country x disease; resolves to the runs (index = run number), or null if cancelled */
  run({ iso, disease, sc, n, seed = 1 }, onProgress) {
    const key = JSON.stringify({ iso, disease, sc, n, seed });
    if (this.cache.has(key)) {
      const runs = this.cache.get(key);
      onProgress?.(n, n, runs);
      const p = Promise.resolve(runs);
      p.cancel = () => {};
      return p;
    }
    let job;
    const p = new Promise((resolve, reject) => {
      job = { key, n, done: 0, runs: new Array(n), resolve, reject, onProgress, cancelled: false };
    });
    for (let from = 0; from < n; from += CHUNK) {
      this.queue.push({ job, msg: { iso, disease, sc, seed, from, to: Math.min(n, from + CHUNK) } });
    }
    p.cancel = () => { if (!job.cancelled) { job.cancelled = true; job.resolve(null); } };
    this.#pump();
    return p;
  }

  /** latest wins per channel: starting a request cancels the previous one on the same channel */
  request(channel, args, onProgress) {
    this.channels.get(channel)?.cancel();
    const p = this.run(args, onProgress);
    this.channels.set(channel, p);
    return p;
  }
}
