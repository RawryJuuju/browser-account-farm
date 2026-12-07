// Enumerate the identities a browser profile holds, using any app's "Continue with Google".
// The Google account chooser lists every signed-in account â€” that is the ground truth,
// unlike scanning apps one by one.
//
// Usage:
//   node accounts.mjs <port> <signInUrl> <providerButtonText>
//
// Example (any app with a Google button works as the probe):
//   node accounts.mjs 9330 https://<app-host>/sign_in Google
//
// Output: JSON {"accounts":[{"index":0,"email":"..."}, ...]}
// index is the order Google lists them, which matches mail.u/<index> for Gmail tabs.

import { connect, pick, wipeOrigin, wipeCookiesByDomain } from "./cdp.mjs";

const [portArg, signInUrl, buttonText = "Google"] = process.argv.slice(2);
const port = Number(portArg);
if (!port || !signInUrl) {
  console.error("usage: node accounts.mjs <port> <signInUrl> <providerButtonText>");
  process.exit(1);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const c = await connect(port);
const tab = await pick(c.send, { preferUrl: new URL(signInUrl).host });
await c.send("Network.enable", {}, tab.sessionId).catch(() => {});

// Drop the probe app's own session so it shows the sign-in page with the provider buttons.
await wipeOrigin(c.send, `https://${new URL(signInUrl).hostname}`, tab.sessionId);
await wipeCookiesByDomain(c.send, new URL(signInUrl).hostname.replace(/^www\./, ""), tab.sessionId);
await tab.goto(signInUrl, 4000);

let clicked = "no";
for (let i = 0; i < 15; i++) {
  clicked = await tab.ev(`(() => {
    const want = ${JSON.stringify(String(buttonText))}.toLowerCase();
    const nodes = [...document.querySelectorAll("a,button,div[role=button]")];
    const b = nodes.find((x) => (x.innerText || "").trim().toLowerCase() === want)
           || nodes.find((x) => (x.innerText || "").toLowerCase().includes(want) && (x.innerText || "").length < 40);
    if (!b) return "no";
    b.click(); return "ok";
  })()`);
  if (clicked === "ok") break;
  await sleep(1200);
}

if (clicked !== "ok") {
  console.log(JSON.stringify({ error: "provider button not found", page: await tab.text() }));
  c.close();
  process.exit(2);
}

for (let i = 0; i < 30; i++) {
  const u = await tab.url();
  if (typeof u === "string" && u.includes("accounts.google.com")) break;
  await sleep(1000);
}
await sleep(3500);

const raw = await tab.ev(`JSON.stringify([...document.querySelectorAll("[data-identifier]")].map((n) => n.getAttribute("data-identifier")))`);
let ids = [];
try { ids = JSON.parse(raw); } catch {}
if (!ids.length) {
  console.log(JSON.stringify({ error: "no chooser accounts", url: await tab.url(), page: await tab.text() }));
} else {
  console.log(JSON.stringify({ accounts: ids.map((email, index) => ({ index, email })) }, null, 1));
}
c.close();

