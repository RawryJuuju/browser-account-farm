// Launch a profile in the requested display mode and wait for CDP.
//
//   node launch.mjs --profile="Profile 2" --port=9330 --mode=headed|offscreen|headless [--kill]
//
// headed     normal window, watchable, a human can take over
// offscreen  normal window off-screen: same fingerprint, nothing visible
// headless   --headless=new: cheapest, but bot protection can tell (measured: Cloudflare challenged it)
//
// Prints one JSON line: {ok, mode, profile, port, browser, ws}

import { launch } from "./browser.mjs";

const arg = (name, def) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split("=").slice(1).join("=") : def;
};

const profile = arg("profile", "Default");
const port = Number(arg("port", "9330"));
const mode = arg("mode", "headed");
const kill = process.argv.includes("--kill");

try {
  const r = await launch({ profile, port, mode, kill });
  console.log(JSON.stringify({ ok: true, mode, profile, port, browser: r.browser, ws: r.ws }));
} catch (e) {
  console.error(JSON.stringify({ ok: false, mode, profile, port, error: String(e.message || e) }));
  process.exit(2);
}
