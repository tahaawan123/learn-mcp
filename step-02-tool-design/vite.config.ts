import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [cloudflare()],
	fmt: {
		useTabs: true,
		ignorePatterns: ["README.md", "NOTES.md", "TOOL-DESIGN-COMPARISON.md"],
	},
	lint: {
		options: { typeAware: true, typeCheck: true },
	},
});
