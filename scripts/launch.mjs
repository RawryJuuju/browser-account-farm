// Launch the browser for a profile in one of three display modes, then wait for CDP.
//
//   node launch.mjs --profile="Profile 2" --port=9330 --mode=headed|offscreen|headless [--kill]
//
// Modes:
//   headed     normal window, watchable, a human can take over
//   offscreen  normal window positioned off-screen: same rendering/fingerprint as headed,
//              but nothing visible on the desktop (best default for unattended runs)
//   headless   --headless=new, no window at all; lightest, but sites see a different
//              GPU/WebGL fingerprint and no human can intervene
//
// Prints the devtools websocket URL. Exits non-zero if the endpoint never comes up
// (usually means another instance already holds the user-data-dir singleton lock).

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const arg = (name, def) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split("=").slice(1).join("=") : def;
};

const profile = arg("profile", "Default");
const port = Number(arg("port", "9330"));
const mode = arg("mode", "headed");
const killFirst = process.argv.includes("--kill");

const candidates = [
  `${process.env.ProgramFiles}\\BraveSoftware\\Brave-Browser\\Application\\brave.exe`,
  `${process.env["ProgramFiles(x86)"]}\\BraveSoftware\\Brave-Browser\\Application\\brave.exe`,
  `${process.env.LOCALAPPDATA}\\BraveSoftware\\Brave-Browser\\Application\\brave.exe`,
  `${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
  `${process.env["ProgramFiles(x86)"]}\\Microsoft\\Edge\\Application\\msedge.exe`,
];
const exe = candidates.find((p) => p && existsSync(p));
if (!exe) {
  console.error("no chromium-family browser found in the usual install paths");
  process.exit(1);
}

if (killFirst) {
  await new Promise((res) => {
    const k = spawn("taskkill", ["/F", "/IM", exe.split("\\").pop()], { stdio: "ignore" });
    k.on("exit", res);
    k.on("error", res);
  });
  await new Promise((r) => setTimeout(r, 3000));
}

// The profile argument MUST be one token; a bare `Profile 2` would split into a URL "2".
const args = [
  `--remote-debugging-port=${port}`,
  `--profile-directory=${profile}`,
  "--hide-crash-restore-bubble",
  "--no-first-run",
  "--no-default-browser-check",
];
if (mode === "headless") args.push("--headless=new", "--disable-gpu");
if (mode === "offscreen") args.push("--window-position=-32000,-32000", "--window-size=1280,900");
args.push("about:blank");

const child = spawn(exe, args, { detached: true, stdio: "ignore" });
child.unref();

for (let i = 0; i < 40; i++) {
  await new Promise((r) => setTimeout(r, 700));
  try {
    const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    console.log(JSON.stringify({ ok: true, mode, profile, port, browser: v.Browser, ws: v.webSocketDebuggerUrl }));
    process.exit(0);
  } catch {}
}
console.error(JSON.stringify({ ok: false, mode, profile, port, error: "cdp endpoint never came up (singleton lock or blocked flag)" }));
process.exit(2);

