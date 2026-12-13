import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server.ts";

// Built once at module scope because it holds no per-request state.
// On every request to /mcp, it calls createServer() to construct a fresh McpServer
// and wires handler.notify.resourcesChanged() so create/delete notify active listeners.
const handler = createMcpHandler(() =>
	createServer({
		onNotesChanged: () => handler.notify.resourcesChanged(),
	}),
);

export default {
	fetch(request: Request, env: unknown, ctx: ExecutionContext): Promise<Response> {
		return handler(request, env, ctx);
	},
} satisfies ExportedHandler;
