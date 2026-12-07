// Core CDP helper + CLI. Reuses an existing tab instead of opening about:blank.
//
// CLI:
//   node cdp.mjs <port> tabs
//   node cdp.mjs <port> goto <url> [settleMs]
//   node cdp.mjs <port> eval "<js>"
//   node cdp.mjs <port> wipe <origin> [origin ...]
//
// Module:
//   const c = await connect(9330);
//   const tab = await pick(c.send, { preferUrl: "app.example.com" });
//   await tab.goto("https://app.example.com/");
//   await tab.eval("document.title");

export async function connect(port) {
  const ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  const pending = new Map();
  let id = 0;
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("cdp connect failed")); });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result);
    }
  };
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const mid = ++id; pending.set(mid, { res, rej });
    ws.send(JSON.stringify({ id: mid, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  return { send, ws, close: () => ws.close() };
}

export async function pick(send, { preferUrl, browserContextId } = {}) {
  const { targetInfos } = await send("Target.getTargets");
  let pages = targetInfos.filter((t) => t.type === "page");
  if (browserContextId) pages = pages.filter((t) => t.browserContextId === browserContextId);

  let target = preferUrl ? pages.find((p) => p.url.includes(preferUrl)) : null;
  const createdNew = !target && pages.length === 0;
  if (!target) target = pages[0];

  let targetId = target?.targetId;
  if (!targetId) {
    const t = await send("Target.createTarget", {
      url: preferUrl ? `https://${preferUrl.replace(/^https?:\/\//, "")}/` : "https://www.google.com/",
      ...(browserContextId ? { browserContextId } : {}),
    });
    targetId = t.targetId;
  }

  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Page.enable", {}, sessionId).catch(() => {});

  const ev = async (expression, timeoutMs = 25000) => {
    const p = send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId)
      .catch((e) => ({ error: e }));
    const r = await Promise.race([p, new Promise((res) => setTimeout(() => res({ timeout: true }), timeoutMs))]);
    if (r.timeout) return "TIMEOUT";
    if (r.error) return "NAVERR";
    if (r.exceptionDetails) return "EXC:" + (r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };

  return {
    targetId,
    sessionId,
    createdNew,
    ev,
    url: () => ev("location.href"),
    text: () => ev("(document.body?.innerText||'').replace(/\\n+/g,' | ').slice(0,600)"),
    goto: async (url, settleMs = 3000) => {
      await send("Page.navigate", { url }, sessionId).catch(() => {});
      for (let i = 0; i < 30; i++) {
        const u = await ev("location.href");
        if (typeof u === "string" && u.startsWith("http")) break;
        await new Promise((r) => setTimeout(r, 400));
      }
      await new Promise((r) => setTimeout(r, settleMs));
      return ev("location.href");
    },
    close: () => send("Target.closeTarget", { targetId }),
  };
}

export async function wipeOrigin(send, origin, sessionId) {
  await send("Storage.clearDataForOrigin", {
    origin,
    storageTypes: "cookies,local_storage,session_storage,indexed_db",
  }, sessionId).catch(() => {});
}

// Kill cookies whose domain contains the given fragment, leaving every other session alive.
export async function wipeCookiesByDomain(send, fragment, sessionId) {
  const all = await send("Network.getAllCookies", {}, sessionId).catch(() => ({ cookies: [] }));
  let n = 0;
  for (const c of all.cookies || []) {
    if (String(c.domain).includes(fragment)) {
      await send("Network.deleteCookies", { name: c.name, domain: c.domain, path: c.path }, sessionId).catch(() => {});
      n++;
    }
  }
  return n;
}

const isMain = import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`;
if (isMain) {
  const [portArg, cmd, ...rest] = process.argv.slice(2);
  const port = Number(portArg);
  const c = await connect(port);

  if (cmd === "tabs") {
    const { targetInfos } = await c.send("Target.getTargets");
    for (const t of targetInfos.filter((x) => x.type === "page")) {
      console.log(`${t.browserContextId?.slice(0, 8) || "default"}  ${t.url.slice(0, 90)}`);
    }
  } else if (cmd === "goto") {
    const tab = await pick(c.send, { preferUrl: new URL(rest[0]).host });
    console.log(await tab.goto(rest[0], Number(rest[1] || 3000)));
  } else if (cmd === "eval") {
    const tab = await pick(c.send);
    console.log(await tab.eval(rest.join(" ")));
  } else if (cmd === "wipe") {
    const tab = await pick(c.send);
    await c.send("Network.enable", {}, tab.sessionId).catch(() => {});
    for (const origin of rest) {
      await wipeOrigin(c.send, origin, tab.sessionId);
      const killed = await wipeCookiesByDomain(c.send, new URL(origin).hostname.replace(/^www\./, ""), tab.sessionId);
      console.log(`wiped ${origin} (+${killed} cookies)`);
    }
  } else if (cmd === "close") {
    // Close scratch/leftover tabs by URL fragment. Use "blank" for about:blank.
    const fragments = rest.length ? rest : ["blank"];
    const { targetInfos } = await c.send("Target.getTargets");
    for (const t of targetInfos.filter((x) => x.type === "page")) {
      if (fragments.some((f) => t.url.includes(f === "blank" ? "about:blank" : f))) {
        await c.send("Target.closeTarget", { targetId: t.targetId }).catch(() => {});
        console.log("closed " + t.url);
      }
    }
  } else {
    console.log("usage: cdp.mjs <port> tabs|goto|eval|wipe ...");
  }
  c.close();
}
