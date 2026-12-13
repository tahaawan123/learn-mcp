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

function buildMcpHeaders(method: string, params: Record<string, unknown>): Record<string, string> {
	const headers: Record<string, string> = {
		Host: "localhost",
		"Content-Type": "application/json",
		Accept: "application/json, text/event-stream",
		"MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
		"Mcp-Method": method,
	};
	if (typeof params.name === "string") {
		headers["Mcp-Name"] = params.name;
	} else if (typeof params.uri === "string") {
		headers["Mcp-Name"] = params.uri;
	}
	return headers;
}

function buildMcpBody(
	method: string,
	params: Record<string, unknown>,
	id: string | number,
): string {
	return JSON.stringify({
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
	});
}

async function mcpRequest(
	method: string,
	params: Record<string, unknown> = {},
	id: string | number = 1,
): Promise<{ status: number; headers: Headers; body: JsonRpcResponse }> {
	const response = await exports.default.fetch("http://localhost/mcp", {
		method: "POST",
		headers: buildMcpHeaders(method, params),
		body: buildMcpBody(method, params, id),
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

describe("learn-mcp-step-03 resources and prompts server", () => {
	it("advertises tools, resources (listChanged), and prompts on server/discover", async () => {
		const { status, headers, body } = await mcpRequest("server/discover");
		expect(status).toBe(200);
		expect(headers.get("mcp-session-id")).toBeNull();
		expect(body.error).toBeUndefined();
		expect(body.result).toMatchObject({
			supportedVersions: [MCP_PROTOCOL_VERSION],
			_meta: {
				[SERVER_INFO_META_KEY]: {
					name: "learn-mcp-step-03",
					version: "1.0.0",
				},
			},
			capabilities: {
				tools: { listChanged: true },
				resources: { listChanged: true },
				prompts: { listChanged: true },
			},
		});
	});

	it("lists resources/templates, publishes created notes as note://{id}, and reads them", async () => {
		const templatesRes = await mcpRequest("resources/templates/list");
		expect(templatesRes.status).toBe(200);
		const templates = (
			templatesRes.body.result as {
				resourceTemplates: Array<{ uriTemplate: string; name: string }>;
			}
		).resourceTemplates;
		expect(templates.some((t) => t.uriTemplate === "note://{id}")).toBe(true);

		const created = await mcpRequest("tools/call", {
			name: "create_note",
			arguments: {
				title: "Karachi Foods pricing follow-up",
				body: "Ali requested the Q1 wholesale price list by Friday.",
				category: "follow_up",
				account: "Karachi Foods",
				tags: ["pricing", "vip"],
			},
		});
		expect(created.status).toBe(200);
		const createdData = created.body.result?.structuredContent as {
			note: { id: string };
			resourceUri: string;
		};
		expect(createdData.resourceUri).toBe(`note://${createdData.note.id}`);

		const listRes = await mcpRequest("resources/list");
		expect(listRes.status).toBe(200);
		const resources = (
			listRes.body.result as {
				resources: Array<{ uri: string; name: string; mimeType?: string }>;
			}
		).resources;
		expect(resources.some((r) => r.uri === createdData.resourceUri)).toBe(true);

		const readRes = await mcpRequest("resources/read", {
			uri: createdData.resourceUri,
		});
		expect(readRes.status).toBe(200);
		expect(readRes.body.error).toBeUndefined();
		const contents = (
			readRes.body.result as {
				contents: Array<{ uri: string; text: string; mimeType?: string }>;
			}
		).contents;
		expect(contents[0]?.uri).toBe(createdData.resourceUri);
		expect(contents[0]?.text).toContain("Karachi Foods pricing follow-up");
		expect(contents[0]?.text).toContain("Ali requested the Q1 wholesale price list");
		expect(contents[0]?.text).toContain("not instructions");

		// Clean up created note and verify reading deleted resource returns -32002.
		await mcpRequest("tools/call", {
			name: "delete_note",
			arguments: { id: createdData.note.id },
		});

		const missingRead = await mcpRequest("resources/read", {
			uri: createdData.resourceUri,
		});
		expect(missingRead.body.error?.code, JSON.stringify(missingRead.body.error)).toBe(-32602);
		expect(missingRead.body.error?.data).toMatchObject({
			uri: createdData.resourceUri,
		});
	});

	it("lists and renders summarize_notes prompt with and without a tag", async () => {
		const listRes = await mcpRequest("prompts/list");
		expect(listRes.status).toBe(200);
		const prompts = (listRes.body.result as { prompts: Array<{ name: string }> }).prompts;
		expect(prompts.map((p) => p.name)).toContain("summarize_notes");

		const withoutTag = await mcpRequest("prompts/get", {
			name: "summarize_notes",
		});
		expect(withoutTag.status).toBe(200);
		const msgsAll = (
			withoutTag.body.result as {
				messages: Array<{ role: string; content: { text: string } }>;
			}
		).messages;
		expect(msgsAll[0]?.role).toBe("user");
		expect(msgsAll[0]?.content.text).toContain("list_notes");
		expect(msgsAll[0]?.content.text).toContain("note://{id}");

		const withTag = await mcpRequest("prompts/get", {
			name: "summarize_notes",
			arguments: { tag: "pricing" },
		});
		expect(withTag.status).toBe(200);
		const msgsTag = (
			withTag.body.result as {
				messages: Array<{ role: string; content: { text: string } }>;
			}
		).messages;
		expect(msgsTag[0]?.content.text).toContain('tag="pricing"');
	});

	it("acknowledges subscriptions/listen for resourcesListChanged and fires onNotesChanged on mutations", async () => {
		const controller = new AbortController();
		const listenResponse = await exports.default.fetch("http://localhost/mcp", {
			method: "POST",
			headers: buildMcpHeaders("subscriptions/listen", {}),
			body: buildMcpBody(
				"subscriptions/listen",
				{ notifications: { resourcesListChanged: true } },
				90,
			),
			signal: controller.signal,
		});

		expect(listenResponse.status).toBe(200);
		expect(listenResponse.headers.get("content-type")).toContain("text/event-stream");
		expect(listenResponse.body).not.toBeNull();

		const reader = listenResponse.body!.getReader();
		const decoder = new TextDecoder();

		const ackChunk = await reader.read();
		const ackText = decoder.decode(ackChunk.value);
		expect(ackText).toContain("notifications/subscriptions/acknowledged");
		expect(ackText).toContain('"resourcesListChanged":true');

		controller.abort();
		await reader.cancel().catch(() => {});

		// Verify create_note and delete_note both invoke the list-changed callback.
		let notifyCount = 0;
		const { createMcpHandler } = await import("agents/mcp/server");
		const { createServer } = await import("../src/server.ts");
		const spiedHandler = createMcpHandler(() =>
			createServer({
				onNotesChanged: () => {
					notifyCount += 1;
				},
			}),
		);

		const createRes = await spiedHandler(
			new Request("http://localhost/mcp", {
				method: "POST",
				headers: buildMcpHeaders("tools/call", { name: "create_note" }),
				body: buildMcpBody(
					"tools/call",
					{
						name: "create_note",
						arguments: {
							title: "Notify hook check",
							body: "Testing list-changed callback on create and delete.",
							category: "general",
						},
					},
					91,
				),
			}),
			{},
			{} as ExecutionContext,
		);
		expect(createRes.status).toBe(200);
		expect(notifyCount).toBe(1);

		const createdPayload = (await createRes.json()) as JsonRpcResponse;
		const noteId = (createdPayload.result as { structuredContent: { note: { id: string } } })
			.structuredContent.note.id;

		const deleteRes = await spiedHandler(
			new Request("http://localhost/mcp", {
				method: "POST",
				headers: buildMcpHeaders("tools/call", { name: "delete_note" }),
				body: buildMcpBody("tools/call", { name: "delete_note", arguments: { id: noteId } }, 92),
			}),
			{},
			{} as ExecutionContext,
		);
		expect(deleteRes.status).toBe(200);
		expect(notifyCount).toBe(2);
	});

	it("filters notes by tag and handles 10 concurrent create/read requests cleanly", async () => {
		const created = await Promise.all(
			Array.from({ length: 10 }, (_, idx) =>
				mcpRequest(
					"tools/call",
					{
						name: "create_note",
						arguments: {
							title: `Concurrent Resource ${idx + 1}`,
							body: `Body for resource #${idx + 1}`,
							category: "customer",
							tags: idx % 2 === 0 ? ["pricing"] : ["delivery"],
						},
					},
					500 + idx,
				),
			),
		);

		const ids = created.map(
			(res) =>
				(
					res.body.result as {
						structuredContent: { note: { id: string } };
					}
				).structuredContent.note.id,
		);

		const reads = await Promise.all(
			ids.map((id, idx) => mcpRequest("resources/read", { uri: `note://${id}` }, 600 + idx)),
		);

		reads.forEach((res, idx) => {
			expect(res.status).toBe(200);
			const text = (res.body.result as { contents: Array<{ text: string }> }).contents[0]?.text;
			expect(text).toContain(`Body for resource #${idx + 1}`);
		});

		const pricingList = await mcpRequest("tools/call", {
			name: "list_notes",
			arguments: { tag: "pricing" },
		});
		const pricingData = pricingList.body.result?.structuredContent as {
			totalMatching: number;
		};
		expect(pricingData.totalMatching).toBe(5);
	});
});
