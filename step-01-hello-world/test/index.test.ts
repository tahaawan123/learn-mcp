import {
	CLIENT_CAPABILITIES_META_KEY,
	PROTOCOL_VERSION_META_KEY,
	SERVER_INFO_META_KEY,
} from "@modelcontextprotocol/server";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";

const MCP_PROTOCOL_VERSION = "2026-07-28";

interface JsonRpcResponse {
	jsonrpc: "2.0";
	id: string | number | null;
	result?: Record<string, unknown>;
	error?: { code: number; message: string; data?: unknown };
}

async function mcpRequest(
	method: string,
	params: Record<string, unknown> = {},
	id: string | number = 1,
): Promise<{ status: number; headers: Headers; body: JsonRpcResponse }> {
	const headers: Record<string, string> = {
		Host: "localhost",
		"Content-Type": "application/json",
		Accept: "application/json, text/event-stream",
		"MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
		"Mcp-Method": method,
	};
	if (typeof params.name === "string") {
		headers["Mcp-Name"] = params.name;
	}

	const response = await exports.default.fetch("http://localhost/mcp", {
		method: "POST",
		headers,
		body: JSON.stringify({
			jsonrpc: "2.0",
			id,
			method,
			params: {
				...params,
				_meta: {
					[PROTOCOL_VERSION_META_KEY]: MCP_PROTOCOL_VERSION,
					[CLIENT_CAPABILITIES_META_KEY]: {},
				},
			},
		}),
	});

	const contentType = response.headers.get("content-type") ?? "";
	if (contentType.includes("text/event-stream")) {
		const raw = await response.text();
		const dataLine = raw.split("\n").find((line) => line.startsWith("data: "));
		if (!dataLine) {
			throw new Error(`Expected SSE data event, got: ${raw}`);
		}
		return {
			status: response.status,
			headers: response.headers,
			body: JSON.parse(dataLine.slice("data: ".length)) as JsonRpcResponse,
		};
	}

	return {
		status: response.status,
		headers: response.headers,
		body: (await response.json()) as JsonRpcResponse,
	};
}

describe("learn-mcp-step-01 MCP server", () => {
	it("returns 404 for routes other than /mcp", async () => {
		const response = await exports.default.fetch("http://localhost/");
		expect(response.status).toBe(404);
	});

	it("answers server/discover with server info and stateless protocol support", async () => {
		const { status, headers, body } = await mcpRequest("server/discover");
		expect(status, JSON.stringify(body)).toBe(200);
		expect(headers.get("mcp-session-id")).toBeNull();
		expect(body.error).toBeUndefined();
		expect(body.result).toMatchObject({
			supportedVersions: [MCP_PROTOCOL_VERSION],
			_meta: {
				[SERVER_INFO_META_KEY]: {
					name: "learn-mcp-step-01",
					version: "1.0.0",
				},
			},
			capabilities: {
				tools: {},
			},
		});
	});

	it("lists greet and get_time tools with read-only annotations", async () => {
		const { status, body } = await mcpRequest("tools/list");
		expect(status).toBe(200);
		expect(body.error).toBeUndefined();

		const tools = (
			body.result as {
				tools: Array<{
					name: string;
					annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
				}>;
			}
		).tools;

		const names = tools.map((tool) => tool.name);
		expect(names).toEqual(["greet", "get_time"]);
		for (const tool of tools) {
			expect(tool.annotations?.readOnlyHint).toBe(true);
			expect(tool.annotations?.destructiveHint).toBe(false);
		}
	});

	it("returns current time in UTC by default and supports IANA timezones", async () => {
		const utcRes = await mcpRequest("tools/call", {
			name: "get_time",
			arguments: {},
		});
		expect(utcRes.status).toBe(200);
		expect(utcRes.body.result).toMatchObject({
			structuredContent: {
				timezone: "UTC",
			},
		});

		const karachiRes = await mcpRequest("tools/call", {
			name: "get_time",
			arguments: { timezone: "Asia/Karachi" },
		});
		expect(karachiRes.status).toBe(200);
		const structured = karachiRes.body.result?.structuredContent as {
			timezone: string;
			iso: string;
			formatted: string;
		};
		expect(structured.timezone).toBe("Asia/Karachi");
		expect(Date.parse(structured.iso)).not.toBeNaN();
		expect(structured.formatted.length).toBeGreaterThan(0);
	});

	it("returns a recoverable tool error for an invalid IANA timezone", async () => {
		const { status, body } = await mcpRequest("tools/call", {
			name: "get_time",
			arguments: { timezone: "Mars/Olympus" },
		});
		expect(status).toBe(200);
		expect(body.error).toBeUndefined();
		expect(body.result?.isError).toBe(true);
		const content = body.result?.content as Array<{ type: string; text: string }>;
		expect(content[0]?.text).toContain("Invalid IANA timezone");
	});

	it("handles 20 concurrent greet calls without mixing request state", async () => {
		const names = Array.from({ length: 20 }, (_, index) => `Learner-${index + 1}`);

		const responses = await Promise.all(
			names.map((name, index) =>
				mcpRequest(
					"tools/call",
					{
						name: "greet",
						arguments: { name },
					},
					index + 100,
				),
			),
		);

		expect(responses).toHaveLength(20);
		responses.forEach((res, index) => {
			const expectedName = names[index];
			expect(res.status).toBe(200);
			expect(res.body.id).toBe(index + 100);
			expect(res.body.error).toBeUndefined();

			const result = res.body.result as {
				content: Array<{ type: string; text: string }>;
				structuredContent: { greeting: string; name: string };
			};
			expect(result.structuredContent.name).toBe(expectedName);
			expect(result.structuredContent.greeting).toContain(`Hello, ${expectedName}!`);
			expect(result.content[0]?.text).toContain(`Hello, ${expectedName}!`);
		});
	});
});
