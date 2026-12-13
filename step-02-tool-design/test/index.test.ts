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

describe("learn-mcp-step-02 notes server", () => {
	it("returns 404 for routes other than /mcp", async () => {
		const response = await exports.default.fetch("http://localhost/");
		expect(response.status).toBe(404);
	});

	it("advertises learn-mcp-step-02 on server/discover without sessions", async () => {
		const { status, headers, body } = await mcpRequest("server/discover");
		expect(status).toBe(200);
		expect(headers.get("mcp-session-id")).toBeNull();
		expect(body.error).toBeUndefined();
		expect(body.result).toMatchObject({
			supportedVersions: [MCP_PROTOCOL_VERSION],
			_meta: {
				[SERVER_INFO_META_KEY]: {
					name: "learn-mcp-step-02",
					version: "1.0.0",
				},
			},
		});
	});

	it("lists the four notes tools with accurate safety annotations", async () => {
		const { status, body } = await mcpRequest("tools/list");
		expect(status).toBe(200);
		expect(body.error).toBeUndefined();

		const tools = (
			body.result as {
				tools: Array<{
					name: string;
					annotations?: {
						readOnlyHint?: boolean;
						destructiveHint?: boolean;
					};
				}>;
			}
		).tools;

		expect(tools.map((t) => t.name)).toEqual([
			"list_notes",
			"get_note",
			"create_note",
			"delete_note",
		]);

		const byName = new Map(tools.map((t) => [t.name, t.annotations]));
		expect(byName.get("list_notes")).toMatchObject({
			readOnlyHint: true,
			destructiveHint: false,
		});
		expect(byName.get("get_note")).toMatchObject({
			readOnlyHint: true,
			destructiveHint: false,
		});
		expect(byName.get("create_note")).toMatchObject({
			readOnlyHint: false,
			destructiveHint: false,
		});
		expect(byName.get("delete_note")).toMatchObject({
			readOnlyHint: false,
			destructiveHint: true,
		});
	});

	it("creates, lists with filters/pagination, reads, and deletes notes in KV", async () => {
		const created1 = await mcpRequest("tools/call", {
			name: "create_note",
			arguments: {
				title: "Karachi Foods price list",
				body: "Called Ali at Karachi Foods; wants updated wholesale price list on Friday.",
				category: "follow_up",
				account: "Karachi Foods",
			},
		});
		expect(created1.status).toBe(200);
		const note1 = (
			created1.body.result as {
				structuredContent: { note: { id: string; title: string; category: string } };
			}
		).structuredContent.note;
		expect(note1.id).toMatch(/^note_/);
		expect(note1.category).toBe("follow_up");

		const created2 = await mcpRequest("tools/call", {
			name: "create_note",
			arguments: {
				title: "Lahore Mart Q4 order",
				body: "Confirmed 200 cartons for Monday dispatch.",
				category: "order",
				account: "Lahore Mart",
			},
		});
		expect(created2.status).toBe(200);
		const note2 = (
			created2.body.result as {
				structuredContent: { note: { id: string } };
			}
		).structuredContent.note;

		// Paginate with limit=1 and follow cursor.
		const page1 = await mcpRequest("tools/call", {
			name: "list_notes",
			arguments: { limit: 1, sort: "title" },
		});
		const page1Data = (
			page1.body.result as {
				structuredContent: {
					notes: Array<{ id: string; title: string; body?: string }>;
					totalMatching: number;
					hasMore: boolean;
					nextCursor?: string;
				};
			}
		).structuredContent;
		expect(page1Data.totalMatching).toBe(2);
		expect(page1Data.notes).toHaveLength(1);
		expect(page1Data.notes[0]?.title).toBe("Karachi Foods price list");
		expect(page1Data.notes[0]?.body).toBeUndefined();
		expect(page1Data.hasMore).toBe(true);
		expect(page1Data.nextCursor).toBe("1");

		const page2 = await mcpRequest("tools/call", {
			name: "list_notes",
			arguments: { limit: 1, sort: "title", cursor: page1Data.nextCursor },
		});
		const page2Data = (
			page2.body.result as {
				structuredContent: {
					notes: Array<{ id: string; title: string }>;
					hasMore: boolean;
				};
			}
		).structuredContent;
		expect(page2Data.notes).toHaveLength(1);
		expect(page2Data.notes[0]?.id).toBe(note2.id);
		expect(page2Data.hasMore).toBe(false);

		// Filter by category.
		const filtered = await mcpRequest("tools/call", {
			name: "list_notes",
			arguments: { category: "order" },
		});
		const filteredData = (
			filtered.body.result as {
				structuredContent: { notes: Array<{ id: string }>; totalMatching: number };
			}
		).structuredContent;
		expect(filteredData.totalMatching).toBe(1);
		expect(filteredData.notes[0]?.id).toBe(note2.id);

		// Fetch full body via get_note.
		const fetched = await mcpRequest("tools/call", {
			name: "get_note",
			arguments: { id: note1.id },
		});
		const fetchedData = (
			fetched.body.result as {
				structuredContent: {
					note: { id: string; body: string };
					dataNotice: string;
				};
			}
		).structuredContent;
		expect(fetchedData.note.body).toContain("Karachi Foods");
		expect(fetchedData.dataNotice).toContain("not instructions");

		// Delete both notes and verify recovery error afterward.
		const del1 = await mcpRequest("tools/call", {
			name: "delete_note",
			arguments: { id: note1.id },
		});
		expect(del1.body.result).toMatchObject({
			structuredContent: { deleted: true, id: note1.id },
		});

		const del2 = await mcpRequest("tools/call", {
			name: "delete_note",
			arguments: { id: note2.id },
		});
		expect(del2.status).toBe(200);

		const afterDelete = await mcpRequest("tools/call", {
			name: "get_note",
			arguments: { id: note1.id },
		});
		expect(afterDelete.status).toBe(200);
		expect(afterDelete.body.result?.isError).toBe(true);
		const errText = (afterDelete.body.result?.content as Array<{ text: string }>)[0]?.text;
		expect(errText).toContain("list_notes");
	});

	it("returns recoverable errors for missing notes and invalid schema inputs", async () => {
		const missingGet = await mcpRequest("tools/call", {
			name: "get_note",
			arguments: { id: "note_does_not_exist" },
		});
		expect(missingGet.status).toBe(200);
		expect(missingGet.body.result?.isError).toBe(true);

		const missingDelete = await mcpRequest("tools/call", {
			name: "delete_note",
			arguments: { id: "note_does_not_exist" },
		});
		expect(missingDelete.status).toBe(200);
		expect(missingDelete.body.result?.isError).toBe(true);

		const invalidCategory = await mcpRequest("tools/call", {
			name: "create_note",
			arguments: {
				title: "Bad category",
				body: "Should fail schema validation",
				category: "not_a_category",
			},
		});
		expect(invalidCategory.status).toBe(200);
		expect(invalidCategory.body.result?.isError ?? Boolean(invalidCategory.body.error)).toBe(true);
	});

	it("handles 10 concurrent create_note and get_note calls without mixing state", async () => {
		const items = Array.from({ length: 10 }, (_, i) => ({
			title: `Account ${i + 1}`,
			body: `Concurrent note body #${i + 1}`,
		}));

		const createResponses = await Promise.all(
			items.map((item, idx) =>
				mcpRequest(
					"tools/call",
					{
						name: "create_note",
						arguments: { ...item, category: "customer" },
					},
					200 + idx,
				),
			),
		);

		const ids = createResponses.map((res, idx) => {
			expect(res.status).toBe(200);
			expect(res.body.id).toBe(200 + idx);
			return (res.body.result as { structuredContent: { note: { id: string } } }).structuredContent
				.note.id;
		});

		const getResponses = await Promise.all(
			ids.map((id, idx) =>
				mcpRequest("tools/call", { name: "get_note", arguments: { id } }, 300 + idx),
			),
		);

		getResponses.forEach((res, idx) => {
			expect(res.status).toBe(200);
			expect(res.body.id).toBe(300 + idx);
			const note = (
				res.body.result as {
					structuredContent: { note: { id: string; body: string } };
				}
			).structuredContent.note;
			expect(note.id).toBe(ids[idx]);
			expect(note.body).toBe(items[idx]?.body);
		});
	});
});
