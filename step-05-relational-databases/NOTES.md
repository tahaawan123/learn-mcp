# Step 05: Relational Databases and Normal Forms with Neon — Notes

**Live MCP URL:** `https://learn-mcp-step-05.tahaawan599.workers.dev/mcp`

## Architecture Summary

- **Auth stays in Cloudflare D1 (`learn-mcp-step-05-auth`):** Better Auth (`jwt()`, `organization()`, `mcp()`, `cimd()`) issues scoped JWT tokens containing `sub` and `orgId`, and every `/mcp` call re-checks live company membership and role in D1.
- **Business Data moves to Neon Postgres:** KV notes tools and the `NOTES` binding from Steps 2–4 are removed and replaced by a relational sales schema (`categories`, `customers`, `products`, `orders`, `order_items`) plus `staging.flat_sales`.
- **Worker Postgres Connection (`src/db/client.ts`):** Uses `node-postgres` (`pg.Client`) with an attached `error` listener on every client so dropped connections are logged instead of terminating the Worker request.
- **Numbered Migrations & Seeding (`db/migrations/` + `scripts/`):**
  - `npm run db:migrate` applies `001`–`004` in order inside transactions and tracks executed files in `schema_migrations`.
  - `npm run db:seed <orgId>` copies the sample `demo-stockroom` sales dataset into the signed-in user's personal `org_id`.

## Normalization Walkthrough (Flat Spreadsheet -> 1NF -> 2NF -> 3NF)

### Starting Point: Unnormalized `staging.flat_sales` (`001_staging_flat_sales.sql`)

One flat spreadsheet row per order line causes all three classic anomalies plus a 1NF failure:
- **Update anomaly:** Customer `Karachi Foods` appears with `customer_city = 'Karachi'` on older rows and `'Karachi South'` on newer rows; `Thermal Printer` was renamed `'Thermal Label Printer'` only on later rows.
- **Insert anomaly:** You cannot record a new category or catalog product (`Warehouse Robotics` / `Autonomous Shelf Scanner`) without inventing a fake order.
- **Delete anomaly:** Deleting an order row can erase the last record of a customer or product.
- **Multi-value cell:** `ord-2026-03` and `ord-2026-09` pack comma-separated IDs, names, and quantities (`'1, 8'`) into single cells.

### First Normal Form — 1NF (`002_1nf_sales.sql`)
- **Rule:** Every cell holds one atomic value; no repeating groups.
- **Violation fixed:** `staging.flat_sales.product_id`, `product_name`, and `quantity` packed multiple items into comma-separated strings.
- **Fix (`staging.sales_1nf`):** Split multi-item orders into individual typed rows with `PRIMARY KEY (org_id, order_id, line_no)` and `CHECK (quantity > 0)`.

### Second Normal Form — 2NF (`003_2nf_sales.sql`)
- **Rule:** Every non-key column must depend on the **whole** composite key `(org_id, order_id, line_no)`, not part of it.
- **Violations fixed:**
  - `order_date`, `order_status`, `customer_id`, `customer_name`, `customer_email`, `customer_city` depended only on `(org_id, order_id)`.
  - `product_sku`, `product_name`, `category_id`, `category_name`, `catalog_price` depended only on `(org_id, product_id)`.
- **Fix:** Split into `staging.orders_2nf`, `staging.products_2nf`, and `staging.order_items_2nf`.

### Third Normal Form — 3NF (`004_3nf_sales.sql`)
- **Rule:** No non-key column may depend on another non-key column (remove transitive dependencies).
- **Violations fixed:**
  - In `orders_2nf`, `customer_name`, `customer_email`, and `customer_city` depended on `customer_id` (a non-key attribute), not on `order_id`.
  - In `products_2nf`, `category_name` depended on `category_id`, not on `product_id`.
- **Fix:** Extracted `customers` and `categories` tables, giving 5 clean tables (`categories`, `customers`, `products`, `orders`, `order_items`) where **every primary key and foreign key includes `org_id`** (`(org_id, order_id)`, `(org_id, customer_id)`, etc.) so cross-tenant foreign-key references are impossible at the database level.
- **Intentional copy kept on purpose:** `order_items.unit_price` intentionally stays on each order line (even though `products.catalog_price` exists) so historical invoices (`195.00` for earlier `Thermal Label Printer` orders) never silently change when `catalog_price` rises to `215.00`.

### Entity-Relationship Diagram (3NF Schema)

```mermaid
erDiagram
    categories {
        text org_id PK
        text category_id PK
        text name
    }
    customers {
        text org_id PK
        text customer_id PK
        text name
        text email
        text city
    }
    products {
        text org_id PK
        text product_id PK
        text category_id FK
        text sku
        text name
        numeric catalog_price
    }
    orders {
        text org_id PK
        text order_id PK
        text customer_id FK
        date order_date
        text status
    }
    order_items {
        text org_id PK
        text order_id PK,FK
        integer line_no PK
        text product_id FK
        integer quantity
        numeric unit_price
    }

    categories ||--o{ products : "has (org_id, category_id)"
    customers ||--o{ orders : "places (org_id, customer_id)"
    orders ||--|{ order_items : "contains (org_id, order_id)"
    products ||--o{ order_items : "ordered in (org_id, product_id)"
```

## Read-Only Sales Tools Exposed

1. `describe_schema` (`readOnlyHint: true`): Inspects live Postgres `information_schema` columns, primary keys, and foreign keys without sample rows.
2. `answer_business_question` (`readOnlyHint: true`): Runs one of ten fixed, reviewed, parameterized analytics queries (`monthly_revenue`, `top_products`, `best_customers`, `revenue_by_category`, `city_sales_summary`, `recent_orders`, `price_variance_history`, `average_order_value`, `repeat_customers`, `order_status_breakdown`) scoped strictly to `tenant.orgId`. Never accepts raw SQL from the model.
3. `compare_designs` (`readOnlyHint: true`): Runs fixed queries against both `staging.flat_sales` and the 3NF tables (`customer_city_drift`, `product_rename_anomaly`, `multi_product_cells`, `monthly_revenue_accuracy`).
4. `list_company_members` (`readOnlyHint: true`, admin-only): Lists company members from D1 after verifying live admin role.

## Setup, Live Verification & Checklist

- [x] Created Step 05 D1 auth database (`1835640e-1588-4e4c-b271-873f628ad1d1`) and applied `0001_better_auth.sql` locally and remotely.
- [x] Created Neon project & `step-05` branch, set `DATABASE_URL` in git-ignored `.dev.vars`, and ran `npm run db:migrate` (`001`–`004` applied; `schema_migrations` recorded).
- [x] Deployed with `BETTER_AUTH_SECRET` and `DATABASE_URL` (`https://learn-mcp-step-05.tahaawan599.workers.dev/mcp`), verified live endpoints (`GET /` -> `200`, `POST /mcp` unauthenticated -> `401`), and seeded signed-in company `febe8189-2681-4844-946f-1fc9d18630dd` (`13` orders, `16` order items, `14` staging rows).
- [x] Tested schema explanation, 3 business questions (`monthly_revenue` peak August 2026 = `1,100`; top product `Thermal Label Printer` = `2,090`; best customer `Karachi Foods` = `1,685`), and `customer_city_drift` anomaly comparison in **Claude** (`claude.png`, `claudemcp.png`, `claudechat1.png`–`claudechat5.png`).
- [x] Tested all 5 tool calls cleanly in **ChatGPT** against `Taha's Workspace` (`febe8189-2681-4844-946f-1fc9d18630dd`) (`chatgpt.png`, `chatgptmcp.png`, `chatgptchat1.png`, `chatgptchat2.png`, `chat3.png`, `chat4.png`).

### Reflection

- **What I learned:** I learned how relational databases work and why database normalization is important. I understood the differences between 1NF, 2NF, and 3NF, how primary and foreign keys connect tables, and why `unit_price` is stored in `order_items` to keep historical order prices unchanged.

- **What was hard and how I got past it:** Understanding composite keys, relationships between tables, and the differences between normalization forms was challenging. I went through the database schema, migration files, and test results to understand how the data is organized and why each table is needed.

- **What I will learn next on my own:** I want to improve my SQL skills, learn more about advanced database queries and indexing, and explore how to build efficient database systems for real-world applications.
