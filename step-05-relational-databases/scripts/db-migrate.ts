import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createPgClient } from "../src/db/client.ts";
import { applyPostgresMigrations } from "../src/db/migrate.ts";
import { resolveDatabaseUrl } from "./env.ts";

async function main() {
	const connectionString = resolveDatabaseUrl();
	const migrationsDir = resolve(process.cwd(), "db/migrations");
	const filenames = readdirSync(migrationsDir)
		.filter((name) => name.endsWith(".sql"))
		.sort((a, b) => a.localeCompare(b));

	const migrations = filenames.map((filename) => ({
		filename,
		sql: readFileSync(resolve(migrationsDir, filename), "utf8"),
	}));

	const client = createPgClient(connectionString);
	await client.connect();
	try {
		const result = await applyPostgresMigrations(client, migrations);
		console.log("Applied migrations:", result.applied);
		console.log("Already applied (skipped):", result.skipped);
	} finally {
		await client.end();
	}
}

await main();
