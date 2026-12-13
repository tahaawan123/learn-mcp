-- Step 05 Migration 004: Third Normal Form (3NF) + Multi-Tenant Composite Keys
-- Rule: No non-key column may depend on another non-key column (remove transitive dependencies).
-- Violated in 003 by:
--   * staging.orders_2nf: customer_name, customer_email, customer_city depend on customer_id, not order_id
--   * staging.products_2nf: category_name depends on category_id, not product_id
-- Copy kept on purpose:
--   * order_items.unit_price stores the historical price at the time of sale, independent of products.catalog_price.

CREATE TABLE IF NOT EXISTS categories (
	org_id TEXT NOT NULL,
	category_id TEXT NOT NULL,
	name TEXT NOT NULL CHECK (length(trim(name)) > 0),
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	PRIMARY KEY (org_id, category_id),
	UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS customers (
	org_id TEXT NOT NULL,
	customer_id TEXT NOT NULL,
	name TEXT NOT NULL CHECK (length(trim(name)) > 0),
	email TEXT NOT NULL CHECK (position('@' IN email) > 1),
	city TEXT NOT NULL CHECK (length(trim(city)) > 0),
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	PRIMARY KEY (org_id, customer_id),
	UNIQUE (org_id, email)
);

CREATE TABLE IF NOT EXISTS products (
	org_id TEXT NOT NULL,
	product_id TEXT NOT NULL,
	category_id TEXT NOT NULL,
	sku TEXT NOT NULL CHECK (length(trim(sku)) > 0),
	name TEXT NOT NULL CHECK (length(trim(name)) > 0),
	catalog_price NUMERIC(10, 2) NOT NULL CHECK (catalog_price >= 0),
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	PRIMARY KEY (org_id, product_id),
	UNIQUE (org_id, sku),
	FOREIGN KEY (org_id, category_id) REFERENCES categories (org_id, category_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS orders (
	org_id TEXT NOT NULL,
	order_id TEXT NOT NULL,
	customer_id TEXT NOT NULL,
	order_date DATE NOT NULL,
	status TEXT NOT NULL CHECK (status IN ('completed', 'pending', 'cancelled')),
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	PRIMARY KEY (org_id, order_id),
	FOREIGN KEY (org_id, customer_id) REFERENCES customers (org_id, customer_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS order_items (
	org_id TEXT NOT NULL,
	order_id TEXT NOT NULL,
	line_no INTEGER NOT NULL CHECK (line_no > 0),
	product_id TEXT NOT NULL,
	quantity INTEGER NOT NULL CHECK (quantity > 0),
	unit_price NUMERIC(10, 2) NOT NULL CHECK (unit_price >= 0),
	PRIMARY KEY (org_id, order_id, line_no),
	FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, order_id) ON DELETE RESTRICT,
	FOREIGN KEY (org_id, product_id) REFERENCES products (org_id, product_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_orders_org_date ON orders (org_id, order_date DESC);
CREATE INDEX IF NOT EXISTS idx_orders_org_customer ON orders (org_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_order_items_org_product ON order_items (org_id, product_id);

-- Load normalized 3NF rows from staging 2NF tables
INSERT INTO categories (org_id, category_id, name)
SELECT DISTINCT org_id, category_id, category_name
FROM staging.products_2nf
ON CONFLICT (org_id, category_id) DO NOTHING;

INSERT INTO customers (org_id, customer_id, name, email, city)
SELECT DISTINCT ON (org_id, customer_id)
	org_id, customer_id, customer_name, customer_email, customer_city
FROM staging.orders_2nf
ORDER BY org_id, customer_id, order_date DESC
ON CONFLICT (org_id, customer_id) DO NOTHING;

INSERT INTO products (org_id, product_id, category_id, sku, name, catalog_price)
SELECT org_id, product_id, category_id, sku, name, catalog_price
FROM staging.products_2nf
ON CONFLICT (org_id, product_id) DO NOTHING;

-- Demonstrate insert anomaly is resolved: add a category & product with no orders yet
INSERT INTO categories (org_id, category_id, name)
VALUES ('demo-stockroom', 'cat-robotics', 'Warehouse Robotics')
ON CONFLICT (org_id, category_id) DO NOTHING;

INSERT INTO products (org_id, product_id, category_id, sku, name, catalog_price)
VALUES ('demo-stockroom', 'prod-scanner-pro', 'cat-robotics', 'SKU-ROB-001', 'Autonomous Shelf Scanner', 490.00)
ON CONFLICT (org_id, product_id) DO NOTHING;

INSERT INTO orders (org_id, order_id, customer_id, order_date, status)
SELECT org_id, order_id, customer_id, order_date, order_status
FROM staging.orders_2nf
ON CONFLICT (org_id, order_id) DO NOTHING;

INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
SELECT org_id, order_id, line_no, product_id, quantity, unit_price
FROM staging.order_items_2nf
ON CONFLICT (org_id, order_id, line_no) DO NOTHING;
