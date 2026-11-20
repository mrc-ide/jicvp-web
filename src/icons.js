// Icons for markup generated in JavaScript: the CoreUI free icons DAEDALUS uses (@coreui/icons, CC BY 4.0), as inline
// SVG with CoreUI's .icon classes. Static HTML uses the build-time include instead: <!--icon:cilName classes-->
// (scripts/icons.mjs). Only the icons imported here end up in the bundle: add to the list to use another.
//   icon("cilPencil")                -> <svg class="icon" ...>
//   icon("cilGlobeAlt", "icon-lg text-muted")
import { cilArrowRight, cilBalanceScale, cilBug, cilCalendar, cilGlobeAlt, cilMedicalCross, cilPencil, cilShieldAlt, cilUserPlus } from "@coreui/icons";

const SET = { cilArrowRight, cilBalanceScale, cilBug, cilCalendar, cilGlobeAlt, cilMedicalCross, cilPencil, cilShieldAlt, cilUserPlus };

export function icon(name, cls = "") {
  const def = SET[name];
  if (!def) throw new Error(`icons: ${name} is not in src/icons.js`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${def[0]}" class="icon${cls ? ` ${cls}` : ""}" role="img" aria-hidden="true" focusable="false">${def[1]}</svg>`;
}
