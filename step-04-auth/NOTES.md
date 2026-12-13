# Step 04: Auth — Notes

**Live MCP URL:** `https://learn-mcp-step-04.tahaawan599.workers.dev/mcp`

## What Was Built

Protected the Stockroom notes MCP server (`learn-mcp-step-04`) with OAuth 2.1 via Better Auth on Cloudflare Workers and D1:

- **OAuth 2.1 Authorization Server + MCP Resource Protection:** Configured `betterAuth` with `jwt()`, `organization()`, `mcp()` (from `@better-auth/mcp`), and `cimd()` (from `@better-auth/cimd`, `metadataProfile: "mcp-2026-07-28"`). Dynamic Client Registration (`allowDynamicClientRegistration: true`, `allowUnauthenticatedClientRegistration: true`) remains enabled as the fallback for clients that do not advertise a Client ID Metadata Document URL.
- **Discovery & Protected Resource Metadata:** Exposes RFC 9728 protected-resource metadata at `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`, plus Authorization Server / OIDC metadata at `/.well-known/oauth-authorization-server` and `/.well-known/openid-configuration`.
- **Login & Consent Flow:** Custom Worker-hosted `/login` (sign-in / sign-up) and `/consent` (showing account email, company name, role, requested client, and scopes) backed by Better Auth session and OAuth consent endpoints.
- **Company (Tenant) Membership & Live Role Re-check:** Every new user is automatically provisioned with a personal workspace (`organization` + `member` row with role `admin`) via `ensurePersonalOrganization`. Issued JWT access tokens carry `orgId` in `customAccessTokenClaims`, and every `/mcp` call re-verifies the caller's live membership and role directly against D1 (`resolveTenantContext`) rather than trusting stale token claims alone.
- **Strict Tenant + User KV Isolation:** All Workers KV keys are prefixed with `org:<orgId>:user:<userId>:note:<noteId>`, derived strictly from verified JWT claims (`sub`, `orgId`) and D1 membership—never from tool arguments.
- **Admin-Only Tool (`list_company_members`):** Added `list_company_members`, which checks `isAdminRole(tenant.role)` on live D1 data and returns an explicit `403 Forbidden` tool error to non-admin `member` users.
- **Hardened Worker CIMD Fetcher:** `createWorkerCimdFetcher` in `src/cimd-fetcher.ts` enforces HTTPS, rejects loopback/private/metadata IP literals, refuses HTTP redirects (`301`, `302`, `303`, `307`, `308`, `opaqueredirect`), passes `304 Not Modified` responses through for conditional caching, and applies `AbortSignal.timeout(5_000)`.

## Verification (Before Live Secret & Deploy)

- `npm run typecheck` (`cf workers types && tsc`): passed (0 errors).
- `npm run check` (`cf workers types && vp check`): passed (16 files formatted, 0 warnings/lint/type errors across 14 files).
- `npm run build` (`cf build`): passed (`dist` Worker bundle built cleanly).
- `npm test` (`vp test` in `@cloudflare/vitest-plugin` Workers runtime): passed (5/5 tests in `test/index.test.ts` covering unauthenticated `401` challenge, RFC 9728 / OAuth AS CIMD + DCR metadata, multi-user OAuth + PKCE + consent + tenant/user KV isolation + live D1 role enforcement and demotion, invalid bearer `401`, and CIMD redirect/SSRF guards).
- D1 migration `migrations/0001_better_auth.sql`: generated with `npx auth generate` and applied to both local (`--local`) and remote Cloudflare D1 (`a6f11fd3-21b7-4769-a361-1460080874a7`).

## Enterprise-Managed Authorization vs. SSO (Next Step Toward Production)

- **Why `@better-auth/sso` later:** Enterprise clients expect company-managed OIDC/SAML sign-in instead of separate passwords or individual Google accounts, and Better Auth supports this directly via `@better-auth/sso`.
- **Enterprise-Managed Authorization / Identity Assertion Authorization Grant (Ch. 19):** Instead of every MCP client running its own separate OAuth consent screen for individual users, an enterprise Identity Provider (IdP) issues identity assertions scoped to corporate policy (RFC 7523 / Ch. 19's Identity Assertion Authorization Grant), letting IT admins grant, audit, and centrally revoke which AI apps and companies may obtain tokens for their employees.
- **How our current schema prepares for it:** Separating `organization`, `member` (with live role checks on every `/mcp` call), and `orgId` token claims means plugging in corporate SSO / IdP-asserted tokens later does not require changing KV key formats or tool handlers—only adding IdP-mapped identity linking and role sync.

## Live Verification & Milestone 1 Checklist (Complete Before Tagging `step-04-done`)

- [x] Deployed with `BETTER_AUTH_SECRET` on Cloudflare (`https://learn-mcp-step-04.tahaawan599.workers.dev/mcp`).
- [x] Verified live endpoints: `GET /` (`200`), `/.well-known/oauth-protected-resource/mcp` (`200`), `/.well-known/oauth-authorization-server` (`200`, `client_id_metadata_document_supported: true`), and unauthenticated `POST /mcp` (`401` with `WWW-Authenticate: Bearer resource_metadata=...`).
- [x] Tested in **Claude Desktop** (`claude.png`, `claudesignup.png`, `claudemcp.png`, `claudechat.png`):
  - Connected via CIMD (`Client ID: https://claude.ai/oauth/mcp-oauth-client-metadata`) with scopes `notes:read notes:write offline_access`.
  - Signed up as `Taha` (`Taha's Workspace`, role `admin`), created note `"Karachi Foods Pricing"` (`note_96b0395f5d16`), listed notes, and verified `list_company_members` returns `Taha's Workspace` (`admin`).
- [x] Tested in **ChatGPT** (`chatgpt.png`, `chatgptsignup.png`, `chatgptchat.png`, `chatgptchat2.png`, `chatgptchat3.png`):
  - Signed up via `/login` as a second user (`Awais`, `Awais's Workspace`, role `Admin`).
  - `list_notes` returned `Total notes: 0` (proving `Awais` cannot read `Taha`'s notes across companies/users), then created `"Lahore Traders Follow-up"` (`note_0c4e6a515ae0`) and verified `list_company_members` returns only `Awais` (`Admin`).



### Reflection

- **What I learned:** I learned how OAuth 2.1 authentication works with MCP servers and how Better Auth helps secure them. I also understood how to protect user data, manage company roles, and make sure users can only access their own company's notes.

- **What was hard and how I got past it:** Understanding OAuth flows, tenant isolation, and live role verification was challenging. I worked through these concepts by reviewing the implementation, running tests, and checking how authentication and permissions work together.

- **What I will learn next on my own:** I want to explore enterprise SSO, advanced authentication, and better security practices. I also want to learn how to integrate MCP servers with more real-world business applications.