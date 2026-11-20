// Generate the site's maps: static SVGs of the world (Natural Earth 1:110m via world-atlas) with the 13 JICVP
// settings as separate, labelled paths. Build-time only: d3-geo, topojson-client and world-atlas are dev dependencies
// and nothing here runs in the browser.
//
//   node scripts/worldmap.mjs            -> assets/story/worldmap.svg   flat map, Equal Earth, Antarctica dropped
//                                           assets/story/globe.svg      globe, orthographic, centred on Africa and
//                                                                       the Middle East (9 of the 13 settings in view)
//
// The globe is the DAEDALUS Explore signature (its amCharts globe: land #002E4E, selected country #379F9F), here as
// a static file. Every page shows it behind the content (partials/footer.html, .globe-backdrop), drawn with
// <svg><use href="assets/story/globe.svg#globe"/></svg> so the one cached file can be recoloured for the dark theme:
// its fills are var(--globe-land), var(--globe-focus) and var(--globe-border), with DAEDALUS's colours as fallbacks
// (which is what you see if you open the file on its own). The story page inlines the flat map (src/story/hero.js)
// so it takes its colours from the design tokens and links each setting to its brief.
// Both files have the same structure: .wm-land, .wm-focus path[data-iso] with data-cx/data-cy label anchors in
// viewBox units, .wm-borders, .wm-markers, so hero.js can show either (data-map on the figure).
import { geoEqualEarth, geoOrthographic, geoPath, geoCentroid, geoGraticule, geoDistance } from "d3-geo";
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

// ------------------------------------------------------------------ globe (orthographic)
{
  const G = 1000, centre = [38, 14]; // lon, lat of the point facing the viewer
  const proj = geoOrthographic().rotate([-centre[0], -centre[1]]).clipAngle(90).precision(0.3).fitExtent([[2, 2], [G - 2, G - 2]], { type: "Sphere" });
  const gpath = geoPath(proj).digits(1);
  const allLand = geoms; // Antarctica is out of view from here but harmless
  const gOthers = gpath(merge(world, allLand.filter((g) => !isoOf(g))));
  const gBorders = gpath(mesh(world, { type: "GeometryCollection", geometries: allLand }, (a, b) => a !== b && !(isoOf(a) === "SOM" && isoOf(b) === "SOM")));
  const gFocus = Object.keys(NUMERIC).sort((a, b) => names[a].localeCompare(names[b])).map((iso) => {
    const shape = merge(world, allLand.filter((g) => isoOf(g) === iso));
    const c = geoCentroid(shape);
    const d = gpath(shape);
    if (!d || geoDistance(c, centre) > Math.PI / 2 - 0.05) return null; // on the far side
    const [cx, cy] = proj(c).map((v) => Math.round(v * 10) / 10);
    return { iso, name: names[iso], d, cx, cy, small: gpath.area(shape) < 60 };
  }).filter(Boolean);
  const hidden = Object.keys(NUMERIC).filter((iso) => !gFocus.some((f) => f.iso === iso));
  const gsvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${G} ${G}" class="worldmap globe" role="img" aria-labelledby="gl-title gl-desc">
<title id="gl-title">Globe showing JICVP settings</title>
<desc id="gl-desc">${esc(gFocus.map((f) => f.name).join(", "))}${hidden.length ? `; ${esc(hidden.map((iso) => names[iso]).join(", "))} are on the far side` : ""}. Natural Earth 1:110m boundaries, orthographic projection. Boundaries and names shown do not imply endorsement or acceptance.</desc>
<g id="globe">
<path class="wm-land" d="${gOthers}" fill="var(--globe-land, #002e4e)"/>
<g class="wm-focus" fill="var(--globe-focus, #379f9f)">
${gFocus.map((f) => `<path data-iso="${f.iso}" data-cx="${f.cx}" data-cy="${f.cy}" d="${f.d}"><title>${esc(f.name)}</title></path>`).join("\n")}
</g>
<path class="wm-borders" d="${gBorders}" fill="none" stroke="var(--globe-border, rgba(243, 244, 247, .28))" stroke-width=".7" stroke-linejoin="round"/>
<g class="wm-markers">
${gFocus.filter((f) => f.small).map((f) => `<circle data-iso="${f.iso}" cx="${f.cx}" cy="${f.cy}" r="5" fill="var(--globe-focus, #379f9f)" stroke="var(--globe-marker-ring, #f3f4f7)" stroke-width="1.5"/>`).join("\n")}
</g>
</g>
</svg>
`;
  const gout = join(root, "assets/story/globe.svg");
  writeFileSync(gout, gsvg);
  console.log(`wrote ${gout.replace(root + "/", "")}: ${G} x ${G}, ${(gsvg.length / 1024).toFixed(1)} KB; in view: ${gFocus.map((f) => f.iso).join(", ")}; far side: ${hidden.join(", ") || "none"}; marked: ${gFocus.filter((f) => f.small).map((f) => f.iso).join(", ") || "none"}`);
}
