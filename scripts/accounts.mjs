// Enumerate the identities a browser profile holds, using any app's "Continue with Google".
// The chooser lists every signed-in account -- that is the ground truth, not a per-app scan.
//
// CLI:
//   node accounts.mjs <port> <signInUrl> <providerButtonText>
//   node accounts.mjs 9330 https://<app-host>/sign_in Google
//
// Output: {"accounts":[{"index":0,"email":"..."}, ...]}
// index matches mail.u/<index> for Gmail tabs in that profile.

import { connect, pick, wipeOrigin, wipeCookiesByDomain } from "./cdp.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function enumerateAccounts(port, { signInUrl, buttonText = "Google" } = {}) {
  if (!signInUrl) throw new Error("signInUrl is required");
  const c = await connect(port);
  let tab;
  try {
    tab = await pick(c.send, { preferUrl: new URL(signInUrl).host });
    await c.send("Network.enable", {}, tab.sessionId).catch(() => {});

    // Drop only the probe app's session, so its sign-in page (and the Google button) shows.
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
    if (clicked !== "ok") return { error: "provider button not found", page: await tab.text() };

    for (let i = 0; i < 30; i++) {
      const u = await tab.url();
      if (typeof u === "string" && u.includes("accounts.google.com")) break;
      await sleep(1000);
    }
    await sleep(3500);

    const raw = await tab.ev(`JSON.stringify([...document.querySelectorAll("[data-identifier]")].map((n) => n.getAttribute("data-identifier")))`);
    let ids = [];
    try { ids = JSON.parse(raw); } catch {}
    if (!ids.length) return { error: "no chooser accounts", url: await tab.url(), page: await tab.text() };
    return { accounts: ids.map((email, index) => ({ index, email })) };
  } finally {
    if (tab?.created) await tab.close().catch(() => {});
    c.close();
  }
}

const isMain = process.argv[1] && import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`;
if (isMain) {
  const [portArg, signInUrl, buttonText = "Google"] = process.argv.slice(2);
  if (!Number(portArg) || !signInUrl) {
    console.error("usage: node accounts.mjs <port> <signInUrl> <providerButtonText>");
    process.exit(1);
  }
  try {
    const r = await enumerateAccounts(Number(portArg), { signInUrl, buttonText });
    console.log(JSON.stringify(r, null, 1));
    process.exit(r.error ? 2 : 0);
  } catch (e) {
    console.log(JSON.stringify({ error: String(e.message || e) }));
    process.exit(3);
  }
}
