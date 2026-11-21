// Hero map: inline the build-time world map (assets/story/worldmap.svg, from scripts/worldmap.mjs) so its colours come
// from the design tokens and follow the theme, and turn each JICVP setting into a link to its country brief with a
// small hover label. Same-origin fetch only; if it fails, the <img> fallback in the page stays.
import { BASE, esc } from "../common.js";

const NS = "http://www.w3.org/2000/svg";

export async function setupHeroMap(root, { focusIso, focusLabel, briefHref }) {
  if (!root) return;
  let svgText;
  try {
    const r = await fetch(`${BASE}${root.dataset.map ?? "assets/story/worldmap.svg"}`); // data-map="assets/story/globe.svg" shows the globe instead
    if (!r.ok) return;
    svgText = await r.text();
  } catch { return; }
  const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
  const svg = doc.documentElement;
  if (svg.nodeName !== "svg") return;
  // strip the stand-alone fallback colours: story.css colours the inline map from tokens
  svg.querySelectorAll("[fill],[stroke]").forEach((e) => {
    if (e.closest(".wm-focus") || e.matches(".wm-land, .wm-borders, .wm-grat, .wm-markers circle, .wm-focus")) {
      e.removeAttribute("fill"); e.removeAttribute("stroke"); e.removeAttribute("stroke-opacity");
    }
  });
  svg.removeAttribute("role");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const slot = root.querySelector(".st-map-svg");
  slot.replaceChildren(document.importNode(svg, true));
  const live = slot.querySelector("svg");

  // focus ring for the setting the story follows; its label is HTML so it stays legible at any map size
  const fp = live.querySelector(`.wm-focus path[data-iso="${focusIso}"]`);
  if (fp) {
    const cx = +fp.dataset.cx, cy = +fp.dataset.cy;
    const [, , vw, vh] = live.getAttribute("viewBox").split(/\s+/).map(Number);
    const g = document.createElementNS(NS, "g");
    g.setAttribute("class", "wm-callout");
    g.innerHTML = `<circle class="wm-ring" cx="${cx}" cy="${cy}" r="11"/><circle class="wm-ring wm-ring-2" cx="${cx}" cy="${cy}" r="19"/>`;
    live.appendChild(g);
    const lab = document.createElement("div");
    lab.className = "st-map-callout";
    lab.setAttribute("aria-hidden", "true");
    lab.style.left = `${(100 * cx) / vw}%`;
    lab.style.top = `${(100 * cy) / vh}%`;
    lab.innerHTML = `<strong>${esc(focusLabel[0])}</strong><span>${esc(focusLabel[1])}</span>`;
    slot.appendChild(lab);
  }

  // hover label; each setting links to its brief
  const label = root.querySelector(".st-map-label");
  const show = (iso, name, ev) => {
    if (!label) return;
    label.innerHTML = `<strong>${esc(name)}</strong><span>Open the country brief</span>`;
    label.hidden = false;
    const box = root.getBoundingClientRect();
    const lr = label.getBoundingClientRect();
    label.style.left = `${Math.min(box.width - lr.width - 8, Math.max(8, ev.clientX - box.left + 14))}px`;
    label.style.top = `${Math.max(8, ev.clientY - box.top - lr.height - 10)}px`;
  };
  live.querySelectorAll(".wm-focus path, .wm-markers circle").forEach((p) => {
    const iso = p.dataset.iso;
    const name = live.querySelector(`.wm-focus path[data-iso="${iso}"] title`)?.textContent ?? iso;
    p.querySelector("title")?.remove();
    p.addEventListener("pointermove", (ev) => { show(iso, name, ev); live.querySelectorAll(`[data-iso="${iso}"]`).forEach((e) => e.classList.add("is-hover")); });
    p.addEventListener("pointerleave", () => { if (label) label.hidden = true; live.querySelectorAll(".is-hover").forEach((e) => e.classList.remove("is-hover")); });
    p.addEventListener("click", () => { location.href = briefHref(iso); });
  });
  root.classList.add("is-live");
}
