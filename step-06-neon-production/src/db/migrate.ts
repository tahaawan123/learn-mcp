import type { QueryableDb } from "./client.ts";

export interface MigrationFile {
	filename: string;
	sql: string;
}

export interface MigrationRunResult {
	applied: string[];
	skipped: string[];
}

/**
 * Applies numbered SQL migrations in order inside individual transactions
 * and records every applied filename in `schema_migrations`.
 */
export async function applyPostgresMigrations(
	db: QueryableDb,
	migrations: MigrationFile[],
): Promise<MigrationRunResult> {
	await db.query(`
		CREATE TABLE IF NOT EXISTS schema_migrations (
			filename TEXT PRIMARY KEY,
			applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		)
	`);

	const existingResult = await db.query<{ filename: string }>(
		"SELECT filename FROM schema_migrations ORDER BY filename ASC",
	);
	const alreadyApplied = new Set(existingResult.rows.map((row) => row.filename));

	const sorted = [...migrations].sort((a, b) => a.filename.localeCompare(b.filename));
	const applied: string[] = [];
	const skipped: string[] = [];

	for (const migration of sorted) {
		if (alreadyApplied.has(migration.filename)) {
			skipped.push(migration.filename);
			continue;
		}

		await db.query("BEGIN");
		try {
			await db.query(migration.sql);
			await db.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [migration.filename]);
			await db.query("COMMIT");
			applied.push(migration.filename);
		} catch (error) {
			await db.query("ROLLBACK").catch(() => {});
			throw error;
		}
	}

	return { applied, skipped };
}
