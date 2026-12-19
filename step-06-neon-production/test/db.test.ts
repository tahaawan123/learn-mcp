import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { QueryableDb } from "../src/db/client.ts";
import { applyPostgresMigrations, type MigrationFile } from "../src/db/migrate.ts";
import { seedCompanyFromDemo } from "../src/db/seed.ts";
import { forTenant } from "../src/db/tenant-db.ts";
import {
	answerBusinessQuestion,
	compareDesigns,
	createOrder,
	describeSalesSchema,
	getSalesSummary,
	listOrders,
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
			if (sql.includes(";") && !trimmed.startsWith("SELECT") && !trimmed.startsWith("WITH")) {
				await pg.exec(sql);
				return { rows: [] };
			}
			const res = await pg.query(sql);
			return { rows: res.rows as never[] };
		},
	};
}

function loadMigrationFiles(): MigrationFile[] {
	const migrationsDir = resolve(process.cwd(), "db/migrations");
	return readdirSync(migrationsDir)
		.filter((name) => name.endsWith(".sql"))
		.sort((a, b) => a.localeCompare(b))
		.map((filename) => ({
			filename,
			sql: readFileSync(resolve(migrationsDir, filename), "utf8"),
		}));
}

async function createSeededTestDb(): Promise<{ pg: PGlite; db: QueryableDb }> {
	const pg = new PGlite();
	const db = wrapPglite(pg);
	await applyPostgresMigrations(db, loadMigrationFiles());
	return { pg, db };
}

describe("Step 06 Neon/Postgres: least-privilege role, pagination, writes, forced RLS, and data matrix", () => {
	let pg: PGlite;
	let db: QueryableDb;

	const aliceOrgId = "org-alice-karachi";
	const bobOrgId = "org-bob-lahore";

	beforeAll(async () => {
		const setup = await createSeededTestDb();
		pg = setup.pg;
		db = setup.db;

		const aliceSeed = await seedCompanyFromDemo(db, aliceOrgId);
		expect(aliceSeed.copiedOrders).toBe(13);

		// Create Bob's company with one customer and product of its own, separate from Alice.
		await forTenant(db, bobOrgId, async (tx) => {
			await tx.query(
				"INSERT INTO categories (org_id, category_id, name) VALUES ($1, 'cat-bob', 'Bob Cat')",
				[bobOrgId],
			);
			await tx.query(
				"INSERT INTO customers (org_id, customer_id, name, email, city) VALUES ($1, 'cust-bob-1', 'Bob Supplies', 'bob@bobsupplies.pk', 'Multan')",
				[bobOrgId],
			);
			await tx.query(
				"INSERT INTO products (org_id, product_id, category_id, sku, name, catalog_price) VALUES ($1, 'prod-bob-1', 'cat-bob', 'SKU-BOB-1', 'Bob Scanner', 99.00)",
				[bobOrgId],
			);
		});
	});

	afterAll(async () => {
		await pg.close();
	});

	it("verifies stockroom_app role has NOBYPASSRLS, cannot alter schema, and neither role can TRUNCATE", async () => {
		const roleRes = await db.query<{
			rolname: string;
			rolsuper: boolean;
			rolcreatedb: boolean;
			rolcreaterole: boolean;
			rolbypassrls: boolean;
		}>(
			`SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolbypassrls
			 FROM pg_roles
			 WHERE rolname = 'stockroom_app'`,
		);
		expect(roleRes.rows).toHaveLength(1);
		expect(roleRes.rows[0]).toMatchObject({
			rolname: "stockroom_app",
			rolsuper: false,
			rolcreatedb: false,
			rolcreaterole: false,
			rolbypassrls: false,
		});

		// Connector role cannot execute DDL or read migration table or TRUNCATE.
		await expect(
			forTenant(db, aliceOrgId, async (tx) => {
				await tx.query("SET LOCAL ROLE stockroom_app");
				await tx.query("CREATE TABLE evil_table (id int)");
			}),
		).rejects.toThrow();

		await expect(
			forTenant(db, aliceOrgId, async (tx) => {
				await tx.query("SET LOCAL ROLE stockroom_app");
				await tx.query("SELECT * FROM schema_migrations");
			}),
		).rejects.toThrow();

		await expect(
			forTenant(db, aliceOrgId, async (tx) => {
				await tx.query("SET LOCAL ROLE stockroom_app");
				await tx.query("TRUNCATE orders");
			}),
		).rejects.toThrow();

		// Even the table owner cannot TRUNCATE because BEFORE TRUNCATE trigger blocks both roles.
		await expect(db.query("TRUNCATE order_items")).rejects.toThrow(/TRUNCATE is disabled/i);
		await expect(db.query("TRUNCATE orders CASCADE")).rejects.toThrow(/TRUNCATE is disabled/i);
	});

	it("supports keyset cursor pagination, filters, summaries, and transactional create_order as stockroom_app", async () => {
		const page1 = await forTenant(db, aliceOrgId, async (tx) => {
			await tx.query("SET LOCAL ROLE stockroom_app");
			return listOrders(tx, aliceOrgId, { limit: 5 });
		});
		expect(page1.totalMatching).toBe(13);
		expect(page1.orders).toHaveLength(5);
		expect(page1.hasMore).toBe(true);
		expect(page1.nextCursor).toBeTruthy();

		const page2 = await forTenant(db, aliceOrgId, async (tx) => {
			await tx.query("SET LOCAL ROLE stockroom_app");
			return listOrders(tx, aliceOrgId, { limit: 5, cursor: page1.nextCursor });
		});
		expect(page2.orders).toHaveLength(5);
		expect(page2.hasMore).toBe(true);

		const page3 = await forTenant(db, aliceOrgId, async (tx) => {
			await tx.query("SET LOCAL ROLE stockroom_app");
			return listOrders(tx, aliceOrgId, { limit: 5, cursor: page2.nextCursor });
		});
		expect(page3.orders).toHaveLength(3);
		expect(page3.hasMore).toBe(false);

		const allIds = [...page1.orders, ...page2.orders, ...page3.orders].map((o) => o.orderId);
		expect(new Set(allIds).size).toBe(13);

		const summary = await forTenant(db, aliceOrgId, async (tx) => {
			await tx.query("SET LOCAL ROLE stockroom_app");
			return getSalesSummary(tx, aliceOrgId, { groupBy: "product", limit: 10 });
		});
		expect(summary.totalOrders).toBe(12); // completed + pending
		expect(summary.rows.length).toBeGreaterThanOrEqual(7);

		// Create a multi-line order atomically as stockroom_app; unit_price must copy catalog_price.
		const created = await forTenant(db, aliceOrgId, async (tx) => {
			await tx.query("SET LOCAL ROLE stockroom_app");
			return createOrder(tx, aliceOrgId, {
				customerId: "cust-karachi-foods",
				orderDate: "2026-12-17",
				status: "completed",
				items: [
					{ productId: "prod-printer", quantity: 2 },
					{ productId: "prod-labels", quantity: 5 },
				],
			});
		});
		expect(created.orderTotal).toBe(2 * 215 + 5 * 18); // 520
		expect(created.items).toHaveLength(2);

		// Validation / missing product rolls back the entire transaction (order header must NOT exist).
		const beforeCount = await forTenant(db, aliceOrgId, (tx) =>
			listOrders(tx, aliceOrgId, { limit: 25 }),
		);
		await expect(
			forTenant(db, aliceOrgId, async (tx) => {
				await tx.query("SET LOCAL ROLE stockroom_app");
				return createOrder(tx, aliceOrgId, {
					customerId: "cust-karachi-foods",
					status: "pending",
					items: [
						{ productId: "prod-printer", quantity: 1 },
						{ productId: "prod-does-not-exist", quantity: 1 },
					],
				});
			}),
		).rejects.toThrow(/product 'prod-does-not-exist' not found/i);

		const afterCount = await forTenant(db, aliceOrgId, (tx) =>
			listOrders(tx, aliceOrgId, { limit: 25 }),
		);
		expect(afterCount.totalMatching).toBe(beforeCount.totalMatching);
	});

	it("passes the RLS Data Matrix across every table and closes missing-tenant + error-oracle leaks", async () => {
		const businessTables = [
			"categories",
			"customers",
			"products",
			"orders",
			"order_items",
			"staging.flat_sales",
		];

		// 1. Failing closed: without BYPASSRLS (as stockroom_app and non-superuser table owner),
		// unset app.tenant_id sees 0 rows across every business table (FORCE ROW LEVEL SECURITY).
		await db.query("BEGIN");
		try {
			await db.query("SET LOCAL ROLE stockroom_app");
			for (const tbl of businessTables) {
				const res = await db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM ${tbl}`);
				expect(res.rows[0]?.c, `${tbl} must fail closed when unset`).toBe(0);
			}
			await db.query("COMMIT");
		} finally {
			await db.query("ROLLBACK").catch(() => {});
		}

		// 2. Acting as Bob (both in direct SQL and through every tool), Alice's data is invisible.
		await forTenant(db, bobOrgId, async (tx) => {
			await tx.query("SET LOCAL ROLE stockroom_app");
			for (const tbl of businessTables) {
				const crossRead = await tx.query<{ c: number }>(
					`SELECT COUNT(*)::int AS c FROM ${tbl} WHERE org_id = $1`,
					[aliceOrgId],
				);
				expect(crossRead.rows[0]?.c, `Bob must read 0 Alice rows from ${tbl}`).toBe(0);
			}

			const bobOrders = await listOrders(tx, bobOrgId, { limit: 25 });
			expect(bobOrders.totalMatching).toBe(0);

			const bobMonthly = await answerBusinessQuestion(tx, bobOrgId, "monthly_revenue", 10);
			expect(bobMonthly.rows).toEqual([]);

			const bobCompare = await compareDesigns(tx, bobOrgId, "customer_city_drift");
			expect(bobCompare.flatDesignResult).toEqual([]);

			const schemaInfo = await describeSalesSchema(tx, "normalized");
			expect(schemaInfo.tables.length).toBe(5);
		});

		// Bob cannot write a row stamped with Alice's org_id (WITH CHECK rejects it cleanly).
		await expect(
			forTenant(db, bobOrgId, async (tx) => {
				await tx.query("SET LOCAL ROLE stockroom_app");
				await tx.query(
					`INSERT INTO orders (org_id, order_id, customer_id, order_date, status)
					 VALUES ($1, 'ord-cross-write', 'cust-karachi-foods', DATE '2026-12-17', 'pending')`,
					[aliceOrgId],
				);
			}),
		).rejects.toThrow();

		// 3. Error oracle check (lesson 19.10): error for missing customer === error for Alice's customer!
		let errMissing = "";
		let errOtherOrg = "";
		try {
			await forTenant(db, bobOrgId, async (tx) => {
				await tx.query("SET LOCAL ROLE stockroom_app");
				await createOrder(tx, bobOrgId, {
					customerId: "nonexistent-customer",
					status: "pending",
					items: [{ productId: "prod-bob-1", quantity: 1 }],
				});
			});
		} catch (e) {
			errMissing = e instanceof Error ? e.message : String(e);
		}
		try {
			await forTenant(db, bobOrgId, async (tx) => {
				await tx.query("SET LOCAL ROLE stockroom_app");
				await createOrder(tx, bobOrgId, {
					customerId: "cust-karachi-foods",
					status: "pending",
					items: [{ productId: "prod-bob-1", quantity: 1 }],
				});
			});
		} catch (e) {
			errOtherOrg = e instanceof Error ? e.message : String(e);
		}
		expect(errMissing).toBe("Order cannot be created: customer not found.");
		expect(errOtherOrg).toBe(errMissing);
	});

	it("proves planted bugs (WITH CHECK true, missing forTenant, missing org_id WHERE) are caught by the right checks", async () => {
		// Planted Bug 1: WITH CHECK (true) policy lets Bob insert a row into Alice's org_id -> caught by Data Matrix!
		const bug1Setup = await createSeededTestDb();
		try {
			await seedCompanyFromDemo(bug1Setup.db, aliceOrgId);
			await bug1Setup.db.query(`
				DROP POLICY tenant_isolation ON orders;
				CREATE POLICY tenant_isolation ON orders
					USING (org_id = current_setting('app.tenant_id', true))
					WITH CHECK (true);
			`);

			await expect(
				forTenant(bug1Setup.db, bobOrgId, async (tx) => {
					await tx.query("SET LOCAL ROLE stockroom_app");
					await tx.query(
						`INSERT INTO orders (org_id, order_id, customer_id, order_date, status)
						 VALUES ($1, 'ord-leak', 'cust-karachi-foods', DATE '2026-12-17', 'pending')`,
						[aliceOrgId],
					);
					return "leaked_insert";
				}),
			).resolves.toBe("leaked_insert");
		} finally {
			await bug1Setup.pg.close();
		}

		// Planted Bug 2: Calling a pooled connection outside `forTenant` with session-level SET leaks across callers!
		const bug2Setup = await createSeededTestDb();
		try {
			await seedCompanyFromDemo(bug2Setup.db, aliceOrgId);
			// Simulate broken session-level SET (`is_local = false`) left on pooled connection
			await bug2Setup.db.query("SELECT set_config('app.tenant_id', $1, false)", [aliceOrgId]);
			await bug2Setup.db.query("SET ROLE stockroom_app");
			const leakedRows = await bug2Setup.db.query<{ c: number }>(
				"SELECT COUNT(*)::int AS c FROM orders",
			);
			await bug2Setup.db.query("RESET ROLE");
			expect(leakedRows.rows[0]?.c).toBeGreaterThan(0); // Data matrix catches stale session context!
		} finally {
			await bug2Setup.pg.close();
		}

		// Planted Bug 3: A query omitting `WHERE org_id = $1` is hidden by RLS (so matrix misses it),
		// therefore we enforce BOTH static SQL audit and a no-RLS query test.
		const querySource = readFileSync(resolve(process.cwd(), "src/sales-queries.ts"), "utf8");
		// Every SQL template referencing business tables in src/sales-queries.ts must filter by org_id.
		const sqlStrings = [...querySource.matchAll(/\.query(?:<[\s\S]*?>)?\(\s*`([^`]+)`/g)].map(
			(m) => m[1],
		);
		expect(sqlStrings.length).toBeGreaterThanOrEqual(18);
		for (const sql of sqlStrings) {
			if (sql.includes("information_schema.")) {
				continue;
			}
			expect(sql, `Business query must filter by org_id: ${sql.slice(0, 80)}`).toContain("org_id");
		}

		// Runtime proof on an unforced/no-RLS database: every tool still returns 0 Alice rows for Bob.
		const bug3Setup = await createSeededTestDb();
		try {
			await seedCompanyFromDemo(bug3Setup.db, aliceOrgId);
			await bug3Setup.db.query(
				"ALTER TABLE orders DISABLE ROW LEVEL SECURITY; ALTER TABLE customers DISABLE ROW LEVEL SECURITY; ALTER TABLE order_items DISABLE ROW LEVEL SECURITY; ALTER TABLE products DISABLE ROW LEVEL SECURITY; ALTER TABLE categories DISABLE ROW LEVEL SECURITY;",
			);
			const bobOrdersWithoutRls = await listOrders(bug3Setup.db, bobOrgId, { limit: 25 });
			expect(bobOrdersWithoutRls.totalMatching).toBe(0);
			const bobSummaryWithoutRls = await getSalesSummary(bug3Setup.db, bobOrgId, {
				groupBy: "month",
				limit: 10,
			});
			expect(bobSummaryWithoutRls.totalOrders).toBe(0);
		} finally {
			await bug3Setup.pg.close();
		}
	});
});
