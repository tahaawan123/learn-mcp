-- Step 06 Migration 005: Least-privilege connector role + Forced Row-Level Security (RLS)
-- Implements book lessons 19.8, 19.9, and 19.10:
--   1. Dedicated SQL role `stockroom_app` created with NOBYPASSRLS (never via Neon Console / neon_superuser).
--   2. ENABLE + FORCE ROW LEVEL SECURITY on every business table so table owners cannot skip policies.
--   3. Policy applies to ALL roles (using `current_setting('app.tenant_id', true)`) so missing context fails closed.
--   4. TRUNCATE revoked and blocked by a trigger for both roles, no schema DDL or schema_migrations access.

DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockroom_app') THEN
		CREATE ROLE stockroom_app WITH
			LOGIN
			NOSUPERUSER
			NOCREATEDB
			NOCREATEROLE
			NOINHERIT
			NOBYPASSRLS
			NOREPLICATION;
	ELSE
		ALTER ROLE stockroom_app WITH
			LOGIN
			NOSUPERUSER
			NOCREATEDB
			NOCREATEROLE
			NOINHERIT
			NOBYPASSRLS
			NOREPLICATION;
	END IF;
END
$$;

-- Least-privilege table grants: no schema creation, no TRUNCATE, no DELETE, no schema_migrations access.
REVOKE CREATE ON SCHEMA public FROM PUBLIC, stockroom_app;
REVOKE ALL ON SCHEMA staging FROM PUBLIC, stockroom_app;
GRANT USAGE ON SCHEMA public, staging TO stockroom_app;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, stockroom_app;
REVOKE ALL ON ALL TABLES IN SCHEMA staging FROM PUBLIC, stockroom_app;

GRANT SELECT ON categories, customers, products TO stockroom_app;
GRANT SELECT, INSERT, UPDATE ON orders, order_items TO stockroom_app;
GRANT SELECT ON staging.flat_sales TO stockroom_app;

REVOKE TRUNCATE ON categories, customers, products, orders, order_items, staging.flat_sales
	FROM PUBLIC, stockroom_app;

-- Trigger blocking TRUNCATE even for the table owner (lesson 19.10: RLS does not apply to TRUNCATE).
-- Uses default SECURITY INVOKER (never SECURITY DEFINER).
CREATE OR REPLACE FUNCTION prevent_business_truncate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
BEGIN
	RAISE EXCEPTION 'TRUNCATE is disabled on multi-tenant business table %.%', TG_TABLE_SCHEMA, TG_TABLE_NAME;
END;
$$;

-- Enforce + force RLS and attach policies + TRUNCATE guards across every business table.
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON categories;
CREATE POLICY tenant_isolation ON categories
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON customers;
CREATE POLICY tenant_isolation ON customers
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE products FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON products;
CREATE POLICY tenant_isolation ON products
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON orders;
CREATE POLICY tenant_isolation ON orders
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON order_items;
CREATE POLICY tenant_isolation ON order_items
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE staging.flat_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE staging.flat_sales FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON staging.flat_sales;
CREATE POLICY tenant_isolation ON staging.flat_sales
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));

DROP TRIGGER IF EXISTS no_truncate_categories ON categories;
CREATE TRIGGER no_truncate_categories BEFORE TRUNCATE ON categories FOR EACH STATEMENT EXECUTE FUNCTION prevent_business_truncate();
DROP TRIGGER IF EXISTS no_truncate_customers ON customers;
CREATE TRIGGER no_truncate_customers BEFORE TRUNCATE ON customers FOR EACH STATEMENT EXECUTE FUNCTION prevent_business_truncate();
DROP TRIGGER IF EXISTS no_truncate_products ON products;
CREATE TRIGGER no_truncate_products BEFORE TRUNCATE ON products FOR EACH STATEMENT EXECUTE FUNCTION prevent_business_truncate();
DROP TRIGGER IF EXISTS no_truncate_orders ON orders;
CREATE TRIGGER no_truncate_orders BEFORE TRUNCATE ON orders FOR EACH STATEMENT EXECUTE FUNCTION prevent_business_truncate();
DROP TRIGGER IF EXISTS no_truncate_order_items ON order_items;
CREATE TRIGGER no_truncate_order_items BEFORE TRUNCATE ON order_items FOR EACH STATEMENT EXECUTE FUNCTION prevent_business_truncate();
DROP TRIGGER IF EXISTS no_truncate_flat_sales ON staging.flat_sales;
CREATE TRIGGER no_truncate_flat_sales BEFORE TRUNCATE ON staging.flat_sales FOR EACH STATEMENT EXECUTE FUNCTION prevent_business_truncate();
