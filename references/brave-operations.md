# Brave / Chromium operations

Facts earned by breaking things. Every item here corresponds to a failure that cost a run.

## Launching

```powershell
# kill running instances first — one process tree per user-data-dir
Get-CimInstance Win32_Process -Filter "Name='brave.exe'" | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

# launch a specific profile with CDP
Start-Process brave.exe -ArgumentList '--remote-debugging-port=9330','--hide-crash-restore-bubble','--profile-directory="Profile 2"','about:blank'
```

- **Always quote the profile argument.** `--profile-directory=Profile 2` without quotes splits into `Profile` + URL `2`; the browser then opens `http://0.0.0.2`, and the profile you wanted never loads. The quote must be inside the single argument.
- **Singleton lock.** A second launch pointed at the same `user-data-dir` does not start a new browser; it asks the running instance to open a window. If you need two profiles at once, open the second as a window (`--profile-directory=...` against the running instance) and address it by `browserContextId`.
- **Debug port policy.** Brave 158 still honours `--remote-debugging-port` with the default user-data-dir. Chrome/Chromium 136+ ignores it there. Test with `GET /json/version`; `ECONNREFUSED` means the flag was ignored or the process died on the lock.
- **Do not rely on flags the running instance ignored.** Launch flags only apply to the process that owns the singleton.

## Display modes and detectability

- `--headless=new` is real Chromium, but bot protection can tell. Measured: a Cloudflare-protected site answered a headless run with "Performing security verification" (bot check) while the *same profile* in an off-screen window loaded normally and listed the same accounts.
- `--window-position=-32000,-32000` keeps a normal window (normal GPU/WebGL/fingerprint) off-screen. Use it for unattended work where invisibility matters but detection does not.
- Headless also removes the operator: nothing to click for a password, CAPTCHA, passkey or 2FA prompt.
- Pass `--profile-directory` as a single argv token. With Node `spawn` (argv array) that means **no** quotes; with a PowerShell/`Start-Process` command line it needs them.

## Profiles and encryption

Chromium 127+ encrypts cookie values and saved passwords with app-bound encryption (value prefix `v20`). The key lives in `Local State` (`os_crypt.app_bound_encrypted_key`) and is bound to the install path and profile path.

Consequences, verified:

- `DPAPI Unprotect(os_crypt.encrypted_key)` returns the `v10` master key, but `os_crypt.app_bound_encrypted_key` fails with **"The data is invalid"**. You cannot decrypt `v20` values from outside the browser.
- Copying a profile directory to another path and launching it **silently drops every cookie**. In one test the Google cookie count went 59 → 4 at first launch, and the account appeared signed out.
- Therefore: **never clone profiles.** Drive the original `user-data-dir`, one instance at a time.

## Sessions and storage

| Goal | Correct call | Trap |
|---|---|---|
| Sign an app out | `Storage.clearDataForOrigin {origin, storageTypes:"cookies,local_storage,session_storage,indexed_db"}` | Clearing cookies only leaves a `localStorage` bearer token → the app still looks signed in |
| Remove a stubborn site session | `Network.getAllCookies` → `Network.deleteCookies` for every cookie whose `domain` matches | Parent-domain cookies survive origin clears |
| Kill everything | `Network.clearBrowserCookies` | Also destroys the Google sessions the whole job depends on — never do this |

After any session change, **read the identity back** (JWT claim, avatar label, `/me` endpoint) before writing data.

## Tabs

- Reuse a tab: `Target.getTargets` → pick a page → `Target.attachToTarget {flatten:true}` → `Page.navigate`.
- `Target.createTarget` with `about:blank` is a scratch tab you must remember to close; failure paths leak them. Prefer navigating an existing page.
- A tab closed by the site (OAuth popups) or a navigation in flight makes `Runtime.evaluate` reject with `Inspected target navigated or closed`. Catch it, wait, retry — do not let it escape as an unhandled rejection, or the whole run dies.
- Flatten sessions: one browser WebSocket, per-target `sessionId` on every command.

## Observing instead of guessing

- `Page.captureScreenshot` for layout questions; `document.body.innerText` for state questions. Snapshot first, click second.
- Enable `Network` before the action and replay the captured call with `fetch` inside the page — the page origin supplies cookies, CSRF headers and bearer tokens automatically.
- A UI gate is usually a server rule with a readable state endpoint (see `saas-onboarding.md`).
