import type { QueryableDb } from "./client.ts";

export const DEMO_ORG_ID = "demo-stockroom";

export interface SeedResult {
	targetOrgId: string;
	copiedOrders: number;
	copiedOrderItems: number;
	copiedStagingRows: number;
}

/**
 * Copies the sample Stockroom dataset from `demo-stockroom` into `targetOrgId`
 * inside a single transaction so a signed-in user sees realistic data in their
 * own company workspace without touching other tenants.
 */
export async function seedCompanyFromDemo(
	db: QueryableDb,
	targetOrgId: string,
): Promise<SeedResult> {
	const cleanedOrgId = targetOrgId.trim();
	if (!cleanedOrgId || cleanedOrgId === DEMO_ORG_ID) {
		throw new Error("Provide a valid target company orgId different from demo-stockroom.");
	}

	await db.query("BEGIN");
	try {
		await db.query(
			`INSERT INTO staging.flat_sales (
				org_id, order_id, line_no, order_date, order_status,
				customer_id, customer_name, customer_email, customer_city,
				product_id, product_name, category_name, quantity, unit_price, line_total
			)
			SELECT $1, order_id, line_no, order_date, order_status,
			       customer_id, customer_name, customer_email, customer_city,
			       product_id, product_name, category_name, quantity, unit_price, line_total
			FROM staging.flat_sales src
			WHERE src.org_id = $2
			  AND NOT EXISTS (
			    SELECT 1 FROM staging.flat_sales dst
			    WHERE dst.org_id = $1 AND dst.order_id = src.order_id AND dst.line_no = src.line_no
			  )`,
			[cleanedOrgId, DEMO_ORG_ID],
		);

		await db.query(
			`INSERT INTO categories (org_id, category_id, name)
			 SELECT $1, category_id, name
			 FROM categories
			 WHERE org_id = $2
			 ON CONFLICT (org_id, category_id) DO NOTHING`,
			[cleanedOrgId, DEMO_ORG_ID],
		);

		await db.query(
			`INSERT INTO customers (org_id, customer_id, name, email, city)
			 SELECT $1, customer_id, name, email, city
			 FROM customers
			 WHERE org_id = $2
			 ON CONFLICT (org_id, customer_id) DO NOTHING`,
			[cleanedOrgId, DEMO_ORG_ID],
		);

		await db.query(
			`INSERT INTO products (org_id, product_id, category_id, sku, name, catalog_price)
			 SELECT $1, product_id, category_id, sku, name, catalog_price
			 FROM products
			 WHERE org_id = $2
			 ON CONFLICT (org_id, product_id) DO NOTHING`,
			[cleanedOrgId, DEMO_ORG_ID],
		);

		await db.query(
			`INSERT INTO orders (org_id, order_id, customer_id, order_date, status)
			 SELECT $1, order_id, customer_id, order_date, status
			 FROM orders
			 WHERE org_id = $2
			 ON CONFLICT (org_id, order_id) DO NOTHING`,
			[cleanedOrgId, DEMO_ORG_ID],
		);

		await db.query(
			`INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
			 SELECT $1, order_id, line_no, product_id, quantity, unit_price
			 FROM order_items
			 WHERE org_id = $2
			 ON CONFLICT (org_id, order_id, line_no) DO NOTHING`,
			[cleanedOrgId, DEMO_ORG_ID],
		);

		const counts = await db.query<{
			orders_count: number;
			items_count: number;
			staging_count: number;
		}>(
			`SELECT
				(SELECT COUNT(*)::int FROM orders WHERE org_id = $1) AS orders_count,
				(SELECT COUNT(*)::int FROM order_items WHERE org_id = $1) AS items_count,
				(SELECT COUNT(*)::int FROM staging.flat_sales WHERE org_id = $1) AS staging_count`,
			[cleanedOrgId],
		);

		await db.query("COMMIT");

		return {
			targetOrgId: cleanedOrgId,
			copiedOrders: Number(counts.rows[0]?.orders_count ?? 0),
			copiedOrderItems: Number(counts.rows[0]?.items_count ?? 0),
			copiedStagingRows: Number(counts.rows[0]?.staging_count ?? 0),
		};
	} catch (error) {
		await db.query("ROLLBACK").catch(() => {});
		throw error;
	}
}
