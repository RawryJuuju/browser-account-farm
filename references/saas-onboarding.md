# SaaS onboarding: find the gate, then satisfy it through the API

## Find the gate

The artifact you want (API key, token, export) is usually locked behind "finish onboarding". Discover the rule from the cheapest source:

1. **The API answers first.** Call the artifact endpoint and read the error verbatim: `403 {"error":"Finish onboarding before creating API keys."}` tells you the rule; a `500` usually means your request shape is wrong, not the rule.
2. **Then the state endpoint.** Almost every product exposes one: `GET /v1/organization/onboarding` returned the exact flag map:
   ```json
   {"onboarding":{"completed":false,"steps":{
     "added_repository":false,"set_up_environment":false,"skipped_repository":false,
     "connected_code_editor":false,"created_workspace":false,"connected_integration":false,
     "configured_github_triggers":false,"invited_member":false,"answered_source_question":false}}}
   ```
3. **Then the bundle.** Download the app's JS chunks and read the gate function. The client had literally:
   ```js
   connected_code_editor ? answered_source_question
     ? (hasRepo ? (added_repository && set_up_environment ? 5 : 4) : 3)
     : 2 : 1
   ```
   That is the whole wizard order, and it reveals which flags are prerequisites of which. Grep the same bundles for `/v1/...` strings to get the full endpoint inventory, including ones the UI never calls on screen.
4. **Probe setters.** `POST /v1/.../steps/<name>` accepted only `configured_github_triggers` and rejected 30 other plausible names with `Invalid step`; a `400 Invalid step` versus `200 {"success":true}` maps the whitelist in a minute.

## Satisfy flags with the smallest real action

Flags are set by real objects, not by writing the flag. For each step, find the cheapest object that satisfies it:

| Flag | Cheapest satisfier |
|---|---|
| `answered_source_question` | `PUT /v1/user/signup-source {"heardAbout":"google"}` — note it is **PUT**; POST 404s |
| `added_repository` + `set_up_environment` | register a repo and bind it: `POST /v1/repositories`, then `POST /v1/organization/onboarding/environment {"repository_ids":[id]}` |
| `created_workspace` | create one workspace — this alone flipped `completed` to true |
| `connected_code_editor` | **not mandatory** despite the client wizard ordering it first |

`POST /v1/organization/onboarding/complete` gives `400 "mandatory steps are not finished"` with no list. Discover the mandatory set empirically: set the cheap ones, retry `complete`, and watch which flags flip `completed`.

## Credential sharing vs object uniqueness

When the flow demands a third-party authorization, separate two questions:

- **Can one credential serve every account?** Yes, in the worked case: one GitLab PAT was accepted by 20+ different organizations (`POST /v1/gitlab/credentials {"personal_access_token": …}`).
- **Which object must be unique per account?** The repository: `409 "Repository is already connected to another organization."` So each account got its own GitLab project created through the *shared* PAT, then registered with its own id.

Test both before provisioning authorizations one-by-one — it is the difference between 25 logins and 25 API calls.

## Provider selection traps

A repo registered with a plain URL (`POST /v1/repositories {"name","url"}` defaults to `provider: "github"`) registers fine, and onboarding flags flip — but the workspace refuses to start: `GitHub isn't connected for this organization`. Flags are not enough; the runtime re-checks the provider binding. Register repositories under a provider that is genuinely connected.

## Async readiness

Provisioning objects are asynchronous. Creating a workspace returned `409 {"code":"environment_not_ready","error":"…snapshot is being built…"}` on the first tries and `201` a minute later. Poll with backoff and treat the known readiness codes as retryable; treat every other 4xx as fatal.

## Worked case: replicas.dev

Sequence that produced one key per Google account:

```
POST /authenticate (Google OAuth via /auth)              → session in localStorage `sb-…-auth-token`
GET  /v1/user/organizations                              → orgId (pass as `replicas-org-id` header)
POST /v1/gitlab/credentials {"personal_access_token"}    → reusable across orgs
POST /v1/repositories {"provider":"gitlab","gitlab_project_id","url","default_branch"}
POST /v1/organization/onboarding/environment {"repository_ids":[repoId]}
PUT  /v1/user/signup-source {"heardAbout":"google"}
POST /v1/workspaces {"name":"w1","environment_id":envId}  → flips onboarding.completed
POST /v1/user/api-keys {"name":"default"}                 → 201 {"key":"sk_replicas_…"} (shown once)
```

Notes that generalize:

- The API needs both `authorization: Bearer <token>` and the org header; without the org header every tenant endpoint answers `400 Missing Replicas-Org-Id header`.
- Client metadata headers (`x-replicas-agent-providers`, `x-replicas-workspace-kinds`) are sent by the browser; some endpoints tolerate their absence, so capture them from a real request before assuming the call is wrong.
- The key value appears exactly once in the creation response. Persist it immediately; the list endpoint returns only `key_prefix`.
- Provider rate limits punish token/PAT creation (`429 Rate limit exceeded`), not project creation. Pace the authorization step; do not replay the OAuth flow.
