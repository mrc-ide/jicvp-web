// Inline SVG diagrams for the methods page: PREVAIL's infection states and its vaccination strata, each drawn in a
// wide layout (desktop, print) and a tall layout (phones). Colours come from CSS classes that use the design tokens
// (src/css/methods.css), so the diagrams follow the light and dark themes without being redrawn.
//
// A diagram is { id, w, h, title, desc, nodes, edges }:
//   node  { x, y, w, h, g, sym?, lines: [text, ...], opt? }   g: s (susceptible), inf (infected), rec (recovered),
//                                                             un (unvaccinated), vac (vaccinated); opt draws a dashed
//                                                             outline (a stratum only some diseases have)
//   edge  { d, k, label?, lx?, ly?, anchor?, rot? }            k: flow, vacc, wane, intro (line style and arrowhead)
import { esc } from "../common.js";

const KINDS = ["flow", "vacc", "wane", "intro"];

function nodeSVG(n) {
  const cx = n.x + n.w / 2, cy = n.y + n.h / 2;
  const symH = n.sym ? 20 : 0, lineH = 15;
  const total = symH + (n.sym && n.lines.length ? 4 : 0) + lineH * n.lines.length;
  let y = cy - total / 2;
  const parts = [`<rect class="box" x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="8"/>`];
  if (n.sym) {
    parts.push(`<text class="sym" x="${cx}" y="${y + 16}" text-anchor="middle">${n.sym}</text>`);
    y += symH + 4;
  }
  n.lines.forEach((t, k) => {
    parts.push(`<text class="${n.sym || k > 0 ? "name" : "title"}" x="${cx}" y="${y + 11 + lineH * k}" text-anchor="middle">${esc(t)}</text>`);
  });
  return `<g class="node g-${n.g}${n.opt ? " opt" : ""}">${parts.join("")}</g>`;
}

function edgeSVG(e, id) {
  const path = `<path class="ln" d="${e.d}" marker-end="url(#${id}-${e.k})"/>`;
  let label = "";
  if (e.label) {
    const tr = e.rot ? ` transform="rotate(${e.rot} ${e.lx} ${e.ly})"` : "";
    label = `<text class="lbl" x="${e.lx}" y="${e.ly}" text-anchor="${e.anchor ?? "middle"}"${tr}>${esc(e.label)}</text>`;
  }
  return `<g class="edge e-${e.k}">${path}${label}</g>`;
}

export function diagramSVG(dg, cls = "") {
  const defs = KINDS.map((k) => `<marker id="${dg.id}-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path class="mk mk-${k}" d="M0,1 L10,5 L0,9 z"/></marker>`).join("");
  return `<svg class="mx-svg ${cls}" viewBox="0 0 ${dg.w} ${dg.h}" role="img" aria-labelledby="${dg.id}-t ${dg.id}-d" focusable="false">` +
    `<title id="${dg.id}-t">${esc(dg.title)}</title><desc id="${dg.id}-d">${esc(dg.desc)}</desc>` +
    `<defs>${defs}</defs>` +
    `<g class="edges">${dg.edges.map((e) => edgeSVG(e, dg.id)).join("")}</g>` +
    `<g class="nodes">${dg.nodes.map(nodeSVG).join("")}</g></svg>`;
}

// ------------------------------------------------------------------ infection states
const INF_TITLE = "PREVAIL infection states and the flows between them";
const INF_DESC = "Susceptible people (S) are infected and become exposed (E). Exposed people become infectious (I) or, " +
  "for a proportion p, severely infectious (Is). Infectious people recover (R); severe cases recover with or without " +
  "complications (Rc or R). Immunity after infection wanes back to susceptible for diphtheria and pertussis. " +
  "Introduced infections move people directly from S to I.";

const infNodes = (pos, W, H) => [
  { ...pos.S, w: W, h: H, g: "s", sym: "S", lines: ["Susceptible"] },
  { ...pos.E, w: W, h: H, g: "inf", sym: "E", lines: ["Exposed"] },
  { ...pos.I, w: W, h: H, g: "inf", sym: "I", lines: ["Infectious"] },
  { ...pos.Is, w: W, h: H, g: "inf", sym: "Is", lines: ["Severe infectious"] },
  { ...pos.R, w: W, h: H, g: "rec", sym: "R", lines: ["Recovered"] },
  { ...pos.Rc, w: W, h: H, g: "rec", sym: "Rc", lines: ["With complications"] },
];

export const infectionWide = {
  id: "dg-inf-w", w: 760, h: 312, title: INF_TITLE, desc: INF_DESC,
  nodes: infNodes({ S: { x: 16, y: 122 }, E: { x: 204, y: 122 }, I: { x: 412, y: 48 }, Is: { x: 412, y: 196 }, R: { x: 628, y: 48 }, Rc: { x: 628, y: 196 } }, 116, 58),
  edges: [
    { k: "flow", d: "M132,151 H202", label: "infection", lx: 167, ly: 142 },
    { k: "flow", d: "M320,140 C364,140 366,77 410,77", label: "1 − p", lx: 352, ly: 100, anchor: "end" },
    { k: "flow", d: "M320,162 C364,162 366,225 410,225", label: "p", lx: 362, ly: 206, anchor: "start" },
    { k: "flow", d: "M528,77 H626", label: "recovery", lx: 577, ly: 68 },
    { k: "flow", d: "M528,212 C578,212 580,94 626,92", label: "recovery", lx: 582, ly: 160, anchor: "start" },
    { k: "flow", d: "M528,238 H626", label: "with complications", lx: 577, ly: 270 },
    { k: "intro", d: "M108,122 C140,58 300,52 410,62", label: "introduced infections", lx: 262, ly: 50 },
    { k: "wane", d: "M686,48 V18 H52 V120", label: "waning of immunity after infection (diphtheria, pertussis)", lx: 370, ly: 12 },
    { k: "wane", d: "M686,254 V296 H52 V182", label: "waning", lx: 300, ly: 290 },
  ],
};

export const infectionTall = {
  id: "dg-inf-t", w: 360, h: 560, title: INF_TITLE, desc: INF_DESC,
  nodes: infNodes({ S: { x: 116, y: 30 }, E: { x: 116, y: 150 }, I: { x: 30, y: 282 }, Is: { x: 214, y: 282 }, R: { x: 30, y: 440 }, Rc: { x: 214, y: 440 } }, 116, 58),
  edges: [
    { k: "flow", d: "M174,88 V148", label: "infection", lx: 182, ly: 123, anchor: "start" },
    { k: "flow", d: "M156,208 C156,246 88,244 88,280", label: "1 − p", lx: 112, ly: 246, anchor: "end" },
    { k: "flow", d: "M192,208 C192,246 272,244 272,280", label: "p", lx: 246, ly: 246, anchor: "start" },
    { k: "flow", d: "M88,340 V438", label: "recovery", lx: 80, ly: 394, anchor: "end" },
    { k: "flow", d: "M248,340 C248,392 128,392 120,438", label: "recovery", lx: 178, ly: 380, anchor: "middle" },
    { k: "flow", d: "M300,340 V438", label: "complications", lx: 308, ly: 348, anchor: "start", rot: 90 },
    { k: "intro", d: "M128,88 C40,110 40,200 58,280", label: "introduced", lx: 70, ly: 150, anchor: "end", rot: -90 },
    { k: "wane", d: "M30,469 H12 V59 H114", label: "", lx: 0, ly: 0 },
    { k: "wane", d: "M330,469 H348 V59 H234", label: "waning of immunity after infection", lx: 352, ly: 250, rot: 90 },
  ],
};

// ------------------------------------------------------------------ vaccination strata
const VAC_TITLE = "PREVAIL vaccination strata";
const VAC_DESC = "Everyone starts unvaccinated. Vaccination moves people into the short-term protection stratum of " +
  "their first dose; protection then wanes to a long-term stratum and, later, out of it. A further dose moves people " +
  "from either stratum of the previous dose to the short-term stratum of the next dose. Measles has two doses; " +
  "diphtheria and pertussis have three.";

const vacNodes = (pos, W, H) => [
  { ...pos.U, w: pos.U.w ?? W, h: H, g: "un", lines: ["Unvaccinated", "no vaccine protection"] },
  { ...pos.D1s, w: W, h: H, g: "vac", lines: ["Dose 1", "short-term"] },
  { ...pos.D1l, w: W, h: H, g: "vac", lines: ["Dose 1", "long-term"] },
  { ...pos.D2s, w: W, h: H, g: "vac", lines: ["Dose 2", "short-term"] },
  { ...pos.D2l, w: W, h: H, g: "vac", lines: ["Dose 2", "long-term"] },
  { ...pos.D3s, w: W, h: H, g: "vac", opt: true, lines: ["Dose 3", "short-term"] },
  { ...pos.D3l, w: W, h: H, g: "vac", opt: true, lines: ["Dose 3", "long-term"] },
];

export const vaccinationWide = {
  id: "dg-vac-w", w: 760, h: 262, title: VAC_TITLE, desc: VAC_DESC,
  nodes: vacNodes({ U: { x: 8, y: 98, w: 132 }, D1s: { x: 236, y: 26 }, D1l: { x: 236, y: 166 }, D2s: { x: 440, y: 26 }, D2l: { x: 440, y: 166 }, D3s: { x: 644, y: 26 }, D3l: { x: 644, y: 166 } }, 104, 54),
  edges: [
    { k: "vacc", d: "M140,116 C190,116 188,53 234,53", label: "vaccination", lx: 180, ly: 78, anchor: "end" },
    { k: "wane", d: "M288,80 V164", label: "wanes", lx: 296, ly: 127, anchor: "start" },
    { k: "wane", d: "M236,206 C170,206 140,200 112,154", label: "wanes", lx: 166, ly: 222 },
    { k: "vacc", d: "M340,53 H438", label: "next dose", lx: 389, ly: 44 },
    { k: "vacc", d: "M340,180 C390,180 392,70 438,66" },
    { k: "wane", d: "M492,80 V164", label: "wanes", lx: 500, ly: 127, anchor: "start" },
    { k: "wane", d: "M492,220 V244 H58 V154", label: "wanes to a lower stratum", lx: 396, ly: 238 },
    { k: "vacc", d: "M544,53 H642", label: "next dose", lx: 593, ly: 44 },
    { k: "vacc", d: "M544,180 C594,180 596,70 642,66" },
    { k: "wane", d: "M696,80 V164", label: "", lx: 0, ly: 0 },
  ],
};

export const vaccinationTall = {
  id: "dg-vac-t", w: 380, h: 548, title: VAC_TITLE, desc: VAC_DESC,
  nodes: vacNodes({ U: { x: 112, y: 14, w: 140 }, D1s: { x: 20, y: 140 }, D1l: { x: 200, y: 140 }, D2s: { x: 20, y: 300 }, D2l: { x: 200, y: 300 }, D3s: { x: 20, y: 460 }, D3l: { x: 200, y: 460 } }, 128, 54),
  edges: [
    { k: "vacc", d: "M150,68 C150,104 84,100 84,138", label: "vaccination", lx: 100, ly: 100, anchor: "end" },
    { k: "wane", d: "M148,167 H198", label: "wanes", lx: 173, ly: 160 },
    { k: "wane", d: "M300,140 C300,96 286,41 254,41", label: "wanes", lx: 306, ly: 100, anchor: "start" },
    { k: "vacc", d: "M84,194 V298", label: "next dose", lx: 76, ly: 246, rot: -90 },
    { k: "vacc", d: "M264,194 C264,250 110,244 100,298" },
    { k: "wane", d: "M148,327 H198", label: "wanes", lx: 173, ly: 320 },
    { k: "wane", d: "M328,327 H352 V24 H254", label: "wanes to a lower stratum", lx: 360, ly: 176, rot: 90 },
    { k: "vacc", d: "M84,354 V458", label: "next dose", lx: 76, ly: 406, rot: -90 },
    { k: "vacc", d: "M264,354 C264,410 110,404 100,458" },
    { k: "wane", d: "M148,487 H198" },
  ],
};
