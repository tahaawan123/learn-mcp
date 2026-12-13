import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Anti-pattern example kept separate from src/server.ts for comparison only.
// 1. In-memory Map: lost whenever Cloudflare routes to another Worker isolate or restarts.
const memoryNotes = new Map<string, string>();

/**
 * Deliberately poorly designed MCP tool registration for comparison in TOOL-DESIGN-COMPARISON.md.
 * Do NOT register this in the production server.
 */
export function registerBadNoteTool(server: McpServer): void {
	server.registerTool(
		// 2. Vague name that merges read, write, and destructive actions into one tool.
		"do_note",
		{
			// 3. No clear description, no outputSchema, and no safety annotations.
			description: "Handles notes.",
			// 4. Loose schema: free-text action & untyped payload allow malformed calls deep in the handler.
			inputSchema: z.object({
				action: z.string(),
				id: z.string().optional(),
				data: z.string().optional(),
			}),
		},
		async ({ action, id, data }) => {
			if (action === "create") {
				const key = String(memoryNotes.size + 1);
				memoryNotes.set(key, data ?? "");
				// 5. Bare text with no structuredContent.
				return { content: [{ type: "text", text: "ok" }] };
			}
			if (action === "get") {
				const val = memoryNotes.get(id ?? "");
				if (!val) {
					// 6. Throws an opaque exception instead of returning a recoverable isError result.
					throw new Error("ERR_404");
				}
				return { content: [{ type: "text", text: val }] };
			}
			if (action === "delete") {
				memoryNotes.delete(id ?? "");
				return { content: [{ type: "text", text: "done" }] };
			}
			throw new Error(`Unknown action: ${action}`);
		},
	);
}
