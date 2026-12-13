import pg from "pg";

export type SqlRow = Record<string, unknown>;

export interface QueryResult<T extends SqlRow = SqlRow> {
	rows: T[];
}

export interface QueryableDb {
	query<T extends SqlRow = SqlRow>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
}

/**
 * Creates a node-postgres Client configured for Cloudflare Workers / Neon TLS
 * and attaches an error listener so dropped connections are logged safely instead
 * of terminating the Worker request with an unhandled EventEmitter error.
 */
export function createPgClient(connectionString: string): pg.Client {
	const client = new pg.Client({ connectionString });
	client.on("error", (err) => {
		console.error("[pg] connection error:", err.message);
	});
	return client;
}

/**
 * Opens a short-lived Postgres Client for the current request, runs `fn`,
 * and guarantees cleanup even if a query throws.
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
