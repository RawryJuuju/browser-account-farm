// Record the app's own API traffic so the UI flow can be replaced with direct calls.
// Enable BEFORE the action, then read the log: every call already carries the session
// cookie / bearer token, and replaying it inside the page is faster and more stable.
//
// Usage:
//   node netlog.mjs <port> <hostFragment> [seconds]
//
// Prints method, url, status, request body and a response preview for matching calls.

import { connect, pick } from "./cdp.mjs";

const [portArg, hostFragment, secondsArg] = process.argv.slice(2);
const port = Number(portArg);
const seconds = Number(secondsArg || 15);
if (!port || !hostFragment) {
  console.error("usage: node netlog.mjs <port> <hostFragment> [seconds]");
  process.exit(1);
}

const c = await connect(port);
const tab = await pick(c.send);
await c.send("Network.enable", {}, tab.sessionId);

const log = [];
const pendingRequests = new Map();
const origOnMessage = c.ws.onmessage;
c.ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id) { origOnMessage(ev); return; }
  if (m.method === "Network.requestWillBeSent") {
    const r = m.params.request;
    if (!r.url.includes(hostFragment)) return;
    const entry = { method: r.method, url: r.url, body: r.postData, status: null, response: null };
    log.push(entry);
    pendingRequests.set(m.params.requestId, entry);
  }
  if (m.method === "Network.responseReceived") {
    const e = pendingRequests.get(m.params.requestId);
    if (e) e.status = m.params.response.status;
  }
  if (m.method === "Network.loadingFinished") {
    const e = pendingRequests.get(m.params.requestId);
    if (!e) return;
    c.send("Network.getResponseBody", { requestId: m.params.requestId }, tab.sessionId)
      .then((b) => { e.response = b.body?.slice(0, 600); })
      .catch(() => {});
  }
};

console.log(`recording ${seconds}s of traffic to *${hostFragment}* — do the UI action now`);
await new Promise((r) => setTimeout(r, seconds * 1000));
c.ws.onmessage = origOnMessage;

for (const e of log) {
  console.log(`\n${e.method} ${e.url} -> ${e.status}`);
  if (e.body) console.log("  req: " + e.body.slice(0, 400));
  if (e.response) console.log("  res: " + e.response.replace(/\s+/g, " ").slice(0, 400));
}
c.close();
