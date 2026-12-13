import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-03",
		compatibilityDate: "2026-12-13",
		entrypoint,
		env: {
			NOTES: bindings.kv({
				id: "21fe1a08070a4322bcefd59002c4de47",
			}),
		},
	},
});
