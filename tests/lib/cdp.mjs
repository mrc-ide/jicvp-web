// Minimal headless Chrome driver over the DevTools protocol, using Node's built-in WebSocket (Node 22+); no npm deps.
// Collects page problems (exceptions, console errors/warnings, failed requests, cross-origin requests).
//   const b = await launch(); const p = await b.page(); await p.goto(url); ... await b.close();
// Env: CHROME=/path/to/chrome (default google-chrome); CI=1 adds --no-sandbox.
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch() {
  const port = 9300 + Math.floor(Math.random() * 600);
  const profile = mkdtempSync(join("/tmp", "jicvp-chrome-"));
  const env = { ...process.env };
  delete env.TMPDIR; // Chrome fails to open IPC sockets under very long TMPDIR paths
  const chrome = spawn(process.env.CHROME ?? "google-chrome", [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--hide-scrollbars",
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    ...(process.env.CI ? ["--no-sandbox"] : []), "about:blank",
  ], { stdio: "ignore", env });
  let info;
  for (let i = 0; i < 150; i++) {
    try { info = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); break; } catch { await sleep(200); }
  }
  if (!info) throw new Error("Chrome did not start");
  const ws = new WebSocket(info.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let msgId = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
      return;
    }
    listeners.forEach((f) => f(m));
  });
  const send = (method, params = {}, sessionId) => {
    const id = ++msgId;
    ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((res, rej) => pending.set(id, { res, rej }));
  };
  return {
    async page({ width = 1280, height = 860, mobile = false, scale = 1, cpu = 1 } = {}) {
      const { targetId } = await send("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
      const s = (method, params) => send(method, params, sessionId);
      const problems = [];
      let origin = null;
      listeners.add((m) => {
        if (m.sessionId !== sessionId) return;
        if (m.method === "Runtime.exceptionThrown") problems.push(`exception: ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`);
        if (m.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(m.params.type)) problems.push(`console.${m.params.type}: ${m.params.args.map((a) => a.value ?? a.description).join(" ")}`);
        if (m.method === "Log.entryAdded" && m.params.entry.level === "error") problems.push(`log: ${m.params.entry.text} ${m.params.entry.url ?? ""}`);
        if (m.method === "Network.loadingFailed" && !m.params.canceled) problems.push(`network: ${m.params.errorText}`);
        if (m.method === "Network.requestWillBeSent" && origin && !m.params.request.url.startsWith(origin) && !/^(data|blob):/.test(m.params.request.url)) problems.push(`third-party request: ${m.params.request.url}`);
      });
      await s("Runtime.enable"); await s("Log.enable"); await s("Network.enable"); await s("Page.enable");
      const page = {
        problems,
        send: s,
        async viewport(w, h, mob = false, sc = 1) { await s("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: sc, mobile: mob }); },
        async goto(url) { origin = new URL(url).origin; await s("Page.navigate", { url }); await sleep(300); },
        async evaluate(expression) {
          const r = await s("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
          if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
          return r.result.value;
        },
        async waitFor(expr, ms = 30000) {
          const t0 = Date.now();
          while (Date.now() - t0 < ms) { try { if (await page.evaluate(expr)) return Date.now() - t0; } catch { /* not yet */ } await sleep(100); }
          return -1;
        },
        async setVal(sel, v, event = "input") {
          return page.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(String(v))}; e.dispatchEvent(new Event(${JSON.stringify(event)}, {bubbles: true})); return true; })()`);
        },
        async click(sel) { return page.evaluate(`(() => { document.querySelector(${JSON.stringify(sel)}).click(); return true; })()`); },
        async theme(t) { return page.evaluate(`(() => { document.documentElement.dataset.theme = ${JSON.stringify(t)}; return true; })()`); },
        async shot(path, { full = false } = {}) {
          mkdirSync(dirname(path), { recursive: true });
          let clip;
          if (full) {
            const { contentSize } = await s("Page.getLayoutMetrics");
            clip = { x: 0, y: 0, width: contentSize.width, height: Math.min(contentSize.height, 16000), scale: 1 };
          }
          const { data } = await s("Page.captureScreenshot", { format: "png", ...(clip ? { clip, captureBeyondViewport: true } : {}) });
          writeFileSync(path, Buffer.from(data, "base64"));
        },
      };
      await page.viewport(width, height, mobile, scale);
      if (cpu > 1) await s("Emulation.setCPUThrottlingRate", { rate: cpu });
      return page;
    },
    async close() { try { ws.close(); } catch { /* */ } chrome.kill(); await sleep(200); rmSync(profile, { recursive: true, force: true }); },
  };
}
