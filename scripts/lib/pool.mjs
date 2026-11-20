// A small pool of child processes for the long offline jobs (reconstruction, precompute). Child processes rather than
// worker threads so that a crash in one (V8 has segfaulted on the very large generated model function) loses one task,
// which is retried, instead of the whole job.
//   in the worker script:  import { serve } from "./lib/pool.mjs"; serve(async (task) => result);
//   in the main script:    const results = await runPool(new URL(import.meta.url), tasks, { onProgress });
import { fork } from "node:child_process";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";

export const isWorker = process.env.JICVP_POOL_WORKER === "1";

export function serve(handler) {
  process.on("message", async (m) => {
    try {
      process.send({ id: m.id, result: await handler(m.task) });
    } catch (e) {
      process.send({ id: m.id, error: String((e && e.stack) || e) });
    }
  });
}

export function runPool(scriptUrl, tasks, { threads = Math.max(1, availableParallelism() - 2), onProgress, retries = 3 } = {}) {
  return new Promise((resolve, reject) => {
    const results = new Array(tasks.length);
    const queue = tasks.map((task, id) => ({ id, task, tries: 0 }));
    let done = 0, failed = false, alive = 0;
    const spawn = () => {
      const child = fork(fileURLToPath(scriptUrl), [], { env: { ...process.env, JICVP_POOL_WORKER: "1" }, stdio: ["ignore", "inherit", "inherit", "ipc"] });
      alive++;
      let current = null;
      const next = () => {
        if (failed) return child.kill();
        current = queue.shift() ?? null;
        if (current) child.send({ id: current.id, task: current.task });
        else child.kill();
      };
      child.on("message", (m) => {
        if (m.error) { failed = true; reject(new Error(`task ${m.id}: ${m.error}`)); return child.kill(); }
        results[m.id] = m.result;
        current = null;
        done++;
        onProgress?.(done, tasks.length);
        if (done === tasks.length) resolve(results);
        next();
      });
      child.on("exit", (code, signal) => {
        alive--;
        if (failed || done === tasks.length) return;
        if (current) { // the process died mid-task: retry it elsewhere
          if (++current.tries > retries) { failed = true; return reject(new Error(`task ${current.id} crashed ${retries + 1} times (${signal ?? code})`)); }
          console.error(`\nworker died (${signal ?? code}) on task ${current.id}; retrying`);
          queue.unshift(current);
          spawn();
        } else if (queue.length && alive === 0) spawn();
      });
      next();
    };
    for (let i = 0; i < Math.min(threads, tasks.length); i++) spawn();
  });
}
