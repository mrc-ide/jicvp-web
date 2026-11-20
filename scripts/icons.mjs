// Icons: the CoreUI free icon set DAEDALUS uses (@coreui/icons, CC BY 4.0; credited on the methods page), as inline
// SVG with CoreUI's .icon classes, which is what DAEDALUS's <CIcon> renders.
//
// In HTML (pages and partials), scripts/build.mjs replaces
//     <!--icon:cilChartLine-->                 ->  <svg class="icon" ...>
//     <!--icon:cilChartLine icon-lg nav-icon-->  ->  <svg class="icon icon-lg nav-icon" ...>
// In JavaScript-generated markup, use icon() from src/icons.js (same output; it bundles only the icons it lists).
// Sizes: default 1rem; icon-sm, icon-lg (1.25rem), icon-xl (1.5rem), icon-xxl. Colour: currentColor.
// "help" is this site's own small circled question mark, used for the help tooltip trigger.
import * as set from "@coreui/icons";

export const HELP = ["16 16", "<circle cx='8' cy='8' r='7.2' fill='none' stroke='currentColor' stroke-width='1.3'/><path d='M6 6.3a2 2 0 1 1 3.1 1.7c-.7.4-1.1.8-1.1 1.5v.2' fill='none' stroke='currentColor' stroke-width='1.3' stroke-linecap='round'/><circle cx='8' cy='11.9' r='.85' fill='currentColor'/>"];

export function svg(def, cls = "") {
  const [box, body] = def;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box}" class="icon${cls ? ` ${cls}` : ""}" role="img" aria-hidden="true" focusable="false">${body}</svg>`;
}

export function icon(name, cls = "") {
  const def = name === "help" ? HELP : set[name];
  if (!Array.isArray(def) || def.length !== 2) throw new Error(`icons: no CoreUI icon called ${name}`);
  return svg(def, cls);
}
