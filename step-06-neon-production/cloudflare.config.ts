import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

function readDevVar(name: string): string | undefined {
	const devVarsPath = resolve(import.meta.dirname, ".dev.vars");
	if (!existsSync(devVarsPath)) {
		return undefined;
	}
	for (const rawLine of readFileSync(devVarsPath, "utf8").split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#")) {
			continue;
		}
		const eq = line.indexOf("=");
		if (eq > 0 && line.slice(0, eq).trim() === name) {
			return line.slice(eq + 1).trim();
		}
	}
	return undefined;
}

const hyperdriveId =
	process.env.HYPERDRIVE_ID?.trim() ||
	readDevVar("HYPERDRIVE_ID") ||
	"b63bd45491e2415da5ec97512478e839";

const localDatabaseUrl =
	process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_DB?.trim() ||
	readDevVar("LOCAL_DATABASE_URL") ||
	readDevVar("DATABASE_URL");

export default defineConfig({
	worker: {
		name: "learn-mcp-step-06",
		compatibilityDate: "2026-12-17",
		entrypoint,
		env: {
			AUTH_DB: bindings.d1({
				id: "3efeddfe-b110-4578-924a-e1e8c385903f",
			}),
			DB: bindings.hyperdrive({
				id: hyperdriveId,
				...(localDatabaseUrl ? { dev: { connectionString: localDatabaseUrl } } : {}),
			}),
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-06.tahaawan599.workers.dev"),
			BETTER_AUTH_SECRET: bindings.secret(),
		},
	},
});
