import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [cloudflare()],
	resolve: {
		// Ensure zod/v4 imports from dependencies resolve to the single Zod 4 copy.
		alias: {
			"zod/v4": "zod",
		},
	},
	fmt: {
		useTabs: true,
		ignorePatterns: [
			"README.md",
			"NOTES.md",
			"migrations/**",
			"db/migrations/**",
			"hyperdrive.json",
		],
	},
	lint: {
		options: { typeAware: true, typeCheck: true },
	},
});
