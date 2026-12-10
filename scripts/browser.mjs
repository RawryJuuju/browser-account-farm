// Browser process control shared by the CLIs: find the binary, launch a profile
// in a display mode, and wait until the CDP endpoint answers.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

export function findBrowser() {
  const candidates = [
    `${process.env.ProgramFiles}\\BraveSoftware\\Brave-Browser\\Application\\brave.exe`,
    `${process.env["ProgramFiles(x86)"]}\\BraveSoftware\\Brave-Browser\\Application\\brave.exe`,
    `${process.env.LOCALAPPDATA}\\BraveSoftware\\Brave-Browser\\Application\\brave.exe`,
    `${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env["ProgramFiles(x86)"]}\\Microsoft\\Edge\\Application\\msedge.exe`,
  ];
  return candidates.find((p) => p && existsSync(p)) || null;
}

export async function killBrowsers(exe) {
  const image = exe.split("\\").pop();
  await new Promise((res) => {
    const k = spawn("taskkill", ["/F", "/IM", image], { stdio: "ignore" });
    k.on("exit", res);
    k.on("error", res);
  });
  await new Promise((r) => setTimeout(r, 2500));
}

export async function shutdown(port, waitMs = 2500) {
  // Ask the browser to close itself. A clean exit means no "restore tabs?" replay on the
  // next launch -- force-killing is what makes every subsequent run drag the operator's
  // whole browsing session back up.
  try {
    const ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const ws = new WebSocket(ver.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("ws")); });
    ws.send(JSON.stringify({ id: 1, method: "Browser.close" }));
    await new Promise((r) => setTimeout(r, waitMs));
    try { ws.close(); } catch {}
    return true;
  } catch {
    return false;
  }
}

export async function launch({ profile = "Default", port = 9330, mode = "headed", kill = false } = {}) {
  const exe = findBrowser();
  if (!exe) throw new Error("no chromium-family browser found");
  if (kill) await killBrowsers(exe);

  // profile must arrive as ONE argv token: spawn passes arrays verbatim, so no quotes here.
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
      return { exe, browser: v.Browser, ws: v.webSocketDebuggerUrl };
    } catch {}
  }
  throw new Error("cdp endpoint never came up (singleton lock or blocked flag)");
}
