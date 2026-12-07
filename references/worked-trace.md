# Worked trace: one SaaS account farm (example of shape, not a spec)

Keep this as an illustration; product-specific names are placeholders.

## What the product looked like

- Auth: Google OAuth against the app, session token in `localStorage` under a prefixed key (e.g. `sb-...-auth-token`), API on a separate host.
- Gate: artifact endpoint answered `403 "Finish onboarding before creating API keys."`
- State endpoint returned a boolean map:

```json
{"onboarding":{"completed":false,"steps":{
  "added_repository":false,"set_up_environment":false,"connected_code_editor":false,
  "created_workspace":false,"connected_integration":false,"configured_github_triggers":false,
  "invited_member":false,"answered_source_question":false}}}
```

- Client bundle gate: `connected_code_editor -> answered_source_question -> (repo ? added_repository && set_up_environment) -> 5`.
  The wizard ordered the agent connection first, but the server did not require it.

## Sequence that minted one key per identity

```
POST  /auth (Google OAuth)                               -> session token in localStorage
GET   /v1/user/organizations                             -> tenant id -> header `<product>-org-id`
POST  /v1/<provider>/credentials {"personal_access_token"} -> credential reusable across tenants
POST  /v1/repositories {"provider","<provider>_project_id","url","default_branch"}
POST  /v1/organization/onboarding/environment {"repository_ids":[repoId]}
PUT   /v1/user/signup-source {"heardAbout":"google"}      -> PUT, not POST
POST  /v1/workspaces {"name":"w1","environment_id":envId} -> flips onboarding.completed
POST  /v1/user/api-keys {"name":"default"}                -> 201 {"key":"sk_..."} shown once
```

## What generalized to any product

1. **Tenant header**: every tenant endpoint answered `400 Missing <Product>-Org-Id header` until the tenant id from `/v1/user/organizations` was sent.
2. **Step whitelist**: `POST .../onboarding/steps/<name>` accepted exactly one name out of 30 tried; everything else was `400 Invalid step` -- the rest had to be produced by real objects.
3. **Completion gives no list**: `400 "mandatory steps are not finished"`. The mandatory set was found by flipping cheap flags and retrying.
4. **Credential reuse vs object uniqueness**: one PAT worked for 20+ tenants, but a registered repository could belong to only one tenant (`409 "...already connected to another organization"`). Solution: one shared credential, one new project per tenant created *through* that credential.
5. **Flags are not readiness**: registering a repo by plain URL flipped the flags, then the workspace refused to start (`<Provider> isn't connected for this organization`). Only repositories under a genuinely connected provider allowed the workspace to boot.
6. **Async provisioning**: the first workspace attempt returned `409 environment_not_ready` / "snapshot is being built"; the same call succeeded about a minute later. Retry only that code.
7. **Secrets are shown once**: the list endpoint returned `key_prefix` only; the full value existed solely in the creation response.
8. **Authorization endpoints are the rate-limited ones**: credential creation hit `429` while project creation kept working -- the throttle sat on authorization, so the fix was pacing, not replaying OAuth.
9. **Client metadata headers**: the browser sent `x-<product>-*` headers some endpoints expect; capture them from a real request when a call misbehaves.

## Numbers for calibration

25 identities across 5 browser profiles -> 22 artifacts minted, 3 identities blocked on a Google password challenge, 0 blocked by the gate once the sequence was known. Steady state was roughly 90-110 s per account end-to-end, dominated by browser sign-in rather than API calls.
