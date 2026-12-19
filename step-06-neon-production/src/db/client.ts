import pg from "pg";

export type SqlRow = Record<string, unknown>;

export interface QueryResult<T extends SqlRow = SqlRow> {
	rows: T[];
}

export interface QueryableDb {
	query<T extends SqlRow = SqlRow>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
}

/**
 * Creates a node-postgres Client using either a Cloudflare Hyperdrive binding
 * connection string (in Workers) or a direct Neon URL (in local CLI scripts),
 * with an error listener attached so dropped connections log safely.
 */
export function createPgClient(connectionString: string): pg.Client {
	const client = new pg.Client({ connectionString });
	client.on("error", (err) => {
		console.error("[pg] connection error:", err.message);
	});
	return client;
}

/**
 * Opens a Postgres Client against the provided connection string (Hyperdrive in production),
 * executes `fn`, and guarantees `client.end()` cleanup.
 */
export async function withPgClient<T>(
	connectionString: string,
	fn: (db: QueryableDb) => Promise<T>,
): Promise<T> {
	const client = createPgClient(connectionString);
	await client.connect();
	try {
		return await fn(client as QueryableDb);
	} finally {
		await client.end().catch((err: unknown) => {
			console.error("[pg] error closing client:", err);
		});
	}
}
