// Inventory every profile in one pass: launch each off-screen, enumerate identities, close it.
//
//   node scan-all.mjs --probe=https://<app-host>/sign_in [--button=Google]
//                     [--profiles="Profile 1,Profile 2"] [--mode=offscreen]
//                     [--port=9350] [--out=accounts.json] [--timeout=120]
//
// Defaults to every profile in the browser's Local State. One browser at a time
// (a user-data-dir holds a singleton lock), so this is sequential by design.
// Each profile gets a hard timeout: a wedged instance is skipped, not waited on.

import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { launch, shutdown, killBrowsers, findBrowser } from "./browser.mjs";
import { enumerateAccounts } from "./accounts.mjs";

const arg = (name, def) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split("=").slice(1).join("=") : def;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (p, ms, label) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${label} timed out after ${ms}ms`)), ms))]);

const probe = arg("probe");
if (!probe) {
  console.error("usage: node scan-all.mjs --probe=https://<app-host>/sign_in [--button=Google] [--profiles=...]");
  process.exit(1);
}
const button = arg("button", "Google");
const mode = arg("mode", "offscreen");
const port = Number(arg("port", "9350"));
const timeout = Number(arg("timeout", "120")) * 1000;
const outPath = arg("out", "");
const wanted = arg("profiles", "").split(",").map((s) => s.trim()).filter(Boolean);

const exe = findBrowser();
if (!exe) {
  console.error(JSON.stringify({ error: "no chromium-family browser found" }));
  process.exit(1);
}
const statePath = `${process.env.LOCALAPPDATA}\\BraveSoftware\\Brave-Browser\\User Data\\Local State`;
const all = existsSync(statePath)
  ? Object.entries(JSON.parse(readFileSync(statePath, "utf8"))?.profile?.info_cache || {}).map(([dir, info]) => ({ dir, name: info?.name ?? null }))
  : [];
const targets = wanted.length ? all.filter((p) => wanted.includes(p.dir) || wanted.includes(p.name || "")) : all;
if (!targets.length) {
  console.error(JSON.stringify({ error: "no matching profiles", known: all.map((p) => p.dir) }));
  process.exit(2);
}

const results = [];
for (const p of targets) {
  process.stderr.write(`scanning ${p.dir}${p.name ? ` (${p.name})` : ""} ... `);
  const t0 = Date.now();
  try {
    await withTimeout(launch({ profile: p.dir, port, mode, kill: true }), 45000, "launch");
    const r = await withTimeout(enumerateAccounts(port, { signInUrl: probe, buttonText: button }), timeout, "enumerate");
    results.push({ profile: p.dir, name: p.name, ms: Date.now() - t0, ...r });
    process.stderr.write(r.error ? `error: ${r.error}\n` : `${r.accounts.length} accounts in ${Date.now() - t0}ms\n`);
  } catch (e) {
    results.push({ profile: p.dir, name: p.name, ms: Date.now() - t0, error: String(e.message || e) });
    process.stderr.write(`failed: ${e.message || e}\n`);
  }
  const clean = await shutdown(port);
  if (!clean) await killBrowsers(exe);
  await sleep(600);
}
await killBrowsers(exe);

const payload = { probe, mode, scannedAt: new Date().toISOString(), results };
if (outPath) writeFileSync(outPath, JSON.stringify(payload, null, 1));
console.log(JSON.stringify(payload, null, 1));
process.exit(0);
