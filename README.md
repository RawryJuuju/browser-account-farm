# browser-account-farm

An agent skill for driving a real Chromium browser over CDP to run one account-provisioning
flow across many identities that are already signed in — enumerate them, act as each one,
and take one artifact (API key, token, invite) per account.

It exists because doing this by hand means re-writing the same CDP plumbing for every
product: attach to a tab, clear the right cookies, click "Continue with Google", pick the
account, wait for the app, replay its own API calls. The scripts here are that plumbing,
plus the failure knowledge that came from breaking it repeatedly.

## Requirements

- Windows (paths assume `LOCALAPPDATA` layout; the CDP parts are portable)
- Node 18+ with the global `WebSocket` and `fetch` (Node 22/24 fine — no npm install, zero deps)
- Brave, Chrome or Edge installed, with profiles already signed in to the accounts you want

## Get it

```bash
npx skills add RawryJuuju/browser-account-farm
# or plain clone
git clone https://github.com/RawryJuuju/browser-account-farm
```

## Quickstart

```bash
cd scripts

# 1. what profiles exist
node profiles.mjs

# 2. who is signed in where (one browser at a time, off-screen, ~40s per profile)
node scan-all.mjs --probe=https://gitlab.com/users/sign_in --out=accounts.json

# 3. drive one profile
node launch.mjs --profile="Profile 2" --port=9330 --mode=offscreen --kill
node accounts.mjs 9330 https://gitlab.com/users/sign_in Google
node google-signin.mjs 9330 https://gitlab.com/users/sign_in Google you@example.com
node session.mjs 9330 api GET /v1/me
```

`accounts.mjs` uses any app that offers a Google button as the probe: the chooser lists every
signed-in identity, which is the only trustworthy inventory.

## Scripts

| script | what it does |
|---|---|
| `browser.mjs` | importable: `findBrowser`, `launch`, `shutdown`, `killBrowsers` |
| `launch.mjs` | launch a profile in `headed` / `offscreen` / `headless`, wait for CDP |
| `profiles.mjs` | profile dirs + display names from `Local State` |
| `accounts.mjs` | identities in a profile, with `authuser` index |
| `scan-all.mjs` | the same across every profile, sequential, per-profile timeout |
| `google-signin.mjs` | sign in as one identity; reports `chooser`/`consent`/`password`/`done` |
| `session.mjs` | authenticated calls from inside the page: `token`, `api`, `eval` |
| `netlog.mjs` | record the app's own XHR/fetch (method, body, status) |
| `cdp.mjs` | importable `connect`/`pick`/`wipeOrigin`/`wipeCookiesByDomain`, plus a small CLI |

## Things this repo learned the hard way

- **Never copy a profile directory.** Chromium 127+ encrypts cookies and passwords with
  app-bound encryption (`v20`). A moved profile drops every cookie at first launch, so the
  account looks signed in and isn't. Drive the original `user-data-dir`.
- **One instance per user-data-dir.** There is a singleton lock. Sequential is the design,
  not a limitation of the scripts.
- **`--profile-directory` must be one argv token.** Passed via `spawn` that means no quotes;
  on a PowerShell command line it needs them. Unquoted, `Profile 2` becomes a URL `0.0.0.2`.
- **Clear one origin, never the browser.** `Storage.clearDataForOrigin` per app origin, plus
  `Network.deleteCookies` for parent-domain stragglers. `Network.clearBrowserCookies` kills
  the Google sessions the whole job depends on.
- **`headless` is detectable.** Measured: Cloudflare challenged a headless run while the same
  profile in an off-screen window loaded normally. `offscreen` is the default for unattended
  work, and the only mode that lets a human take over when a site asks for a password.
- **A Google password challenge is a hard stop.** No password material is recoverable from the
  profile; report the identity and move on.
- **Timeouts everywhere.** A wedged instance answers `/json/version` but never answers
  `Target.getTargets`; every CDP call now fails after 15s instead of hanging forever.
- **Close browsers cleanly** (`Browser.close`), otherwise the next launch replays the
  operator's whole restored session and each run gets slower.

## What's in here

```
SKILL.md                     agent-facing instructions (invariants, loop, failure table)
references/brave-operations.md   launch/singleton/encryption/storage/tabs
references/google-oauth.md       chooser, consent, password states; mailbox codes
references/saas-onboarding.md    finding a product's onboarding gate and satisfying it via API
references/worked-trace.md       one end-to-end example, placeholders throughout
scripts/                     the tools above
```

## Limits

No credential harvesting, no CAPTCHA solving, no bypassing a password or 2FA prompt. When a
flow needs a human, `google-signin.mjs` says `password` and stops.
