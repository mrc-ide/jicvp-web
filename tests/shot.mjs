// Screenshot a page (for development): node tests/shot.mjs <url> <out.png> [--width 1280] [--height 860] [--mobile]
//   [--dark] [--full] [--scroll <css selector>] [--wait <js expression>] [--delay ms] [--eval <js run before the shot>]
// Prints any page problems (exceptions, console errors, failed or third-party requests).
import { launch, sleep } from "./lib/cdp.mjs";
const [url, out, ...rest] = process.argv.slice(2);
const opt = (k, d) => (rest.includes(k) ? rest[rest.indexOf(k) + 1] : d);
const flag = (k) => rest.includes(k);
const b = await launch();
try {
  const mobile = flag("--mobile");
  const p = await b.page({ width: +opt("--width", mobile ? 390 : 1280), height: +opt("--height", mobile ? 844 : 860), mobile });
  await p.goto(url);
  if (flag("--dark")) await p.theme("dark");
  await p.waitFor("document.readyState === 'complete'", 15000);
  const w = opt("--wait", null);
  if (w && (await p.waitFor(w, 90000)) < 0) console.error(`timed out waiting for ${w}`);
  const sel = opt("--scroll", null);
  if (sel) await p.evaluate(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({block: 'center'})`);
  const ev = opt("--eval", null);
  if (ev) await p.evaluate(ev);
  await sleep(+opt("--delay", 1200));
  await p.shot(out, { full: flag("--full") });
  console.log(p.problems.length ? `problems:\n  ${p.problems.join("\n  ")}` : "no page problems");
} finally {
  await b.close();
}
