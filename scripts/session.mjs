// Run authenticated calls from inside the page, so cookies, CSRF and bearer tokens come along
// automatically instead of being re-plumbed per task.
//
//   node session.mjs <port> token [keyPattern]        # read a bearer token out of localStorage
//   node session.mjs <port> api <METHOD> <url> [--body=file.json] [--org=<tenantId>] [--header=K:V]
//   node session.mjs <port> eval "<js>"
//
// `api` prints "STATUS <body>". Relative paths resolve against the tab's origin.

import { readFileSync } from "node:fs";
import { connect, pick } from "./cdp.mjs";

const [portArg, cmd, ...rest] = process.argv.slice(2);
const port = Number(portArg);
if (!port || !cmd) {
  console.error("usage: session.mjs <port> token|api|eval ...");
  process.exit(1);
}

const opt = (name, def = "") => {
  const hit = rest.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split("=").slice(1).join("=") : def;
};
const opts = (name) => rest.filter((a) => a.startsWith(`--${name}=`)).map((a) => a.split("=").slice(1).join("="));

const c = await connect(port);
try {
  const tab = await pick(c.send, { preferUrl: opt("match") || undefined });

  if (cmd === "token") {
    const pattern = rest.find((a) => !a.startsWith("--")) || "auth-token";
    const token = await tab.ev(`(() => {
      const pat = ${JSON.stringify(pattern)};
      for (const k of Object.keys(localStorage)) {
        if (!k.includes(pat)) continue;
        const raw = localStorage.getItem(k);
        try { const v = JSON.parse(raw); if (v && v.access_token) return v.access_token; } catch {}
        if (raw && raw.length > 20 && !raw.startsWith("{")) return raw;
      }
      return null;
    })()`);
    console.log(token === null ? "null" : String(token));
  } else if (cmd === "eval") {
    console.log(await tab.ev(rest.filter((a) => !a.startsWith("--")).join(" ")));
  } else if (cmd === "api") {
    const [method, url] = rest.filter((a) => !a.startsWith("--"));
    if (!method || !url) throw new Error("api needs <METHOD> <url>");
    const bodyFile = opt("body");
    const body = bodyFile ? JSON.parse(readFileSync(bodyFile, "utf8")) : null;
    const org = opt("org");
    const extra = opts("header");
    const token = opt("token") || await tab.ev(`(() => {
      for (const k of Object.keys(localStorage)) {
        if (!k.includes("auth-token")) continue;
        try { const v = JSON.parse(localStorage.getItem(k)); if (v && v.access_token) return v.access_token; } catch {}
      }
      return null;
    })()`);

    const headers = {};
    if (body) headers["content-type"] = "application/json";
    if (token) headers.authorization = `Bearer ${token}`;
    if (org) headers["replicas-org-id"] = org;
    for (const h of extra) {
      const i = h.indexOf(":");
      if (i > 0) headers[h.slice(0, i)] = h.slice(i + 1);
    }

    // A page-context fetch only works from the target's own origin; hop there first.
    const current = String(await tab.url());
    let absolute = url;
    try {
      const u = new URL(url, current);
      absolute = u.toString();
      if (!current.startsWith(u.origin)) {
        await tab.goto(`${u.origin}/`, 1500);
        // A fetch fired mid-navigation fails with "Failed to fetch"; wait for the document.
        for (let i = 0; i < 20; i++) {
          if ((await tab.ev("document.readyState")) === "complete") break;
          await new Promise((r) => setTimeout(r, 500));
        }
      }
    } catch {}

    const res = await tab.ev(`(async () => {
      const r = await fetch(${JSON.stringify(absolute)}, {
        method: ${JSON.stringify(method)},
        credentials: "include",
        headers: ${JSON.stringify(headers)},
        ${body ? `body: ${JSON.stringify(JSON.stringify(body))},` : ""}
      });
      const t = await r.text();
      return r.status + " " + t;
    })()`);
    console.log(res);
  } else {
    console.error("unknown command: " + cmd);
    process.exit(1);
  }
} finally {
  c.close();
}
