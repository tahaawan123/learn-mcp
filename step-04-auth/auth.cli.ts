import { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { buildAuthOptions } from "./src/auth-options.ts";

// CLI-only entrypoint used solely by `npx auth generate` with an in-memory SQLite database.
export const auth = betterAuth(
	buildAuthOptions({
		database: new DatabaseSync(":memory:"),
		secret: "cli-schema-generation-placeholder-secret-32chars",
		baseURL: "https://learn-mcp-step-04.tahaawan599.workers.dev",
	}),
);
