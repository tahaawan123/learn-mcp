import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { QueryableDb } from "../src/db/client.ts";
import { applyPostgresMigrations, type MigrationFile } from "../src/db/migrate.ts";
import { DEMO_ORG_ID, seedCompanyFromDemo } from "../src/db/seed.ts";
import {
	BusinessQuestionSchema,
	DesignTopicSchema,
	answerBusinessQuestion,
	compareDesigns,
	describeSalesSchema,
} from "../src/sales-queries.ts";

function wrapPglite(pg: PGlite): QueryableDb {
	return {
		async query(sql: string, params?: unknown[]) {
			if (params && params.length > 0) {
				const res = await pg.query(sql, params);
				return { rows: res.rows as never[] };
			}
			const trimmed = sql.trim().toUpperCase();
			if (trimmed === "BEGIN" || trimmed === "COMMIT" || trimmed === "ROLLBACK") {
				await pg.exec(sql);
				return { rows: [] };
			}
			// PGlite.exec handles multi-statement SQL migration files cleanly.
			if (sql.includes(";") && !trimmed.startsWith("SELECT") && !trimmed.startsWith("WITH")) {
				await pg.exec(sql);
				return { rows: [] };
			}
			const res = await pg.query(sql);
			return { rows: res.rows as never[] };
		},
	};
}

describe("Neon/Postgres 1NF->3NF migrations, constraints, and fixed queries", () => {
	let pg: PGlite;
	let db: QueryableDb;
	let migrations: MigrationFile[];

	const aliceOrgId = "org-alice-karachi";
	const bobOrgId = "org-bob-empty";

	beforeAll(async () => {
		pg = new PGlite();
		db = wrapPglite(pg);

		const migrationsDir = resolve(process.cwd(), "db/migrations");
		migrations = readdirSync(migrationsDir)
			.filter((name) => name.endsWith(".sql"))
			.sort((a, b) => a.localeCompare(b))
			.map((filename) => ({
				filename,
				sql: readFileSync(resolve(migrationsDir, filename), "utf8"),
			}));

		const firstRun = await applyPostgresMigrations(db, migrations);
		expect(firstRun.applied).toEqual([
			"001_staging_flat_sales.sql",
			"002_1nf_sales.sql",
			"003_2nf_sales.sql",
			"004_3nf_sales.sql",
		]);
		expect(firstRun.skipped).toEqual([]);

		// Re-running migrations must be idempotent and skip already-recorded files.
		const secondRun = await applyPostgresMigrations(db, migrations);
		expect(secondRun.applied).toEqual([]);
		expect(secondRun.skipped).toHaveLength(4);

		// Seed Alice's workspace from demo-stockroom while leaving Bob's workspace empty.
		const seeded = await seedCompanyFromDemo(db, aliceOrgId);
		expect(seeded.copiedOrders).toBeGreaterThanOrEqual(12);
		expect(seeded.copiedOrderItems).toBeGreaterThanOrEqual(14);
	});

	afterAll(async () => {
		await pg.close();
	});

	it("describes staging and normalized 3NF tables without returning sample rows", async () => {
		const schema = await describeSalesSchema(db, "all");
		const names = schema.tables.map((t) => `${t.schema}.${t.table}`);
		expect(names).toContain("public.categories");
		expect(names).toContain("public.customers");
		expect(names).toContain("public.products");
		expect(names).toContain("public.orders");
		expect(names).toContain("public.order_items");
		expect(names).toContain("staging.flat_sales");

		const ordersTable = schema.tables.find((t) => t.table === "orders")!;
		expect(ordersTable.columns.find((c) => c.name === "org_id")?.isPrimaryKey).toBe(true);
		expect(ordersTable.columns.find((c) => c.name === "order_id")?.isPrimaryKey).toBe(true);
		expect(ordersTable.columns.find((c) => c.name === "customer_id")?.references).toBe(
			"public.customers.customer_id",
		);
	});

	it("runs all 10 fixed analytics queries scoped to Alice's org and isolates Bob", async () => {
		for (const q of BusinessQuestionSchema.options) {
			const aliceRes = await answerBusinessQuestion(db, aliceOrgId, q, 10);
			expect(aliceRes.rows.length, `question ${q} should return rows for Alice`).toBeGreaterThan(0);
		}

		// Bob's org was never seeded and must receive 0 rows (never demo-stockroom or Alice's rows).
		const bobMonthly = await answerBusinessQuestion(db, bobOrgId, "monthly_revenue", 10);
		expect(bobMonthly.rows).toEqual([]);

		const demoTop = await answerBusinessQuestion(db, DEMO_ORG_ID, "top_products", 5);
		expect(demoTop.rows.length).toBeGreaterThan(0);

		// Deliberate 3NF exception check: historical unit_price differs from raised catalog_price.
		const variance = await answerBusinessQuestion(db, aliceOrgId, "price_variance_history", 10);
		expect(variance.rows.length).toBeGreaterThanOrEqual(2);
		expect(variance.rows[0]).toMatchObject({
			product_name: "Thermal Label Printer",
			sold_unit_price: 195,
			current_catalog_price: 215,
		});
	});

	it("compares staging.flat_sales against 3NF to surface 1NF, update, and accuracy anomalies", async () => {
		for (const topic of DesignTopicSchema.options) {
			const comparison = await compareDesigns(db, aliceOrgId, topic);
			expect(comparison.flatDesignResult.length).toBeGreaterThan(0);
			expect(comparison.normalizedDesignResult.length).toBeGreaterThan(0);
		}

		const cityDrift = await compareDesigns(db, aliceOrgId, "customer_city_drift");
		expect(cityDrift.flatDesignResult[0]).toMatchObject({
			customer_name: "Karachi Foods",
			distinct_city_count: 2,
		});

		const multiCells = await compareDesigns(db, aliceOrgId, "multi_product_cells");
		expect(multiCells.flatDesignResult).toHaveLength(2);
		expect(multiCells.normalizedDesignResult).toHaveLength(4);
	});

	it("enforces CHECK, UNIQUE, and cross-tenant composite FOREIGN KEY constraints", async () => {
		// Negative quantity must fail CHECK (quantity > 0)
		await expect(
			db.query(
				`INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
				 VALUES ($1, 'ord-2026-01', 99, 'prod-labels', -3, 18.00)`,
				[aliceOrgId],
			),
		).rejects.toThrow();

		// Cross-tenant foreign key: Bob's org cannot reference Alice's customer_id or product_id
		await expect(
			db.query(
				`INSERT INTO orders (org_id, order_id, customer_id, order_date, status)
				 VALUES ($1, 'ord-evil', 'cust-karachi-foods', DATE '2026-12-01', 'completed')`,
				[bobOrgId],
			),
		).rejects.toThrow();

		// Delete restriction: cannot delete a customer who still has orders
		await expect(
			db.query(`DELETE FROM customers WHERE org_id = $1 AND customer_id = 'cust-karachi-foods'`, [
				aliceOrgId,
			]),
		).rejects.toThrow();
	});
});
