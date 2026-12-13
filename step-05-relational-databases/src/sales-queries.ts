import { z } from "zod";
import type { QueryableDb } from "./db/client.ts";

export const SchemaScopeSchema = z.enum(["all", "normalized", "staging"]).default("all");

export const BusinessQuestionSchema = z.enum([
	"monthly_revenue",
	"top_products",
	"best_customers",
	"revenue_by_category",
	"city_sales_summary",
	"recent_orders",
	"price_variance_history",
	"average_order_value",
	"repeat_customers",
	"order_status_breakdown",
]);

export type BusinessQuestion = z.infer<typeof BusinessQuestionSchema>;

export const DesignTopicSchema = z.enum([
	"customer_city_drift",
	"product_rename_anomaly",
	"multi_product_cells",
	"monthly_revenue_accuracy",
]);

export type DesignTopic = z.infer<typeof DesignTopicSchema>;

export interface ColumnSchemaInfo {
	name: string;
	type: string;
	nullable: boolean;
	isPrimaryKey: boolean;
	references?: string;
}

export interface TableSchemaInfo {
	schema: string;
	table: string;
	purpose: string;
	columns: ColumnSchemaInfo[];
}

const TABLE_PURPOSES: Record<string, string> = {
	"public.categories": "3NF: Canonical product categories owned per org_id.",
	"public.customers":
		"3NF: Canonical customer master (one city and email per customer per org_id).",
	"public.products": "3NF: Product catalog linked to categories by (org_id, category_id).",
	"public.orders": "3NF: Order headers linked to customers by (org_id, customer_id).",
	"public.order_items":
		"3NF + deliberate copy: Line items linked to orders & products, keeping unit_price at time of sale.",
	"staging.flat_sales":
		"Unnormalized source spreadsheet with repeated customer/product columns and multi-item cells.",
};

/**
 * Reads table columns, primary keys, and foreign keys from Postgres information_schema
 * without returning sample rows so the response stays compact for the model context.
 */
export async function describeSalesSchema(
	db: QueryableDb,
	scope: z.infer<typeof SchemaScopeSchema>,
): Promise<{ tables: TableSchemaInfo[]; designNotes: string[] }> {
	const allowedSchemas =
		scope === "normalized" ? ["public"] : scope === "staging" ? ["staging"] : ["public", "staging"];

	const allowedTables = new Set(Object.keys(TABLE_PURPOSES));

	const colResult = await db.query<{
		table_schema: string;
		table_name: string;
		column_name: string;
		data_type: string;
		is_nullable: string;
	}>(
		`SELECT c.table_schema, c.table_name, c.column_name, c.data_type, c.is_nullable
		 FROM information_schema.columns c
		 WHERE c.table_schema = ANY($1::text[])
		 ORDER BY c.table_schema ASC, c.table_name ASC, c.ordinal_position ASC`,
		[allowedSchemas],
	);

	const pkResult = await db.query<{
		table_schema: string;
		table_name: string;
		column_name: string;
	}>(
		`SELECT tc.table_schema, tc.table_name, kcu.column_name
		 FROM information_schema.table_constraints tc
		 INNER JOIN information_schema.key_column_usage kcu
		   ON tc.constraint_name = kcu.constraint_name
		  AND tc.table_schema = kcu.table_schema
		 WHERE tc.constraint_type = 'PRIMARY KEY'
		   AND tc.table_schema = ANY($1::text[])`,
		[allowedSchemas],
	);

	const fkResult = await db.query<{
		table_schema: string;
		table_name: string;
		column_name: string;
		foreign_schema: string;
		foreign_table: string;
		foreign_column: string;
	}>(
		`SELECT tc.table_schema,
		        tc.table_name,
		        kcu.column_name,
		        ccu.table_schema AS foreign_schema,
		        ccu.table_name AS foreign_table,
		        ccu.column_name AS foreign_column
		 FROM information_schema.table_constraints tc
		 INNER JOIN information_schema.key_column_usage kcu
		   ON tc.constraint_name = kcu.constraint_name
		  AND tc.table_schema = kcu.table_schema
		 INNER JOIN information_schema.constraint_column_usage ccu
		   ON tc.constraint_name = ccu.constraint_name
		  AND tc.constraint_schema = ccu.constraint_schema
		 WHERE tc.constraint_type = 'FOREIGN KEY'
		   AND tc.table_schema = ANY($1::text[])`,
		[allowedSchemas],
	);

	const pkSet = new Set(
		pkResult.rows.map((r) => `${r.table_schema}.${r.table_name}.${r.column_name}`),
	);
	const fkMap = new Map<string, string>();
	for (const fk of fkResult.rows) {
		const key = `${fk.table_schema}.${fk.table_name}.${fk.column_name}`;
		if (!fkMap.has(key)) {
			fkMap.set(key, `${fk.foreign_schema}.${fk.foreign_table}.${fk.foreign_column}`);
		}
	}

	const grouped = new Map<string, TableSchemaInfo>();
	for (const row of colResult.rows) {
		const fullTable = `${row.table_schema}.${row.table_name}`;
		if (!allowedTables.has(fullTable)) {
			continue;
		}
		let entry = grouped.get(fullTable);
		if (!entry) {
			entry = {
				schema: row.table_schema,
				table: row.table_name,
				purpose: TABLE_PURPOSES[fullTable] ?? "",
				columns: [],
			};
			grouped.set(fullTable, entry);
		}
		const colKey = `${fullTable}.${row.column_name}`;
		const ref = fkMap.get(colKey);
		entry.columns.push({
			name: row.column_name,
			type: row.data_type,
			nullable: row.is_nullable === "YES",
			isPrimaryKey: pkSet.has(colKey),
			...(ref ? { references: ref } : {}),
		});
	}

	return {
		tables: [...grouped.values()],
		designNotes: [
			"Every normalized table uses (org_id, ...) composite primary keys and composite foreign keys so no tenant row can reference another company's row.",
			"order_items.unit_price stores historical unit price at sale time intentionally so catalog price updates never rewrite past invoices.",
		],
	};
}

/**
 * Runs one of ten fixed, reviewed, parameterized SQL analytics queries scoped strictly to `orgId`.
 * Never accepts arbitrary SQL from the model.
 */
export async function answerBusinessQuestion(
	db: QueryableDb,
	orgId: string,
	question: BusinessQuestion,
	limit: number,
): Promise<{
	question: BusinessQuestion;
	description: string;
	rows: Record<string, unknown>[];
}> {
	switch (question) {
		case "monthly_revenue": {
			const res = await db.query(
				`SELECT to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS month,
				        COUNT(DISTINCT o.order_id)::int AS order_count,
				        COALESCE(SUM(oi.quantity * oi.unit_price), 0)::float8 AS revenue
				 FROM orders o
				 INNER JOIN order_items oi
				   ON oi.org_id = o.org_id AND oi.order_id = o.order_id
				 WHERE o.org_id = $1 AND o.status = 'completed'
				 GROUP BY date_trunc('month', o.order_date)
				 ORDER BY month DESC
				 LIMIT $2`,
				[orgId, limit],
			);
			return {
				question,
				description: "Completed monthly revenue and order counts from normalized 3NF tables.",
				rows: res.rows,
			};
		}

		case "top_products": {
			const res = await db.query(
				`SELECT p.product_id,
				        p.sku,
				        p.name AS product_name,
				        cat.name AS category_name,
				        COALESCE(SUM(oi.quantity), 0)::int AS units_sold,
				        COALESCE(SUM(oi.quantity * oi.unit_price), 0)::float8 AS revenue
				 FROM products p
				 INNER JOIN categories cat
				   ON cat.org_id = p.org_id AND cat.category_id = p.category_id
				 INNER JOIN order_items oi
				   ON oi.org_id = p.org_id AND oi.product_id = p.product_id
				 INNER JOIN orders o
				   ON o.org_id = oi.org_id AND o.order_id = oi.order_id
				 WHERE o.org_id = $1 AND o.status = 'completed'
				 GROUP BY p.product_id, p.sku, p.name, cat.name
				 ORDER BY revenue DESC, units_sold DESC
				 LIMIT $2`,
				[orgId, limit],
			);
			return {
				question,
				description: "Top-selling products ranked by completed revenue.",
				rows: res.rows,
			};
		}

		case "best_customers": {
			const res = await db.query(
				`SELECT c.customer_id,
				        c.name AS customer_name,
				        c.city,
				        COUNT(DISTINCT o.order_id)::int AS order_count,
				        COALESCE(SUM(oi.quantity * oi.unit_price), 0)::float8 AS total_spend
				 FROM customers c
				 INNER JOIN orders o
				   ON o.org_id = c.org_id AND o.customer_id = c.customer_id
				 INNER JOIN order_items oi
				   ON oi.org_id = o.org_id AND oi.order_id = o.order_id
				 WHERE o.org_id = $1 AND o.status = 'completed'
				 GROUP BY c.customer_id, c.name, c.city
				 ORDER BY total_spend DESC, order_count DESC
				 LIMIT $2`,
				[orgId, limit],
			);
			return {
				question,
				description: "Top customers ranked by total completed order spend.",
				rows: res.rows,
			};
		}

		case "revenue_by_category": {
			const res = await db.query(
				`SELECT cat.category_id,
				        cat.name AS category_name,
				        COUNT(DISTINCT p.product_id)::int AS products_sold,
				        COALESCE(SUM(oi.quantity), 0)::int AS units_sold,
				        COALESCE(SUM(oi.quantity * oi.unit_price), 0)::float8 AS revenue
				 FROM categories cat
				 LEFT JOIN products p
				   ON p.org_id = cat.org_id AND p.category_id = cat.category_id
				 LEFT JOIN order_items oi
				   ON oi.org_id = p.org_id AND oi.product_id = p.product_id
				 LEFT JOIN orders o
				   ON o.org_id = oi.org_id AND o.order_id = oi.order_id AND o.status = 'completed'
				 WHERE cat.org_id = $1
				 GROUP BY cat.category_id, cat.name
				 ORDER BY revenue DESC, cat.name ASC
				 LIMIT $2`,
				[orgId, limit],
			);
			return {
				question,
				description: "Revenue per category, including catalog categories with zero sales yet.",
				rows: res.rows,
			};
		}

		case "city_sales_summary": {
			const res = await db.query(
				`SELECT c.city,
				        COUNT(DISTINCT c.customer_id)::int AS customer_count,
				        COUNT(DISTINCT o.order_id)::int AS order_count,
				        COALESCE(SUM(oi.quantity * oi.unit_price), 0)::float8 AS revenue
				 FROM customers c
				 INNER JOIN orders o
				   ON o.org_id = c.org_id AND o.customer_id = c.customer_id
				 INNER JOIN order_items oi
				   ON oi.org_id = o.org_id AND oi.order_id = o.order_id
				 WHERE o.org_id = $1 AND o.status = 'completed'
				 GROUP BY c.city
				 ORDER BY revenue DESC, c.city ASC
				 LIMIT $2`,
				[orgId, limit],
			);
			return {
				question,
				description: "Completed orders and revenue grouped by each customer's canonical city.",
				rows: res.rows,
			};
		}

		case "recent_orders": {
			const res = await db.query(
				`SELECT o.order_id,
				        to_char(o.order_date, 'YYYY-MM-DD') AS order_date,
				        o.status,
				        c.name AS customer_name,
				        c.city,
				        COUNT(oi.line_no)::int AS line_count,
				        COALESCE(SUM(oi.quantity * oi.unit_price), 0)::float8 AS order_total
				 FROM orders o
				 INNER JOIN customers c
				   ON c.org_id = o.org_id AND c.customer_id = o.customer_id
				 INNER JOIN order_items oi
				   ON oi.org_id = o.org_id AND oi.order_id = o.order_id
				 WHERE o.org_id = $1
				 GROUP BY o.order_id, o.order_date, o.status, c.name, c.city
				 ORDER BY o.order_date DESC, o.order_id DESC
				 LIMIT $2`,
				[orgId, limit],
			);
			return {
				question,
				description: "Most recent orders with customer city, line count, and order total.",
				rows: res.rows,
			};
		}

		case "price_variance_history": {
			const res = await db.query(
				`SELECT o.order_id,
				        to_char(o.order_date, 'YYYY-MM-DD') AS order_date,
				        p.name AS product_name,
				        oi.quantity,
				        oi.unit_price::float8 AS sold_unit_price,
				        p.catalog_price::float8 AS current_catalog_price,
				        (p.catalog_price - oi.unit_price)::float8 AS price_diff
				 FROM order_items oi
				 INNER JOIN orders o
				   ON o.org_id = oi.org_id AND o.order_id = oi.order_id
				 INNER JOIN products p
				   ON p.org_id = oi.org_id AND p.product_id = oi.product_id
				 WHERE o.org_id = $1 AND oi.unit_price <> p.catalog_price
				 ORDER BY o.order_date ASC, o.order_id ASC
				 LIMIT $2`,
				[orgId, limit],
			);
			return {
				question,
				description:
					"Historical order lines where sold unit_price differs from current catalog_price (proving why unit_price is preserved).",
				rows: res.rows,
			};
		}

		case "average_order_value": {
			const res = await db.query(
				`WITH order_totals AS (
					SELECT o.order_id, SUM(oi.quantity * oi.unit_price) AS total
					FROM orders o
					INNER JOIN order_items oi
					  ON oi.org_id = o.org_id AND oi.order_id = o.order_id
					WHERE o.org_id = $1 AND o.status = 'completed'
					GROUP BY o.order_id
				)
				SELECT COUNT(*)::int AS completed_orders,
				       COALESCE(ROUND(AVG(total), 2), 0)::float8 AS average_order_value,
				       COALESCE(MIN(total), 0)::float8 AS min_order_value,
				       COALESCE(MAX(total), 0)::float8 AS max_order_value,
				       COALESCE(SUM(total), 0)::float8 AS total_revenue
				FROM order_totals`,
				[orgId],
			);
			return {
				question,
				description: "Summary statistics across completed orders.",
				rows: res.rows,
			};
		}

		case "repeat_customers": {
			const res = await db.query(
				`SELECT c.customer_id,
				        c.name AS customer_name,
				        c.city,
				        COUNT(DISTINCT o.order_id)::int AS completed_orders,
				        COALESCE(SUM(oi.quantity * oi.unit_price), 0)::float8 AS total_spend
				 FROM customers c
				 INNER JOIN orders o
				   ON o.org_id = c.org_id AND o.customer_id = c.customer_id
				 INNER JOIN order_items oi
				   ON oi.org_id = o.org_id AND oi.order_id = o.order_id
				 WHERE o.org_id = $1 AND o.status = 'completed'
				 GROUP BY c.customer_id, c.name, c.city
				 HAVING COUNT(DISTINCT o.order_id) >= 2
				 ORDER BY completed_orders DESC, total_spend DESC
				 LIMIT $2`,
				[orgId, limit],
			);
			return {
				question,
				description: "Customers with two or more completed orders.",
				rows: res.rows,
			};
		}

		case "order_status_breakdown": {
			const res = await db.query(
				`SELECT o.status,
				        COUNT(DISTINCT o.order_id)::int AS order_count,
				        COALESCE(SUM(oi.quantity * oi.unit_price), 0)::float8 AS gross_amount
				 FROM orders o
				 INNER JOIN order_items oi
				   ON oi.org_id = o.org_id AND oi.order_id = o.order_id
				 WHERE o.org_id = $1
				 GROUP BY o.status
				 ORDER BY order_count DESC, o.status ASC`,
				[orgId],
			);
			return {
				question,
				description: "Order counts and gross amounts split by order status.",
				rows: res.rows,
			};
		}
	}
}

/**
 * Compares flat spreadsheet queries in `staging.flat_sales` against the 3NF schema
 * to highlight concrete 1NF, update, insert, and delete anomalies.
 */
export async function compareDesigns(
	db: QueryableDb,
	orgId: string,
	topic: DesignTopic,
): Promise<{
	topic: DesignTopic;
	flatDesignResult: Record<string, unknown>[];
	normalizedDesignResult: Record<string, unknown>[];
	anomalyExplanation: string;
}> {
	switch (topic) {
		case "customer_city_drift": {
			const flatRes = await db.query(
				`SELECT customer_id,
				        customer_name,
				        ARRAY_AGG(DISTINCT customer_city ORDER BY customer_city) AS observed_cities,
				        COUNT(DISTINCT customer_city)::int AS distinct_city_count
				 FROM staging.flat_sales
				 WHERE org_id = $1
				 GROUP BY customer_id, customer_name
				 HAVING COUNT(DISTINCT customer_city) > 1
				 ORDER BY customer_name ASC`,
				[orgId],
			);
			const normRes = await db.query(
				`SELECT customer_id, name AS customer_name, city AS canonical_city
				 FROM customers
				 WHERE org_id = $1
				 ORDER BY name ASC`,
				[orgId],
			);
			return {
				topic,
				flatDesignResult: flatRes.rows,
				normalizedDesignResult: normRes.rows,
				anomalyExplanation:
					"Update anomaly in staging.flat_sales: Karachi Foods kept 'Karachi' in older rows after moving to 'Karachi South'. In 3NF, customers stores city once per customer.",
			};
		}

		case "product_rename_anomaly": {
			const flatRes = await db.query(
				`SELECT product_id,
				        ARRAY_AGG(DISTINCT product_name ORDER BY product_name) AS observed_names,
				        COUNT(DISTINCT product_name)::int AS name_variants
				 FROM staging.flat_sales
				 WHERE org_id = $1 AND position(',' IN product_id) = 0
				 GROUP BY product_id
				 HAVING COUNT(DISTINCT product_name) > 1
				 ORDER BY product_id ASC`,
				[orgId],
			);
			const normRes = await db.query(
				`SELECT product_id, sku, name AS canonical_name, catalog_price::float8 AS catalog_price
				 FROM products
				 WHERE org_id = $1
				 ORDER BY product_id ASC`,
				[orgId],
			);
			return {
				topic,
				flatDesignResult: flatRes.rows,
				normalizedDesignResult: normRes.rows,
				anomalyExplanation:
					"Update anomaly in staging.flat_sales: renaming 'Thermal Printer' to 'Thermal Label Printer' left older rows with the old name, splitting product reports. 3NF keeps one canonical name in products and preserves sold unit_price on order_items.",
			};
		}

		case "multi_product_cells": {
			const flatRes = await db.query(
				`SELECT order_id, product_id, product_name, quantity
				 FROM staging.flat_sales
				 WHERE org_id = $1 AND (position(',' IN product_id) > 0 OR position(',' IN quantity) > 0)
				 ORDER BY order_id ASC`,
				[orgId],
			);
			const normRes = await db.query(
				`SELECT oi.order_id, oi.line_no, p.name AS product_name, oi.quantity, oi.unit_price::float8 AS unit_price
				 FROM order_items oi
				 INNER JOIN products p
				   ON p.org_id = oi.org_id AND p.product_id = oi.product_id
				 WHERE oi.org_id = $1
				   AND oi.order_id IN (
				     SELECT order_id FROM staging.flat_sales
				     WHERE org_id = $1 AND position(',' IN product_id) > 0
				   )
				 ORDER BY oi.order_id ASC, oi.line_no ASC`,
				[orgId],
			);
			return {
				topic,
				flatDesignResult: flatRes.rows,
				normalizedDesignResult: normRes.rows,
				anomalyExplanation:
					"1NF violation in staging.flat_sales: orders ord-2026-03 and ord-2026-09 pack two products and quantities into comma-separated text cells, preventing accurate per-product SQL sums or foreign keys. In 1NF/3NF each item is its own typed row.",
			};
		}

		case "monthly_revenue_accuracy": {
			const flatRes = await db.query(
				`SELECT to_char(date_trunc('month', order_date), 'YYYY-MM') AS month,
				        SUM(line_total)::float8 AS flat_sum,
				        COUNT(*) FILTER (WHERE position(',' IN product_id) > 0)::int AS bundled_rows_unattributable_to_single_product
				 FROM staging.flat_sales
				 WHERE org_id = $1 AND order_status = 'completed'
				 GROUP BY date_trunc('month', order_date)
				 ORDER BY month DESC`,
				[orgId],
			);
			const normRes = await db.query(
				`SELECT to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS month,
				        SUM(oi.quantity * oi.unit_price)::float8 AS normalized_sum,
				        COUNT(oi.line_no)::int AS atomic_line_items
				 FROM orders o
				 INNER JOIN order_items oi
				   ON oi.org_id = o.org_id AND oi.order_id = o.order_id
				 WHERE o.org_id = $1 AND o.status = 'completed'
				 GROUP BY date_trunc('month', o.order_date)
				 ORDER BY month DESC`,
				[orgId],
			);
			return {
				topic,
				flatDesignResult: flatRes.rows,
				normalizedDesignResult: normRes.rows,
				anomalyExplanation:
					"In staging.flat_sales, bundled multi-product rows cannot be broken down accurately per product (quantity is stored as text '1, 8'), whereas normalized order_items calculates exact line revenue (quantity * unit_price).",
			};
		}
	}
}
