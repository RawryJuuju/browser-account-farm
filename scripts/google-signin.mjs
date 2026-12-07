// Sign in to an app with a specific Google identity and report which state the flow reached.
// The three states matter: chooser (pick), consent (click), password (hand off to a human).
//
// Usage:
//   node google-signin.mjs <port> <startUrl> <providerButtonText> <email>
//
// Output: {"state":"done"|"consent"|"password"|"chooser","url":"...","page":"..."}

import { connect, pick } from "./cdp.mjs";

const [portArg, startUrl, buttonText, email] = process.argv.slice(2);
const port = Number(portArg);
if (!port || !startUrl || !email) {
  console.error("usage: node google-signin.mjs <port> <startUrl> <providerButtonText> <email>");
  process.exit(1);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const c = await connect(port);
const tab = await pick(c.send, { preferUrl: new URL(startUrl).host });
await tab.goto(startUrl, 4500);

const clickProvider = async () =>
  tab.ev(`(() => {
    const want = ${JSON.stringify(String(buttonText))}.toLowerCase();
    const nodes = [...document.querySelectorAll("a,button,div[role=button]")];
    const b = nodes.find((x) => (x.innerText || "").trim().toLowerCase() === want)
           || nodes.find((x) => (x.innerText || "").toLowerCase().includes(want) && (x.innerText || "").length < 40);
    if (!b) return "no";
    b.click(); return "ok";
  })()`);

let clicked = "no";
for (let i = 0; i < 15; i++) {
  clicked = await clickProvider();
  if (clicked === "ok") break;
  await sleep(1200);
}
if (clicked !== "ok") {
  console.log(JSON.stringify({ state: "chooser", error: "provider button not found", url: await tab.url(), page: await tab.text() }));
  c.close();
  process.exit(2);
}

for (let i = 0; i < 30; i++) {
  const u = await tab.url();
  if (typeof u === "string" && u.includes("accounts.google.com")) break;
  await sleep(1000);
}
await sleep(3000);

const picked = await tab.ev(`(() => {
  const want = ${JSON.stringify(email)}.toLowerCase();
  const nodes = [...document.querySelectorAll("[data-identifier],[data-email]")];
  const hit = nodes.find((n) => (n.getAttribute("data-identifier") || n.getAttribute("data-email") || "").toLowerCase() === want)
           || nodes.find((n) => (n.getAttribute("data-identifier") || n.getAttribute("data-email") || "").toLowerCase().includes(want));
  if (!hit) return "not found";
  hit.click(); return "ok";
})()`);
if (picked !== "ok") {
  console.log(JSON.stringify({ state: "chooser", error: "account not in chooser", url: await tab.url() }));
  c.close();
  process.exit(3);
}

// Consent screen may or may not appear; the password challenge must never be bypassed.
let state = "consent";
for (let i = 0; i < 25; i++) {
  await sleep(1500);
  const u = String(await tab.url());
  if (!u.includes("accounts.google.com")) { state = "done"; break; }
  if (u.includes("challenge/pwd") || u.includes("challenge/ipp")) { state = "password"; break; }
  const consent = await tab.ev(`(() => {
    const b = [...document.querySelectorAll("button,div[role=button]")].find((x) => /^(Continue|Lanjutkan|Allow|Izinkan)$/i.test((x.innerText || "").trim()));
    if (!b) return "none";
    b.click(); return "clicked";
  })()`);
  if (consent === "clicked") state = "consent";
}

await sleep(2500);
console.log(JSON.stringify({ state, url: await tab.url(), page: await tab.text() }));
c.close();
