import { createPgClient } from "../src/db/client.ts";
import { seedCompanyFromDemo } from "../src/db/seed.ts";
import { resolveDatabaseUrl } from "./env.ts";

async function main() {
	const targetOrgId = process.argv[2]?.trim() || process.env.TARGET_ORG_ID?.trim();
	if (!targetOrgId) {
		throw new Error("Usage: npm run db:seed <orgId>");
	}

	const connectionString = resolveDatabaseUrl();
	const client = createPgClient(connectionString);
	await client.connect();
	try {
		const result = await seedCompanyFromDemo(client, targetOrgId);
		console.log("Seeded workspace:", result);
	} finally {
		await client.end();
	}
}

await main();
