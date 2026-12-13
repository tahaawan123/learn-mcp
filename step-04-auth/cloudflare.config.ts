import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-04",
		compatibilityDate: "2026-12-13",
		entrypoint,
		env: {
			NOTES: bindings.kv({
				id: "b6d2c562283f40699f521b0dd00bf30d",
			}),
			AUTH_DB: bindings.d1({
				id: "a6f11fd3-21b7-4769-a361-1460080874a7",
			}),
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-04.tahaawan599.workers.dev"),
			BETTER_AUTH_SECRET: bindings.secret(),
		},
	},
});
