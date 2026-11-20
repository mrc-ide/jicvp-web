// Generate the landing page's hero map: a static SVG of the world (Natural Earth 1:110m via world-atlas, Equal Earth
// projection, Antarctica dropped) with the 13 JICVP settings as separate, labelled paths. Build-time only: d3-geo,
// topojson-client and world-atlas are dev dependencies and nothing here runs in the browser. The page inlines the
// SVG (src/story/hero.js) so it can take its colours from the design tokens and follow the theme.
//
//   node scripts/worldmap.mjs            -> assets/story/worldmap.svg
//
// Colours in the file are fallbacks for viewing it on its own; on the page, story.css sets them from tokens.
import { geoEqualEarth, geoPath, geoCentroid, geoGraticule } from "d3-geo";
import { feature, mesh, merge } from "topojson-client";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const root = join(dirname(new URL(import.meta.url).pathname), "..");
const require = createRequire(import.meta.url);
const world = JSON.parse(readFileSync(require.resolve("world-atlas/countries-110m.json"), "utf8"));
const meta = JSON.parse(readFileSync(join(root, "site/meta.json"), "utf8"));
const out = join(root, "assets/story/worldmap.svg");

// ISO 3166 numeric ids used by world-atlas for the JICVP settings. Natural Earth draws Somaliland separately; WHO and
// the UN population data count it as part of Somalia, so it is merged into Somalia's shape.
const NUMERIC = { AFG: "004", BFA: "854", COD: "180", GBR: "826", GTM: "320", HTI: "332", MMR: "104", PNG: "598", PSE: "275", SDN: "729", SOM: "706", TCD: "148", VEN: "862" };
const names = Object.fromEntries(meta.countries.map((c) => [c.iso, c.name]));
for (const iso of Object.keys(names)) if (!NUMERIC[iso]) throw new Error(`worldmap: no map id for ${iso}`);

const geoms = world.objects.countries.geometries;
const isAntarctica = (g) => g.id === "010";
const isoOf = (g) => (g.properties?.name === "Somaliland" ? "SOM" : Object.keys(NUMERIC).find((k) => NUMERIC[k] === g.id));
const kept = geoms.filter((g) => !isAntarctica(g));
const land = feature(world, { type: "GeometryCollection", geometries: kept });

const W = 1000;
const projection = geoEqualEarth().rotate([-11, 0]).fitWidth(W, land);
const path = geoPath(projection).digits(0);
const [[, y0], [, y1]] = path.bounds(land);
const pad = 6;
const H = Math.ceil(y1 - y0 + 2 * pad);
projection.translate([projection.translate()[0], projection.translate()[1] - y0 + pad]);

const others = kept.filter((g) => !isoOf(g));
const dOthers = path(merge(world, others));
const dBorders = path(mesh(world, { type: "GeometryCollection", geometries: kept }, (a, b) => a !== b && !(isoOf(a) === "SOM" && isoOf(b) === "SOM")));
const grat = path(geoGraticule().step([30, 30]).extentMinor([[-180, -60], [180, 80]])());

const focus = Object.keys(NUMERIC).sort((a, b) => names[a].localeCompare(names[b])).map((iso) => {
  const gs = kept.filter((g) => isoOf(g) === iso);
  if (!gs.length) throw new Error(`worldmap: ${iso} not in the 110m atlas`);
  const shape = merge(world, gs);
  const [cx, cy] = projection(geoCentroid(shape)).map((v) => Math.round(v * 10) / 10);
  const area = path.area(shape);
  return { iso, name: names[iso], d: path(shape), cx, cy, small: area < 40 };
});

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" class="worldmap" role="img" aria-labelledby="wm-title wm-desc">
<title id="wm-title">World map of the 13 JICVP settings</title>
<desc id="wm-desc">${esc(focus.map((f) => f.name).join(", "))}. Natural Earth 1:110m boundaries, Equal Earth projection. Boundaries and names shown do not imply endorsement or acceptance.</desc>
<path class="wm-grat" d="${grat}" fill="none" stroke="#002e4e" stroke-opacity=".08" stroke-width=".6"/>
<path class="wm-land" d="${dOthers}" fill="#002e4e"/>
<g class="wm-focus" fill="#379f9f">
${focus.map((f) => `<path data-iso="${f.iso}" data-cx="${f.cx}" data-cy="${f.cy}" d="${f.d}"><title>${esc(f.name)}</title></path>`).join("\n")}
</g>
<path class="wm-borders" d="${dBorders}" fill="none" stroke="#f3f4f7" stroke-opacity=".55" stroke-width=".5" stroke-linejoin="round"/>
<g class="wm-markers">
${focus.filter((f) => f.small).map((f) => `<circle data-iso="${f.iso}" cx="${f.cx}" cy="${f.cy}" r="4" fill="#379f9f" stroke="#f3f4f7" stroke-width="1.5"/>`).join("\n")}
</g>
</svg>
`;
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, svg);
console.log(`wrote ${out.replace(root + "/", "")}: ${W} x ${H}, ${(svg.length / 1024).toFixed(1)} KB; small settings marked: ${focus.filter((f) => f.small).map((f) => f.iso).join(", ")}`);
