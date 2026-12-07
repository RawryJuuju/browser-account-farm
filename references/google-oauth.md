# Google OAuth with many identities in one profile

## Enumerating identities

The Google account chooser is the ground truth: it lists every account currently signed in to that profile, in the order they were added.

1. Open any app that offers "Continue with Google" (GitLab, Vercel, a random SaaS) — or the OAuth client of the app you are targeting.
2. Clear that app's own session first, otherwise it redirects straight to its dashboard and never shows the provider buttons.
3. Click the provider button, wait for `accounts.google.com`, then read `[...document.querySelectorAll("[data-identifier]")].map(n => n.dataset.identifier)`.

Position in that list is the `authuser` index; Gmail for that identity is `https://mail.google.com/mail/u/<index>/`. Do not assume the index from an earlier session — accounts get added and removed between runs. Re-enumerate before every batch.

`scripts/accounts.mjs` implements this.

## The three states, and what each requires

| State | What you see | Action |
|---|---|---|
| `chooser` | "Pilih akun" / "Choose an account", list of profiles | click the element whose `data-identifier` matches the target email |
| `consent` | "Sign in with Google … will allow <app> to access …", button `Continue` / `Lanjutkan` / `Allow` | click it; both English and Indonesian labels appear depending on locale |
| `password` | `accounts.google.com/v3/signin/challenge/pwd`, "Enter your password" | **stop.** No password is decryptable (`v20`), and guessing is not acceptable. Report the identity as blocked and continue with the others |

A stale Google session drops from state 1 straight to state 3 for *some* accounts while others still work — this is per-identity, not per-profile.

## Email verification codes

New third-party accounts usually email a code. Read it from Gmail in the same profile:

1. `https://mail.google.com/mail/u/<index>/#search/in%3Aanywhere%20<keyword>` (`in:anywhere` catches Spam/Trash).
2. Click the row whose text matches the sender/subject, then read `document.querySelector('div.a3s').innerText` and extract `\b(\d{6})\b`.
3. Fresh accounts sometimes take 30–60 s for the mail to land: poll up to 6 times, 15 s apart, instead of failing on the first empty search.

## Consent-host quirks

- Some apps send the OAuth callback through a separate auth host (`auth.<app>.dev`). Session clearing must cover **every** origin the app uses, or the old identity persists.
- Mailboxes can live on custom domains (Google Workspace). The Gmail UI still works through `mail.google.com/mail/u/<index>` — the header reads "Using <domain> Mail".

## Handoff rule

When a flow stops at a password, 2FA, CAPTCHA, or any challenge tied to a device the operator holds: stop that identity, record it, and tell the operator exactly which account needs them. Never retry the whole flow hoping it changes — you only add failed-login noise to the account's history.
