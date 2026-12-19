# Step 06: Production Data Tools on Neon — Notes

**Live MCP URL:** `https://learn-mcp-step-06.tahaawan599.workers.dev/mcp`

## Architecture Summary

- **Hyperdrive Connection Pooling (`env.DB: Hyperdrive`):** Workers connect to the production Neon branch exclusively through Cloudflare Hyperdrive (`cloudflare.config.ts`) rather than opening raw Worker-to-Neon TLS handshakes per request, with Hyperdrive **query caching disabled (`"caching": { "disabled": true }`)** so cached query text can never serve Company A's rows to Company B when `app.tenant_id` differs per transaction.
- **Branch per Environment:** Production deploys target the `step-06` Neon branch via Hyperdrive, while local development (`npm run dev` + `npm run db:migrate`) uses the `dev` Neon branch via `.dev.vars` (`LOCAL_DATABASE_URL` / `DATABASE_URL`).
- **Two Database Roles (Least Privilege):**
  - **Owner role (`DATABASE_URL` in `.dev.vars` only):** Applies migrations in `db/migrations/` and seeds workspaces (`db:seed`).
  - **Connector role (`stockroom_app`, created in `005_connector_role_and_rls.sql`):** Created in SQL with `NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS` (never via the Neon Console, which adds `neon_superuser` / `BYPASSRLS`). Has `SELECT` on `categories`, `customers`, `products`, `staging.flat_sales`, and `SELECT, INSERT, UPDATE` on `orders` and `order_items` — zero DDL, zero `DELETE`, zero `TRUNCATE`, zero access to `schema_migrations`.
- **Forced Row-Level Security & `forTenant()` Helper (`src/db/tenant-db.ts`):**
  - Every business table (`categories`, `customers`, `products`, `orders`, `order_items`, `staging.flat_sales`) has `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` so even table owners cannot skip policies.
  - Policies use `USING (org_id = current_setting('app.tenant_id', true))` and `WITH CHECK (org_id = current_setting('app.tenant_id', true))` across all roles (`PUBLIC`), failing closed when unset.
  - `forTenant(db, orgId, fn)` opens a transaction, executes `SELECT set_config('app.tenant_id', $1, true)` (transaction-local only, preventing pooled Hyperdrive session leaks), runs the query, and commits/rolls back.
- **Closing Gaps Outside RLS (Book Lesson 19.10):**
  - Composite `org_id` keys on every table and FK.
  - Identical `"not found"` errors whether a customer/product is absent or belongs to another company.
  - No `SECURITY DEFINER` functions, no non-`security_invoker` views, and `BEFORE TRUNCATE` trigger (`prevent_business_truncate`) blocking `TRUNCATE` for both roles.
  - Hyperdrive query caching disabled and raw rows/tenant credentials excluded from logs and tool errors (`SafeToolError`).

## Tools Exposed

1. `list_orders` (`readOnlyHint: true`): Filtered (`customerId`, `productId`, `status`, `fromDate`, `toDate`) keyset cursor-paginated order history (`limit` 1–25).
2. `get_sales_summary` (`readOnlyHint: true`): Compact totals grouped by `month`, `product`, or `customer`.
3. `create_order` (`readOnlyHint: false`): Transactional order + `order_items` insert copying `products.catalog_price` into `order_items.unit_price`.
4. `describe_schema`, `answer_business_question`, `compare_designs`, and `list_company_members` (admin-only D1 check), all protected by `requireMcpAuth` + live D1 role resolution + `forTenant()`.

## Which Check Catches Which Bug (Planted Bug Verification in `test/db.test.ts`)

| Planted Bug | Caught by RLS Data Matrix? | Check That Catches It |
| --- | --- | --- |
| `INSERT` policy changed to `WITH CHECK (true)` | **Yes** | Data matrix attempts `INSERT` into `orders` stamped with Alice's `org_id` while `app.tenant_id = Bob`. |
| Query executed outside `forTenant` / stale session `SET` | **Yes** | Data matrix queries `orders` with unset or prior session setting and verifies forced RLS fails closed (`0` rows). |
| Query missing `WHERE org_id = $1` | **No** (RLS masks it while active) | Both (1) static audit of every business SQL query in `src/sales-queries.ts` for `org_id` filtering and (2) running tools against an unforced/no-RLS database test to verify `org_id` filters hold independently. |

## Setup, Live Verification & Checklist

- [x] Created Step 06 D1 auth database (`3efeddfe-b110-4578-924a-e1e8c385903f`) and applied `0001_better_auth.sql` locally and remotely.
- [x] Applied migrations `001`–`005` on Neon `step-06` (`ep-billowing-art-bivmz3ue.c-5.ap-southeast-1.aws.neon.tech`), configured `stockroom_app` (`NOBYPASSRLS`) with Forced RLS, created Hyperdrive config `b63bd45491e2415da5ec97512478e839` (`caching.disabled: true`, confirmed via `cf hyperdrive get`), updated `cloudflare.config.ts`, deployed Worker (`https://learn-mcp-step-06.tahaawan599.workers.dev/mcp`), and seeded `taha's Workspace` (`203eb4bc-60b6-4c93-ace0-d8fa45d1c581`).
- [x] Tested cursor pagination (`list_orders`), `get_sales_summary`, and transactional `create_order` end-to-end through Hyperdrive in **Claude** (`claude.png`, created `ord-2026-12-ee625f83`) and **ChatGPT** (`chatgpt.png` & `step06-screenShots/`, created `ord-2026-12-97ec4f59`), and verified both new orders persisted in Neon Postgres.

### Reflection

- **What I learned:** I learned how to connect Neon PostgreSQL with Cloudflare Hyperdrive, use connection pooling, enforce Row-Level Security, and build transactional order operations through MCP tools.

- **What was hard:** Configuring Hyperdrive was challenging because of database credential errors and an incorrect connection host. I resolved the configuration issues and verified the production API endpoints and database operations.

- **What I will learn next:** I will learn more about advanced MCP tools, database security, production deployment, and building reliable AI-powered applications.