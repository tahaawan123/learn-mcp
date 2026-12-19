import type { QueryableDb } from "./client.ts";

/**
 * Expected user-facing error whose message is safe to return directly to an MCP client.
 * Avoids leaking raw database internals or row existence across tenants.
 */
export class SafeToolError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "SafeToolError";
	}
}

/**
 * Executes `fn` inside a single transaction whose transaction-local `app.tenant_id`
 * Postgres setting is bound strictly to `orgId` (`is_local = true`).
 * When the transaction commits or rolls back, the pooled Hyperdrive connection returns
 * cleanly without retaining any prior tenant context.
 */
export async function forTenant<T>(
	db: QueryableDb,
	orgId: string,
	fn: (tx: QueryableDb) => Promise<T>,
): Promise<T> {
	const normalizedOrgId = orgId.trim();
	if (!normalizedOrgId) {
		throw new SafeToolError("Forbidden: missing active company context.");
	}

	await db.query("BEGIN");
	try {
		await db.query("SELECT set_config('app.tenant_id', $1, true)", [normalizedOrgId]);
		const result = await fn(db);
		await db.query("COMMIT");
		return result;
	} catch (error) {
		await db.query("ROLLBACK").catch(() => {});
		throw error;
	}
}
