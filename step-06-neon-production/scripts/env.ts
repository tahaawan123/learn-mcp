import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Resolves `DATABASE_URL` (the owner connection string used by migration/seed scripts)
 * from environment variables or the git-ignored `.dev.vars` file.
 */
export function resolveDatabaseUrl(): string {
	if (process.env.DATABASE_URL?.trim()) {
		return process.env.DATABASE_URL.trim();
	}

	const devVarsPath = resolve(process.cwd(), ".dev.vars");
	if (existsSync(devVarsPath)) {
		const lines = readFileSync(devVarsPath, "utf8").split(/\r?\n/);
		for (const line of lines) {
			const trimmed = line.trim();
			if (!trimmed || trimmed.startsWith("#")) {
				continue;
			}
			const eq = trimmed.indexOf("=");
			if (eq > 0 && trimmed.slice(0, eq).trim() === "DATABASE_URL") {
				const value = trimmed.slice(eq + 1).trim();
				if (value && !value.includes("ep-dev-branch.region.aws.neon.tech")) {
					return value;
				}
			}
		}
	}

	throw new Error(
		"DATABASE_URL is not set. Put your Neon owner connection string in .dev.vars (git-ignored) or set $env:DATABASE_URL before running this script.",
	);
}
