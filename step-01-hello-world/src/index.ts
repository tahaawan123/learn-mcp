import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server.ts";

// Built once at module scope because it holds no per-request state.
// On every request to /mcp, it calls createServer() to construct a fresh McpServer.
const handler = createMcpHandler(() => createServer());

export default {
	fetch(request: Request, env: unknown, ctx: ExecutionContext): Promise<Response> {
		return handler(request, env, ctx);
	},
} satisfies ExportedHandler;
