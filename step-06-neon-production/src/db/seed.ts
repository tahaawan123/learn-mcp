import type { QueryableDb } from "./client.ts";
import { forTenant } from "./tenant-db.ts";

export const DEMO_ORG_ID = "demo-stockroom";

export interface SeedResult {
	targetOrgId: string;
	copiedOrders: number;
	copiedOrderItems: number;
	copiedStagingRows: number;
}

/**
 * Copies the sample Stockroom dataset from `demo-stockroom` into `targetOrgId`
 * under FORCE ROW LEVEL SECURITY by reading within `forTenant(..., DEMO_ORG_ID)`
 * and inserting within `forTenant(..., targetOrgId)`.
 */
export async function seedCompanyFromDemo(
	db: QueryableDb,
	targetOrgId: string,
): Promise<SeedResult> {
	const cleanedOrgId = targetOrgId.trim();
	if (!cleanedOrgId || cleanedOrgId === DEMO_ORG_ID) {
		throw new Error("Provide a valid target company orgId different from demo-stockroom.");
	}

	const snapshot = await forTenant(db, DEMO_ORG_ID, async (tx) => {
		const [stagingRows, categories, customers, products, orders, orderItems] = await Promise.all([
			tx.query<{
				order_id: string;
				line_no: number;
				order_date: string | Date;
				order_status: string;
				customer_id: string;
				customer_name: string;
				customer_email: string;
				customer_city: string;
				product_id: string;
				product_name: string;
				category_name: string;
				quantity: string;
				unit_price: string | number;
				line_total: string | number;
			}>(
				`SELECT order_id, line_no, order_date, order_status, customer_id, customer_name,
				        customer_email, customer_city, product_id, product_name, category_name,
				        quantity, unit_price, line_total
				 FROM staging.flat_sales WHERE org_id = $1`,
				[DEMO_ORG_ID],
			),
			tx.query<{ category_id: string; name: string }>(
				"SELECT category_id, name FROM categories WHERE org_id = $1",
				[DEMO_ORG_ID],
			),
			tx.query<{ customer_id: string; name: string; email: string; city: string }>(
				"SELECT customer_id, name, email, city FROM customers WHERE org_id = $1",
				[DEMO_ORG_ID],
			),
			tx.query<{
				product_id: string;
				category_id: string;
				sku: string;
				name: string;
				catalog_price: string | number;
			}>(
				"SELECT product_id, category_id, sku, name, catalog_price FROM products WHERE org_id = $1",
				[DEMO_ORG_ID],
			),
			tx.query<{
				order_id: string;
				customer_id: string;
				order_date: string | Date;
				status: string;
			}>("SELECT order_id, customer_id, order_date, status FROM orders WHERE org_id = $1", [
				DEMO_ORG_ID,
			]),
			tx.query<{
				order_id: string;
				line_no: number;
				product_id: string;
				quantity: number;
				unit_price: string | number;
			}>(
				"SELECT order_id, line_no, product_id, quantity, unit_price FROM order_items WHERE org_id = $1",
				[DEMO_ORG_ID],
			),
		]);

		return {
			stagingRows: stagingRows.rows,
			categories: categories.rows,
			customers: customers.rows,
			products: products.rows,
			orders: orders.rows,
			orderItems: orderItems.rows,
		};
	});

	return forTenant(db, cleanedOrgId, async (tx) => {
		for (const row of snapshot.stagingRows) {
			await tx.query(
				`INSERT INTO staging.flat_sales (
					org_id, order_id, line_no, order_date, order_status,
					customer_id, customer_name, customer_email, customer_city,
					product_id, product_name, category_name, quantity, unit_price, line_total
				)
				SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15
				WHERE NOT EXISTS (
					SELECT 1 FROM staging.flat_sales
					WHERE org_id = $1 AND order_id = $2 AND line_no = $3
				)`,
				[
					cleanedOrgId,
					row.order_id,
					row.line_no,
					row.order_date,
					row.order_status,
					row.customer_id,
					row.customer_name,
					row.customer_email,
					row.customer_city,
					row.product_id,
					row.product_name,
					row.category_name,
					row.quantity,
					row.unit_price,
					row.line_total,
				],
			);
		}

		for (const c of snapshot.categories) {
			await tx.query(
				`INSERT INTO categories (org_id, category_id, name)
				 VALUES ($1, $2, $3)
				 ON CONFLICT (org_id, category_id) DO NOTHING`,
				[cleanedOrgId, c.category_id, c.name],
			);
		}

		for (const cu of snapshot.customers) {
			await tx.query(
				`INSERT INTO customers (org_id, customer_id, name, email, city)
				 VALUES ($1, $2, $3, $4, $5)
				 ON CONFLICT (org_id, customer_id) DO NOTHING`,
				[cleanedOrgId, cu.customer_id, cu.name, cu.email, cu.city],
			);
		}

		for (const p of snapshot.products) {
			await tx.query(
				`INSERT INTO products (org_id, product_id, category_id, sku, name, catalog_price)
				 VALUES ($1, $2, $3, $4, $5, $6)
				 ON CONFLICT (org_id, product_id) DO NOTHING`,
				[cleanedOrgId, p.product_id, p.category_id, p.sku, p.name, p.catalog_price],
			);
		}

		for (const o of snapshot.orders) {
			await tx.query(
				`INSERT INTO orders (org_id, order_id, customer_id, order_date, status)
				 VALUES ($1, $2, $3, $4, $5)
				 ON CONFLICT (org_id, order_id) DO NOTHING`,
				[cleanedOrgId, o.order_id, o.customer_id, o.order_date, o.status],
			);
		}

		for (const oi of snapshot.orderItems) {
			await tx.query(
				`INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
				 VALUES ($1, $2, $3, $4, $5, $6)
				 ON CONFLICT (org_id, order_id, line_no) DO NOTHING`,
				[cleanedOrgId, oi.order_id, oi.line_no, oi.product_id, oi.quantity, oi.unit_price],
			);
		}

		const counts = await tx.query<{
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

		return {
			targetOrgId: cleanedOrgId,
			copiedOrders: Number(counts.rows[0]?.orders_count ?? 0),
			copiedOrderItems: Number(counts.rows[0]?.items_count ?? 0),
			copiedStagingRows: Number(counts.rows[0]?.staging_count ?? 0),
		};
	});
}
