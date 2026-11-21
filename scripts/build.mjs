// Build the static site into dist/, around the Skadi build's output (build/stores/prevail and build/model.opt.json,
// from scripts/skadi_build.sh or the Skadi steps in CI).
//
// - pages: index.html (story), explore.html (live scenario explorer), briefs.html (country briefs),
//   methods.html; partials/header.html and partials/footer.html are inlined where a page says <!--#header--> etc.
// - bundles src/pages/*.js (ESM, code-split so Skadi chart is shared) and src/worker.js (classic worker: engine +
//   dust2-js + the indirect eval of the model), minified, so the published site makes no third-party requests
// - bundles the stylesheet: DAEDALUS's own SCSS compiled with CoreUI (scripts/theme.mjs, src/scss), then the site's
//   tokens, components and page styles (src/style.css, which pulls the theme in with @import "jicvp:theme")
// - inlines CoreUI icons where a page or partial says <!--icon:cilName extra classes--> (scripts/icons.mjs)
// - copies the Skadi store (model.json = PREVAIL compiled to JavaScript by odin.api, then hoisted; config, forms and
//   the 39 validated country x disease form assets), the per-setting inputs, display data and precomputed results
// - stamps versions, git SHA, build date, Skadi / odin.api / PREVAIL provenance into the pages
//
//   node scripts/build.mjs
import { build } from "esbuild";
import { execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { compileTheme } from "./theme.mjs";
import { icon } from "./icons.mjs";

const root = join(dirname(new URL(import.meta.url).pathname), "..");
const out = join(root, process.env.OUT_DIR ?? "dist"); // OUT_DIR lets several previews build side by side
const read = (p) => readFileSync(join(root, p), "utf8");
const store = join(root, "build/stores/prevail");
if (!existsSync(join(store, "model.json")) || !existsSync(join(root, "build/model.opt.json")) || !existsSync(join(root, "build/model.wasm"))) {
  throw new Error("no build/stores/prevail/model.json, build/model.opt.json or build/model.wasm: run the Skadi build (npm run skadi) and npm run wasm first");
}

// the Skadi builder copies the store into build/; if the store has changed since (scripts/reconstruct.mjs rewrites
// the form assets), the copies are stale and the page would run the model on old parameters
for (const f of readdirSync(join(root, "stores/prevail/formAssets"))) {
  const a = JSON.stringify(JSON.parse(read(`stores/prevail/formAssets/${f}`)));
  const b = existsSync(join(store, "formAssets", f)) ? JSON.stringify(JSON.parse(readFileSync(join(store, "formAssets", f), "utf8"))) : null;
  if (a !== b) throw new Error(`build/stores/prevail/formAssets/${f} is not the current store's: run the Skadi build again (npm run skadi && npm run wasm)`);
}

const pkg = JSON.parse(read("package.json"));
const ver = (p) => JSON.parse(read(`node_modules/${p}/package.json`)).version;
let sha = process.env.GITHUB_SHA;
if (!sha) {
  try { sha = execSync("git rev-parse HEAD", { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { sha = "unknown"; }
}
const skadiInfo = existsSync(join(root, "build/skadi-info.json")) ? JSON.parse(read("build/skadi-info.json")) : {};
const meta = JSON.parse(read("site/meta.json"));
const overview = JSON.parse(read("site/precomputed/overview.json"));
const validation = existsSync(join(root, "tests/validation_results.json")) ? JSON.parse(read("tests/validation_results.json")) : null;
const info = {
  version: pkg.version,
  sha,
  short_sha: sha.slice(0, 7),
  built: new Date().toISOString(),
  skadi_chart: ver("@reside-ic/skadi-chart"),
  dust2: ver("@reside-ic/dust2"),
  skadi: skadiInfo.skadi_sha ?? "unknown",
  odin_api: skadiInfo.odin_api ?? "unknown",
  odin2: skadiInfo.odin2 ?? "unknown",
  prevail: meta.provenance,
  precomputed: { runs: overview.runs, years: overview.years, generated: overview.generated },
  validation: validation ? { pass: validation.pass, summary: validation.summary, date: validation.date } : null,
  validation_wasm: existsSync(join(root, "tests/validation_wasm_results.json")) ? JSON.parse(read("tests/validation_wasm_results.json")) : null,
  repository: process.env.GITHUB_REPOSITORY ?? null,
};
const builtDate = new Date(info.built).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const pages = ["story", "explore", "briefs", "methods"].filter((p) => existsSync(join(root, `src/pages/${p}.js`)));
await build({
  entryPoints: pages.map((p) => join(root, `src/pages/${p}.js`)),
  bundle: true, format: "esm", splitting: true, minify: true, target: "es2020",
  outdir: join(out, "js"), chunkNames: "chunks/[name]-[hash]",
  define: { __BUILD_INFO__: JSON.stringify(info) },
  logLevel: "warning",
});
// classic (non-module) worker for the widest browser support; the indirect eval of the generator is intended
await build({
  entryPoints: [join(root, "src/worker.js")],
  bundle: true, format: "iife", minify: true, target: "es2020",
  outfile: join(out, "worker.js"),
  logLevel: "error",
});
// the theme is compiled in memory and handed to esbuild as the virtual file "jicvp:theme" (first @import of style.css)
const themePlugin = {
  name: "jicvp-theme",
  setup(b) {
    b.onResolve({ filter: /^jicvp:theme$/ }, () => ({ path: "theme.css", namespace: "jicvp-theme" }));
    b.onLoad({ filter: /.*/, namespace: "jicvp-theme" }, () => ({ contents: compileTheme(), loader: "css", resolveDir: root }));
  },
};
await build({
  entryPoints: [join(root, "src/style.css")],
  bundle: true, minify: true, outfile: join(out, "style.css"),
  external: ["assets/*"], plugins: [themePlugin], logLevel: "warning",
});

const copyJSON = (from, to) => {
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, JSON.stringify(JSON.parse(readFileSync(from, "utf8"))));
};
const copyDirJSON = (from, to) => {
  for (const f of readdirSync(from).filter((f) => f.endsWith(".json"))) copyJSON(join(from, f), join(to, f));
};
// the Skadi store; the model the page runs is the hoisted build of Skadi's model.json (bit-identical results)
for (const f of ["config.json", "fixedParamSets.json", "forms.json"]) copyJSON(join(store, f), join(out, "stores/prevail", f));
copyDirJSON(join(store, "formAssets"), join(out, "stores/prevail/formAssets"));
copyJSON(join(root, "build/model.opt.json"), join(out, "stores/prevail/model.json"));
// the same model as WebAssembly (scripts/wasm_build.mjs); the workers fall back to model.json without it
cpSync(join(root, "build/model.wasm"), join(out, "stores/prevail/model.wasm"));
// meta.json plus what the reconstruction offers (R0 values with reconstructed worlds, per disease)
const recon = JSON.parse(read("site/reconstruction.json"));
mkdirSync(join(out, "data"), { recursive: true });
writeFileSync(join(out, "data/meta.json"), JSON.stringify({
  ...meta,
  reconstruction: {
    generated: recon.generated,
    R0: Object.fromEntries(Object.entries(recon.method.R0_weights).map(([d, w]) => [d, Object.keys(w).map(Number).sort((a, b) => a - b)])),
    accuracy: Object.keys(recon.method.accuracy_weights).map(Number).sort((a, b) => a - b),
  },
}));
copyJSON(join(root, "site/reconstruction.json"), join(out, "data/reconstruction.json"));
for (const d of ["inputs", "context", "precomputed"]) copyDirJSON(join(root, "site", d), join(out, "data", d));
cpSync(join(root, "assets"), join(out, "assets"), { recursive: true });
cpSync(join(root, "docs"), join(out, "docs"), { recursive: true });

const partials = Object.fromEntries(readdirSync(join(root, "partials")).filter((f) => f.endsWith(".html") || f.endsWith(".svg"))
  .map((f) => [f.replace(/\.(html|svg)$/, ""), read(`partials/${f}`)]));
const stamp = (html) => html
  .replaceAll("%%SITE_VERSION%%", info.version)
  .replaceAll("%%SITE_SHA%%", info.short_sha)
  .replaceAll("%%BUILD_DATE%%", builtDate)
  .replaceAll("%%SKADI_CHART_VERSION%%", info.skadi_chart)
  .replaceAll("%%DUST2_VERSION%%", info.dust2)
  .replaceAll("%%SKADI_SHA%%", info.skadi.slice(0, 7))
  .replaceAll("%%ODIN_API%%", info.odin_api)
  .replaceAll("%%ODIN2_VERSION%%", info.odin2)
  .replaceAll("%%PREVAIL_VERSION%%", meta.provenance.prevail_version)
  .replaceAll("%%PREVAIL_SHA%%", String(meta.provenance.prevail_sha).slice(0, 7))
  .replaceAll("%%JICVP_SHA%%", String(meta.provenance.jicvp_sha).slice(0, 7))
  .replaceAll("%%RUNS%%", String(overview.runs));
for (const page of ["index.html", "explore.html", "briefs.html", "methods.html"]) {
  if (!existsSync(join(root, page))) continue;
  let html = read(page).replace(/<!--#(\w[\w-]*)-->/g, (m, name) => {
    if (!(name in partials)) throw new Error(`${page}: no partial ${name}`);
    return partials[name];
  });
  html = stamp(html).replace(/<!--icon:([\w-]+)((?: [\w-]+)*)-->/g, (m, name, cls) => icon(name, cls.trim()));
  if (/%%[A-Z0-9_]+%%/.test(html)) throw new Error(`${page}: unreplaced build stamp ${html.match(/%%[A-Z0-9_]+%%/)[0]}`);
  writeFileSync(join(out, page), html);
}
writeFileSync(join(out, "build-info.json"), JSON.stringify(info, null, 2));
writeFileSync(join(out, "robots.txt"), "User-agent: *\nDisallow:\n");
writeFileSync(join(out, ".nojekyll"), "");

const size = (dir) => readdirSync(dir, { withFileTypes: true })
  .reduce((n, e) => n + (e.isDirectory() ? size(join(dir, e.name)) : statSync(join(dir, e.name)).size), 0);
console.log(`style.css ${(statSync(join(out, "style.css")).size / 1024).toFixed(0)} KB`);
console.log(`built dist/ (${(size(out) / 1024).toFixed(0)} KB) · v${info.version} · ${info.short_sha} · pages ${pages.join(", ")} · skadi ${info.skadi.slice(0, 7)} · odin.api ${info.odin_api}`);
