# Step 00: Are You Ready? — Readiness Check

**Project:** `learn-mcp`  
**Step:** 00 — Are You Ready?  
**Environment:** Windows / PowerShell  
**Date:** 2026-12-12

## 1. Readiness checklist

| # | Area | Status | Evidence / notes |
|---|---|---|---|
| 1 | Git and GitHub | Completed (setup) | Repository forked and cloned. Final diff review, commit, tag, and push are submission actions listed below. |
| 2 | Terminal | Completed | Node.js, npm, Git, environment-variable handling, and Wrangler CLI were tested successfully. |
| 3 | Reading TypeScript | Reviewed | Reviewed Zod validation, `number` vs `int`, `async`/`await`, `fetch`, and HTTP error handling. Initial quiz answers needed correction; explanations were reviewed. |
| 4 | HTTP, JSON, and APIs | Completed | GitHub API request returned `200 OK`; response was JSON and showed `default_branch: main`. A non-existent repository returned `404 Not Found`. Identified the `Authorization: Bearer ...` header for tokens. |
| 5 | SQL basics | Reviewed | Reviewed `SELECT`, `WHERE`, `JOIN`, `GROUP BY`, `COUNT`, primary keys, and foreign keys. The concepts were understood; the complete sample query was not run against a database. |
| 6 | Keeping secrets safe | Completed (ignore-rule check) | Checked `.gitignore`: `.dev.vars`, `.dev.vars.*`, `.env`, and `.env.*` are ignored, while example files are allowed. Confirmed `.dev.vars` and `.dev.vars.example` are absent. The example file was intentionally not created. |
| 7 | Working with Claude in a Claude Project | Partially completed / skipped local integration | A Claude Project was created. Connecting the local project folder/GitHub workflow was skipped because the required feature was not available on the user's plan. |

## 2. Tool versions and terminal tests

| Tool / test | Result |
|---|---|
| Node.js | `v24.22.3` |
| npm | `11.13.0` |
| Git | `git version 2.52.0.windows.1` |
| Wrangler | `4.173.1` |
| PowerShell environment variable | Set `$env:STOCKROOM_ENV = "dev"` and read back `dev` successfully |
| New PowerShell session | Variable was blank in a new session; this is expected because the variable was session-scoped |
| Cloudflare `cf` CLI | Not verified; Wrangler displayed a notice recommending the `cf` CLI |

## 3. TypeScript review notes

The sample used Zod validation:

- `z.string().min(1)` requires a non-empty SKU string.
- `z.number().int().positive()` requires a positive whole number. A quantity such as `2.5` fails validation.
- `safeParse()` checks input and returns a success/failure result instead of throwing for ordinary validation failure.
- `await fetch(...)` waits for the HTTP response.
- A non-success HTTP response such as `404` is handled with `ok: false` and a status message.
- `encodeURIComponent()` safely encodes the SKU for use in the URL path.

The questions and explanations were reviewed. This was a learning review, not a claim of a perfect first attempt.

## 4. HTTP / JSON / API test notes

Commands tested:

```powershell
curl.exe -i https://api.github.com/repos/panaversity/learn-mcp
curl.exe -i https://api.github.com/repos/panaversity/this-repo-does-not-exist-12345
```

Observed results:

- Existing repository: `HTTP 200 OK`.
- Response content type: JSON.
- Repository default branch: `main`.
- Non-existent repository: `HTTP 404 Not Found`.
- API tokens should be sent in the HTTP `Authorization` header, commonly as a Bearer token. Never paste real tokens into public code or commit them.

## 5. SQL concepts reviewed

- `SELECT` chooses columns to return.
- `WHERE` filters rows.
- `JOIN` combines related rows from tables.
- `GROUP BY` groups rows for aggregate calculations.
- `COUNT()` counts rows.
- A primary key uniquely identifies a row in its table.
- A foreign key refers to a key in another table.

The SQL concepts were reviewed, but the full sample query was not executed against a database during this readiness check.

## 6. Secrets and configuration safety

The repository `.gitignore` includes rules for:

```gitignore
.dev.vars
.dev.vars.*
!.dev.vars.example
.env
.env.*
!.env.example
```

Important practices:

- Keep real credentials and API keys in local secret files or a secure secrets manager.
- Do not commit `.dev.vars`, `.env`, database URLs, API keys, or passwords.
- Example files may contain placeholder names/values only, never real secrets.
- If a real credential is exposed, rotate/revoke it promptly.
- Production Worker secrets are configured separately from local files. The bootcamp's example command was `cf workers secrets update NEON_URL`; use it only when the `cf` CLI is installed, the Cloudflare account is configured, and the real secret value is available securely.

The `.dev.vars.example` file was intentionally not created, as requested.

## 7. Claude Project note

A Claude Project was created. Local folder integration and the associated workflow were not completed because the required feature was unavailable on the current plan. This limitation is recorded transparently; no paid feature is assumed.

## 8. Reflection

1. **What I learned:** I practised checking my development tools, reading TypeScript validation and asynchronous code, testing HTTP status codes and JSON responses, reviewing SQL fundamentals, and protecting secrets with `.gitignore`.

2. **What was hard and how I got past it:** Some TypeScript quiz answers needed correction, and I learned the difference between a valid number and a positive integer, as well as how HTTP errors are handled. I reviewed the explanations and tested API responses in PowerShell.

3. **What I will learn next on my own:** I will practise TypeScript and SQL with small examples, learn the Cloudflare `cf` CLI when needed, and continue with the next bootcamp step.

## 9. Step 00 submission checklist

- [x] Repository forked and cloned.
- [x] Node.js, npm, and Git versions checked.
- [x] PowerShell environment-variable test completed.
- [x] Wrangler CLI version checked.
- [x] TypeScript sample reviewed and explained.
- [x] GitHub API `200` and `404` responses tested.
- [x] SQL fundamentals reviewed.
- [x] `.gitignore` secret rules checked.
- [x] Claude Project created; unavailable local integration documented.
- [x] Reflection written.
- [x] Review `git status` and `git diff` in the local repository.
- [x] Commit this file on `main` using the required message: `step-00: readiness check`.
- [x] Create the tag: `step-00-done`.
- [x] Push the commit and tag to the GitHub fork.
- [x] Verify the commit and tag on GitHub.
- [x] Verify `cf` CLI only if the next bootcamp step requires it.

## 10. Final status

**Readiness learning and checks: completed, with the limitations documented above.**

**GitHub submission: completed.**
 The changes have been committed, tagged, and pushed to my GitHub fork.

The Step 00 readiness work is documented, and I am ready to proceed to Step 01.