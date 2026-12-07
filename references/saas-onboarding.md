# SaaS onboarding: find the gate, satisfy it through the API

The artifact you want (API key, token, export, invite quota) is usually locked behind "finish onboarding". Treat the wizard as a state machine you can read and drive directly.

## 1. Ask the artifact endpoint first

Call the endpoint that mints the artifact and read the error **verbatim**:

- `403 {"error":"Finish onboarding before creating API keys."}` → there is a gate; find its state.
- `409` → the object you need already exists, or belongs to someone else; the message names the constraint.
- `500 "…something went wrong"` → usually your request shape, not the gate. Capture a real browser request and diff it against yours before concluding anything.
- `404` on a plausible path → wrong path or wrong method (a `PUT` where you sent `POST` is a classic 404).

## 2. Find the state endpoint

Guess and verify; these cover most products:

```
GET /v1/<tenant>/onboarding        GET /v1/me        GET /v1/account/status
GET /v1/<tenant>/settings          GET /v1/users/me  GET /v1/workspaces
```

The response is nearly always a boolean map, sometimes with a `completed` summary. That map is your checklist and your progress bar.

## 3. Read the client's own gate function

Download the app's JS chunks and search for `/v1/` strings and for the flag names you just read. You will find the wizard order and, often, an explicit sequence like:

```js
connected_code_editor ? answered_source_question
  ? (hasRepo ? (added_repository && set_up_environment ? 5 : 4) : 3)
  : 2 : 1
```

That single expression tells you which flags gate which screens — and which "mandatory" steps the UI insists on but the server does not.

## 4. Enumerate which flags are directly settable

Some flags have a dedicated setter; most do not. Probe:

```
POST /v1/<tenant>/onboarding/steps/<flag_name>
```

A `200 {"success":true}` means settable; `400 {"error":"Invalid step"}` means the server only sets it as a side effect. Mapping the whitelist costs one loop and removes guesswork.

## 5. Satisfy each flag with the cheapest real object

| Flag family | Cheapest satisfier |
|---|---|
| answered a question ("how did you hear", "role", "team size") | the answer endpoint — check the method (`PUT` when `POST` 404s) and the enum values found in the bundle |
| repository / project / dataset attached | register the object, then bind it to the workspace/environment (`PATCH`/`environment` call) |
| environment / runtime configured | create it, or let the "attach repository" call create it as a side effect |
| workspace / first project created | create one — in the worked case this alone flipped `completed` |
| invited member, connected integration, configured trigger | often optional; verify with the completion endpoint before spending effort |

`POST …/complete` typically answers `400 "mandatory steps are not finished"` with **no list**. Discover the mandatory set empirically: set the cheap ones, retry, watch which flags flip `completed`.

## 6. Credential sharing vs object uniqueness

When the flow demands third-party authorization, always test both axes before provisioning authorizations one by one:

- **Credential reuse** — can one PAT/OAuth token be attached to many tenants? Usually yes; the credential record is tenant-scoped but the token is not.
- **Object uniqueness** — which object refuses to be reused? Usually the concrete resource (repo, project, bucket, phone number). Registering the same repo twice yields `409 "…already connected to another organization"`.

The winning pattern is therefore: **one shared credential + one cheap unique object per account**, created through the shared credential. That converts N logins into N API calls.

## 7. Flags are not readiness

A gate can be satisfied while the runtime still refuses to work:

```
409 {"code":"environment_not_ready","error":"…snapshot is being built…"}
403 {"error":"Provider X isn't connected for this organization"}
```

The runtime re-checks real bindings, not the flags you flipped. Register resources under a provider that is genuinely connected, and poll readiness instead of retrying blindly.

## 8. Async readiness

Provisioning is asynchronous: the same call returns `409` then `201` a minute later. Collect the product's retryable codes (`environment_not_ready`, `snapshot`, `provisioning`, `pending`) and treat them as "sleep and retry"; treat every other 4xx as fatal and read its message.

## 9. Capture the artifact correctly

- Secrets are usually returned **once**, in the creation response. Persist immediately; list endpoints return only prefixes.
- Record per account: artifact value, tenant id, object ids, timestamp. One row per identity from the first success, so a crash never loses a minted key.
- Verify one artifact end-to-end (call an authenticated endpoint with it) before minting hundreds.

## 10. Request shape gotchas

- **Tenant header**: many APIs answer `400 Missing <Product>-Org-Id header` until you send the tenant id from the identity endpoint.
- **Client metadata headers**: browsers send `x-<product>-*` headers that some endpoints require. Capture a real request before assuming your call is wrong.
- **Method and content-type**: JSON bodies replayed as form-encoded (or vice versa) produce confusing `400/500`s — the error text usually gives it away.
- **Bearer vs cookie**: the app may authenticate with a token in `localStorage` while the API host expects it as a header. Replay from inside the page context and the browser supplies both.

## 11. Pace the authorization step

Provider rate limits punish **authorization creation** (PATs, app installs, OAuth grants), not resource creation. A `429` on token creation while project creation still works tells you exactly where the throttle is. Sleep minutes; never replay the whole OAuth flow — that only adds failed logins to the account's history.
