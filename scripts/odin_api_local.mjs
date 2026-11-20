// A stand-in for odin.api's POST /compile2 (and GET /) on http://localhost:8001, for machines without docker.
// Skadi's builder posts { model: [lines] } and reads data.model and data.metadata. This answers with exactly what
// odin.api @3c975e4 computes (odin2::odin_validate + odin2::odin_show_js, check_bounds = FALSE; see
// scripts/compile_js.R), so it needs R with odin2 from mrc-ide/odin2@52a037f (branch odin2-js-wip), the commit that
// odin.api's docker image installs.
//   node scripts/odin_api_local.mjs &      (scripts/skadi_build.sh starts it when docker is not available)
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const here = dirname(new URL(import.meta.url).pathname);
const rscript = (args) => execFileSync("Rscript", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const version = (() => {
  try {
    return rscript(["-e", 'cat(as.character(packageVersion("odin2")))']).trim();
  } catch {
    return "unknown";
  }
})();

createServer((req, res) => {
  const send = (code, body) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.method === "GET" && req.url === "/") {
    return send(200, { status: "success", errors: null, data: { "odin.api": "local-stand-in", odin2: version, odinjs: "n/a" } });
  }
  if (req.method === "POST" && req.url === "/compile2") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const dir = mkdtempSync(join(tmpdir(), "odin-api-"));
      try {
        writeFileSync(join(dir, "model.R"), JSON.parse(body).model.join("\n"));
        rscript([join(here, "compile_js.R"), join(dir, "model.R"), join(dir, "model.json")]);
        send(200, { status: "success", errors: null, data: JSON.parse(readFileSync(join(dir, "model.json"), "utf8")) });
      } catch (e) {
        send(400, { status: "failure", errors: [{ error: "COMPILE_ERROR", detail: String(e.stderr || e.message) }], data: null });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
    return;
  }
  send(404, { status: "failure", errors: [{ error: "NOT_FOUND", detail: req.url }], data: null });
}).listen(8001, "127.0.0.1", () => console.log(`odin.api stand-in (odin2 ${version}) on http://localhost:8001`));
