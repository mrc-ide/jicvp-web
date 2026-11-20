// Compile the site's theme: DAEDALUS Explore's own SCSS (src/scss/daedalus, unmodified copies of
// jameel-institute/daedalus-web-app assets/scss) with CoreUI, as src/scss/theme.scss lays out. scripts/build.mjs
// calls compileTheme() and bundles the result ahead of the site's own CSS (src/style.css), so the published
// stylesheet starts from the same rules as daedalus.jameel-institute.org.
//
//   node scripts/theme.mjs [out.css]     -> writes the compiled (unminified) theme, default tmp/theme.css
//
// One thing is changed after compiling: DAEDALUS's fonts.scss loads /fonts/<name>.ttf and .woff2 from the server
// root. This site ships only the woff2 files, in assets/fonts, and may be served from a sub-path, so each @font-face
// src is rewritten to url("assets/fonts/<name>.woff2") and given font-display: swap. Family names and weights are
// DAEDALUS's ('ImperialSansText', 'ImperialSansDisplay'), so the rest of its CSS applies as is.
import * as sass from "sass";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export function compileTheme() {
  const { css } = sass.compile(join(root, "src/scss/theme.scss"), {
    loadPaths: [join(root, "src/scss"), join(root, "node_modules")],
    style: "expanded",
    charset: false,
    // CoreUI 5.2 and DAEDALUS are written with @import and the global colour functions; their deprecation warnings
    // are about a future Dart Sass 3, not this build (sass is pinned in package.json)
    quietDeps: true,
    silenceDeprecations: ["import", "global-builtin", "color-functions", "mixed-decls"],
  });
  let n = 0;
  const out = css.replace(/src:\s*url\((["'])\/fonts\/([\w-]+)\.ttf\1\)\s*format\((["'])truetype\3\),\s*url\((["'])\/fonts\/\2\.woff2\4\)\s*format\((["'])woff2\5\);/g, (m, q, name) => {
    if (!existsSync(join(root, "assets/fonts", `${name}.woff2`))) throw new Error(`theme: assets/fonts/${name}.woff2 is missing`);
    n++;
    return `src: url("assets/fonts/${name}.woff2") format("woff2");\n  font-display: swap;`;
  });
  if (n !== 14 || /url\(["']?\/fonts\//.test(out)) throw new Error(`theme: expected to repoint 14 @font-face rules from DAEDALUS's fonts.scss, did ${n}`);
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = join(root, process.argv[2] ?? "tmp/theme.css");
  const css = compileTheme();
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, css);
  console.log(`wrote ${out.replace(root + "/", "")}: ${(css.length / 1024).toFixed(0)} KB unminified`);
}
