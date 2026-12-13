import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-05",
		compatibilityDate: "2026-12-13",
		entrypoint,
		env: {
			AUTH_DB: bindings.d1({
				id: "1835640e-1588-4e4c-b271-873f628ad1d1",
			}),
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-05.tahaawan599.workers.dev"),
			BETTER_AUTH_SECRET: bindings.secret(),
			DATABASE_URL: bindings.secret(),
		},
	},
});
