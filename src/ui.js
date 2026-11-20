// Markup helpers for controls generated in JavaScript, so they come out as the CoreUI / DAEDALUS components the
// stylesheet expects (see src/css/README.md).
import { esc } from "./common.js";

/** Segmented control (DAEDALUS ParameterRadio): radio inputs as a CoreUI button group. Put the result inside
 *  <div class="btn-group" role="group" aria-labelledby="...">. `options` is [[value, label], ...] or [value, ...];
 *  listen for "change" on the group and read e.target.value, as with any radio group.
 *    el.innerHTML = segmented("ex-y", [1, 2, 3, 4, 5], { checked: 5 }) */
export function segmented(name, options, { checked, variant = "outline-primary" } = {}) {
  return options.map((o) => {
    const [value, label] = Array.isArray(o) ? o : [o, o];
    const id = `${name}-${String(value).replace(/[^\w-]/g, "_")}`;
    return `<input type="radio" class="btn-check" name="${esc(name)}" id="${esc(id)}" value="${esc(value)}" autocomplete="off"${String(value) === String(checked) ? " checked" : ""}>`
      + `<label class="btn btn-${variant}" for="${esc(id)}">${esc(label)}</label>`;
  }).join("");
}
