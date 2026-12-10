// List browser profiles with their display names and account count hints.
//
//   node profiles.mjs            # brave, then chrome, then edge
//   node profiles.mjs chrome
//
// Reads "<User Data>/Local State" -> profile.info_cache, which is where Chromium keeps
// the human-readable profile name next to the directory name.

import { readFileSync, existsSync } from "node:fs";

const which = (process.argv[2] || "brave").toLowerCase();

const roots = {
  brave: `${process.env.LOCALAPPDATA}\\BraveSoftware\\Brave-Browser\\User Data`,
  chrome: `${process.env.LOCALAPPDATA}\\Google\\Chrome\\User Data`,
  edge: `${process.env.LOCALAPPDATA}\\Microsoft\\Edge\\User Data`,
};
const root = roots[which];
if (!root || !existsSync(root)) {
  console.error(JSON.stringify({ error: `no user-data dir for ${which}`, looked: root }));
  process.exit(1);
}

const statePath = `${root}\\Local State`;
if (!existsSync(statePath)) {
  console.error(JSON.stringify({ error: "Local State missing", path: statePath }));
  process.exit(1);
}
const state = JSON.parse(readFileSync(statePath, "utf8"));
const cache = state?.profile?.info_cache || {};

const profiles = Object.entries(cache)
  .map(([dir, info]) => ({ dir, name: info?.name ?? null, gaia: info?.gaia_name ?? null }))
  .sort((a, b) => a.dir.localeCompare(b.dir));

console.log(JSON.stringify({ browser: which, userData: root, profiles }, null, 1));
