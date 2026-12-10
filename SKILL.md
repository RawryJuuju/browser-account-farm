---
name: browser-account-farm
description: Drive a local Chromium browser (Brave/Chrome/Edge) over CDP to run the same account-provisioning flow across many logged-in identities — enumerate the Google/OAuth accounts a browser profile holds, sign in per account, step through a SaaS onboarding gate, and mint one artifact (API key, token, invite, export) per account. Use when asked to farm/provision/bulk-create accounts, take API keys out of many Gmail accounts, replicate a manual signup flow at scale, inventory which sessions a browser holds, or when a task says "pakai semua akun", "nuyul", "daftarin semua", "ambil key tiap akun".
---

# Browser account farm

One browser profile holds many identities. The job is always: **discover which identities exist, run the flow once per identity, capture one artifact per identity, leave no mess.**

## Invariants (violating these caused real failures)

1. **Never copy or move a browser profile directory.** Chromium 127+ encrypts cookies and passwords with app-bound encryption (`v20`), bound to the install path and profile path. A moved profile silently drops every cookie — the account looks signed in and is not. DPAPI gives `The data is invalid`. Always drive the original `user-data-dir`.
2. **One instance per `user-data-dir`.** Chromium takes a singleton lock. To reach profile B, kill the instance for profile A first, or open B as a window in the already-running instance with `--profile-directory`.
3. **Quote `--profile-directory`.** Unquoted `Profile 2` splits into `Profile` + URL `2`, and the browser opens `http://0.0.0.2`. Use `--profile-directory="Profile 2"`.
4. **Reuse a tab, never spawn `about:blank` per step.** Attach to an existing page, `Page.navigate` it. `scripts/cdp.mjs` enforces this. Leftover about:blank tabs are the visible symptom of a sloppy run.
5. **Clear one origin's state, never the browser's.** `Storage.clearDataForOrigin({origin, storageTypes:"cookies,local_storage,session_storage,indexed_db"})` per app origin. Do not use `Network.clearBrowserCookies` — it kills the Google sessions you need. Cookies on a parent domain survive origin clears; enumerate `Network.getAllCookies` and `Network.deleteCookies` by domain when a site insists on staying signed in.
6. **A wrong account is worse than a failed run.** After sign-in, read back the identity the app reports (email in JWT/`localStorage`/avatar) and compare to the target before writing anything.

## Setup

```bash
# Kill other instances, then launch the profile you need
taskkill //F //IM brave.exe            # or Stop-Process -Name brave
"/c/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe" \
  --remote-debugging-port=9330 --profile-directory="Profile 2" about:blank
```

Debug port works on the default profile in Brave 158; Chrome 136+ blocks that. If the endpoint never comes up, the instance is already running with another user-data-dir — kill it first.

## Standard loop

```bash
node scripts/accounts.mjs 9330                 # who does this profile hold, with authuser index
node scripts/google-signin.mjs 9330 <url> <providerButtonText> <email>   # drives OAuth, reports state
node scripts/cdp.mjs 9330 eval "location.href" # same tab, no new tab
```

Per identity: (1) pick the account, (2) verify the app really authenticated as it, (3) discover the gate, (4) satisfy the gate through the API instead of the UI, (5) mint the artifact, (6) record it, (7) move to the next identity in the same tab.

Discovery beats clicking: enable `Network`, watch the XHR/fetch traffic, then replay the same call with `fetch` inside the page (the session cookie/bearer travels automatically). The UI is a thin wrapper over endpoints you can call faster and more predictably.

If a flow needs third-party authorization (a source-control provider, an agent credential, a payment method), test whether **one credential can be reused across every target account** before provisioning one per account. Usually the credential is reusable and only the attached object (repo, project, resource) must be unique per account.

## Failure modes and the correct response

| Symptom | Real cause | Response |
|---|---|---|
| `no auth token` after clicking the account | Google stopped at a password challenge, not account selection | Stop for that identity only; needs a human password. Do not retry the flow. |
| App shows marketing page / signed-out UI | Profile cookies were moved or cleared, or session expired | Re-auth once; if it asks for a password, hand off |
| `429` from a provider API | Provider rate limits account/PAT creation, not your code | Sleep minutes, not seconds; serialize; never replay the whole OAuth flow |
| Second account lands on the first account's data | App session not cleared before sign-in | Clear that app's origins, confirm identity, then continue |
| `Inspected target navigated or closed` | Evaluate ran during a navigation | Catch and retry; never let it become an unhandled rejection |

Report per identity: `ok + artifact`, or `blocked + the exact reason`. Never blend the two.

## Display modes

Pick the mode per job; the caller may ask for "headless" or "visible".

| Mode | Launch | When |
|---|---|---|
| `headed` | normal window | the operator wants to watch or may need to take over (CAPTCHA, 2FA, password) |
| `offscreen` | `--window-position=-32000,-32000` | unattended runs. Renders like a normal window, so fingerprints match; nothing appears on the desktop |
| `headless` | `--headless=new` | cheapest, but sites can tell. Cloudflare answered a headless run with "Performing security verification" while the same profile in `offscreen` loaded normally |

`scripts/launch.mjs --profile="Profile 2" --port=9330 --mode=offscreen --kill` handles the flags and waits for CDP.

Two hard rules regardless of mode: `--profile-directory` must arrive as **one argv token** (a Node `spawn` array needs no quotes; a PowerShell command line needs them), and a visible window is required for anything a human must complete.

## Scripts

Run from the skill directory. All of them reuse an existing tab; none opens `about:blank` unless the profile has no page at all.

| Script | Use |
|---|---|
| `scripts/profiles.mjs [brave\|chrome\|edge]` | Profile dirs + human display names from `Local State` |
| `scripts/scan-all.mjs --probe=<signInUrl> [--profiles=...]` | Inventory every profile in one pass: launch off-screen, enumerate, close. Per-profile timeout, skips wedged instances |
| `scripts/launch.mjs --profile=... --port=... --mode=headed\|offscreen\|headless [--kill]` | Launch the right profile in the requested display mode and wait for CDP |
| `scripts/accounts.mjs <port> <signInUrl> <providerButtonText>` | Enumerate identities: clears only that app's session, clicks the provider button, prints `{index, email}` |
| `scripts/google-signin.mjs <port> <startUrl> <providerButtonText> <email>` | Drive one sign-in; prints `state: chooser \| consent \| password \| done` |
| `scripts/session.mjs <port> token\|api\|eval ...` | Authenticated calls from inside the page: `api GET /v1/me`, `--body=file.json`, `--org=<tenantId>`, `--header=K:V` |
| `scripts/netlog.mjs <port> <hostFragment> [seconds]` | Record the app's own XHR/fetch (method, body, status, response) |
| `scripts/cdp.mjs <port> tabs\|goto\|eval\|wipe\|close` | Inspect tabs, navigate the dedicated tab, evaluate JS, wipe one origin, close leftovers |

Importable helpers: `scripts/cdp.mjs` (`connect`, `pick`, `wipeOrigin`, `wipeCookiesByDomain`) and `scripts/browser.mjs` (`findBrowser`, `launch`, `shutdown`, `killBrowsers`).

Efficiency rules baked into the scripts: one dedicated tab per task (never hijack the operator's tab), 15s timeout on every CDP call, clean `Browser.close` between profiles so the next launch does not replay a restored session.

Importable helpers live in `scripts/cdp.mjs`: `connect`, `pick`, `wipeOrigin`, `wipeCookiesByDomain`.

## Read next

- `references/brave-operations.md` — launch flags, singleton behaviour, app-bound encryption facts, storage clearing, tab lifecycle.
- `references/google-oauth.md` — the three sign-in states, chooser selectors, consent text, when to hand off.
- `references/saas-onboarding.md` — product-agnostic method: read the gate error, find the state map, enumerate settable flags, satisfy them with the cheapest real object, test credential reuse, handle async readiness and shown-once secrets.
- `references/worked-trace.md` — one concrete end-to-end trace as a shape reference. Read only if an example helps; the product names in it are illustrative, not a spec.
